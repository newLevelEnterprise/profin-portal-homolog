import js from "@eslint/js";
import globals from "globals";

/**
 * Two very different worlds live in this repo, so they get two configs.
 *
 * The root .js files are classic <script> tags sharing one global scope
 *. They reference each other's functions across files with no
 * import, so no-undef would fire on every legitimate cross-file call — the
 * check that actually protects that arrangement is scripts/check-collisions.mjs.
 *
 * Everything under src/, scripts/ and tests/ is a real ES module and is held
 * to the stricter rules.
 */
export default [
  {
    ignores: [
      "node_modules/**",
      "vendor/**",
      "coverage/**",
      "_site/**",
      "test-results/**",
      "playwright-report/**",
      "supabase/functions/**",
    ],
  },

  // ── Legacy browser globals (repo root) ──────────────────────────────────
  {
    files: ["*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: { ...globals.browser, supabase: "readonly" },
    },
    rules: {
      ...js.configs.recommended.rules,
      // Cross-file globals are the architecture here, not a mistake.
      "no-undef": "off",
      // vars:"local" checks only variables inside a scope. Top-level names are
      // the cross-file API here — a function declared in platform.js and called
      // from settings.js looks unused to a per-file linter. Genuinely orphaned
      // globals are found by the repo-wide audit, not by ESLint.
      "no-unused-vars": [
        "error",
        { vars: "local", args: "none", caughtErrors: "none" },
      ],
      "no-empty": ["error", { allowEmptyCatch: true }],
      eqeqeq: ["error", "smart"],
      "no-var": "error",
      "prefer-const": "error",
    },
  },

  // ── Modern modules ──────────────────────────────────────────────────────
  {
    files: ["src/**/*.js", "scripts/**/*.mjs", "tests/**/*.js", "*.config.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      eqeqeq: ["error", "smart"],
      "no-var": "error",
      "prefer-const": "error",
    },
  },

  // ── src/ is the tested, typed half of the codebase ──────────────────────
  // It holds pure domain logic with no I/O, so a console call there is
  // leftover debugging. The CLI scripts under scripts/ print on purpose.
  {
    files: ["src/**/*.js"],
    rules: { "no-console": ["error", { allow: ["warn", "error"] }] },
  },

  // ── Tests ───────────────────────────────────────────────────────────────
  {
    files: ["tests/**/*.js", "e2e/**/*.js"],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: { "no-console": "off" },
  },
];
