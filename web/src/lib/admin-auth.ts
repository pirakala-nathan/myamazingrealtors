import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

/**
 * PK-only admin sign-in, with no user accounts stored anywhere:
 * - "Sign in with Google": any Google account listed in ADMIN_EMAILS (uses GOOGLE_OAUTH_CLIENT_ID/SECRET).
 * - A password (ADMIN_PASSWORD), as a backup while switching over. Deleting ADMIN_PASSWORD turns it off
 *   and signs out anyone who signed in with it.
 * Either way PK gets a signed, http-only session cookie (ADMIN_SESSION_SECRET) saying who signed in, which
 * is re-checked on every request, so removing an email from ADMIN_EMAILS signs that person out too.
 */
const COOKIE = "mar_admin";
const MAX_AGE = 60 * 60 * 24 * 7; // 7 days
const PASSWORD_USER = "password";

function secret() {
  const s = process.env.ADMIN_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("ADMIN_SESSION_SECRET must be set (at least 32 characters). See .env.example.");
  return s;
}

const sign = (value: string) => createHmac("sha256", secret()).update(value).digest("base64url");

function equal(a: string, b: string) {
  // Hash first so the comparison is constant-time regardless of length.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

const sessionSecretSet = () => (process.env.ADMIN_SESSION_SECRET?.length ?? 0) >= 32;

/** Google accounts allowed into the admin (ADMIN_EMAILS, comma-separated), lowercased. */
export function adminEmails() {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export const passwordSignInEnabled = () => Boolean(process.env.ADMIN_PASSWORD) && sessionSecretSet();

export const googleSignInEnabled = () =>
  Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET) &&
  adminEmails().length > 0 &&
  sessionSecretSet();

export const adminConfigured = () => passwordSignInEnabled() || googleSignInEnabled();

export const emailAllowed = (email: string) => adminEmails().includes(email.trim().toLowerCase());

export function passwordMatches(input: string) {
  const expected = process.env.ADMIN_PASSWORD;
  return Boolean(expected) && equal(input, expected!);
}

/** Starts a session for a Google account (its email) or, with no argument, for the password. */
export async function startSession(email?: string) {
  const user = Buffer.from(email ? email.toLowerCase() : PASSWORD_USER).toString("base64url");
  const expires = String(Math.floor(Date.now() / 1000) + MAX_AGE);
  const payload = `${expires}.${user}`;
  (await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

export async function isAdmin() {
  if (!adminConfigured()) return false;
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value) return false;
  const [expires, user, signature] = value.split(".");
  if (!expires || !user || !signature || !equal(signature, sign(`${expires}.${user}`))) return false;
  const who = Buffer.from(user, "base64url").toString("utf8");
  const stillAllowed = who === PASSWORD_USER ? passwordSignInEnabled() : googleSignInEnabled() && emailAllowed(who);
  if (!stillAllowed) return false;
  // Checking the expiry reads the clock, so it must run at request time, never during prerendering
  // (with partial prefetching, cookies can be read in a prefetch prerender, where Date.now() is not allowed).
  await connection();
  return Number(expires) > Date.now() / 1000;
}

/** Use at the top of every admin page and admin Server Function. */
export async function requireAdmin() {
  if (!(await isAdmin())) redirect("/admin/login");
}
