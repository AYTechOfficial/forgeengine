/**
 * FORGE — Edge proxy for route protection (Next.js 16 `proxy.ts`).
 *
 * Phase 2: Guards protected routes by verifying the forge-session
 * cookie. Unauthenticated users are redirected to the login page.
 *
 * NOTE: The Admin SDK cannot run in the Edge runtime, so we do a
 * lightweight cookie-presence check here. Full cryptographic
 * verification happens server-side in route handlers / server
 * components via `verifySession()`. This is the standard Next.js +
 * Firebase session-cookie pattern: the proxy blocks obvious
 * unauthenticated traffic; server code enforces the real check.
 */
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_PREFIXES = ["/dashboard", "/projects"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (!isProtected) {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get("forge-session")?.value;

  if (!sessionCookie) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/projects/:path*"],
};
