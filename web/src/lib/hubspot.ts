import "server-only";
import { submissionSummary } from "@/lib/notify";
import { site } from "@/lib/site";
import type { Submission } from "@/lib/submissions";

/**
 * Sends each website lead to PK's HubSpot CRM:
 * 1. creates the contact, or updates it if the email is already there;
 * 2. for buying, selling and leasing enquiries (and every home evaluation), opens a deal in the
 *    "Home Sales" pipeline named "<First name> Sale" or "<First name> Lease", at the pipeline's first
 *    stage, owned by PK, with the property address (home evaluations) and, when a deal dropdown with
 *    Sale and Lease options exists (e.g. "Transaction Type"), that set too;
 * 3. attaches the enquiry as a note on the contact (and the deal).
 *
 * Setup: in HubSpot, Settings → Integrations → Private Apps (or Development → Legacy apps → Private) →
 * create an app with the scopes crm.objects.contacts.read/write, crm.objects.deals.read/write,
 * crm.schemas.deals.read and crm.objects.owners.read, and put its access token in HUBSPOT_ACCESS_TOKEN.
 * Skipped until it's set. The owner is the HubSpot user whose email is site.agent.email (or
 * HUBSPOT_OWNER_ID, or the only user).
 */
const API = "https://api.hubapi.com";
const PIPELINE_LABEL = "Home Sales";

type DealType = "Sale" | "Lease";

const kindLabel: Record<Submission["kind"], string> = {
  contact: "Contact form",
  "home-evaluation": "Free home evaluation request",
  newsletter: "Newsletter sign-up",
};

/** Contact-form topics that open a deal; anything else ("Something else", blank) is contact-only. */
const topicDealType: Record<string, DealType> = {
  Buying: "Sale",
  Selling: "Sale",
  "Buying and selling": "Sale",
  "Renting a home": "Lease",
  "Leasing out my property": "Lease",
};

export function dealTypeFor(s: Submission): DealType | null {
  if (s.kind === "home-evaluation") return "Sale";
  if (s.kind === "contact" && s.topic) return topicDealType[s.topic] ?? null;
  return null;
}

async function hubspot<T>(path: string, token: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HubSpot ${path} responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

type Pipeline = { id: string; label: string; stages: { id: string; label: string; displayOrder: number }[] };
type Property = { name: string; label: string; options?: { label: string; value: string }[] };

/** The Home Sales pipeline and its first stage. */
async function findPipeline(token: string) {
  const { results } = await hubspot<{ results: Pipeline[] }>("/crm/v3/pipelines/deals", token);
  const pipeline = results.find((p) => same(p.label, PIPELINE_LABEL));
  if (!pipeline) throw new Error(`HubSpot has no deal pipeline called "${PIPELINE_LABEL}"`);
  const first = [...pipeline.stages].sort((a, b) => a.displayOrder - b.displayOrder)[0];
  if (!first) throw new Error(`The "${PIPELINE_LABEL}" pipeline has no stages`);
  return { pipeline: pipeline.id, dealstage: first.id };
}

/**
 * The deal dropdown that has both Sale and Lease options (whatever it's called; HubSpot's built-in
 * "Deal type" can't be given new options on every plan), with each option's internal value.
 */
async function findSaleLeaseProperty(token: string) {
  const { results } = await hubspot<{ results: Property[] }>("/crm/v3/properties/deals", token);
  const candidates = results
    .map((p) => {
      const option = (label: DealType) => p.options?.find((o) => same(o.label, label))?.value;
      return { name: p.name, label: p.label, Sale: option("Sale"), Lease: option("Lease") };
    })
    .filter((p) => p.Sale && p.Lease);
  // Prefer one with "type" in its name if there are several.
  return candidates.find((p) => /type/i.test(p.label)) ?? candidates[0] ?? null;
}

type Owner = { id: string; email?: string; archived?: boolean };

/** PK's HubSpot user id, so website deals and contacts land in "My deals" with notifications. */
async function findOwner(token: string) {
  if (process.env.HUBSPOT_OWNER_ID) return process.env.HUBSPOT_OWNER_ID;
  const { results } = await hubspot<{ results: Owner[] }>("/crm/v3/owners?limit=100", token);
  const active = results.filter((o) => !o.archived);
  const match = active.find((o) => o.email && same(o.email, site.agent.email)) ?? (active.length === 1 ? active[0] : null);
  return match?.id ?? null;
}

/** Looks HubSpot settings up once per server instance (for 10 minutes), not on every lead. */
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Promise<T>;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key)); // don't keep a failure
  return value;
}

/** The owner, or null if it can't be looked up (e.g. a token without crm.objects.owners.read). */
const ownerId = (token: string) =>
  cached("owner", () => findOwner(token)).catch((error) => {
    console.error("[hubspot] could not look up the owner", error);
    return null;
  });

function contactProperties(s: Submission, owner: string | null) {
  const [firstname, ...rest] = (s.name ?? "").trim().split(/\s+/);
  const properties: Record<string, string> = { email: s.email };
  if (owner) properties.hubspot_owner_id = owner;
  // Only send what the visitor gave, so an empty field never wipes out what's already in HubSpot.
  if (firstname) properties.firstname = firstname;
  if (rest.length) properties.lastname = rest.join(" ");
  if (s.phone) properties.phone = s.phone;
  if (s.property) {
    properties.address = s.property.address;
    properties.city = s.property.city;
  }
  return properties;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// HubSpot-defined association types.
const DEAL_TO_CONTACT = 3;
const NOTE_TO_CONTACT = 202;
const NOTE_TO_DEAL = 214;
const link = (id: string, typeId: number) => ({
  to: { id },
  types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: typeId }],
});

async function createDeal(s: Submission, type: DealType, contactId: string, owner: string | null, token: string) {
  const [where, saleLease] = await Promise.all([
    cached("pipeline", () => findPipeline(token)),
    cached("saleLease", () => findSaleLeaseProperty(token)),
  ]);
  const firstName = (s.name ?? "").trim().split(/\s+/)[0] || s.email;
  const properties: Record<string, string> = { dealname: `${firstName} ${type}`, ...where };
  if (saleLease) properties[saleLease.name] = saleLease[type]!;
  if (owner) properties.hubspot_owner_id = owner;
  // "address" is PK's own Address field on deals.
  if (s.property) properties.address = `${s.property.address}, ${s.property.city}`;

  const deal = await hubspot<{ id: string }>("/crm/v3/objects/deals", token, {
    properties,
    associations: [link(contactId, DEAL_TO_CONTACT)],
  });
  return deal.id;
}

export async function sendToHubspot(s: Submission) {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) return false;

  const owner = await ownerId(token);

  // Create or update the contact by email in one call.
  const upsert = await hubspot<{ results: { id: string }[] }>("/crm/v3/objects/contacts/batch/upsert", token, {
    inputs: [{ idProperty: "email", id: s.email.toLowerCase(), properties: contactProperties(s, owner) }],
  });
  const contactId = upsert.results[0]?.id;
  if (!contactId) throw new Error("HubSpot upsert returned no contact");

  // A failed deal shouldn't lose the note, so log it and carry on.
  const type = dealTypeFor(s);
  const dealId = type
    ? await createDeal(s, type, contactId, owner, token).catch((error) => {
        console.error("[hubspot] could not create the deal", error);
        return null;
      })
    : null;

  const note = `<p><strong>${kindLabel[s.kind]} from the website</strong></p><p>${escapeHtml(submissionSummary(s)).replace(/\n/g, "<br>")}</p>`;
  await hubspot("/crm/v3/objects/notes", token, {
    properties: { hs_timestamp: new Date().toISOString(), hs_note_body: note },
    associations: [link(contactId, NOTE_TO_CONTACT), ...(dealId ? [link(dealId, NOTE_TO_DEAL)] : [])],
  });
  return true;
}
