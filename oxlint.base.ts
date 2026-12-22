/**
 * @file Oxlint rules every repo shares, on top of the correctness and suspicious categories;
 *   edit it in the template repo, whose sync script copies it to the others
 */

import { defineConfig, type OxlintConfig } from "oxlint";

/** Rules that need type information; they run on application source only. */
const TYPED_RULES: OxlintConfig["rules"] = {
  "typescript/consistent-type-exports": "error",
  "typescript/dot-notation": "error",
  // Arrow shorthands like `() => setOpen(false)` are idiomatic.
  "typescript/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
  "typescript/no-deprecated": "error",
  "typescript/no-misused-promises": "error",
  "typescript/no-mixed-enums": "error",
  "typescript/no-unsafe-argument": "error",
  "typescript/no-unsafe-assignment": "error",
  "typescript/no-unsafe-call": "error",
  "typescript/no-unsafe-member-access": "error",
  "typescript/no-unsafe-return": "error",
  "typescript/only-throw-error": "error",
  "typescript/prefer-find": "error",
  "typescript/prefer-includes": "error",
  "typescript/prefer-nullish-coalescing": ["error", { ignorePrimitives: { string: true } }],
  "typescript/prefer-optional-chain": "error",
  "typescript/prefer-promise-reject-errors": "error",
  "typescript/prefer-readonly": "error",
  "typescript/prefer-reduce-type-parameter": "error",
  "typescript/prefer-regexp-exec": "error",
  "typescript/prefer-string-starts-ends-with": "error",
  "typescript/related-getter-setter-pairs": "error",
  "typescript/require-await": "error",
  "typescript/restrict-plus-operands": "error",
  "typescript/return-await": "error",
  "typescript/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: true }],
  "typescript/use-unknown-in-catch-callback-variable": "error",
};

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc", "import", "vitest"],
  rules: {
    // Side-effect imports load CSS and test setup.
    "import/no-unassigned-import": "off",
    // Constructors with side effects (`new Worker`, observers) are intended.
    "no-new": "off",
    // Express 5 forwards a rejected handler promise to the error handler itself.
    "oxc/no-async-endpoint-handlers": "off",
    // Functions mix value and bare returns on purpose; the declared return type is checked.
    "typescript/consistent-return": "off",
    // Closures kept beside their only caller read better than hoisted helpers.
    "unicorn/consistent-function-scoping": "off",
    // `new Array(n)` builds fixed-length arrays for `.fill()` and `Array.from`.
    "unicorn/no-new-array": "off",
    // `vi.fn()` takes its type from where it's used.
    "vitest/require-mock-type-parameters": "off",
    curly: ["error", "multi-line"],
    eqeqeq: ["error", "always", { null: "ignore" }],
    "import/no-cycle": "error",
    "import/no-duplicates": "error",
    "no-array-constructor": "error",
    "no-case-declarations": "error",
    "no-empty": "error",
    "no-fallthrough": "error",
    "no-prototype-builtins": "error",
    "no-regex-spaces": "error",
    "no-useless-assignment": "error",
    "no-var": "error",
    "prefer-const": "error",
    "prefer-rest-params": "error",
    "prefer-spread": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/consistent-type-imports": "error",
    "typescript/no-empty-object-type": "error",
    "typescript/no-explicit-any": "error",
    "typescript/no-namespace": "error",
    "typescript/no-require-imports": "error",
    "typescript/no-unsafe-function-type": "error",
    "unicorn/prefer-node-protocol": "error",
  },
  overrides: [
    {
      files: ["{apps,packages}/*/src/**/*.{ts,tsx}", "src/**/*.{ts,tsx}"],
      rules: TYPED_RULES,
    },
    {
      files: ["**/*.test.{ts,tsx}"],
      env: { vitest: true },
      rules: { "vitest/no-identical-title": "error" },
    },
    {
      // Tests build partial fixtures and read responses they just asserted on.
      files: ["**/*.test.{ts,tsx}", "**/src/test/**", "**/e2e/**"],
      rules: { "typescript/no-unsafe-type-assertion": "off" },
    },
  ],
});
