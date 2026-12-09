import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import boundaries from "eslint-plugin-boundaries";
import prettier from "eslint-config-prettier/flat";

/**
 * Architecture boundaries (requirements §11.2, §28). Each folder of src/ is an
 * element type. Imports between them are denied unless a policy below allows it.
 */
const elements = [
  { type: "app", pattern: "src/app" },
  // Each folder in src/modules is one module. exclusive: its files are only "module",
  // not also "registry" (the parent folder below).
  { type: "module", pattern: "src/modules/*", capture: ["module"], exclusive: true },
  // Files directly in src/modules, i.e. registry.ts. (Full-path matching only
  // matches folders, so a single file is described through its folder.)
  { type: "registry", pattern: "src/modules" },
  { type: "components", pattern: "src/components" },
  { type: "hooks", pattern: "src/hooks" },
  { type: "services", pattern: "src/services" },
  { type: "lib", pattern: "src/lib" },
  { type: "config", pattern: "src/config" },
  { type: "types", pattern: "src/types" },
  // Patterns match the full path from the project root, not just its end.
].map((element) => ({ ...element, partialMatch: false }));

// Single files Next.js requires directly in src/. File descriptors match full
// file paths, so they cover what folder-based elements cannot.
const files = [
  { category: "next-entry", pattern: "src/{instrumentation,instrumentation-client,proxy}.ts" },
];

const to = (...types) => types.map((type) => ({ to: { element: { type } } }));
// Another module may only be reached through its public entries: index.ts
// (client-safe) and server.ts (server-only services).
const moduleApi = {
  to: { element: { type: "module", fileInternalPath: "{index,server}.{ts,tsx}" } },
};
const base = to("lib", "config", "types");
const registry = {
  to: { element: { type: "registry", fileInternalPath: "{registry,role-templates}.ts" } },
};

const boundaryRules = {
  files: ["src/**/*.{ts,tsx}"],
  plugins: { boundaries },
  settings: {
    "boundaries/include": ["src/**/*"],
    "boundaries/elements": elements,
    "boundaries/files": files,
    "import/resolver": {
      typescript: { alwaysTryTypes: true, project: "./tsconfig.json" },
    },
  },
  rules: {
    "boundaries/dependencies": [
      "error",
      {
        default: "disallow",
        message:
          "{{#if from.element.types.[0]}}{{ from.element.types.[0] }}{{else}}{{ from.file.categories.[0] }}{{/if}} must not import {{ to.element.types.[0] }}{{#if to.element.captured.module}} ({{ to.element.captured.module }}){{/if}}. Modules are used through their index.ts; business logic stays in src/modules (see README → Project structure).",
        policies: [
          // instrumentation, instrumentation-client, proxy: set up the runtime, call modules.
          { from: { file: { categories: "next-entry" } }, allow: [moduleApi, ...base] },
          // Routes stay thin: they call modules; infrastructure adapters are reached through modules.
          {
            from: { element: { type: "app" } },
            allow: [...to("app", "components", "hooks"), registry, moduleApi, ...base],
          },
          {
            from: { element: { type: "components" } },
            allow: [...to("components", "hooks"), registry, moduleApi, ...base],
          },
          { from: { element: { type: "hooks" } }, allow: [...to("hooks"), moduleApi, ...base] },
          // Business logic: anything inside its own folder, other modules via index.ts, never UI.
          {
            from: { element: { type: "module" } },
            allow: [
              {
                to: {
                  element: {
                    type: "module",
                    captured: { module: "{{ from.element.captured.module }}" },
                  },
                },
              },
              moduleApi,
              registry,
              ...to("services"),
              ...base,
            ],
          },
          // registry.test.ts sits next to registry.ts.
          { from: { element: { type: "registry" } }, allow: [registry, ...to("types")] },
          { from: { element: { type: "services" } }, allow: [...to("services"), ...base] },
          { from: { element: { type: "lib" } }, allow: base },
          { from: { element: { type: "config" } }, allow: to("config", "types") },
          { from: { element: { type: "types" } }, allow: to("types") },
        ],
      },
    ],
    // Every file in src/ must belong to one of the element types above.
    "boundaries/no-unknown-files": "error",
    "boundaries/no-unknown-dependencies": "error",
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  boundaryRules,
  // Read env through the validated modules, never process.env directly.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/env/**"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message: "Use publicEnv from '@/lib/env/public' or serverEnv from '@/lib/env/server'.",
        },
      ],
    },
  },
  // The service-role client bypasses RLS: pages, routes, components and hooks never
  // import it; modules and services do, with explicit tenant filters
  // (docs/security-checklist.md, Service-role key). `server-only` also stops a
  // client import at build time.
  {
    files: ["src/{app,components,hooks}/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/supabase/admin", "**/lib/supabase/admin"],
              message:
                "The service-role client bypasses RLS. Call a module service (src/modules) instead.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  // Last: turns off ESLint rules that conflict with Prettier (formatting is Prettier's job).
  prettier,
]);

export default eslintConfig;
