"use server";

import { headers } from "next/headers";
import type { AddressParts, AddressSuggestion } from "@/lib/address-lookup";

/**
 * Address suggestions for visitors (the free home evaluation form). These are public, so each server
 * instance limits how often one visitor, and everyone together, can ask Google. Typing an address takes
 * a handful of requests, so the limits only stop scripts. For a hard ceiling on cost, also set a daily
 * quota on the Places API in Google Cloud.
 */
const PER_VISITOR = { max: 40, windowMs: 10 * 60_000 };
const OVERALL = { max: 1500, windowMs: 60 * 60_000 };

const hits = new Map<string, number[]>();

function allow(key: string, { max, windowMs }: { max: number; windowMs: number }) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  return true;
}

async function withinLimits() {
  const h = await headers();
  const ip = h.get("x-nf-client-connection-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return allow(`ip:${ip}`, PER_VISITOR) && allow("all", OVERALL);
}

export async function suggestAddressesPublic(input: string, sessionToken: string): Promise<AddressSuggestion[]> {
  const text = String(input ?? "");
  if (text.trim().length < 3 || text.length > 120 || !(await withinLimits())) return [];
  const { suggestAddresses } = await import("@/lib/address-lookup");
  try {
    return await suggestAddresses(text, String(sessionToken).slice(0, 80));
  } catch (error) {
    console.error("[address] suggestions failed", error);
    return [];
  }
}

export async function addressDetailsPublic(placeId: string, sessionToken: string): Promise<AddressParts | null> {
  if (!(await withinLimits())) return null;
  const { addressDetails } = await import("@/lib/address-lookup");
  try {
    return await addressDetails(String(placeId), String(sessionToken).slice(0, 80));
  } catch (error) {
    console.error("[address] details failed", error);
    return null;
  }
}
