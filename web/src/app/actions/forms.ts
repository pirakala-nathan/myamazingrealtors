"use server";

import { z } from "zod";
import { sendToHubspot } from "@/lib/hubspot";
import { notifyPk } from "@/lib/notify";
import type { Submission } from "@/lib/submissions";
import { site } from "@/lib/site";
import {
  CONSENT_TEXT,
  areas,
  contactMethods,
  ownsProperty,
  questions,
  type Answer,
  type FormState,
  type Intent,
} from "@/lib/forms";

/** "12 Main St, Pickering, ON L1V 1A1" → "12 Main St": the city is its own field and HubSpot names deals by street. */
const streetOnly = (address: string) => address.split(",")[0]!.trim();

const optional = z
  .string()
  .trim()
  .max(200)
  .transform((v) => v || undefined);

const person = {
  name: z.string().trim().min(2, "Please enter your name.").max(120),
  email: z.email("Please enter a valid email address.").trim().max(200),
  phone: z
    .string()
    .trim()
    .max(30)
    .refine((v) => !v || v.replace(/\D/g, "").length >= 10, "Please enter a 10-digit phone number, or leave it blank.")
    .transform((v) => v || undefined),
};

const contactSchema = z.object({
  ...person,
  topic: optional,
  message: z.string().trim().min(5, "Please add a short message.").max(4000),
});

const evaluationSchema = z.object({
  ...person,
  intent: z.enum(["sell", "buy", "lease-out", "rent"], "Please choose what you’re looking to do."),
  address: optional,
  city: optional,
  area: optional,
  message: z.string().trim().max(4000).transform((v) => v || undefined),
});

/**
 * The fields the chosen path requires: an address and city to sell or lease out, an area to buy or rent.
 * Checked apart from the schema so they're flagged together with any other missing field.
 */
function pathErrors(values: Record<string, string>) {
  const errors: Record<string, string[]> = {};
  const intent = values.intent as Intent;
  if (!(intent in questions)) return errors;
  if (ownsProperty(intent)) {
    if ((values.address ?? "").trim().length < 5) errors.address = ["Please enter the property address."];
    if (!areas.includes(values.city ?? "")) errors.city = ["Please choose a city."];
  } else if (!areas.includes(values.area ?? "")) {
    errors.area = ["Please choose an area."];
  }
  return errors;
}

/** The answers to the chosen path's questions, keeping only values the form offers. */
function answersFor(intent: Intent, formData: FormData): Answer[] {
  const list: Answer[] = [];
  for (const q of [...questions[intent], { name: "contactMethod", label: "Best way to reach them", options: contactMethods }]) {
    const picked = formData.getAll(q.name).map(String).filter((v) => q.options.includes(v));
    if (picked.length) list.push({ label: q.label, value: [...new Set(picked)].join(", ") });
  }
  return list;
}

/** Reads text fields only, so values can be sent back to refill the form after an error. */
function textValues(formData: FormData) {
  const values: Record<string, string> = {};
  // Tick boxes send the same name once per box; keep them all ("|"-separated) so they stay ticked.
  for (const [k, v] of formData) {
    if (typeof v !== "string" || k.startsWith("$ACTION")) continue;
    values[k] = k in values ? `${values[k]}|${v}` : v;
  }
  return values;
}

async function store(submission: Submission, values: Record<string, string>): Promise<FormState> {
  // Loaded only when needed: the Firebase SDK is large and isn't required for validation errors.
  const { linkHubspot, saveSubmission, submissionsStorable } = await import("@/lib/submissions");
  let id: string;
  try {
    if (!submissionsStorable()) throw new Error("Firebase is not configured");
    id = await saveSubmission(submission);
  } catch (error) {
    console.error("[forms] could not save submission", error);
    return {
      status: "error",
      message: `Sorry, something went wrong sending your message. Please call or text ${site.agent.firstName} at ${site.agent.phone}.`,
      values,
    };
  }
  // Email and HubSpot are extras; the submission is already saved, so never fail the visitor on them.
  await Promise.all([
    notifyPk(submission).catch((error) => console.error("[forms] email notification failed", error)),
    sendToHubspot(submission)
      .then((link) => link && linkHubspot(submission.kind, id, link))
      .catch((error) => console.error("[forms] HubSpot sync failed", error)),
  ]);
  return { status: "success" };
}

function invalid(error: z.ZodError, values: Record<string, string>): FormState {
  return {
    status: "error",
    message: "Please check the highlighted fields.",
    fieldErrors: z.flattenError(error).fieldErrors as Record<string, string[]>,
    values,
  };
}

/** Bots fill the hidden "website" field; humans never see it. Pretend success so they move on. */
const isBot = (formData: FormData) => Boolean(formData.get("website"));

const consent = (formData: FormData) => ({ given: formData.get("marketingConsent") === "on", text: CONSENT_TEXT });

export async function submitContact(_prev: FormState, formData: FormData): Promise<FormState> {
  if (isBot(formData)) return { status: "success" };
  const values = textValues(formData);
  const parsed = contactSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error, values);

  const { name, email, phone, topic, message } = parsed.data;
  return store(
    { kind: "contact", name, email, phone, topic, message, marketingConsent: consent(formData), sourcePath: "/contact" },
    values,
  );
}

export async function submitHomeEvaluation(_prev: FormState, formData: FormData): Promise<FormState> {
  if (isBot(formData)) return { status: "success" };
  const values = textValues(formData);
  const parsed = evaluationSchema.safeParse(values);
  const missing = pathErrors(values);
  if (!parsed.success || Object.keys(missing).length) {
    const fieldErrors = { ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors), ...missing };
    return { status: "error", message: "Please check the highlighted fields.", fieldErrors, values };
  }

  const { name, email, phone, intent, address, city, area, message } = parsed.data;
  const owns = ownsProperty(intent);
  return store(
    {
      kind: "home-evaluation",
      name,
      email,
      phone,
      message,
      intent,
      property: owns ? { address: streetOnly(address!), city: city! } : undefined,
      area: owns ? undefined : area,
      answers: answersFor(intent, formData),
      marketingConsent: consent(formData),
      sourcePath: "/home-evaluation",
    },
    values,
  );
}
