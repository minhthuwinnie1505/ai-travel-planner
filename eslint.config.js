import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["node_modules", "dist", "coverage", "travel-eval", "runs"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // The browser script: plain JavaScript, only browser globals it really uses.
    files: ["public/**/*.js"],
    languageOptions: {
      globals: {
        document: "readonly",
        fetch: "readonly",
        location: "readonly",
        history: "readonly",
        crypto: "readonly",
        structuredClone: "readonly",
        URLSearchParams: "readonly",
      },
    },
  },
  {
    // One-off operational scripts (run by hand, not imported by the app or the test suite): plain
    // JavaScript against Node.
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        fetch: "readonly",
      },
    },
  },
);
