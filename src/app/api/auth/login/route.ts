/**
 * FORGE — Auth login route (server).
 *
 * Phase 2: Receives the Firebase ID token obtained client-side after a
 * successful GitHub OAuth popup. It:
 *   1. Verifies the ID token server-side.
 *   2. Mints a session cookie and sets it as an httpOnly cookie.
 *   3. Extracts the GitHub OAuth access token from the user's provider
 *      data and stores it in a server-only Firestore subcollection
 *      (never returned to the client).
 *   4. Creates/updates the public user profile doc.
 *
 * SECURITY: The GitHub access token is NEVER included in the JSON
 * response. The client only receives a success flag.
 */
import { NextResponse } from "next/server";
import {
  getAdminAuth,
  getAdminDb,
  SESSION_COOKIE_MAX_AGE,
  TOKEN_DOC_PATH,
} from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface LoginRequestBody {
  idToken: string;
  githubAccessToken?: string;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as LoginRequestBody;
    const idToken = body?.idToken;

    if (!idToken || typeof idToken !== "string") {
      return NextResponse.json({ error: "Missing idToken." }, { status: 400 });
    }

    const adminAuth = getAdminAuth();
    const adminDb = getAdminDb();

    // 1. Verify the ID token server-side.
    const decoded = await adminAuth.verifyIdToken(idToken);
    const uid = decoded.uid;

    // 2. Mint a session cookie.
    const sessionCookie = await adminAuth.createSessionCookie(idToken, {
      expiresIn: SESSION_COOKIE_MAX_AGE * 1000, // ms
    });

    // 3. Look up the full user record to read GitHub provider data.
    const userRecord = await adminAuth.getUser(uid);
    const githubProvider = userRecord.providerData.find(
      (p) => p.providerId === "github.com",
    );
    // GitHub username is not on the typed UserInfo; read it from the
    // decoded token's sign-in provider attributes when present.
    const githubUsername =
      (decoded.firebase?.sign_in_attributes?.["screen_name"] as
        string | undefined) ??
      githubProvider?.displayName ??
      null;

    // 4. Store the GitHub access token server-side ONLY.
    //    The token arrives from the client popup credential, but we
    //    immediately move it to a server-only Firestore doc and never
    //    echo it back. (See SECURITY note above.)
    const githubAccessToken = body.githubAccessToken;
    if (githubAccessToken && typeof githubAccessToken === "string") {
      await adminDb.doc(TOKEN_DOC_PATH(uid)).set(
        {
          accessToken: githubAccessToken,
          updatedAt: Date.now(),
          // Metadata only — no secrets beyond the token itself.
          provider: "github.com",
        },
        { merge: true },
      );
    }

    // 5. Create / update the public user profile doc.
    const profileRef = adminDb.doc(`users/${uid}`);
    await profileRef.set(
      {
        uid,
        email: userRecord.email ?? null,
        displayName:
          userRecord.displayName ?? githubProvider?.displayName ?? null,
        photoURL: userRecord.photoURL ?? githubProvider?.photoURL ?? null,
        githubUsername,
        updatedAt: Date.now(),
      },
      { merge: true },
    );

    // 6. Set the httpOnly session cookie.
    const response = NextResponse.json({ ok: true });
    response.cookies.set("forge-session", sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_COOKIE_MAX_AGE,
    });

    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Login failed.";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
