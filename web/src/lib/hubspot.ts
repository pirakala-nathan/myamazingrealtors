import "server-only";
import { intentLabel } from "@/lib/forms";
import { site } from "@/lib/site";
import type { HubspotLink, Submission } from "@/lib/submissions";

/**
 * Sends each website lead to PK's HubSpot CRM:
 * 1. creates the contact, or updates it if the email is already there (never a duplicate);
 * 2. for buying, selling and leasing enquiries, adds a deal in the "Home Sales" pipeline at its first stage,
 *    owned by PK, with Deal type "New Business" for a new contact or "Existing Business" for one already in
 *    HubSpot. It's named "<First name> - <street address>" for someone selling or leasing out their
 *    property (which also fills the deal's Address), "<First name> - <area>" for someone buying or renting,
 *    and "<First name> - <topic>" from the contact form. If that person already has an open deal with the
 *    same name there, it's reused instead of adding a second one;
 * 3. attaches everything they told PK as a note on the contact (and the deal), so it shows in the activity feed.
 * It returns what it created, so removing the lead in /admin can delete exactly that (see deleteFromHubspot).
 *
 * Setup: in HubSpot, Settings → Integrations → Private Apps (or Development → Legacy apps → Private) →
 * create an app with the scopes crm.objects.contacts.read/write, crm.objects.deals.read/write and
 * crm.objects.owners.read, and put its access token in HUBSPOT_ACCESS_TOKEN. Skipped until it's set.
 * The owner is the HubSpot user whose email is site.agent.email (or HUBSPOT_OWNER_ID, or the only user).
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
  if (s.kind === "home-evaluation") return s.intent === "lease-out" || s.intent === "rent" ? "Lease" : "Sale";
  if (s.kind === "contact" && s.topic) return topicDealType[s.topic] ?? null;
  return null;
}

export const hubspotConfigured = () => Boolean(process.env.HUBSPOT_ACCESS_TOKEN);

class HubspotError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function hubspot<T>(path: string, token: string, body?: unknown, method?: "DELETE"): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new HubspotError(`HubSpot ${path} responded ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

type Pipeline = { id: string; label: string; stages: { id: string; label: string; displayOrder: number }[] };

/** The Home Sales pipeline and its first stage. */
async function findPipeline(token: string) {
  const { results } = await hubspot<{ results: Pipeline[] }>("/crm/v3/pipelines/deals", token);
  const pipeline = results.find((p) => same(p.label, PIPELINE_LABEL));
  if (!pipeline) throw new Error(`HubSpot has no deal pipeline called "${PIPELINE_LABEL}"`);
  const first = [...pipeline.stages].sort((a, b) => a.displayOrder - b.displayOrder)[0];
  if (!first) throw new Error(`The "${PIPELINE_LABEL}" pipeline has no stages`);
  return { pipeline: pipeline.id, dealstage: first.id };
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
  const properties: Record<string, string> = { email: s.email.toLowerCase() };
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

/** "Maya - 1032 Belcourt St" (selling / leasing out), "Maya - Pickering" (buying / renting), "Maya - Buying" (contact form). */
export function dealNameFor(s: Submission, type: DealType) {
  const firstName = (s.name ?? "").trim().split(/\s+/)[0] || s.email;
  const what = s.property?.address.split(",")[0]?.trim() || s.area || s.topic || type;
  return `${firstName} - ${what}`;
}

/** The note on the activity feed: what they told PK first, then every answer under plain headings. */
function noteHtml(s: Submission) {
  const e = (t: string) => escapeHtml(t).replace(/\n/g, "<br>");
  const rows = (pairs: [string, string | undefined][]) =>
    pairs
      .filter((p): p is [string, string] => Boolean(p[1]))
      .map(([k, v]) => `<strong>${e(k)}:</strong> ${e(v)}`)
      .join("<br>");
  const parts = [`<p><strong>${e(kindLabel[s.kind])} from the website</strong></p>`];
  if (s.message) parts.push(`<p><strong>What they told ${e(site.agent.firstName)}</strong><br>${e(s.message)}</p>`);
  const request = rows([
    ["Looking to", s.intent ? intentLabel[s.intent] : s.topic],
    ["Property", s.property ? `${s.property.address}, ${s.property.city}` : undefined],
    ["Area", s.area],
    ["Property type", s.property?.propertyType],
    ["Timeline", s.property?.timeline],
    ...(s.answers ?? []).map((a): [string, string] => [a.label, a.value]),
  ]);
  if (request) parts.push(`<p><strong>Details</strong><br>${request}</p>`);
  const contact = rows([
    ["Name", s.name],
    ["Email", s.email],
    ["Phone", s.phone],
    ["Marketing emails", s.marketingConsent.given ? "Yes, opted in" : "No"],
    ["Sent from", `${site.url}${s.sourcePath}`],
  ]);
  parts.push(`<p><strong>Contact</strong><br>${contact}</p>`);
  return parts.join("");
}

// HubSpot-defined association types.
const DEAL_TO_CONTACT = 3;
const NOTE_TO_CONTACT = 202;
const NOTE_TO_DEAL = 214;
const link = (id: string, typeId: number) => ({
  to: { id },
  types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: typeId }],
});

/** An open deal in Home Sales with this name already on the contact, if any. */
async function openDealFor(contactId: string, dealname: string, pipeline: string, token: string) {
  const assoc = await hubspot<{ results: { toObjectId: number | string }[] }>(
    `/crm/v4/objects/contacts/${contactId}/associations/deals?limit=100`,
    token,
  );
  if (assoc.results.length === 0) return null;
  const deals = await hubspot<{ results: { id: string; properties: Record<string, string | null> }[] }>(
    "/crm/v3/objects/deals/batch/read",
    token,
    { properties: ["dealname", "pipeline", "hs_is_closed"], inputs: assoc.results.map((r) => ({ id: String(r.toObjectId) })) },
  );
  return (
    deals.results.find(
      (d) => d.properties.pipeline === pipeline && d.properties.hs_is_closed !== "true" && same(d.properties.dealname ?? "", dealname),
    )?.id ?? null
  );
}

async function findOrCreateDeal(
  s: Submission,
  type: DealType,
  contactId: string,
  contactCreated: boolean,
  owner: string | null,
  token: string,
) {
  const where = await cached("pipeline", () => findPipeline(token));
  const dealname = dealNameFor(s, type);

  if (!contactCreated) {
    const existing = await openDealFor(contactId, dealname, where.pipeline, token);
    if (existing) return { dealId: existing, dealCreated: false };
  }

  const properties: Record<string, string> = {
    dealname,
    ...where,
    dealtype: contactCreated ? "newbusiness" : "existingbusiness",
    description: `Website lead: ${(s.intent ? intentLabel[s.intent] : (s.topic ?? type)).toLowerCase()} (${type.toLowerCase()}).`,
  };
  if (owner) properties.hubspot_owner_id = owner;
  // "address" is PK's own Address field on deals.
  if (s.property) properties.address = `${s.property.address}, ${s.property.city}`;

  const deal = await hubspot<{ id: string }>("/crm/v3/objects/deals", token, {
    properties,
    associations: [link(contactId, DEAL_TO_CONTACT)],
  });
  return { dealId: deal.id, dealCreated: true };
}

/** Sends a lead to HubSpot and returns what it created or touched (null when HubSpot isn't set up). */
export async function sendToHubspot(s: Submission): Promise<HubspotLink | null> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) return null;

  const owner = await ownerId(token);

  // Create or update the contact by email in one call: the same email never makes a second contact.
  const upsert = await hubspot<{ results: { id: string; new?: boolean }[] }>("/crm/v3/objects/contacts/batch/upsert", token, {
    inputs: [{ idProperty: "email", id: s.email.toLowerCase(), properties: contactProperties(s, owner) }],
  });
  const contact = upsert.results[0];
  if (!contact?.id) throw new Error("HubSpot upsert returned no contact");
  const contactId = contact.id;
  const contactCreated = contact.new === true;

  // A failed deal shouldn't lose the note, so log it and carry on.
  const type = dealTypeFor(s);
  const deal = type
    ? await findOrCreateDeal(s, type, contactId, contactCreated, owner, token).catch((error) => {
        console.error("[hubspot] could not create the deal", error);
        return null;
      })
    : null;

  const body = noteHtml(s);
  const note = await hubspot<{ id: string }>("/crm/v3/objects/notes", token, {
    properties: { hs_timestamp: new Date().toISOString(), hs_note_body: body },
    associations: [link(contactId, NOTE_TO_CONTACT), ...(deal ? [link(deal.dealId, NOTE_TO_DEAL)] : [])],
  }).catch((error) => {
    console.error("[hubspot] could not add the note", error);
    return null;
  });

  return {
    contactId,
    contactCreated,
    dealId: deal?.dealId ?? null,
    dealCreated: deal?.dealCreated ?? false,
    noteId: note?.id ?? null,
  };
}

/**
 * Deletes what a lead added to HubSpot: its note, the deal and contact only if this lead created them and no
 * other lead still uses them. Deleted records go to HubSpot's recycle bin (restorable for 90 days).
 * Records already deleted in HubSpot are skipped.
 */
export async function deleteFromHubspot(
  lead: HubspotLink,
  stillUsed: { contact: boolean; deal: boolean },
): Promise<string[]> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) throw new Error("HUBSPOT_ACCESS_TOKEN isn't set, so nothing can be deleted from HubSpot.");
  const removed: string[] = [];
  const remove = async (type: "notes" | "deals" | "contacts", id: string, label: string) => {
    try {
      await hubspot(`/crm/v3/objects/${type}/${encodeURIComponent(id)}`, token, undefined, "DELETE");
      removed.push(label);
    } catch (error) {
      if (error instanceof HubspotError && error.status === 404) return; // already gone
      throw error;
    }
  };
  if (lead.noteId) await remove("notes", lead.noteId, "note");
  if (lead.dealId && lead.dealCreated && !stillUsed.deal) await remove("deals", lead.dealId, "deal");
  if (lead.contactCreated && !stillUsed.contact) await remove("contacts", lead.contactId, "contact");
  return removed;
}
