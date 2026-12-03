import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { emailAllowed, googleSignInEnabled, startSession } from "@/lib/admin-auth";
import { siteUrl } from "@/lib/google-business";
import { SIGN_IN_COOKIE, SIGN_IN_COOKIE_PATH, type SignInState, signInCallbackUrl, verifiedEmail } from "@/lib/google-sign-in";

const to = (request: NextRequest, path: string) => NextResponse.redirect(siteUrl(path, request.nextUrl.origin));
const fail = (request: NextRequest, error: string) => to(request, `/admin/login?error=${error}`);

function sameString(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Google sends PK back here: check the account is on ADMIN_EMAILS, then start the admin session. */
export async function GET(request: NextRequest) {
  if (!googleSignInEnabled()) return fail(request, "google-off");

  const jar = await cookies();
  const raw = jar.get(SIGN_IN_COOKIE)?.value;
  jar.delete({ name: SIGN_IN_COOKIE, path: SIGN_IN_COOKIE_PATH });
  let saved: SignInState | null = null;
  try {
    saved = raw ? (JSON.parse(raw) as SignInState) : null;
  } catch {}

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return fail(request, "google-cancelled");
  const code = params.get("code");
  if (!saved?.state || !code || !sameString(params.get("state") ?? "", saved.state)) return fail(request, "google-expired");

  try {
    const email = await verifiedEmail(code, saved.verifier, saved.nonce, signInCallbackUrl(request.nextUrl.origin));
    if (!email || !emailAllowed(email)) {
      console.warn("[admin] Google sign-in refused for an account not on ADMIN_EMAILS");
      return fail(request, "google-not-allowed");
    }
    await startSession(email);
    return to(request, "/admin");
  } catch (error) {
    console.error("[admin] Google sign-in failed", error);
    return fail(request, "google-failed");
  }
}
