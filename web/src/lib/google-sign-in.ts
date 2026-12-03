import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { siteUrl } from "@/lib/google-business";

/**
 * "Sign in with Google" for the admin (OpenID Connect, authorization-code flow with PKCE).
 * Uses the same OAuth client as the Business Profile connection; its redirect URIs must include
 * https://www.myamazingrealtors.com/admin/auth/google/callback (and http://localhost:3000/... for local dev).
 */
export const SIGN_IN_COOKIE = "mar_signin";
export const SIGN_IN_COOKIE_PATH = "/admin/auth/google";

export type SignInState = { state: string; nonce: string; verifier: string };

export function newSignInState(): SignInState {
  const r = () => randomBytes(32).toString("base64url");
  return { state: r(), nonce: r(), verifier: r() };
}

export const signInCallbackUrl = (requestOrigin: string) =>
  siteUrl(`${SIGN_IN_COOKIE_PATH}/callback`, requestOrigin).toString();

export function signInUrl({ state, nonce, verifier }: SignInState, redirectUri: string) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    state,
    nonce,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/**
 * Swaps the code for an ID token and returns the verified email address. The token comes straight from
 * Google's token endpoint over TLS, so (per OpenID Connect Core 3.1.3.7) its claims can be trusted without
 * checking the signature; the audience, issuer, expiry and nonce are still checked.
 */
export async function verifiedEmail(code: string, verifier: string, nonce: string, redirectUri: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
      client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json()) as { id_token?: string; error?: string };
  if (!res.ok || !json.id_token) throw new Error(`Google sign-in token request failed: ${json.error ?? res.status}`);

  const claims = JSON.parse(Buffer.from(json.id_token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
    iss?: string;
    aud?: string;
    exp?: number;
    nonce?: string;
    email?: string;
    email_verified?: boolean;
  };
  const issuerOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!issuerOk || claims.aud !== process.env.GOOGLE_OAUTH_CLIENT_ID) throw new Error("Google sign-in: wrong issuer or audience");
  if (!claims.exp || claims.exp < Date.now() / 1000) throw new Error("Google sign-in: token expired");
  if (claims.nonce !== nonce) throw new Error("Google sign-in: nonce mismatch");
  if (!claims.email || claims.email_verified !== true) return null;
  return claims.email.toLowerCase();
}
