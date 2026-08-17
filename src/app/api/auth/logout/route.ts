/**
 * FORGE — Auth logout route (server).
 *
 * Phase 2: Clears the httpOnly session cookie. The client-side
 * Firebase Auth state is signed out separately by the caller.
 */
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set("forge-session", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
