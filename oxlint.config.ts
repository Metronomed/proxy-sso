/**
 * @file Oxlint config: the shared base, plus promise rules for this package
 */

import { defineConfig } from "oxlint";

import base from "./oxlint.base.ts";

export default defineConfig({
  extends: [base],
  plugins: ["promise"],
  // Oxlint doesn't inherit categories or options through `extends`.
  categories: { correctness: "error", suspicious: "error" },
  options: { typeAware: true },
  env: { builtin: true },
  ignorePatterns: ["**/dist/", "**/node_modules/", "**/coverage/", ".claude/"],
  rules: {
    // Tests type module mocks with `typeof import(...)`.
    "typescript/consistent-type-imports": ["error", { disallowTypeAnnotations: false }],
  },
  overrides: [{ files: ["scripts/**/*.js"], env: { node: true } }],
});
