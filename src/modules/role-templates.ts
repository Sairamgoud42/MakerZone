/**
 * System role templates: the default tenant roles of the §15.2 matrix.
 *
 * Copied into each tenant at provisioning (roles.is_system = true; Owner is
 * locked). Tenants can clone them into custom roles (CR). The catalogue sync
 * migration (scripts/generate-platform-catalog.mts) writes them to
 * platform.role_templates / platform.role_template_permissions.
 *
 * Matrix notation: V view · C create · U update · D delete · E export ·
 * A approve · M manage. "(B)" (assigned branches only) needs no marker: branch
 * scope lives on the membership (tenant_users.all_branches / tenant_user_branches).
 * "(own)" is written ":own" and stored as scope = 'own'; services enforce it.
 *
 * Imports use the .ts extension so the generator script can run this file
 * directly with Node.js.
 */
import {
  actionsFromLetters,
  moduleRegistry,
  type ModuleKey,
  type PermissionKey,
} from "./registry.ts";

export type PermissionScope = "all" | "own";

export interface RoleTemplateGrant {
  permission: PermissionKey;
  scope: PermissionScope;
}

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  /** Locked roles cannot be edited by the tenant (Owner). */
  isLocked: boolean;
  grants: readonly RoleTemplateGrant[];
}

/** `"module.resource"` → matrix letters, optionally suffixed with `:own`. */
type MatrixRow = Record<`${ModuleKey}.${string}`, string>;

function template(
  key: string,
  name: string,
  description: string,
  rows: MatrixRow,
  isLocked = false,
): RoleTemplate {
  const grants = Object.entries(rows).flatMap(([prefix, cell]) => {
    const [letters, scopeText] = cell.split(":");
    const scope: PermissionScope = scopeText === "own" ? "own" : "all";
    if (scopeText !== undefined && scopeText !== "own") {
      throw new Error(`Role template ${key}: unknown scope "${scopeText}" for ${prefix}`);
    }
    return actionsFromLetters(letters).map((action) => ({
      permission: `${prefix}.${action}` as PermissionKey,
      scope,
    }));
  });
  return { key, name, description, isLocked, grants };
}

// Rows in the order of the §15.2 matrix.
export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  template(
    "owner",
    "Owner",
    "Full control of the business, including billing and ownership transfer.",
    {
      "business_admin.settings": "VUM",
      "business_admin.subscription": "VUM",
      "business_admin.branch": "VCUDM",
      "business_admin.user": "VCUDM",
      "business_admin.role": "VCUDM",
      "business_admin.module": "VM",
      "core.customer": "VCUDEM",
      "core.service": "VCUDM",
      "core.staff": "VCUDM",
      "core.staff_leave": "VCUDA",
      "appointments.appointment": "VCUDE",
      "appointments.booking_policy": "VM",
      "core.invoice": "VCUEA",
      "core.payment": "VCUE",
      "core.refund": "VCA",
      "core.discount": "A",
      "crm.note": "VCUD",
      "core.product": "VCUDEM",
      "inventory.warehouse": "VCUD",
      "inventory.stock": "VCE", // §15.2 says VE; C added so the owner holds everything other roles get
      "inventory.stock_adjustment": "VCA",
      "inventory.purchase_order": "VCUDEA",
      "core.order": "VCUDE",
      "reporting.report": "VE",
      "salon.commission": "VEM",
      "clinic.patient": "VCUD",
      "business_admin.audit_log": "V",
      "core.import_export": "VCE",
      "integrations.api_key": "VCUDM",
      "notifications.template": "VUM",
      "support.ticket": "VCU",
    },
    true,
  ),
  template(
    "business_admin",
    "Business Admin",
    "Manages users, roles, settings and all modules. No ownership transfer.",
    {
      "business_admin.settings": "VUM",
      "business_admin.subscription": "V",
      "business_admin.branch": "VCUD",
      "business_admin.user": "VCUD",
      "business_admin.role": "VCUD",
      "business_admin.module": "VM",
      "core.customer": "VCUDE",
      "core.service": "VCUD",
      "core.staff": "VCUD",
      "core.staff_leave": "VCUDA",
      "appointments.appointment": "VCUDE",
      "appointments.booking_policy": "VM",
      "core.invoice": "VCUEA",
      "core.payment": "VCUE",
      "core.refund": "VCA",
      "core.discount": "A",
      "crm.note": "VCUD",
      "core.product": "VCUDE",
      "inventory.warehouse": "VCUD",
      "inventory.stock": "VCE", // §15.2 says VE; C added (Branch / Inventory Mgr have it)
      "inventory.stock_adjustment": "VCA",
      "inventory.purchase_order": "VCUDEA",
      "core.order": "VCUDE",
      "reporting.report": "VE",
      "salon.commission": "VEM",
      "clinic.patient": "VCUD",
      "business_admin.audit_log": "V",
      "core.import_export": "VCE",
      "integrations.api_key": "VCUD",
      "notifications.template": "VUM",
      "support.ticket": "VCU",
    },
  ),
  template(
    "branch_manager",
    "Branch Manager",
    "Runs the assigned branches: staff, appointments, billing and branch reports.",
    {
      "business_admin.settings": "V",
      "business_admin.branch": "VU",
      "business_admin.user": "VC",
      "core.customer": "VCUE",
      "core.service": "VU",
      "core.staff": "VCU",
      "core.staff_leave": "VCA",
      "appointments.appointment": "VCUDE",
      "appointments.booking_policy": "V",
      "core.invoice": "VCU",
      "core.payment": "VC",
      "core.refund": "VC",
      "core.discount": "A",
      "crm.note": "VCUD",
      "core.product": "V",
      "inventory.warehouse": "VCU", // their own branches' warehouses
      "inventory.stock": "VC",
      "inventory.stock_adjustment": "VC",
      "inventory.purchase_order": "VC",
      "core.order": "VCU",
      "reporting.report": "VE",
      "salon.commission": "VE",
      "clinic.patient": "VCU",
      "core.import_export": "VC",
      "notifications.template": "V",
      "support.ticket": "VC",
    },
  ),
  template(
    "staff",
    "Staff",
    "Serves customers: own schedule, appointments, billing at the counter.",
    {
      "business_admin.branch": "V",
      "core.customer": "VCU",
      "core.service": "V",
      "core.staff": "V:own",
      "core.staff_leave": "VC:own",
      "appointments.appointment": "VCU",
      "core.invoice": "VC",
      "core.payment": "VC",
      "crm.note": "VC",
      "core.product": "V",
      "inventory.warehouse": "V",
      "inventory.stock": "V",
      "core.order": "VCU",
      "salon.commission": "V:own",
      "clinic.patient": "VCU",
      "notifications.template": "V:own",
      "support.ticket": "VC",
    },
  ),
  template("accountant", "Accountant", "Invoices, payments, refunds and financial reports.", {
    "business_admin.settings": "V",
    "business_admin.subscription": "V",
    "business_admin.branch": "V",
    "core.customer": "VE",
    "core.service": "V",
    "core.staff": "V",
    "core.staff_leave": "V",
    "appointments.appointment": "VE",
    "core.invoice": "VCUEA",
    "core.payment": "VCUE",
    "core.refund": "VCA",
    "crm.note": "V",
    "core.product": "V",
    "inventory.warehouse": "V",
    "inventory.stock": "VE",
    "inventory.stock_adjustment": "V",
    "inventory.purchase_order": "VEA",
    "core.order": "VE",
    "reporting.report": "VE",
    "salon.commission": "VE",
    "core.import_export": "E",
    "support.ticket": "VC",
  }),
  template(
    "inventory_manager",
    "Inventory Manager",
    "Products, stock, adjustments and purchasing.",
    {
      "business_admin.branch": "V",
      "core.customer": "V",
      "core.product": "VCUDE",
      "inventory.warehouse": "VCUD",
      "inventory.stock": "VCE",
      "inventory.stock_adjustment": "VCA",
      "inventory.purchase_order": "VCUDE",
      "core.order": "V",
      // §15.2: "VE (inventory)": reports are filtered to inventory by the reporting module.
      "reporting.report": "VE",
      "core.import_export": "VCE",
      "support.ticket": "VC",
    },
  ),
  template(
    "sales_executive",
    "Sales Executive",
    "Customers, appointments, sales orders and invoices.",
    {
      "business_admin.branch": "V",
      "core.customer": "VCUE",
      "core.service": "V",
      "appointments.appointment": "VCU",
      "core.invoice": "VC",
      "core.payment": "VC",
      "crm.note": "VCUD",
      "core.product": "V",
      "inventory.warehouse": "V",
      "inventory.stock": "V",
      "core.order": "VCUE",
      // §15.2: "V (sales)": reports are filtered to sales by the reporting module.
      "reporting.report": "V",
      "core.import_export": "VC",
      "support.ticket": "VC",
    },
  ),
];

// ── Validation ─────────────────────────────────────────────────────────────

/** Returns every problem in the templates (empty = valid). Exported for tests. */
export function findRoleTemplateProblems(templates: readonly RoleTemplate[]): string[] {
  const problems: string[] = [];
  const known = new Set<string>(
    Object.values(moduleRegistry).flatMap((m) => m.permissions as readonly string[]),
  );
  const keys = new Set<string>();

  for (const t of templates) {
    if (!/^[a-z][a-z0-9_]*$/.test(t.key))
      problems.push(`role template "${t.key}": key must be snake_case`);
    if (keys.has(t.key)) problems.push(`role template "${t.key}" is defined twice`);
    keys.add(t.key);

    const seen = new Set<string>();
    for (const g of t.grants) {
      if (!known.has(g.permission)) {
        problems.push(`${t.key}: "${g.permission}" is not in the registry`);
      }
      if (seen.has(g.permission)) problems.push(`${t.key}: "${g.permission}" granted twice`);
      seen.add(g.permission);
    }
  }
  return problems;
}

const problems = findRoleTemplateProblems(ROLE_TEMPLATES);
if (problems.length > 0) {
  throw new Error(`Invalid role templates:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
}
