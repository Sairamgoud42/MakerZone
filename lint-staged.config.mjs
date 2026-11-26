// Runs on staged files before each commit (.husky/pre-commit).
// Type checking needs the whole project, so it runs in CI, not here.
import { defineConfig } from "lint-staged/config";

export default defineConfig({
  "*.{ts,tsx,js,mjs,cjs}": ["eslint --fix --max-warnings=0", "prettier --write"],
  "*.{json,jsonc,md,css,yml,yaml}": "prettier --write",
});
