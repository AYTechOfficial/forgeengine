/**
 * FORGE — Session verification helper (server-only).
 *
 * Phase 2: Reads the forge-session cookie from the incoming request,
 * verifies it with the Admin SDK, and returns the decoded user (or
 * null). Used by middleware and server components to gate protected
 * routes.
 */
import "server-only";
import { getAdminAuth } from "@/lib/firebase-admin";
import type { DecodedIdToken } from "firebase-admin/auth";

export interface ForgeSession {
  uid: string;
  email: string | null;
  decoded: DecodedIdToken;
}

/**
 * Verify the session cookie attached to a request. Returns null when
 * there is no cookie or the cookie is invalid/expired.
 */
export async function verifySession(
  cookieHeader: string | null,
): Promise<ForgeSession | null> {
  if (!cookieHeader) return null;

  // Parse the forge-session value out of the Cookie header.
  const cookies = Object.fromEntries(
    cookieHeader
      .split(";")
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => {
        const idx = c.indexOf("=");
        return idx === -1 ? [c, ""] : [c.slice(0, idx), c.slice(idx + 1)];
      }),
  );

  const sessionCookie = cookies["forge-session"];
  if (!sessionCookie) return null;

  try {
    const decoded = await getAdminAuth().verifySessionCookie(
      sessionCookie,
      true, // checkRevoked
    );
    return {
      uid: decoded.uid,
      email: decoded.email ?? null,
      decoded,
    };
  } catch {
    return null;
  }
}
