# FORGE — Setup Guide (Phase 2: Authentication)

This guide walks through registering a GitHub OAuth App, wiring it into
Firebase Auth, and configuring the server-side environment so FORGE can
authenticate users and store their GitHub access token **server-side
only**.

> **Security principle:** The GitHub access token is never sent to the
> client bundle, never persisted in client state/localStorage, and
> never returned by any API response. It is written to a server-only
> Firestore subcollection (`/users/{uid}/private/github`) by the Admin
> SDK, which bypasses Firestore security rules. The rules hard-deny all
> client access to that subcollection.

---

## 1. Create a GitHub OAuth App

1. Go to **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**.
   - **Application name:** `FORGE` (or `FORGE (dev)` for local).
   - **Homepage URL:** `http://localhost:3000` (dev) / your prod URL.
   - **Authorization callback URL:** `http://localhost:3000/login`
     (Firebase Auth also needs this in the provider config — see step 3).
2. After creating, click **Generate a new client secret**. Copy both the
   **Client ID** and **Client Secret** — you'll paste them into Firebase.
3. (Optional but recommended) For local testing you can also create a
   **GitHub App** for finer-grained permissions; a classic OAuth App is
   sufficient for Phase 2.

---

## 2. Create / select a Firebase project

1. Go to the [Firebase Console](https://console.firebase.google.com) and
   create a project (the scaffold defaults to project id `forge-dev`).
2. Enable **Authentication** → **Sign-in method** → **GitHub**:
   - Toggle **Enable**.
   - Paste the **Client ID** and **Client Secret** from step 1.
   - Copy the **authorization callback URL** Firebase shows you and add
     it to your GitHub OAuth App's callback URLs (step 1).
3. Enable **Firestore Database** (start in production mode; the rules in
   this repo enforce per-user access).
4. (For local dev) Enable the **Authentication** and **Firestore**
   emulators — already configured in `firebase.json` on ports 9099 and 8080. Start them with `npm run emulators`.

---

## 3. Client environment variables (`.env.local`)

These are safe to expose to the browser (they identify the Firebase
project, not a secret). They are already present from Phase 1:

```bash
NEXT_PUBLIC_FIREBASE_API_KEY="..."
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN="forge-dev.firebaseapp.com"
NEXT_PUBLIC_FIREBASE_PROJECT_ID="forge-dev"
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET="forge-dev.appspot.com"
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID="..."
NEXT_PUBLIC_FIREBASE_APP_ID="..."
```

---

## 4. Server-only environment variables

These are **never** prefixed with `NEXT_PUBLIC_` and are never bundled to
the client. Provide the Firebase service account so the Admin SDK can
verify ID tokens, mint session cookies, and write the GitHub token to
the private Firestore subcollection.

```bash
# A JSON string of the service account key (recommended for serverless).
# Download from Firebase Console → Project settings → Service accounts →
# Generate new private key, then paste the full JSON on one line:
FIREBASE_SERVICE_ACCOUNT='{ "type": "service_account", ... }'

# OR, alternatively, point to the key file path:
# GOOGLE_APPLICATION_CREDENTIALS="/path/to/service-account.json"
```

> When running against the **local emulators**, set these so the Admin
> SDK talks to the emulator instead of production:
>
> ```bash
> FIREBASE_AUTH_EMULATOR_HOST="localhost:9099"
> FIRESTORE_EMULATOR_HOST="localhost:8080"
> ```

---

## 5. How the auth flow works

1. The client calls `signInWithGitHub()` (in `src/lib/auth-context.tsx`),
   which opens the GitHub OAuth popup via Firebase Auth.
2. On success the client has a Firebase **ID token** and the GitHub
   **access token** (from the popup credential).
3. The client POSTs both to `POST /api/auth/login`:
   - The server **verifies the ID token** with the Admin SDK.
   - It **mints a session cookie** and sets it as an `httpOnly` cookie
     (`forge-session`, 14-day expiry).
   - It **stores the GitHub access token** in
     `/users/{uid}/private/github` via the Admin SDK (server-only).
   - It **creates/updates** the public profile doc at `/users/{uid}`.
   - The JSON response contains **only** `{ ok: true }` — never the token.
4. Logout (`POST /api/auth/logout`) clears the cookie; the client also
   signs out of Firebase Auth.

---

## 6. Route protection

- `src/middleware.ts` redirects unauthenticated requests to
  `/dashboard/*` and `/projects/*` to `/login?redirect=...`.
- Middleware does a lightweight cookie-presence check (the Admin SDK
  cannot run in the Edge runtime). Full cryptographic verification of
  the session cookie happens server-side via `verifySession()` in
  `src/lib/session.ts`, which route handlers and server components use.

---

## 7. Local development with the emulators

To run the whole app locally against the Firebase emulators:

1. Start the emulators: `npm run emulators` (Auth on 9099, Firestore on
   8080).
2. Set the client emulator flag in `.env.local` (already set for this
   dev environment):

   ```bash
   # Point the CLIENT SDKs at the local emulators.
   # Must be removed/"false" for production deployments.
   NEXT_PUBLIC_USE_FIREBASE_EMULATORS="true"
   ```

3. With the flag on, the login page additionally shows a clearly
   labeled **dev sign-in** panel (email/password against the Auth
   emulator). Create a test user once via the emulator UI
   (`http://127.0.0.1:4000/auth`) or the Auth emulator REST API, then
   sign in with it locally. This panel is compiled out and never
   rendered in production builds.

### Firestore security-rules test

`scripts/test-firestore-rules.mjs` verifies per-user isolation against
the running emulators (owner CRUD allowed; cross-user read/update/
delete denied; forged ownership denied; anonymous denied):

```bash
npx firebase emulators:start --only auth,firestore --project forge-dev
node scripts/test-firestore-rules.mjs   # expects: 13 passed, 0 failed
```

### Popup blockers / embedded webviews

If the GitHub popup cannot open (`auth/popup-blocked`), the app
automatically falls back to `signInWithRedirect` and completes the
server-side session exchange after the redirect returns.

---

## 8. Model Router — provider keys (Phase 5)

`callModel()` is the single internal Cloud Function every later phase
uses to reach an LLM. The cascade is **GLM-5.2 → NVIDIA NIM →
OpenRouter free tier** (master spec §3); whichever provider actually
serves each call is logged and returned in the response metadata.

Provider keys are **server-side only** and live in `functions/.env`
(gitignored — copy from `functions/.env.example`):

```bash
GLM_API_KEY=...            # https://open.bigmodel.cn
NVIDIA_NIM_API_KEY=...     # https://build.nvidia.com
OPENROUTER_API_KEY=...     # https://openrouter.ai
# Optional per-provider model overrides:
# GLM_MODEL=glm-5.2
# NVIDIA_NIM_MODEL=meta/llama-3.3-70b-instruct
# OPENROUTER_MODEL=meta-llama/llama-3.3-70b-instruct:free
```

For production deploys, use `firebase functions:secrets:set` instead
of `.env` files (never commit keys).

### Testing the router locally

1. `npm run emulators` (includes Functions on port 5001).
2. `npm run dev`, then open **http://localhost:3000/dev/model-router**
   (internal, dev-only — it 404s in production builds).
3. Run a prompt; the page shows which provider served the call, the
   attempt trail, latency, and the raw completion.

Unit tests for the cascade (mocked providers, no network):

```bash
npm run functions:test   # 12 tests
```

With no keys configured the router still runs — every provider
reports "not configured" and you can watch the cascade in the
function logs; with deliberately invalid keys you can watch real
auth failures trigger fallback.

### Lead Agent planning (Phase 6) without keys

`PLAN_TEST_MODE` in `functions/.env` exercises the planning pipeline
locally with NO model call (the plan UI labels it honestly):

```bash
PLAN_TEST_MODE=valid             # canned valid plan, first try
PLAN_TEST_MODE=retry-then-valid  # malformed first, valid on retry
PLAN_TEST_MODE=always-malformed  # both attempts fail (error path)
PLAN_TEST_MODE=                  # empty = REAL model via the router
```

### Real sub-agent execution without keys (Phase 7)

`AGENT_TEST_MODE` in `functions/.env.local` swaps ONLY the agent's
brain for a scripted sequence — the sandbox machinery (temp dir,
file writes, process spawns, timeouts, teardown) stays 100% real:

```bash
AGENT_TEST_MODE=scripted          # write 2 real files + run node, done
AGENT_TEST_MODE=slow              # runs a real 30s process (cancel testing)
AGENT_TEST_MODE=broken            # syntax-error file, disallowed command, garbage model output → clear error
AGENT_TEST_MODE=                  # empty = REAL model brain via the router
```

Cancel a running task from the Live Build Room: the runner kills the
command's process tree within ~500ms, tears the sandbox down, and the
agent doc ends as `cancelled`. Orphaned processes/dirs are checked in
the test suite.

### Publishing & deploying (Phases 9–10)

- **GitHub publishing** uses the OAuth token stored server-side at
  first GitHub sign-in (`/users/{uid}/private/github`). The dev
  emulator sign-in does NOT store a token — publish with a real
  GitHub login. Publishing requires the QA-gated `ready` status and
  an explicit UI confirmation; commits mirror each agent's steps onto
  the `forge/auto-build` branch + PR.
- **Deployment providers** read server-side env from
  `functions/.env(.local)`: `VERCEL_TOKEN`, `RENDER_API_KEY`, or
  `FIREBASE_DEPLOY_TOKEN`. Missing credentials produce clear,
  actionable errors (verified against the live provider APIs).

### Tiers, credits & gallery (Phase 11)

- **Tiers route differently** — `fast` → GLM→NIM, `max` → the full
  cascade, `extra-effort` → GLM→OpenRouter→NIM with a 1.5× token
  budget (visible in the function logs' `tier route selected` lines).
- **Credits**: every user starts with 1000. Model calls charge by
  provider × tier, each agent start costs 5, publishing 10, deploying 20. The header meter subscribes to `users/{uid}` + the
  `creditEvents` ledger and ticks live. Running out surfaces a clear
  `resource-exhausted` error.
- **Checkpoints/rollback, forking, and the public gallery** live in
  the build room's "Project controls" panel; `/gallery` lists opted-in
  builds and forks them into your workspace.

---

## 9. Verifying the token is absent from the client

After signing in, open DevTools → Network and inspect the `/api/auth/login`
response. The body is `{ "ok": true }`. Then check Application → Cookies:
only `forge-session` (httpOnly) is present — no GitHub token cookie. The
Firestore rules deny client reads of `/users/{uid}/private/*`, so the
token cannot be fetched from the client either.
