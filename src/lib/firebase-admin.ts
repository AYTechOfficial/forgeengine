/**
 * FORGE — Firebase Admin SDK (server-only).
 *
 * Phase 2: Used by route handlers to verify ID tokens, mint session
 * cookies, and write the GitHub OAuth access token to a server-only
 * Firestore collection. This module MUST never be imported from a
 * client component ("use client") — it relies on a service account
 * and is only safe to run on the server.
 *
 * SECURITY: The GitHub access token is stored ONLY here (server-side
 * Firestore). Firestore rules deny all client access to the token
 * collection, and no server route ever returns the token in a
 * response body.
 *
 * Initialization is LAZY: the Admin app is created on first use
 * (inside a request handler), never at module-import / build time.
 * This keeps `next build` from trying to validate credentials during
 * static page-data collection.
 */
import "server-only";
import { cert, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

let adminApp: App | null = null;

/**
 * Lazily initialize the Admin app. In local development we fall back to
 * the Firebase emulator via FIREBASE_AUTH_EMULATOR_HOST /
 * FIRESTORE_EMULATOR_HOST env vars. In production a service account
 * JSON is provided through FIREBASE_SERVICE_ACCOUNT (a JSON string) or
 * GOOGLE_APPLICATION_CREDENTIALS (file path → Application Default
 * Credentials).
 */
function getAdminApp(): App {
  if (adminApp) return adminApp;

  const options: {
    credential?: ReturnType<typeof cert>;
    projectId?: string;
    storageBucket?: string;
  } = {
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  };

  // Only attach a credential when a real (non-empty) JSON string is
  // present. Against the local emulators no credential is needed; in
  // production the SDK falls back to Application Default Credentials
  // when the key is absent. Crucially, the `credential` key must NOT
  // be present with an undefined value — the Admin SDK rejects that.
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (serviceAccountJson && serviceAccountJson.trim().length > 0) {
    try {
      options.credential = cert(JSON.parse(serviceAccountJson));
    } catch {
      throw new Error(
        "FIREBASE_SERVICE_ACCOUNT is set but is not valid JSON. Paste the " +
          "full service-account key as a single-line JSON string, or leave " +
          "it empty for emulators / Application Default Credentials.",
      );
    }
  }

  adminApp = initializeApp(options, "forge-admin");
  return adminApp;
}

/** Lazily-resolved Admin Auth. */
export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

/** Lazily-resolved Admin Firestore. */
export function getAdminDb(): Firestore {
  return getFirestore(getAdminApp());
}

/** Session cookie lifetime (14 days), matching Firebase's max. */
export const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 14;

/** Firestore path for the server-only GitHub token storage. */
export const TOKEN_DOC_PATH = (uid: string) => `users/${uid}/private/github`;
