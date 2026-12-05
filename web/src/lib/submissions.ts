import "server-only";
import { firebaseConfigured } from "@/lib/env";
import type { Answer, Intent } from "@/lib/forms";

/**
 * The only visitor data the site keeps: contact messages, free home evaluation
 * requests and newsletter sign-ups. Each one is saved here, emailed to PK and, when
 * HUBSPOT_ACCESS_TOKEN is set, added to PK's HubSpot CRM (see lib/hubspot.ts).
 * PK reviews and removes them under "New leads" on /admin.
 *
 * In local development without Firebase keys, a JSON file (.data/submissions.json,
 * git-ignored) stands in so the forms and the admin list can be tried.
 */
export type SubmissionKind = "contact" | "home-evaluation" | "newsletter";

export type Submission = {
  kind: SubmissionKind;
  name?: string;
  email: string;
  phone?: string;
  /** Contact only: buying, selling, etc. */
  topic?: string;
  message?: string;
  /** Home evaluation form: what they're looking to do. */
  intent?: Intent;
  /** Sell / lease out: their property. (propertyType and timeline are only on leads from before the answers list.) */
  property?: { address: string; city: string; propertyType?: string; timeline?: string };
  /** Buy / rent: where they're looking. */
  area?: string;
  /** Every other question they answered, in form order. */
  answers?: Answer[];
  /** CASL: express consent to receive marketing email, with the wording shown at the time. */
  marketingConsent: { given: boolean; text: string };
  /** Page the form was submitted from. */
  sourcePath: string;
};

/** What this lead created or touched in HubSpot, so removing the lead can undo exactly that. */
export type HubspotLink = {
  contactId: string;
  /** True when this lead created the contact (false: the contact was already in HubSpot). */
  contactCreated: boolean;
  dealId: string | null;
  /** True when this lead created the deal (false: an open deal for this person was reused). */
  dealCreated: boolean;
  noteId: string | null;
};

export type StoredSubmission = Submission & { id: string; createdAt: string; hubspot?: HubspotLink };

/** Collection name for each kind, so each form can be exported separately from the Firebase console. */
const collection: Record<SubmissionKind, string> = {
  contact: "contactMessages",
  "home-evaluation": "homeEvaluations",
  newsletter: "newsletterSignups",
};
const KINDS = Object.keys(collection) as SubmissionKind[];

export const isSubmissionKind = (value: string): value is SubmissionKind => value in collection;

const localFileMode = () => !firebaseConfigured() && process.env.NODE_ENV !== "production";

/** Where submissions can be saved: Firebase, or the local file in development. */
export const submissionsStorable = () => firebaseConfigured() || localFileMode();

async function fileStore() {
  const { readFile, writeFile, mkdir } = await import("node:fs/promises");
  const path = `${process.cwd()}/.data/submissions.json`;
  return {
    async read(): Promise<StoredSubmission[]> {
      try {
        return JSON.parse(await readFile(path, "utf8")) as StoredSubmission[];
      } catch {
        return [];
      }
    },
    async write(all: StoredSubmission[]) {
      await mkdir(`${process.cwd()}/.data`, { recursive: true });
      await writeFile(path, JSON.stringify(all, null, 2));
    },
  };
}

async function db() {
  return (await import("@/lib/firebase/admin")).db();
}

export async function saveSubmission(submission: Submission) {
  if (localFileMode()) {
    const store = await fileStore();
    const id = crypto.randomUUID();
    await store.write([...(await store.read()), { ...submission, id, createdAt: new Date().toISOString() }]);
    return id;
  }
  const { FieldValue } = await import("firebase-admin/firestore");
  const ref = await (await db())
    .collection(collection[submission.kind])
    .add({ ...submission, createdAt: FieldValue.serverTimestamp() });
  return ref.id;
}

export async function linkHubspot(kind: SubmissionKind, id: string, hubspot: HubspotLink) {
  if (localFileMode()) {
    const store = await fileStore();
    await store.write((await store.read()).map((s) => (s.id === id ? { ...s, hubspot } : s)));
    return;
  }
  await (await db()).collection(collection[kind]).doc(id).update({ hubspot });
}

type FirestoreDoc = { id: string; data: () => Record<string, unknown> | undefined };

function fromDoc(kind: SubmissionKind, doc: FirestoreDoc): StoredSubmission {
  const data = doc.data() ?? {};
  const created = data.createdAt as { toDate?: () => Date } | undefined;
  return {
    ...(data as Submission),
    kind,
    id: doc.id,
    createdAt: created?.toDate?.().toISOString() ?? new Date(0).toISOString(),
  };
}

/** The newest leads of every kind, newest first. */
export async function listSubmissions(limit = 100): Promise<StoredSubmission[]> {
  let all: StoredSubmission[];
  if (localFileMode()) {
    all = await (await fileStore()).read();
  } else if (firebaseConfigured()) {
    const store = await db();
    const snaps = await Promise.all(
      KINDS.map((kind) => store.collection(collection[kind]).orderBy("createdAt", "desc").limit(limit).get()),
    );
    all = snaps.flatMap((snap, i) => snap.docs.map((d) => fromDoc(KINDS[i], d)));
  } else {
    return [];
  }
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

export async function getSubmission(kind: SubmissionKind, id: string): Promise<StoredSubmission | null> {
  if (localFileMode()) return (await (await fileStore()).read()).find((s) => s.id === id && s.kind === kind) ?? null;
  const doc = await (await db()).collection(collection[kind]).doc(id).get();
  return doc.exists ? fromDoc(kind, doc) : null;
}

/** Other leads linked to the same HubSpot contact, so removing one lead never deletes what another still uses. */
export async function otherLeadsForContact(contactId: string, exceptId: string): Promise<StoredSubmission[]> {
  if (localFileMode()) {
    return (await (await fileStore()).read()).filter((s) => s.hubspot?.contactId === contactId && s.id !== exceptId);
  }
  const store = await db();
  const snaps = await Promise.all(
    KINDS.map((kind) => store.collection(collection[kind]).where("hubspot.contactId", "==", contactId).get()),
  );
  return snaps.flatMap((snap, i) => snap.docs.map((d) => fromDoc(KINDS[i], d))).filter((s) => s.id !== exceptId);
}

export async function deleteSubmission(kind: SubmissionKind, id: string) {
  if (localFileMode()) {
    const store = await fileStore();
    await store.write((await store.read()).filter((s) => s.id !== id));
    return;
  }
  await (await db()).collection(collection[kind]).doc(id).delete();
}
