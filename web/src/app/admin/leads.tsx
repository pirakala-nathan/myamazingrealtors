"use client";

import { useState, useTransition } from "react";
import { removeLead } from "@/app/actions/admin";

export type LeadRow = {
  id: string;
  kind: "contact" | "home-evaluation" | "newsletter";
  received: string;
  name: string | null;
  email: string;
  phone: string | null;
  topic: string | null;
  property: string | null;
  details: string | null;
  message: string | null;
  marketingConsent: boolean;
  hubspot: { contactCreated: boolean; dealId: string | null; dealCreated: boolean } | null;
};

const kindLabel: Record<LeadRow["kind"], string> = {
  contact: "Contact form",
  "home-evaluation": "Home evaluation",
  newsletter: "Newsletter",
};

function hubspotStatus(h: LeadRow["hubspot"]) {
  if (!h) return "Not in HubSpot";
  const contact = h.contactCreated ? "new contact" : "existing contact";
  const deal = !h.dealId ? "no deal" : h.dealCreated ? "new deal" : "added to their open deal";
  return `In HubSpot: ${contact}, ${deal}`;
}

/** What "Remove" will delete in HubSpot, for the confirmation. Records that were already there are kept. */
function removeQuestion(lead: LeadRow) {
  const who = lead.name ?? lead.email;
  const h = lead.hubspot;
  if (!h) return `Remove the lead from ${who}?`;
  const parts = ["its note"];
  if (h.dealId && h.dealCreated) parts.push("the deal it created");
  if (h.contactCreated) parts.push("the contact it created");
  return (
    `Remove the lead from ${who}?\n\nThis also deletes ${parts.join(", ")} in HubSpot, unless another lead still uses them. ` +
    "A contact or deal that was already in HubSpot is kept. Deleted HubSpot records can be restored from HubSpot’s recycle bin for 90 days."
  );
}

function Lead({ lead }: { lead: LeadRow }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <li className="flex flex-col gap-3 border-b border-cloud-300 py-5 sm:flex-row sm:items-start sm:gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-bold">{lead.name ?? lead.email}</span>
          <span className="bg-aqua-100 px-2 py-0.5 text-xs font-bold text-aqua-700">{kindLabel[lead.kind]}</span>
          <span className="text-sm text-muted">{lead.received}</span>
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a href={`mailto:${lead.email}`} className="break-all font-semibold underline">
            {lead.email}
          </a>
          {lead.phone && (
            <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} className="font-semibold underline">
              {lead.phone}
            </a>
          )}
        </p>
        {(lead.topic || lead.property) && (
          <p className="text-sm">
            {lead.topic && <>Interested in: {lead.topic}</>}
            {lead.property && <>Property: {lead.property}</>}
            {lead.details && <span className="text-muted"> · {lead.details}</span>}
          </p>
        )}
        {lead.message && <p className="whitespace-pre-line break-words text-sm text-body">{lead.message}</p>}
        <p className="text-xs text-muted">
          {hubspotStatus(lead.hubspot)} · Marketing emails: {lead.marketingConsent ? "yes" : "no"}
        </p>
        {error && (
          <p role="alert" className="text-sm font-semibold text-red-800">
            {error}
          </p>
        )}
      </div>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!confirm(removeQuestion(lead))) return;
          setError("");
          start(async () => {
            const res = await removeLead(lead.kind, lead.id);
            if (res.error) setError(res.error);
          });
        }}
        className="self-start rounded-none border-[1.5px] border-red-800 px-4 py-2 text-sm font-bold text-red-800 disabled:opacity-60"
      >
        {pending ? "Removing…" : "Remove"}
      </button>
    </li>
  );
}

export function LeadsList({ leads }: { leads: LeadRow[] }) {
  if (leads.length === 0) return <p className="text-muted">No leads yet. Messages from the website’s forms show up here.</p>;
  return (
    <ul className="flex flex-col border-t border-cloud-300">
      {leads.map((lead) => (
        <Lead key={`${lead.kind}-${lead.id}`} lead={lead} />
      ))}
    </ul>
  );
}
