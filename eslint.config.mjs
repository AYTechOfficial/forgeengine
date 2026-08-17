import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettierPlugin from "eslint-plugin-prettier/recommended";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Prettier integration — turns Prettier issues into ESLint issues and
  // disables conflicting formatting rules from eslint-config-next.
  prettierPlugin,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // FORGE-specific ignores:
    ".firebase/**",
    "*.log",
    // Cloud Functions package (Phase 5): its compiled output and deps
    // are not part of the Next.js lint surface. functions/src IS
    // linted; lib/ is generated.
    "functions/lib/**",
    "functions/node_modules/**",
  ]),
]);

export default eslintConfig;
