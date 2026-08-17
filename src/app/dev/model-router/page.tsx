/**
 * FORGE — Internal model-router test page (Phase 5). NOT USER FACING.
 *
 * Server gate: renders the test bench only in development. In
 * production builds this route is a 404 — the internal tooling never
 * ships.
 */
import { notFound } from "next/navigation";
import { ModelRouterTestClient } from "./model-router-test-client";

export default function ModelRouterTestPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <ModelRouterTestClient />;
}
