/**
 * FORGE — Phase 3 Firestore security-rules integration test.
 *
 * Run against the local Firebase emulators (auth + firestore):
 *   npx firebase emulators:start --only auth,firestore --project forge-dev
 *   node scripts/test-firestore-rules.mjs
 *
 * Creates two throwaway users via the Auth emulator REST API, then uses
 * the Firestore emulator REST API with each user's ID token to prove:
 *   - a user can create / read / rename / delete their OWN project
 *   - a user CANNOT read / update / delete another user's project
 *   - a user CANNOT create a project owned by someone else
 *   - unauthenticated access is denied
 *
 * Exit code 0 = all assertions passed.
 */

const PROJECT_ID = process.env.FORGE_PROJECT_ID || "forge-dev";
const AUTH_HOST = "http://127.0.0.1:9099";
const FIRESTORE_HOST = "http://127.0.0.1:8080";
const API_KEY = "emulator-test-key"; // any value works on the emulator

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name} ${detail}`);
  }
}

async function signUp(email, password) {
  const res = await fetch(
    `${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  if (!res.ok) {
    throw new Error(`signUp failed for ${email}: ${await res.text()}`);
  }
  const data = await res.json();
  return { uid: data.localId, idToken: data.idToken };
}

/** Firestore REST: create a project doc with an explicit id. */
async function fsCreate(token, docId, ownerUid, name = "Test project") {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(
    `${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/projects?documentId=${docId}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        fields: {
          ownerUid: { stringValue: ownerUid },
          name: { stringValue: name },
          prompt: { stringValue: "" },
          tier: { stringValue: "fast" },
          status: { stringValue: "draft" },
          createdAt: { integerValue: String(Date.now()) },
          updatedAt: { integerValue: String(Date.now()) },
        },
      }),
    },
  );
  return { status: res.status, ok: res.ok, body: await res.text() };
}

/** Firestore REST: get a project doc. */
async function fsGet(token, docId) {
  const res = await fetch(
    `${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/projects/${docId}`,
    token ? { headers: { Authorization: `Bearer ${token}` } } : {},
  );
  return { status: res.status, ok: res.ok, body: await res.text() };
}

/** Firestore REST: update (rename) a project doc. */
async function fsUpdate(token, docId, newName) {
  const res = await fetch(
    `${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/projects/${docId}?updateMask.fieldPaths=name&updateMask.fieldPaths=updatedAt`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          name: { stringValue: newName },
          updatedAt: { integerValue: String(Date.now()) },
        },
      }),
    },
  );
  return { status: res.status, ok: res.ok, body: await res.text() };
}

/** Firestore REST: delete a project doc. */
async function fsDelete(token, docId) {
  const res = await fetch(
    `${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/projects/${docId}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  return { status: res.status, ok: res.ok, body: await res.text() };
}

async function main() {
  console.log("Phase 3 Firestore rules isolation test");
  console.log("======================================");

  // Two distinct users + unique doc ids per run (emulator data persists
  // between runs until the emulator is shut down).
  const suffix = Date.now();
  const aliceDoc = `proj-alice-${suffix}`;
  const bobDoc = `proj-bob-${suffix}`;
  const alice = await signUp(`alice-${suffix}@test.local`, "password123");
  const bob = await signUp(`bob-${suffix}@test.local`, "password123");
  console.log(`alice uid: ${alice.uid}`);
  console.log(`bob uid:   ${bob.uid}\n`);

  console.log("[1] Owner can manage their own project");
  {
    const created = await fsCreate(alice.idToken, aliceDoc, alice.uid);
    check(
      "alice creates own project",
      created.ok,
      `-> ${created.status} ${created.body.slice(0, 200)}`,
    );

    const got = await fsGet(alice.idToken, aliceDoc);
    check("alice reads own project", got.ok, `-> ${got.status}`);

    const renamed = await fsUpdate(alice.idToken, aliceDoc, "Renamed by owner");
    check("alice renames own project", renamed.ok, `-> ${renamed.status}`);

    const deleted = await fsDelete(alice.idToken, aliceDoc);
    check(
      "alice deletes own project",
      deleted.ok || deleted.status === 404,
      `-> ${deleted.status}`,
    );

    // Recreate for cross-user tests below.
    const recreated = await fsCreate(alice.idToken, aliceDoc, alice.uid);
    check(
      "alice re-creates own project",
      recreated.ok,
      `-> ${recreated.status}`,
    );
  }

  console.log("\n[2] Another user is locked out of someone else's project");
  {
    const got = await fsGet(bob.idToken, aliceDoc);
    check(
      "bob CANNOT read alice's project",
      got.status === 403,
      `-> ${got.status}`,
    );

    const renamed = await fsUpdate(bob.idToken, aliceDoc, "Hacked");
    check(
      "bob CANNOT rename alice's project",
      renamed.status === 403,
      `-> ${renamed.status}`,
    );

    const deleted = await fsDelete(bob.idToken, aliceDoc);
    check(
      "bob CANNOT delete alice's project",
      deleted.status === 403,
      `-> ${deleted.status}`,
    );

    const forged = await fsCreate(
      bob.idToken,
      `proj-forged-${suffix}`,
      alice.uid,
    );
    check(
      "bob CANNOT create a project owned by alice",
      forged.status === 403,
      `-> ${forged.status}`,
    );
  }

  console.log("\n[3] Bob can manage his own project");
  {
    const created = await fsCreate(bob.idToken, bobDoc, bob.uid);
    check("bob creates own project", created.ok, `-> ${created.status}`);

    const got = await fsGet(bob.idToken, bobDoc);
    check("bob reads own project", got.ok, `-> ${got.status}`);
  }

  console.log("\n[4] Unauthenticated access is denied");
  {
    const got = await fsGet(null, aliceDoc);
    check(
      "anonymous CANNOT read a project",
      got.status === 403,
      `-> ${got.status}`,
    );

    const created = await fsCreate(null, `proj-anon-${suffix}`, alice.uid);
    check(
      "anonymous CANNOT create a project",
      created.status === 403,
      `-> ${created.status}`,
    );
  }

  console.log("\n======================================");
  console.log(`Result: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(
    "Test harness error (are the emulators running?):",
    err.message,
  );
  process.exit(2);
});
