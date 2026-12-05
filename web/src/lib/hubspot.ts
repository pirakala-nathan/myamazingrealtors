import "server-only";
import { submissionSummary } from "@/lib/notify";
import type { Submission } from "@/lib/submissions";

/**
 * Sends each website lead to PK's HubSpot CRM: creates the contact, or updates it if the email is already
 * there, and attaches the enquiry as a note on the contact's timeline.
 *
 * Setup: in HubSpot, Settings → Integrations → Private Apps (or Development → Legacy apps → Private) →
 * create an app with the scopes crm.objects.contacts.read and crm.objects.contacts.write, and put its
 * access token in HUBSPOT_ACCESS_TOKEN. Skipped (returns false) until it's set.
 */
const API = "https://api.hubapi.com";

const kindLabel: Record<Submission["kind"], string> = {
  contact: "Contact form",
  "home-evaluation": "Free home evaluation request",
  newsletter: "Newsletter sign-up",
};

async function hubspot<T>(path: string, token: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HubSpot ${path} responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

function contactProperties(s: Submission) {
  const [firstname, ...rest] = (s.name ?? "").trim().split(/\s+/);
  const properties: Record<string, string> = { email: s.email };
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

export async function sendToHubspot(s: Submission) {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) return false;

  // Create or update the contact by email in one call.
  const upsert = await hubspot<{ results: { id: string }[] }>("/crm/v3/objects/contacts/batch/upsert", token, {
    inputs: [{ idProperty: "email", id: s.email.toLowerCase(), properties: contactProperties(s) }],
  });
  const contactId = upsert.results[0]?.id;
  if (!contactId) throw new Error("HubSpot upsert returned no contact");

  const note = `<p><strong>${kindLabel[s.kind]} from the website</strong></p><p>${escapeHtml(submissionSummary(s)).replace(/\n/g, "<br>")}</p>`;
  await hubspot("/crm/v3/objects/notes", token, {
    properties: { hs_timestamp: new Date().toISOString(), hs_note_body: note },
    // 202 = note → contact (HubSpot-defined association).
    associations: [{ to: { id: contactId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 202 }] }],
  });
  return true;
}
