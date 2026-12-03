import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { googleSignInEnabled } from "@/lib/admin-auth";
import { siteUrl } from "@/lib/google-business";
import { SIGN_IN_COOKIE, SIGN_IN_COOKIE_PATH, newSignInState, signInCallbackUrl, signInUrl } from "@/lib/google-sign-in";

/** "Sign in with Google": sends PK to Google's account chooser. */
export async function GET(request: NextRequest) {
  if (!googleSignInEnabled()) return NextResponse.redirect(siteUrl("/admin/login?error=google-off", request.nextUrl.origin));

  const signIn = newSignInState();
  (await cookies()).set(SIGN_IN_COOKIE, JSON.stringify(signIn), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: SIGN_IN_COOKIE_PATH,
    maxAge: 600,
  });
  return NextResponse.redirect(signInUrl(signIn, signInCallbackUrl(request.nextUrl.origin)));
}
