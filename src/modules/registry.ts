/**
 * Module registry: the single code-side definition of every product module
 * (requirements §4 catalogue, §12.2 dependency matrix, §17).
 *
 * Code defines WHAT exists (keys, dependencies, permissions, features, usage
 * metrics, navigation). The database defines WHO has it: plans, prices and
 * limits are DB-only and edited in Super Admin. A seed/sync script (Phase 2)
 * upserts `modules`, `module_dependencies`, `permissions` and `usage_metrics`
 * from this file. `module_dependencies` holds these values as the seeded
 * defaults.
 *
 * Registry keys are product modules, not code folders: `core`, for example,
 * is implemented by `src/modules/core` and `src/modules/customers`.
 *
 * Pure data (no server or client imports) so navigation can read it anywhere.
 * The registry is validated when this file loads, so an invalid entry fails
 * `next build` and the tests.
 */

export const MODULE_KEYS = [
  "platform",
  "business_admin",
  "core",
  "notifications",
  "appointments",
  "crm",
  "reporting",
  "salon",
  "clinic",
  "clinic_records",
  "inventory",
  "ecommerce",
  "integrations",
  "support",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

/** platform = run by us, always present · core = always on for every tenant · sellable / addon = needs an entitlement. */
export type ModuleKind = "platform" | "core" | "sellable" | "addon";

export type Release = "MVP" | "CR" | "ADV" | "ENT";

export const PERMISSION_ACTIONS = [
  "view",
  "create",
  "update",
  "delete",
  "export",
  "approve",
  "manage",
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/** `{module}.{resource}.{action}`, e.g. `appointments.appointment.create` (§15.1). */
export type PermissionKey<K extends ModuleKey = ModuleKey> = `${K}.${string}.${PermissionAction}`;

/** `{module}.{feature}`, e.g. `appointments.recurring`. */
export type FeatureKey<K extends ModuleKey = ModuleKey> = `${K}.${string}`;

export interface NavItem<K extends ModuleKey = ModuleKey> {
  label: string;
  href: string;
  /** Item is shown only when the user holds this permission. */
  permission: PermissionKey<K>;
}

/**
 * A usage metric counted by the UsageService (§8.B).
 * gauge: current count (users, storage) · period: per calendar month (key ends in _per_month).
 */
export interface UsageMetric {
  key: string;
  name: string;
  type: "gauge" | "period";
  unit: "count" | "bytes" | "inr";
}

export interface ModuleDefinition<K extends ModuleKey = ModuleKey> {
  key: K;
  name: string;
  kind: ModuleKind;
  release: Release;
  /** Hard dependencies: must be active before this module can be activated. */
  requires: readonly ModuleKey[];
  /** Optional integrations: extra features when both modules are active. */
  optional: readonly ModuleKey[];
  permissions: readonly PermissionKey<K>[];
  features: readonly FeatureKey<K>[];
  /** Metrics this module counts; synced to platform.usage_metrics. Limits are DB-only (plan_limits). */
  usageMetrics: readonly UsageMetric[];
  nav: readonly NavItem<K>[];
  /** Sidebar section title when it differs from `name` (e.g. "Settings"). */
  navTitle?: string;
}

type Registry = { [K in ModuleKey]: ModuleDefinition<K> };

/** Letters used in the §15.2 role-permission matrix. */
export const ACTION_LETTERS = {
  V: "view",
  C: "create",
  U: "update",
  D: "delete",
  E: "export",
  A: "approve",
  M: "manage",
} as const satisfies Record<string, PermissionAction>;

export type ActionLetters = string;

/** Expands matrix letters ("VCUD") into actions, in canonical order. Throws on unknown letters. */
export function actionsFromLetters(letters: ActionLetters): PermissionAction[] {
  const actions = new Set<PermissionAction>();
  for (const letter of letters) {
    const action = ACTION_LETTERS[letter as keyof typeof ACTION_LETTERS];
    if (!action) throw new Error(`Unknown permission letter "${letter}" in "${letters}"`);
    actions.add(action);
  }
  return PERMISSION_ACTIONS.filter((a) => actions.has(a));
}

/**
 * The permission catalogue of one module, written like the §15.2 matrix:
 * `{ customer: "VCUDEM" }` → core.customer.view, core.customer.create, …
 */
function permissionsOf<K extends ModuleKey>(
  key: K,
  resources: Record<string, ActionLetters>,
): PermissionKey<K>[] {
  return Object.entries(resources).flatMap(([resource, letters]) =>
    actionsFromLetters(letters).map((action) => `${key}.${resource}.${action}` as PermissionKey<K>),
  );
}

/** Fills the parts each module adds when it is built (permissions, features, metrics, nav). */
function mod<K extends ModuleKey>(
  key: K,
  def: Omit<ModuleDefinition<K>, "key" | "permissions" | "features" | "usageMetrics" | "nav"> &
    Partial<Pick<ModuleDefinition<K>, "permissions" | "features" | "usageMetrics" | "nav">>,
): ModuleDefinition<K> {
  return { key, permissions: [], features: [], usageMetrics: [], nav: [], ...def };
}

const gauge = (key: string, name: string, unit: UsageMetric["unit"] = "count"): UsageMetric => ({
  key,
  name,
  type: "gauge",
  unit,
});
const perMonth = (key: string, name: string, unit: UsageMetric["unit"] = "count"): UsageMetric => ({
  key,
  name,
  type: "period",
  unit,
});

// Dependencies follow the §12.2 matrix (R → requires, O → optional).
// Permissions follow the §15.2 matrix: each resource lists every action any role
// can hold on it. Which role gets which is in role-templates.ts. The endpoint
// table in §19 writes `business.*` / `billing.*`; the keys here use the module
// key (`business_admin.*`), as §15.1 and the registry validation require.
const registry: Registry = {
  platform: mod("platform", {
    name: "SaaS Super Admin",
    kind: "platform",
    release: "MVP",
    requires: [],
    optional: [],
  }),
  business_admin: mod("business_admin", {
    name: "Business Administration",
    navTitle: "Settings",
    kind: "core",
    release: "MVP",
    requires: ["platform"],
    optional: [],
    permissions: permissionsOf("business_admin", {
      settings: "VUM", // business profile & settings
      subscription: "VUM", // platform subscription & billing (FR-BA-10)
      branch: "VCUDM",
      user: "VCUDM", // users & invitations
      role: "VCUDM", // roles & permissions
      module: "VM", // module configuration
      audit_log: "V",
    }),
    usageMetrics: [
      gauge("users", "Users"),
      gauge("branches", "Branches"),
      gauge("active_modules", "Active modules"),
      // Custom domains not removed, pending ones too (Task 12.4).
      gauge("custom_domains", "Custom domains"),
    ],
    nav: [
      {
        label: "Business settings",
        href: "/settings/business",
        permission: "business_admin.settings.view",
      },
      { label: "Branding", href: "/settings/branding", permission: "business_admin.settings.view" },
      { label: "Domains", href: "/settings/domains", permission: "business_admin.settings.view" },
      { label: "Tax", href: "/settings/tax", permission: "business_admin.settings.view" },
      {
        label: "Online payments",
        href: "/settings/payments",
        permission: "business_admin.settings.view",
      },
      {
        label: "Numbering",
        href: "/settings/numbering",
        permission: "business_admin.settings.view",
      },
      { label: "Branches", href: "/settings/branches", permission: "business_admin.branch.view" },
      { label: "Users", href: "/settings/users", permission: "business_admin.user.view" },
      { label: "Roles", href: "/settings/roles", permission: "business_admin.role.view" },
      { label: "Modules", href: "/settings/modules", permission: "business_admin.module.view" },
      {
        label: "Subscription",
        href: "/settings/subscription",
        permission: "business_admin.subscription.view",
      },
      // Owners only (the page says so to the rest); Task 12.6.
      { label: "Your data", href: "/settings/data", permission: "business_admin.settings.view" },
    ],
  }),
  core: mod("core", {
    name: "Shared Business Core",
    kind: "core",
    release: "MVP",
    requires: ["platform", "notifications"],
    optional: [],
    permissions: permissionsOf("core", {
      customer: "VCUDEM",
      service: "VCUDM", // services catalogue
      staff: "VCUDM", // staff profiles & schedules
      staff_leave: "VCUDA",
      invoice: "VCUEA",
      payment: "VCUE",
      refund: "VCA", // refunds / credit notes
      discount: "A", // discounts above the approval limit
      product: "VCUDEM", // products catalogue lives in Core (§12.2 note)
      order: "VCUDE", // sales / online orders live in Core (§12.2 note)
      import_export: "VCE", // import / export jobs
    }),
    usageMetrics: [
      gauge("customers", "Customers"),
      gauge("products", "Products"),
      gauge("storage_bytes", "File storage", "bytes"),
      perMonth("orders_per_month", "Orders per month"),
      perMonth("transactions_per_month", "Transactions per month"),
      perMonth("transaction_value_per_month", "Transaction value per month", "inr"),
    ],
    navTitle: "Business",
    nav: [
      { label: "New bill", href: "/invoices/new", permission: "core.invoice.create" },
      { label: "Invoices", href: "/invoices", permission: "core.invoice.view" },
      { label: "Payments", href: "/payments", permission: "core.payment.view" },
      { label: "Customers", href: "/customers", permission: "core.customer.view" },
      { label: "Services", href: "/services", permission: "core.service.view" },
      { label: "Products", href: "/products", permission: "core.product.view" },
      { label: "Staff", href: "/staff", permission: "core.staff.view" },
      { label: "Import & export", href: "/import-export", permission: "core.import_export.view" },
    ],
  }),
  notifications: mod("notifications", {
    name: "Notifications",
    kind: "platform",
    release: "MVP",
    requires: ["platform"],
    optional: [],
    permissions: permissionsOf("notifications", {
      template: "VUM", // notification templates & preferences
    }),
    usageMetrics: [
      perMonth("sms_per_month", "SMS messages per month"),
      perMonth("whatsapp_per_month", "WhatsApp messages per month"),
    ],
    nav: [
      {
        label: "Channels and preferences",
        href: "/settings/notifications",
        permission: "notifications.template.view",
      },
    ],
  }),
  appointments: mod("appointments", {
    name: "Appointment Management",
    kind: "sellable",
    release: "MVP",
    requires: ["platform", "core", "notifications"],
    optional: ["crm", "reporting"],
    permissions: permissionsOf("appointments", {
      appointment: "VCUDE",
      booking_policy: "VM", // booking rules (policies), holidays, rooms & equipment
    }),
    usageMetrics: [perMonth("appointments_per_month", "Appointments per month")],
    navTitle: "Appointments",
    nav: [
      { label: "Calendar", href: "/calendar", permission: "appointments.appointment.view" },
      { label: "Find a time", href: "/availability", permission: "appointments.appointment.view" },
      {
        label: "Booking rules",
        href: "/booking-policies",
        permission: "appointments.booking_policy.view",
      },
      { label: "Holidays", href: "/holidays", permission: "appointments.booking_policy.view" },
      {
        label: "Rooms & equipment",
        href: "/resources",
        permission: "appointments.booking_policy.view",
      },
    ],
  }),
  crm: mod("crm", {
    name: "Customer Management / CRM",
    kind: "sellable",
    release: "MVP",
    requires: ["platform", "core", "notifications"],
    optional: ["appointments", "reporting", "inventory", "ecommerce"],
    permissions: permissionsOf("crm", {
      note: "VCUD", // CRM notes / tags / groups / follow-ups
    }),
    navTitle: "CRM",
    nav: [{ label: "Follow-ups", href: "/follow-ups", permission: "crm.note.view" }],
  }),
  reporting: mod("reporting", {
    name: "Reports & Analytics",
    kind: "sellable",
    release: "MVP",
    requires: ["platform", "core"],
    optional: ["appointments", "crm", "inventory", "ecommerce"],
    permissions: permissionsOf("reporting", {
      report: "VE",
    }),
    navTitle: "Reports",
    nav: [{ label: "Reports", href: "/reports", permission: "reporting.report.view" }],
  }),
  salon: mod("salon", {
    name: "Salon Management",
    kind: "sellable",
    release: "CR",
    requires: ["platform", "core", "appointments", "notifications"],
    optional: ["crm", "reporting", "inventory"],
    // Packages and memberships use the services catalogue's permissions.
    permissions: permissionsOf("salon", {
      commission: "VEM", // what staff earned (pay data), and the rules
    }),
    navTitle: "Salon",
    nav: [{ label: "Commissions", href: "/commissions", permission: "salon.commission.view" }],
  }),
  clinic: mod("clinic", {
    name: "Clinic Management",
    kind: "sellable",
    release: "CR",
    requires: ["platform", "core", "appointments", "notifications"],
    optional: ["crm", "reporting", "inventory"],
    // Consultation types use the services catalogue's permissions.
    permissions: permissionsOf("clinic", {
      patient: "VCUD", // registration details only: nothing medical
    }),
    navTitle: "Clinic",
    nav: [{ label: "Patients", href: "/patients", permission: "clinic.patient.view" }],
  }),
  clinic_records: mod("clinic_records", {
    name: "Clinical Records",
    kind: "sellable",
    release: "ENT",
    requires: ["platform", "core", "appointments", "clinic"],
    optional: [],
  }),
  inventory: mod("inventory", {
    name: "Inventory Management",
    kind: "sellable",
    release: "ADV",
    requires: ["platform", "core", "notifications"],
    optional: ["crm", "reporting", "ecommerce"],
    permissions: permissionsOf("inventory", {
      warehouse: "VCUD", // warehouses, branch-wise (FR-INV-02)
      stock: "VCE", // stock / inventory transactions
      stock_adjustment: "VCA",
      purchase_order: "VCUDEA", // purchase orders / suppliers
    }),
    navTitle: "Inventory",
    nav: [
      { label: "Stock", href: "/stock", permission: "inventory.stock.view" },
      { label: "Warehouses", href: "/warehouses", permission: "inventory.warehouse.view" },
      { label: "Suppliers", href: "/suppliers", permission: "inventory.purchase_order.view" },
      {
        label: "Purchase orders",
        href: "/purchase-orders",
        permission: "inventory.purchase_order.view",
      },
      { label: "Goods received", href: "/goods-receipts", permission: "inventory.stock.view" },
    ],
  }),
  ecommerce: mod("ecommerce", {
    name: "E-commerce + Online Store",
    kind: "sellable",
    release: "ADV",
    requires: ["platform", "core", "inventory", "notifications"],
    optional: ["crm", "reporting"],
  }),
  integrations: mod("integrations", {
    name: "Integrations & API",
    kind: "addon",
    release: "ADV",
    requires: ["platform", "core"],
    optional: ["appointments", "crm", "reporting", "inventory", "ecommerce"],
    permissions: permissionsOf("integrations", {
      api_key: "VCUDM", // integrations & API keys
    }),
    usageMetrics: [perMonth("api_calls_per_month", "API calls per month")],
  }),
  support: mod("support", {
    name: "Support & Help Centre",
    navTitle: "Help",
    kind: "platform",
    release: "CR",
    requires: ["platform"],
    optional: [],
    permissions: permissionsOf("support", {
      ticket: "VCU",
    }),
    // Asking MakerZone for help (Task 12.1) and the help centre (Task 12.3).
    nav: [
      { label: "Support", href: "/support", permission: "support.ticket.view" },
      { label: "Help centre", href: "/help", permission: "support.ticket.view" },
    ],
  }),
};

// ── Validation ─────────────────────────────────────────────────────────────

const SEGMENT = "[a-z][a-z0-9_]*";
const ACTIONS = PERMISSION_ACTIONS.join("|");

/** Returns every problem in the registry (empty = valid). Exported for tests. */
export function findRegistryProblems(
  modules: Readonly<Record<string, ModuleDefinition>>,
): string[] {
  const problems: string[] = [];
  const keys = new Set(Object.keys(modules));
  const allPermissions = new Map<string, string>();
  const allMetrics = new Map<string, string>();

  for (const [key, m] of Object.entries(modules)) {
    if (m.key !== key) problems.push(`${key}: key field is "${m.key}"`);

    for (const field of ["requires", "optional"] as const) {
      const seen = new Set<string>();
      for (const dep of m[field]) {
        if (!keys.has(dep)) problems.push(`${key}.${field}: unknown module "${dep}"`);
        if (dep === key) problems.push(`${key}.${field}: depends on itself`);
        if (seen.has(dep)) problems.push(`${key}.${field}: "${dep}" listed twice`);
        seen.add(dep);
      }
    }
    for (const dep of m.optional) {
      if (m.requires.includes(dep)) {
        problems.push(`${key}: "${dep}" is both required and optional`);
      }
    }

    const permissionFormat = new RegExp(`^${key}\\.${SEGMENT}\\.(${ACTIONS})$`);
    for (const p of m.permissions) {
      if (!permissionFormat.test(p)) {
        problems.push(`${key}: permission "${p}" must be ${key}.<resource>.<action>`);
      }
      const owner = allPermissions.get(p);
      if (owner) problems.push(`${key}: permission "${p}" already defined by ${owner}`);
      allPermissions.set(p, key);
    }

    const featureFormat = new RegExp(`^${key}\\.${SEGMENT}$`);
    for (const f of m.features) {
      if (!featureFormat.test(f)) problems.push(`${key}: feature "${f}" must be ${key}.<feature>`);
    }

    for (const metric of m.usageMetrics) {
      if (!new RegExp(`^${SEGMENT}$`).test(metric.key)) {
        problems.push(`${key}: usage metric "${metric.key}" must be snake_case`);
      }
      if ((metric.type === "period") !== metric.key.endsWith("_per_month")) {
        problems.push(
          `${key}: usage metric "${metric.key}" must end in _per_month exactly when its type is period`,
        );
      }
      if (!metric.name.trim()) problems.push(`${key}: usage metric "${metric.key}" needs a name`);
      const owner = allMetrics.get(metric.key);
      if (owner) problems.push(`${key}: usage metric "${metric.key}" already defined by ${owner}`);
      allMetrics.set(metric.key, key);
    }

    for (const item of m.nav) {
      if (!(m.permissions as readonly string[]).includes(item.permission)) {
        problems.push(
          `${key}: nav "${item.label}" uses undeclared permission "${item.permission}"`,
        );
      }
      if (!item.href.startsWith("/")) {
        problems.push(`${key}: nav "${item.label}" href must start with "/"`);
      }
    }
  }

  // Hard dependencies must form a DAG (§25.5). Optional ones may be mutual.
  const state = new Map<string, "visiting" | "done">();
  const visit = (key: string, path: string[]) => {
    if (state.get(key) === "done" || !keys.has(key)) return;
    if (state.get(key) === "visiting") {
      problems.push(`dependency cycle: ${[...path.slice(path.indexOf(key)), key].join(" → ")}`);
      return;
    }
    state.set(key, "visiting");
    for (const dep of modules[key].requires) visit(dep, [...path, key]);
    state.set(key, "done");
  };
  for (const key of keys) visit(key, []);

  return problems;
}

const problems = findRegistryProblems(registry);
if (problems.length > 0) {
  throw new Error(`Invalid module registry:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
}

export const moduleRegistry: Readonly<Registry> = registry;

// ── Queries ────────────────────────────────────────────────────────────────

export function isModuleKey(value: string): value is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(value);
}

export function getModule<K extends ModuleKey>(key: K): ModuleDefinition<K> {
  return moduleRegistry[key];
}

/** Every module `key` needs, directly or transitively, in activation order (dependencies first). */
export function requiredModules(key: ModuleKey): ModuleKey[] {
  const order: ModuleKey[] = [];
  const visit = (k: ModuleKey) => {
    for (const dep of moduleRegistry[k].requires) {
      if (!order.includes(dep)) {
        visit(dep);
        order.push(dep);
      }
    }
  };
  visit(key);
  return order;
}

/** Modules that hard-depend on `key`, directly or transitively: disabling `key` is blocked while any is active. */
export function dependantModules(key: ModuleKey): ModuleKey[] {
  return MODULE_KEYS.filter((k) => k !== key && requiredModules(k).includes(key));
}
