# MakerZone – Multi-Tenant Business Management SaaS
## Complete Requirements, Architecture & Phase-Wise Implementation Plan

> **Document status:** Phase 0 – v0.3, awaiting your review and approval
> **Changes in v0.3:** RLS policies use set-based helpers (`tenant_id in (select …)`) so they are evaluated once per statement. The double-booking exclusion constraint moved to `appointment_services` (covers multi-staff services and includes buffer times). Cancellation is now the `cancel_at_period_end` flag instead of a status. The dependency matrix and module diagram now agree (Clinic column, Core → Notifications). Quota errors return 402 (429 is only for rate limits). Added GST invoice-number rules, phone OTP for guest bookings, and split `staff_breaks` into recurring and one-off. Onboarding steps aligned (10), and appointment → invoice now has a single link. **Duplicate requirements removed:** release scope (§5) now references FR IDs instead of restating them. Merged duplicate FRs (FR-BA-12 → FR-RPT-01, FR-APT-19 → FR-RPT-03, FR-EC-09 → FR-CORE-06, FR-EC-14 → FR-RPT-10; FR-APT-01/02, FR-CRM-01, FR-EC-08, FR-INV-08/12 now point to the shared Core). §8.H, §8.P, §8.N, §21.5 and §25.1 now point to their single source section. Fixed the §26.1 cross-reference.
> **Date:** 21 Nov 2026
> **Owner:** You (Lead Engineer) · Prepared with Claude (Solution Architect / Tech Lead role)
> **Changes in v0.2:** Merged the "Project Overview" document, the "Additional Production-Ready SaaS Features (A–U)" document and your notes (appointment-first go-to-market, folder structure, product modules). Re-prioritised the MVP to **appointment-based businesses first**. Added PRD/SRS sections, full table catalogue, RBAC matrix, API catalogue, subscription/billing architecture, deployment architecture, cost and third-party dependency review, and final architecture validation.

**Legend:** 💡 = my suggestion · ❓ = needs your decision · ⚠️ = conflict found and resolved
**Priority tags:** **MVP** · **CR** (First Commercial Release) · **ADV** (Advanced) · **ENT** (Enterprise) · **MOB** (Mobile)

---

## Table of Contents

**Part A – Product (PRD)**
1. [Product Vision & Go-to-Market](#1-product-vision--go-to-market)
2. [SaaS Business Model](#2-saas-business-model)
3. [Users, Personas & Interfaces](#3-users-personas--interfaces)
4. [Module Catalogue](#4-module-catalogue)
5. [Release Scope: MVP → CR → ADV → ENT → MOB](#5-release-scope-mvp--cr--adv--ent--mob)

**Part B – Requirements (SRS)**
6. [Confirmed Technology Stack](#6-confirmed-technology-stack)
7. [Functional Requirements by Module](#7-functional-requirements-by-module)
8. [Cross-Cutting Platform Requirements (A–S)](#8-cross-cutting-platform-requirements-as)
9. [Non-Functional Requirements](#9-non-functional-requirements)
10. [Assumptions & Missing Requirements](#10-assumptions--missing-requirements)

**Part C – Architecture**
11. [Recommended Final Architecture](#11-recommended-final-architecture)
12. [Application Module Diagram & Dependency Matrix](#12-application-module-diagram--dependency-matrix)
13. [Multi-Tenancy & Tenant Isolation (RLS Strategy)](#13-multi-tenancy--tenant-isolation-rls-strategy)
14. [Authorisation Design: Entitlement, Activation, Feature Flag, Permission](#14-authorisation-design)
15. [RBAC Design & Role-Permission Matrix](#15-rbac-design--role-permission-matrix)
16. [Subscription & Billing Architecture](#16-subscription--billing-architecture)
17. [Dynamic Module Configuration](#17-dynamic-module-configuration)
18. [Domain Routing & White Label](#18-domain-routing--white-label)
19. [API Architecture & Endpoint Catalogue](#19-api-architecture--endpoint-catalogue)
20. [Background Jobs, Events & Notifications Architecture](#20-background-jobs-events--notifications-architecture)
21. [Deployment Architecture & DevOps](#21-deployment-architecture--devops)

**Part D – Database**
22. [Database Design Principles](#22-database-design-principles)
23. [ER Diagrams](#23-er-diagrams)
24. [Table Catalogue (all tables)](#24-table-catalogue)

**Part E – Validation & Plan**
25. [Final Architecture Validation (Section U)](#25-final-architecture-validation-section-u)
26. [Security, Compliance & Risk Register](#26-security-compliance--risk-register)
27. [Architecture Decision Log (ADR)](#27-architecture-decision-log)
28. [Next.js Folder Structure](#28-nextjs-folder-structure)
29. [Phase-Wise Implementation Roadmap](#29-phase-wise-implementation-roadmap)
30. [Testing Strategy](#30-testing-strategy)
31. [Development Rules & Definition of Done](#31-development-rules--definition-of-done)
32. [Suggestions Summary](#32-suggestions-summary)
33. [Running Checklist & Decision Log](#33-running-checklist--decision-log)
34. [Open Questions](#34-open-questions)

---

# PART A – PRODUCT REQUIREMENTS (PRD)

## 1. Product Vision & Go-to-Market

**MakerZone** is a multi-tenant SaaS platform where different businesses can register, subscribe and run their daily operations from one centralised, configurable product.

- **One platform, one codebase, one database** (modular monolith). There are no separate apps per business type.
- Businesses buy **individual applications**, **combined applications** or a **custom set of modules**.
- The web app is responsive from day one. A **React Native + Expo** mobile app comes later and reuses the same REST APIs and business logic.
- It serves **individuals, small, medium and enterprise** customers through one platform, using configuration rather than custom code.

### 1.1 Go-to-Market Order (from your notes)

| Stage | Target customers | Modules |
|---|---|---|
| **Stage 1 (MVP + CR)** | **Salons, beauty parlours, spas & wellness, small/dental clinics, physiotherapy centres, consultants**, and other appointment-based businesses | SaaS Administration, Appointment Management, Customer Management (CRM), Reports & Analytics, Billing |
| **Stage 2** | Retail, wholesale, goods businesses, and salons/clinics that sell products | + Inventory Management |
| **Stage 3** | Online sellers | + E-commerce Management & Online Store |
| **Stage 4** | Larger chains / enterprises | Enterprise features (SSO, approvals, dedicated resources, SLAs) |
| **Stage 5** | All | Mobile apps (staff app, then customer app) |

### 1.2 Five Product Modules (from your notes)

| Module | Features |
|---|---|
| SaaS Administration | Tenants, subscriptions, plans, roles |
| Appointment Management | Booking, calendar, staff, reminders |
| Customer Management | Customer profiles, history, notes |
| Inventory Management | Products, stock, purchase, sales |
| Reports & Analytics | Revenue, bookings, inventory reports |

These map to the detailed module catalogue in §4. E-commerce, Salon, Clinic and the advanced modules are layered on top.

### 1.3 Tenant Isolation Promise (from your notes)

- Business A **cannot** view Business B's products.
- Business A **cannot** access Business B's orders.
- Business A **cannot** access Business B's customers.
- The same applies to **every** tenant-owned record (appointments, invoices, staff, files, audit logs, notifications …). This is enforced in the **database (RLS + composite foreign keys)** and in the **backend (guards)**, and proven by **automated cross-tenant tests**. Frontend filtering is never relied on for security.

---

## 2. SaaS Business Model

### 2.1 Three Sales Models

| Model | Description | Examples |
|---|---|---|
| **A. Individual applications** | Customer buys only one application | E-commerce, Inventory, Appointment Booking, Salon, Clinic |
| **B. Combined applications** | Pre-packaged bundles | E-commerce + Inventory · Inventory + CRM · Salon + Appointment + Inventory · Clinic + Appointment + Customer Management · E-commerce + Inventory + CRM + Reporting |
| **C. Customised workspace** | Customer picks individual modules. The workspace builds itself from subscription + configuration + permissions | Any valid combination (dependencies auto-resolved) |

### 2.2 Plans (initial suggestion, **stored as configuration, not code**)

| Plan | Price (seeded, editable by Super Admin) | Intended for |
|---|---|---|
| Starter | ₹499 / month | Single location, 1 module, few users |
| Growth | ₹999 / month | Small business, 2–3 modules, 2 branches |
| Professional | ₹1,999 / month | Multi-branch, most modules, higher limits |
| Enterprise | Custom pricing | Chains, custom limits, enterprise features |

- Monthly and yearly billing (yearly discount configurable). Free trial (days configurable per plan).
- **Add-ons:** extra modules, extra users/branches, SMS/WhatsApp credit packs, storage packs.
- Prices, modules per plan, features, limits and trial days live in DB tables (`plans`, `plan_prices`, `plan_modules`, `plan_features`, `plan_limits`). The seed file only provides the initial data.
- 💡 Prices should be **GST-exclusive** with 18% GST added on the platform invoice (the rate itself is configurable). Please confirm with your CA.

---

## 3. Users, Personas & Interfaces

### 3.1 Roles

| Level | Role | Description |
|---|---|---|
| Platform | **Super Admin** | Full platform control (tenants, plans, modules, pricing, configuration). Mandatory MFA. |
| Platform | **Platform Support Admin** | Support tickets, read-only tenant overview. Tenant data access only through consented, time-boxed support sessions. |
| Tenant | **Business Owner** | Full control of the tenant, including billing and ownership transfer. Cannot be removed by others. |
| Tenant | **Business Admin** | Manages users, roles, settings and all modules. No ownership transfer. |
| Tenant | **Branch Manager** | Manages operations of assigned branches. |
| Tenant | **Staff** | Day-to-day work (bookings, billing) in assigned branches. |
| Tenant | **Accountant** | Invoices, payments, refunds, financial reports, exports. |
| Tenant | **Inventory Manager** | Stock, purchases, suppliers, transfers, adjustments. |
| Tenant | **Sales Executive** | Customers, orders, billing, follow-ups. |
| End user | **Customer** | Books appointments, places orders, views own history on the store/booking portal. |
| Tenant | **Custom roles** | Created by tenant admins from the permission catalogue (CR). |

> ⚠️ **Conflict resolved (Customer role):** "Customer" is listed as a tenant role, but customers are not staff. Customers use a **separate customer identity** (`customer_accounts` linked to the tenant's `customers` record) and get **customer-portal permissions only**. They never receive a `tenant_users` membership, so they can never reach the admin workspace. One person can be a customer of many businesses with one login (phone OTP).

### 3.2 Separate Interfaces

| Interface | Host (proposed) | Users |
|---|---|---|
| Super Admin portal | `admin.<platform-domain>` | Super Admin, Platform Support Admin |
| Business workspace (Business Admin, Branch Manager, Staff views) | `app.<platform-domain>` | All tenant roles. Navigation adapts to role + modules |
| Customer appointment booking portal | `<slug>.<platform-domain>/book` or custom domain | Customers / guests |
| Customer-facing online store | `<slug>.<platform-domain>` or custom domain | Customers / guests |
| Marketing site + help centre | `www.<platform-domain>`, `help.<platform-domain>` | Public |

The Business Admin / Branch Manager / Staff "interfaces" are **one workspace with role-based layouts and dashboards**, not three apps. This avoids duplicated code.

### 3.3 UI/UX Requirements

- Modern, clean commercial SaaS design. Responsive (works on counter tablets and phones).
- Sidebar navigation that changes with **enabled modules + feature flags + user permissions**.
- Dashboard cards, tables with sort/filter/search/pagination (server-side), reusable forms (React Hook Form + Zod), confirmation dialogs, loading skeletons, error states, toasts, empty states.
- **Dark and light themes**, with tenant branding colours applied through CSS variables.
- Accessible (shadcn/ui on Radix, keyboard navigation, contrast checks).
- Tenant switcher for users who belong to more than one business. Branch switcher for multi-branch users.

---

## 4. Module Catalogue

| # | Module | Key | Type | Release |
|---|---|---|---|---|
| M1 | SaaS Super Admin | `platform` | Platform | MVP (core) / CR (full) |
| M2 | Business Administration | `business_admin` | Core (always on) | MVP |
| M3 | Shared Business Core (customers, staff, services, products catalogue, tax, billing, payments, files) | `core` | Core (always on) | MVP |
| M4 | Appointment Management | `appointments` | Sellable | **MVP** |
| M5 | Customer Management / CRM | `crm` | Sellable (basic customer list is part of Core) | **MVP** basic / CR / ADV |
| M6 | Reports & Analytics | `reporting` | Sellable / bundled | **MVP** basic |
| M7 | Salon Management | `salon` | Sellable (vertical pack on Appointments) | CR |
| M8 | Clinic Management (non-clinical) | `clinic` | Sellable (vertical pack on Appointments) | CR |
| M9 | Clinical Records (privacy-controlled) | `clinic_records` | Sellable, separate | ENT / future |
| M10 | Inventory Management | `inventory` | Sellable | ADV (Stage 2) |
| M11 | E-commerce Management + Online Store | `ecommerce` | Sellable | ADV (Stage 3) |
| M12 | Integrations & API | `integrations` | Add-on | ADV |
| M13 | Support & Help Centre | `support` | Platform | CR |
| M14 | Notifications | `notifications` | Platform service | MVP (email, in-app) / CR (SMS, WhatsApp) |

---

## 5. Release Scope: MVP → CR → ADV → ENT → MOB

> 💡 **Principle:** Build the **platform foundation properly from day one** (tenancy, RLS, RBAC, entitlements, audit, notifications, feature flags). Keep the **business features small** in the MVP. Adding verticals later is then mostly configuration plus a thin module.

### 5.1 MVP – Pilot with appointment-based businesses (manual subscriptions)

**Goal:** 3–10 real salons/clinics/consultants run daily operations on MakerZone.

| Area | Included |
|---|---|
| Platform | Email login, password reset, sessions, MFA for Super Admin, tenants, tenant_users, branches, system roles, permission guard, module catalogue, plans configuration, **manual** subscription assignment by Super Admin, entitlements + module dependencies, tenant module activation, basic feature flags, usage counters (tracking + soft alerts), audit logs, platform subdomain, rate limiting on auth/public endpoints |
| Onboarding | Wizard (all 10 steps), auto-provisioning and progress tracking: §8.A |
| Shared core | All MVP-tagged items in §7.3 (FR-CORE-01–03, 05–07, 09, 10) |
| Appointments | All MVP-tagged items in §7.4 (FR-APT-01–13, 15, 17, 18, 23), including the basic guest booking portal |
| CRM (basic) | §7.5 FR-CRM-01–04 |
| Reports | §7.6 FR-RPT-01–06 |
| Notifications | Email (Resend) + in-app only (§8.F). SMS/WhatsApp come in CR |
| Import/Export | §8.E framework, used for customers and services only |
| Ops | Dev/staging/prod, CI/CD with test gate, error tracking, structured logs, health check, backups configured **and a restore tested** |

### 5.2 CR – First Commercial Release (paid customers, appointment businesses)

| Area | Included (details in the referenced section) |
|---|---|
| Paid subscriptions | Razorpay self-serve billing and lifecycle (§16, FR-SA-08/09, FR-BA-10) |
| Quotas | Enforcement, usage alerts, upgrade prompts (§8.B) |
| Messaging | SMS + WhatsApp channels, preferences, scheduled notifications (§8.F, FR-APT-15) |
| Appointments | FR-APT-12 fees, FR-APT-14 customer portal login, FR-APT-16 deposits & refund policies, FR-APT-22 realtime calendar |
| Salon pack | FR-SAL-01–04 |
| Clinic pack | FR-CLN-01–04 (administrative data only, no clinical records) |
| Core & CRM | FR-CORE-08 credit notes/refunds, FR-CRM-05–09 |
| Access | Custom roles (FR-BA-07/08), tenant-owner MFA and login-attempt monitoring (§26.1) |
| Support | Tickets, FAQs, help centre (§8.D) |
| Domains & white label | §18 |
| Reports | FR-RPT-07 PDF export, FR-RPT-08 GST reports |
| Data protection | Data export and account deletion (§8.N), privacy policy, terms and consent (§26.2) |

### 5.3 ADV – Advanced Features (Stage 2 & 3 + power features)

| Area | Included (details in the referenced section) |
|---|---|
| Inventory (Stage 2) | FR-CORE-04 product catalogue + FR-INV-01–13 (§7.9) |
| E-commerce (Stage 3) | FR-EC-01–13 (§7.10) |
| CRM advanced | FR-CRM-10 segmentation, FR-CRM-11 loyalty |
| Appointments advanced | FR-APT-20 recurring, FR-APT-21 waiting list |
| Salon add-on | FR-SAL-05 product consumption (needs Inventory) |
| Integrations & API | §8.M |
| Localisation | Multi-language, multi-currency, regional settings (§8.G) |
| Payments | Stripe for international payments (§16.3) |
| Feature flags | Gradual rollout, beta programmes (FR-SA-12, §8.Q) |
| Import/export extensions | Field mapping, duplicate detection, large-file background processing (§8.E) |
| Reports | FR-RPT-09–11, scheduled report emails |

### 5.4 ENT – Enterprise Features

- SSO (SAML/OIDC) for enterprise tenants
- Multi-level approval workflows (purchases, adjustments, refunds, discounts)
- Advanced audit: export, longer retention, SIEM-friendly streaming
- IP allow-listing, enforced MFA policies, session policies
- Dedicated resources: higher limits, dedicated DB/compute, or a separate Supabase project for very large or regulated tenants
- Data residency options, contractual SLA, priority support
- Custom invoicing / offline contracts (Enterprise "custom pricing")
- Sandbox/test tenant
- **Clinical Records module** (privacy-controlled, see §26), only when legally reviewed

### 5.5 MOB – Mobile Application (future)

- Staff app first: appointment calendar, check-in, billing lookup, inventory operations, staff dashboard
- Customer app: login, online booking, order tracking, product browsing, push notifications
- Same `/api/v1` REST APIs + Bearer JWT. Expo push notifications

---

# PART B – SOFTWARE REQUIREMENTS SPECIFICATION (SRS)

## 6. Confirmed Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, React Hook Form, Zod, **TanStack Query** (client-side server-state: calendars, live tables, infinite lists) |
| Backend | Node.js, TypeScript, Next.js Route Handlers, modular service architecture, REST APIs, separate Node.js worker when required |
| Database & infra | Supabase PostgreSQL, Auth, Storage, Realtime (calendar/live updates), RLS, migrations + seed scripts |
| Payments | Razorpay (India), Stripe (international, later) |
| Messaging | Resend (email), SMS provider, WhatsApp provider |
| Documents | Excel import/export, PDF invoice generation |
| Deployment | Vercel, GitHub, environment-based configuration, dev/staging/prod |
| Mobile (future) | React Native, Expo, TypeScript, existing REST APIs |

**Proposed additions (they replace nothing, ❓ approval needed):**

| Tool | Purpose | Why |
|---|---|---|
| pnpm | Package manager | Fast, strict dependency resolution |
| Vitest | Unit/integration tests | Fast, TS-native |
| Playwright | E2E tests | Multi-browser, reliable |
| pgTAP (via Supabase CLI) | DB + RLS tests | Tests RLS inside Postgres itself |
| Sentry | Error + performance monitoring | Free tier, Next.js support |
| Supabase Queues (pgmq) + pg_cron | Background jobs, scheduling | Part of Supabase, no new vendor |
| `exceljs` + `papaparse` | Excel/CSV | Mature, streaming support |
| `@react-pdf/renderer` (or HTML→PDF in worker) | PDF invoices/reports | Final choice at the billing task |
| Vercel WAF rate-limit rules (+ Postgres counters for API keys) | Rate limiting | No extra vendor. Upstash Redis only if needed later |
| Uptime monitor (e.g. Better Stack / UptimeRobot free tier) | External health checks | Detects downtime from outside |

---

## 7. Functional Requirements by Module

Format: **FR-[module]-[no]** · Priority tag

### 7.1 M1 – SaaS Super Admin

| ID | Requirement | Pri |
|---|---|---|
| FR-SA-01 | Super Admin dashboard: tenants (total/active/trial/suspended), MRR/ARR, new signups, churn, failed payments, open tickets, system health | MVP basic / CR full |
| FR-SA-02 | Tenant management: list, search, detail, activate, suspend, reactivate, soft-close | MVP |
| FR-SA-03 | Module management: catalogue, description, dependencies, active flag | MVP |
| FR-SA-04 | Module pricing configuration (standalone/add-on prices) | MVP config / CR billing |
| FR-SA-05 | Plan configuration: modules, features, limits, monthly/yearly prices, trial days, visibility | MVP |
| FR-SA-06 | Tenant module activation / manual subscription assignment / comp & extension | MVP |
| FR-SA-07 | Trial management: extend, convert, expire | MVP |
| FR-SA-08 | Subscription management, renewals, payment history, invoices, refunds | CR |
| FR-SA-09 | Revenue analytics (MRR, ARR, churn, ARPU, plan mix) | CR |
| FR-SA-10 | Platform user management (platform admins, support admins) | MVP |
| FR-SA-11 | System configuration (platform settings, email sender, default limits, maintenance banner) | MVP |
| FR-SA-12 | Feature flag controls (global, per plan, per tenant, % rollout, beta) | MVP basic / ADV rollout |
| FR-SA-13 | Audit log viewer across tenants (read-only) | MVP |
| FR-SA-14 | Support management across tenants | CR |
| FR-SA-15 | Domain + SSL monitoring view | CR |
| FR-SA-16 | Consented, time-boxed, audited "support session" to view a tenant | CR |

### 7.2 M2 – Business Administration

| ID | Requirement | Pri |
|---|---|---|
| FR-BA-01 | Business registration + onboarding wizard (see §8.A) | MVP |
| FR-BA-02 | Business profile: legal name, display name, business type, GSTIN, PAN (optional), address, contact | MVP |
| FR-BA-03 | Logo and branding (logo, favicon, primary/secondary colours, app name) | MVP logo / CR full white-label |
| FR-BA-04 | Branch management: name, code, address, GSTIN/state, timezone, working hours, contact; activate/deactivate | MVP |
| FR-BA-05 | Branch-level configuration: staff, inventory (warehouses), operational settings (hours, booking rules, invoice prefix) | MVP / ADV inventory |
| FR-BA-06 | User management: invite, resend, revoke, deactivate, branch scope, multiple roles | MVP |
| FR-BA-07 | Role management: system roles (MVP), custom roles (CR) | MVP / CR |
| FR-BA-08 | Permission management: assign permissions to custom roles from the catalogue | CR |
| FR-BA-09 | Module configuration: activate/deactivate entitled modules, module settings | MVP |
| FR-BA-10 | Subscription information: plan, modules, usage vs limits, renewal date, invoices, upgrade | MVP view / CR self-serve |
| FR-BA-11 | Business settings: timezone, currency, language, date format, financial year start, tax mode (inclusive/exclusive), invoice numbering | MVP |

### 7.3 M3 – Shared Business Core (always on)

| ID | Requirement | Pri |
|---|---|---|
| FR-CORE-01 | One **customers** table per tenant shared by Appointments, CRM, Billing, Inventory sales and E-commerce. Dedupe by phone/email | MVP |
| FR-CORE-02 | **Staff** profiles (may or may not be a login user), linked to branches and services | MVP |
| FR-CORE-03 | **Service catalogue** (name, category, duration, buffer, price, tax, branch availability) | MVP |
| FR-CORE-04 | **Product catalogue** (shared by Inventory and E-commerce) | ADV |
| FR-CORE-05 | **Tax configuration:** tax rates, tax groups (CGST+SGST, IGST), HSN/SAC, inclusive/exclusive | MVP |
| FR-CORE-06 | **Invoices** (tax invoices + bill of supply), gap-free numbering per branch per FY | MVP |
| FR-CORE-07 | **Payments**: cash/UPI/card/online/wallet, split payment, partial payment, payment status | MVP |
| FR-CORE-08 | **Credit notes & refunds** tracking | CR |
| FR-CORE-09 | **Discounts** (line/invoice, % or amount, permission-controlled) | MVP |
| FR-CORE-10 | Files: tenant-scoped private storage, signed URLs, type/size validation | MVP |

### 7.4 M4 – Appointment Management

| ID | Requirement | Pri |
|---|---|---|
| FR-APT-01 | Booking settings on the shared service catalogue (FR-CORE-03): eligible staff, online-bookable flag | MVP |
| FR-APT-02 | Staff-service mapping on the shared staff profiles (FR-CORE-02), with staff-specific price/duration override | MVP |
| FR-APT-03 | Doctor/staff availability: weekly working hours per branch | MVP |
| FR-APT-04 | **Break times** | MVP |
| FR-APT-05 | **Staff leave management** (request/approve at CR) | MVP basic |
| FR-APT-06 | **Holiday configuration** (tenant/branch-level) | MVP |
| FR-APT-07 | Slot engine: available slots by service + staff + branch, respecting hours, breaks, leave, holidays, existing bookings, buffers | MVP |
| FR-APT-08 | **Booking time-slot validation** on the server (never trust the client slot) | MVP |
| FR-APT-09 | **Double-booking prevention at DB level** (exclusion constraint per staff and per resource, on each service line, including buffer times) | MVP |
| FR-APT-10 | Appointment booking (staff-side) + calendar (day/week/month, per-staff columns, drag to reschedule) | MVP |
| FR-APT-11 | Appointment statuses: `booked → confirmed → checked_in → in_progress → completed`, plus `cancelled`, `no_show`, with **status history** | MVP |
| FR-APT-12 | Rescheduling + cancellation with **policies** (cut-off hours, max reschedules, fees later) | MVP basic / CR fees |
| FR-APT-13 | **Customer booking portal** (guest) | MVP basic |
| FR-APT-14 | Customer booking portal with login, my bookings, self-reschedule/cancel | CR |
| FR-APT-15 | Booking reminders (email MVP; SMS/WhatsApp CR), configurable timing | MVP / CR |
| FR-APT-16 | **Advance payment / deposit** + **refund policies** | CR |
| FR-APT-17 | Appointment → invoice (billing) in one step | MVP |
| FR-APT-18 | Appointment history per staff member (per-customer history: FR-CRM-04; appointment reports: FR-RPT-03) | MVP |
| FR-APT-20 | **Recurring appointments** (series with exception handling) | ADV |
| FR-APT-21 | **Waiting list** (auto-notify on cancellation) | ADV |
| FR-APT-22 | Real-time calendar updates (Supabase Realtime) | CR |
| FR-APT-23 | Generic module must **not** contain diagnosis or medical records | MVP rule |

### 7.5 M5 – CRM / Customer Management

| ID | Requirement | Pri |
|---|---|---|
| FR-CRM-01 | Customer profile fields on the shared customers table (FR-CORE-01): name, phone, email, gender, DOB/anniversary, address, consent flags | MVP |
| FR-CRM-02 | Customer notes | MVP |
| FR-CRM-03 | Customer tags | MVP |
| FR-CRM-04 | Purchase history + appointment history + activity timeline | MVP |
| FR-CRM-05 | Customer groups | CR |
| FR-CRM-06 | Contact / communication history (all notifications sent, calls logged) | CR |
| FR-CRM-07 | Follow-ups + follow-up reminders | CR |
| FR-CRM-08 | Customer notifications (birthday, re-visit reminders) | CR |
| FR-CRM-09 | Customer feedback (post-visit rating + comment) | CR |
| FR-CRM-10 | Customer segmentation (rule-based: last visit, spend, tags) | ADV |
| FR-CRM-11 | Loyalty points (earn/burn rules, ledger) | ADV |

### 7.6 M6 – Reports & Analytics (Common Reporting)

| ID | Requirement | Pri |
|---|---|---|
| FR-RPT-01 | Business dashboard (KPIs per enabled module) | MVP |
| FR-RPT-02 | Sales & revenue reports (daily/monthly, by service/staff/branch, payment mode) | MVP |
| FR-RPT-03 | Appointment reports (bookings, cancellations, no-shows, utilisation) | MVP |
| FR-RPT-04 | Customer reports (new vs returning, top customers) | MVP |
| FR-RPT-05 | Branch-wise reports, date-wise filtering | MVP |
| FR-RPT-06 | Excel/CSV export | MVP |
| FR-RPT-07 | PDF export | CR |
| FR-RPT-08 | Tax (GST) reports: outward supplies summary by rate/HSN | CR |
| FR-RPT-09 | Inventory reports (stock on hand, movement, valuation, low stock, expiry) | ADV |
| FR-RPT-10 | Order reports and online sales analytics (e-commerce) | ADV |
| FR-RPT-11 | Large reports processed in the background + emailed/downloadable | ADV |

### 7.7 M7 – Salon Management (pack on Appointments)

| ID | Requirement | Pri |
|---|---|---|
| FR-SAL-01 | Salon service categories, specialist levels (junior/senior pricing) | CR |
| FR-SAL-02 | Packages (bundle of services at a price) | CR |
| FR-SAL-03 | Memberships (prepaid sessions/value, validity, redemption ledger) | CR |
| FR-SAL-04 | Commission management (rules per staff/service/product, commission report) | CR |
| FR-SAL-05 | Product consumption per service (requires Inventory) | ADV |

### 7.8 M8 – Clinic Management (non-clinical) & M9 Clinical Records

| ID | Requirement | Pri |
|---|---|---|
| FR-CLN-01 | Doctors & staff, consultation types (new, follow-up, procedure) | CR |
| FR-CLN-02 | Patient registration (extends customer: patient ID, demographics, emergency contact) | CR |
| FR-CLN-03 | Visit history = appointments + bills (**no diagnosis**) | CR |
| FR-CLN-04 | Consultation billing | CR |
| FR-CLN-05 | **Clinical Records** module (diagnosis, notes, prescriptions, attachments): separate tables, restricted permissions, field-level encryption, access audit, legal review first | ENT / future |

> ⚠️ **Conflict resolved:** The first document asked for "basic patient records with privacy controls". The second says "no clinical diagnosis or medical records in the generic appointment module; design separate privacy-controlled functionality". **Resolution:** the Clinic pack (CR) contains **administrative** patient data only. Clinical data is a **separate, opt-in, future module** with its own security design.

### 7.9 M10 – Inventory Management (ADV, Stage 2)

| ID | Requirement |
|---|---|
| FR-INV-01 | Products, categories, subcategories, variants, SKU, barcode, images, purchase price, selling price, HSN, unit, min stock / reorder level |
| FR-INV-02 | Multiple warehouses; branch-wise inventory |
| FR-INV-03 | **All stock movements are `inventory_transactions`.** Balances change only through the stock-movement DB function |
| FR-INV-04 | Goods inward (GRN), goods outward |
| FR-INV-05 | Suppliers, purchase orders, supplier invoices, **purchase returns** |
| FR-INV-06 | Sales orders (counter/B2B), which share the `orders` table with e-commerce (see §25) |
| FR-INV-07 | Stock transfers (with in-transit), stock adjustments with reason codes + **approvals** |
| FR-INV-08 | Stock ledger (inventory transaction history) |
| FR-INV-09 | Low-stock alerts (scheduled + on movement) |
| FR-INV-10 | Valuation: weighted average cost (FIFO later) |
| FR-INV-11 | Batch, expiry and serial-number tracking (per product flag) |
| FR-INV-12 | Excel import (opening stock, products) + export via §8.E (stock reports: FR-RPT-09) |
| FR-INV-13 | Concurrency-safe updates: no negative stock unless explicitly allowed per tenant setting |

### 7.10 M11 – E-commerce Management + Online Store (ADV, Stage 3)

| ID | Requirement |
|---|---|
| FR-EC-01 | Uses the shared product catalogue: categories, subcategories, variants, images, SEO, online visibility |
| FR-EC-02 | Discounts, **coupons**, **discount rules** (cart value, category, BOGO later) |
| FR-EC-03 | **Shopping cart, checkout** (server-side price + tax + discount calculation), guest checkout |
| FR-EC-04 | **Customer accounts** (OTP), addresses, **wishlist** |
| FR-EC-05 | Orders, order items, **order status history/tracking** |
| FR-EC-06 | Payments (Razorpay order flow; webhook-verified), payment management |
| FR-EC-07 | **Shipping configuration** (zones, rates, free-shipping thresholds), shipping details, **delivery tracking** (manual AWB first, aggregator later) |
| FR-EC-08 | Returns (RMA). Refunds, credit notes and invoices use the shared Core (FR-CORE-06, FR-CORE-08) |
| FR-EC-10 | **Product reviews** (moderation) |
| FR-EC-11 | **Order notifications** (placed, shipped, delivered) |
| FR-EC-12 | **Abandoned-cart tracking** (+ reminder with consent) |
| FR-EC-13 | Branded online store (tenant branding, catalogue, customer orders) on subdomain/custom domain (sales analytics: FR-RPT-10) |

---

## 8. Cross-Cutting Platform Requirements (A–S)

### A. Business Onboarding & Setup Wizard
| Step | Content | Pri |
|---|---|---|
| 1 | Business registration (owner account: name, email, phone, password, OTP verification) | MVP |
| 2 | Business type selection (salon, clinic, consultant, spa, retail, …) → suggests modules + default settings template | MVP |
| 3 | Business information (legal/display name, GSTIN optional, address, timezone, currency) | MVP |
| 4 | Module selection (dependencies auto-added and explained) | MVP |
| 5 | Plan selection + **free trial activation** (no card at MVP) | MVP |
| 6 | Branch configuration (first branch + working hours) | MVP |
| 7 | User invitation (optional, skippable) | MVP |
| 8 | Logo & branding | MVP |
| 9 | Domain configuration (subdomain slug at MVP; custom domain at CR) | MVP / CR |
| 10 | Initial business settings (tax mode, invoice prefix, booking rules) | MVP |
| — | **Onboarding progress tracking** (resume later, checklist on dashboard) | MVP |
| — | **Automatic provisioning** in one DB transaction: tenant, owner membership, system roles copied, trial subscription, entitlements computed, default branch, default settings, sample services per business type (optional), welcome notification | MVP |

### B. Subscription Usage & Quota Management
- **Centralised `UsageService`** for all modules. Metrics (configurable list in `usage_metrics`): users, branches, products, orders/month, appointments/month, customers, storage bytes, API calls/month, active modules, monthly transaction value/count, SMS/WhatsApp messages.
- **Two metric types:** *gauge* (current count: users, branches, storage) and *period counter* (per month: appointments, orders, API calls, messages).
- **Limits** in `plan_limits` + per-tenant overrides (`tenant_limit_overrides`) + add-on packs. **Never hardcoded.**
- **Enforcement:** checked in the service layer **inside the same transaction** as the create operation (prevents races). Soft limit → warning, hard limit → block with an upgrade message.
- **Usage alerts** at configurable thresholds (e.g. 80%, 100%) → notification + banner. **Upgrade notifications**.
- **Grace periods** (configurable) for over-limit and expired subscriptions.
- **Subscription history** (every plan/status change stored as an event).
- Daily reconciliation job recomputes gauges from the source tables, to correct any drift.

### C. Audit Logs & Activity Tracking
- Centralised `AuditService.record()` + DB triggers for critical tables (defence in depth).
- Tracked: login/logout, failed logins, create/update/delete, approvals, subscription changes, permission/role changes, domain changes, inventory movements, order status changes, payment status changes, data exports, support-session access, settings changes.
- Recorded: `tenant_id, actor_user_id, actor_type (user/platform_admin/system/api_key), action, entity_type, entity_id, changes (before/after diff, sensitive fields removed), ip, user_agent, request_id, occurred_at (UTC)`.
- **Append-only:** no UPDATE/DELETE grants. Tenant users can only **read** their tenant's logs (if they have the permission). Nobody can modify them.
- **Redaction list:** passwords, tokens, OTPs, API secrets, payment card/UPI details, webhook secrets, clinical data never stored.
- Retention configurable (default 2 years hot; archive later). Partition by month when volume grows.

### D. Customer Support & Help Centre
- Tickets: categories, priorities, statuses (`open, pending_customer, pending_internal, resolved, closed`), assignment to platform support agents, customer comments, attachments (signed URLs), **internal notes** (never visible to tenants), ticket history, satisfaction feedback.
- Super Admin / Support Admin manage tickets **across tenants**. Tenants see only their own.
- FAQs + help centre articles (Markdown, categories, search), managed by the platform. Contextual help links in the app.
- SLA timers per priority (CR basic, ENT contractual).

### E. Import & Export Management
- Reusable `ImportService` / `ExportService` used by all modules (products, customers, suppliers, inventory opening stock, services, orders where appropriate).
- Excel + CSV import. Excel, CSV, PDF export.
- **Import templates** (downloadable), **field mapping** (saved per tenant), **data validation** (Zod schema per entity), **duplicate detection** (by configured unique keys: phone, email, SKU), **import preview** (first N rows + all errors), **error report** (downloadable file with row and error), **import history**.
- **Commit strategy:** small files run as one transaction, all or nothing. Large files go to background processing in **defined batches** with a final summary (`rows_total, rows_succeeded, rows_failed`) and an error file. An import is **never** partially committed without its result being reported.
- Idempotent re-run (import job ID). CSV formula-injection protection on export.

### F. Notification Management
- Centralised `NotificationService` → `notifications` outbox → channel providers.
- Channels: email (Resend), SMS, WhatsApp, in-app, push (future).
- **Templates** per event + channel + language, with variables. Platform defaults, overridable per tenant. **Tenant branding** applied.
- **Preferences:** tenant-level channel enablement + user-level preferences + customer consent (marketing vs transactional).
- **Delivery tracking** (`queued, sent, delivered, failed, bounced`), via provider webhooks.
- **Retry** with exponential backoff, dead-letter + alert.
- **Scheduled notifications** (reminders), cancelled automatically when the appointment changes.
- **Notification history** per customer and user.
- Usage-metered (SMS/WhatsApp count toward quotas/credits).

### G. Multi-Language, Currency & Timezone
- UTC storage (`timestamptz`). Display in **branch timezone → tenant timezone → user preference**.
- Language selection + translation management (`next-intl`-style message catalogues; tenant-editable labels in ADV). English at MVP, structure ready from Phase 1.
- Currency configuration per tenant (INR default), `Intl.NumberFormat` formatting, decimal-safe maths (`numeric` in DB, decimal library in TS; never JS float for money).
- Regional settings: date format, first day of week, number format, financial year start.

### H. Tax & Financial Configuration
- Invoice numbers: max **16 characters** (letters, digits, `/`, `-`), unique per GSTIN per financial year. Branches in the same state share a GSTIN, so each branch needs its own prefix.
- GST: GSTIN per branch, state code, **place of supply** → CGST+SGST (intra-state) vs IGST (inter-state), HSN (goods) / SAC (services), composition-scheme flag (bill of supply).
- **Tax-inclusive and tax-exclusive pricing** (tenant default + per item).
- **Configurable tax rates** and tax groups (no hardcoded 5/12/18/28%).
- Financial documents (invoices, payments, discounts, credit notes, refunds) are specified in FR-CORE-05–09. Debit notes: ADV. GST reports: FR-RPT-08.
- Rounding rules configurable (line-level vs invoice-level, round-off line).
- Extensible: `tax_regimes` abstraction (`IN_GST` first; VAT/sales tax later) behind a `TaxCalculator` interface.
- E-invoicing (IRN) / e-way bill: ENT/ADV, depending on customer turnover.

### I–L. Advanced Module Features
Covered in §7.4 (Appointments), §7.5 (CRM), §7.9 (Inventory), §7.10 (E-commerce) with priority tags.

### M. Integration & API Management (ADV)
- **API keys:** scoped (permission subset), tenant-bound, hashed at rest (only a prefix is shown), expiry, rotation, last-used tracking, revoke.
- **Webhooks:** endpoints, event subscriptions, HMAC-SHA256 signatures with timestamp, delivery history, retries with backoff, manual redeliver, auto-disable after repeated failures.
- **Integration logs**, external app configuration (e.g. tenant's own Razorpay keys, WhatsApp number). Secrets stored encrypted (**Supabase Vault**).
- **API documentation:** OpenAPI generated from Zod schemas.
- **Rate limiting** per API key + per IP. **Idempotency keys** for payments and all retryable POSTs.

### N. Backup, Recovery & Data Portability
- Automated DB backups (Supabase paid plan) + **PITR** for production. Storage backups via a scheduled copy job.
- Backup retention policy, documented **DR plan** (RPO/RTO), **quarterly restore test** into a scratch project.
- 💡 We will **not claim backups are available** until they have been configured **and a restore has been tested** (Definition of Done for Phase 14).
- Tenant data export (ZIP of CSV/JSON + files), data portability.
- Data retention policies (per data type), **account deletion workflow** (request → confirm → grace period → anonymise/delete → keep statutory financial records) + **deletion audit history**. This is the **only** path that deletes business data (subscription expiry never does, see §17).

### O. Monitoring & Application Health
- Error monitoring + tracing (Sentry), structured JSON logs (`request_id, tenant_id, user_id, route, duration`).
- API performance (p95 per route), DB performance (Supabase query performance + slow-query review), background job monitoring (queue depth, failures, age).
- Alerts: failed payments/webhooks, failed notifications, job failures, error spikes, **domain & SSL expiry/verification failures**, DB CPU/connections.
- `/api/health` (liveness) and `/api/health/ready` (DB + queue) endpoints. External uptime monitor.
- System health dashboard in Super Admin.

### P. Security & Compliance
All security controls are listed in §26.1 and compliance items in §26.2. Retention and deletion controls are in §8.N.

### Q. Feature Flags & Product Configuration
- `feature_flags` (key, description, default, type: release/beta/ops/kill-switch) + `feature_flag_rules` (scope: global / plan / tenant; rollout %; beta tenant list).
- Evaluation order: **tenant override → plan rule → percentage rollout (stable hash of tenant_id) → default**.
- Super Admin UI. Cached evaluation.
- **Four separate checks, never merged** (see §14): subscription entitlement → tenant module activation → feature flag → user permission.

### R. Testing & QA
See §30. CI blocks deployment when critical tests fail.

### S. Production Deployment & DevOps
See §21.

---

## 9. Non-Functional Requirements

| ID | Quality | Requirement / target |
|---|---|---|
| NFR-01 | Secure | Zero cross-tenant access (release blocker). OWASP ASVS L2 target. Least privilege |
| NFR-02 | Scalable | Design for 10× year-1 load: ~5,000 tenants, ~50 users/tenant, tables up to 50M rows (appointments, transactions, notifications, audit) with partitioning plan |
| NFR-03 | Performance | API p95 < 400 ms CRUD, slot search < 500 ms, dashboard < 2 s, LCP < 2.5 s on 4G |
| NFR-04 | Reliable | 99.5% (MVP) → 99.9% (ENT). Atomic money/stock/booking operations. Idempotent retries |
| NFR-05 | Maintainable | Strict TS, module boundaries enforced by lint rules, ADRs, documented API/DB |
| NFR-06 | Modular | Each module = folder with public interface. Modules switchable by configuration |
| NFR-07 | Extensible | New vertical = new module folder + seed rows (permissions, features, nav), not core changes |
| NFR-08 | Responsive | Mobile-first layouts. Works at 360px width |
| NFR-09 | Accessible | WCAG 2.1 AA target |
| NFR-10 | Mobile-ready | All business logic behind `/api/v1` REST + Bearer auth |
| NFR-11 | Observable | Logs, metrics, traces, alerts (§8.O) |
| NFR-12 | Recoverable | RPO ≤ 5 min (PITR), RTO ≤ 4 h, tested |
| NFR-13 | Privacy | DPDP-aligned, data minimisation, consent, export, deletion |
| NFR-14 | Cost-efficient | Infrastructure cost < 10% of revenue at scale. Serverless + shared DB |

---

## 10. Assumptions & Missing Requirements

| # | Topic | Assumption / recommended default | ❓ |
|---|---|---|---|
| A1 | Market | India first: INR, GST, IST display, Razorpay | |
| A2 | Hosting region | Supabase **Mumbai** region; Vercel functions pinned to Mumbai (`bom1`) | |
| A3 | Multi-business users | One login, many tenant memberships, tenant switcher | |
| A4 | Customer identity | Separate from staff. Phone OTP. One login across businesses, separate customer record per tenant | |
| A5 | Counter billing | A POS-style billing screen is needed (salons bill at the counter) | ✅ added |
| A6 | Offline mode | Not in MVP; revisit for mobile | |
| A7 | Accounting | Out of scope. Exports for accountant; Tally/Zoho integration ADV | |
| A8 | Two payment flows | (1) Tenant → Platform (subscriptions, platform Razorpay account). (2) Customer → Tenant (bookings, orders) needs **tenant's own Razorpay account** (keys stored in Vault) or **Razorpay Route**. Platform must not hold tenants' money without the proper setup | ❓ |
| A9 | Data retention | Business data kept while account exists. Financial records kept for the statutory period (assume 8 years) even after deletion, anonymised where possible | Confirm with CA |
| A10 | Support access | Only via consented, time-boxed, audited support sessions | |
| A11 | Notifications consent | Transactional (reminders, invoices) allowed. Marketing needs opt-in | |
| A12 | Booking portal in MVP | Basic guest booking included (key value for salons), as scoped in §5.1. Confirmed via §34 Q1 | |
| A16 | Guest booking abuse | Every guest booking creates/updates a customer record, so CAPTCHA alone is not enough. Guest bookings require **phone OTP** (or stay `pending` until confirmed by the business), plus per-IP and per-phone rate limits | |
| A13 | Sales orders vs e-commerce orders | One `orders` table with `channel` (pos / online / b2b) | |
| A14 | Staff = user? | Staff profile is separate and may optionally link to a login user | |
| A15 | Approvals | Simple single-level approvals in ADV. Multi-level in ENT | |

**Missing business requirements to decide later (not blocking the MVP):** no-show fees, tips/gratuity, gift cards/vouchers, customer wallet/advance balance, staff attendance/payroll, multi-staff services (two staff per appointment), resource booking (rooms/chairs/equipment), group/class bookings, Google Calendar sync, Google Reserve / "Book" buttons, referral programme, reseller/partner model, platform-level affiliate commissions.

💡 **Resources (rooms/chairs/machines)** and **multi-staff services** are already designed into the MVP schema (§24.4: `resources`, `appointment_services` with its own exclusion constraint). They are cheap now and expensive to retrofit, and spas/clinics commonly need them.

---

# PART C – ARCHITECTURE

## 11. Recommended Final Architecture

**Recommendation:** A **modular monolith** in **one Next.js application** on Vercel, with **Supabase** as the data/auth/storage platform. All business logic sits in **domain modules** behind service interfaces, and is exposed through **versioned REST APIs** (and Server Actions for the web UI, which call the same services). There is a **small Node.js worker** for background jobs once needed. Tenant isolation is enforced at three layers: **Guard (API) → RLS (DB) → composite tenant foreign keys (DB schema)**.

### 11.1 System Architecture Diagram

```mermaid
flowchart TB
    subgraph Clients
        SA[Super Admin Portal<br/>admin.platform]
        WS[Business Workspace<br/>app.platform<br/>Owner / Admin / Branch Mgr / Staff]
        BP[Booking Portal<br/>slug.platform/book or custom domain]
        ST[Online Store<br/>slug.platform or custom domain]
        MA[Mobile App - future<br/>React Native + Expo]
        EXT[External Integrations<br/>API keys]
    end

    subgraph Vercel["Vercel (Mumbai region) — Next.js Modular Monolith"]
        PX[Proxy / Middleware<br/>hostname → context, session refresh,<br/>no business logic]
        RSC[App Router UI<br/>RSC + Client Components<br/>TanStack Query]
        SACT[Server Actions]
        API[REST Route Handlers<br/>/api/v1/*]
        subgraph MOD["Domain Modules (src/modules)"]
            P1[platform: tenants, users, rbac,<br/>subscriptions, usage, flags, domains, audit]
            P2[core: customers, staff, services,<br/>catalog, tax, billing, payments, files]
            P3[appointments]
            P4[crm]
            P5[reporting]
            P6[notifications]
            P7[inventory]
            P8[ecommerce]
            P9[salon / clinic]
            P10[support / integrations / import-export]
        end
        CRON[Vercel Cron]
    end

    subgraph Supabase["Supabase (Mumbai)"]
        AUTH[Auth<br/>email, phone OTP, MFA, hooks]
        PG[(PostgreSQL<br/>RLS, SQL functions,<br/>exclusion constraints)]
        STO[Storage<br/>private, tenant-scoped]
        RT[Realtime<br/>calendar updates]
        QUE[Queues pgmq + pg_cron]
        VAULT[Vault<br/>tenant secrets]
    end

    WK[Node.js Worker<br/>notifications, imports, exports,<br/>reports, webhooks out]

    subgraph Third["Third-party services"]
        RZP[Razorpay]
        STR[Stripe - later]
        RES[Resend]
        SMS[SMS provider - DLT]
        WA[WhatsApp BSP]
        VDA[Vercel Domains API]
        SEN[Sentry]
    end

    SA & WS & BP & ST & MA & EXT --> PX
    PX --> RSC & API
    RSC --> SACT --> MOD
    API --> MOD
    MOD --> PG & AUTH & STO & VAULT
    MOD --> QUE --> WK
    RSC -.subscribe.-> RT
    CRON --> API
    WK --> RES & SMS & WA
    RZP -- signed webhooks --> API
    MOD --> RZP & VDA
    Vercel -.errors.-> SEN
    WK -.errors.-> SEN
```

### 11.2 Layering Inside Each Request

```
Proxy (host → public tenant context or app/admin host; refresh session)
 → Route Handler / Server Action      thin: parse, Zod-validate, call service, map errors
 → Guard  requireAccess(ctx, {module, feature?, permission, branchId?})
 → Service (use case)                 business rules, quota check, audit, emit domain events
 → Repository / SQL function (RPC)    data access with the USER's JWT → RLS active
 → PostgreSQL                         RLS + constraints = final safety net
```

**Rules**
1. UI components and route handlers contain **no business logic**.
2. Web Server Actions and REST handlers call **the same services**. That is how mobile reuse comes for free.
3. Modules talk to each other **only through their public `index.ts`** or through domain events. They never touch another module's tables directly (enforced by an ESLint boundaries rule).
4. Multi-record atomic operations (booking, invoice, stock movement, provisioning, subscription change) run as **one Postgres function** = one transaction.
5. The service-role (secret) key is used only in `lib/supabase/admin.ts` (marked `server-only`), and only by webhooks, cron and the worker. Every such query filters by `tenant_id` explicitly and is covered by tests.

---

## 12. Application Module Diagram & Dependency Matrix

### 12.1 Module Diagram

```mermaid
flowchart BT
    PLAT[Platform Core<br/>tenants · auth · RBAC · subscriptions · usage<br/>feature flags · domains · branding · audit]
    NOTIF[Notifications]
    IMPEX[Import / Export]
    CORE[Shared Business Core<br/>customers · staff · services · products catalogue<br/>tax · invoices · payments · files]

    APT[Appointments]
    CRM[CRM]
    RPT[Reports & Analytics]
    SAL[Salon pack]
    CLN[Clinic pack]
    CREC[Clinical Records<br/>future]
    INV[Inventory]
    EC[E-commerce + Store]
    INT[Integrations & API]
    SUP[Support & Help Centre]

    CORE --> PLAT
    CORE --> NOTIF
    NOTIF --> PLAT
    IMPEX --> PLAT
    SUP --> PLAT
    INT --> PLAT
    APT --> CORE
    CRM --> CORE
    RPT --> CORE
    INV --> CORE
    EC --> CORE
    EC --> INV
    SAL --> APT
    CLN --> APT
    CREC --> CLN
    SAL -.optional.-> INV
```

### 12.2 Module Dependency Matrix

`R` = **requires** (hard, enforced on activation) · `O` = optional integration (extra features when both active) · `—` none.
Stored in `module_dependencies` (configurable by Super Admin). The values below are the seeded defaults.

| Module ↓ needs → | Platform | Core | Appointments | Clinic | CRM | Reports | Inventory | E-com | Notifications |
|---|---|---|---|---|---|---|---|---|---|
| Business Admin | R | — | — | — | — | — | — | — | — |
| Core | R | — | — | — | — | — | — | — | R |
| Appointments | R | R | — | — | O | O | — | — | R |
| CRM | R | R | O | — | — | O | O | O | R |
| Reports | R | R | O | — | O | — | O | O | — |
| Salon | R | R | **R** | — | O | O | O | — | R |
| Clinic | R | R | **R** | — | O | O | O | — | R |
| Clinical Records | R | R | R | **R** | — | — | — | — | — |
| Inventory | R | R | — | — | O | O | — | O | R |
| E-commerce | R | R | — | — | O | O | **R** (default; ❓) | — | R |
| Integrations | R | R | O | — | O | O | O | O | — |

> ⚠️ **Note:** Your document says "E-commerce can require Inventory, Products and Orders". Products and Orders live in **Core / shared tables**, so they are always present. Inventory is seeded as a **hard dependency of E-commerce** (configurable). If you later want a "simple online store without stock tracking", Super Admin can change it to optional, and E-commerce falls back to an `is_in_stock` flag.

**Bundles (seeded, editable):** `ecom_inventory`, `inventory_crm`, `salon_suite` (salon + appointments + inventory), `clinic_suite` (clinic + appointments + crm), `commerce_pro` (ecommerce + inventory + crm + reporting).

---

## 13. Multi-Tenancy & Tenant Isolation (RLS Strategy)

### 13.1 Model
- **Shared database, shared schema, `tenant_id uuid not null`** on every tenant-owned table.
- Branch-level data also carries `branch_id`. **Branch scoping is enforced in the Guard and service layer**. RLS enforces tenant isolation, plus branch checks on selected sensitive tables.
- **Composite foreign keys:** each tenant table has `unique (tenant_id, id)`. Children reference `(tenant_id, parent_id) → parent(tenant_id, id)`. The **database itself rejects** an appointment of tenant A pointing to a customer of tenant B.

### 13.2 Active Tenant Resolution
- **Workspace (`app.`):** the client sends `X-Tenant-Id` (from the tenant switcher; stored in a cookie for the web). The Guard **re-verifies an active `tenant_users` row** for `auth.uid()` on every request. A tenant ID from the browser is never trusted on its own.
- **Public (store/booking):** the tenant comes from the **verified hostname** (§18). Public reads go through **security-definer SQL functions** that expose only public fields (`public_get_services(slug)`, `public_get_slots(...)`, `public_create_booking(...)`). Anonymous users get **no direct table access**.
- **Mobile:** same header + `Authorization: Bearer <jwt>`.

### 13.3 RLS Pattern (illustrative; final SQL comes in Phase 2)

```sql
-- Set-based membership helper: returns the caller's active tenant IDs.
-- It takes no row-dependent argument, so `tenant_id in (select ...)` is evaluated
-- ONCE per statement (initPlan) instead of once per row.
create function app_private.current_user_tenant_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select tu.tenant_id from public.tenant_users tu
  where tu.user_id = (select auth.uid())
    and tu.status = 'active';
$$;

-- Same idea for permissions: tenant IDs where the caller holds p_perm.
create function app_private.tenant_ids_with_permission(p_perm text) returns setof uuid ...;

alter table public.appointments enable row level security;
create policy appointments_select on public.appointments for select to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()));
create policy appointments_insert on public.appointments for insert to authenticated
  with check (tenant_id in (select app_private.current_user_tenant_ids()));
create policy appointments_update on public.appointments for update to authenticated
  using (tenant_id in (select app_private.current_user_tenant_ids()))
  with check (tenant_id in (select app_private.current_user_tenant_ids()));
-- No DELETE policy: soft delete / cancel only.
-- ⚠️ Avoid `(select fn(tenant_id))`: because it depends on the row's tenant_id it is
-- NOT cached and runs per row.
```

### 13.4 RLS Rules
1. RLS **enabled on every table** in exposed schemas. A **CI test fails** if any table lacks RLS or policies.
2. `auth.uid()` always wrapped as `(select auth.uid())` for performance.
3. Index on `tenant_id` (leading column of composite indexes) on every tenant table.
4. Sensitive tables (payments, audit, clinical, API keys, integration secrets) also check `tenant_id in (select app_private.tenant_ids_with_permission('<perm>'))` in RLS.
5. **Platform tables** (`plans`, `modules`, `feature_flags`) are readable by authenticated users (non-secret config) and writable only via platform-admin functions.
6. **Audit tables:** insert via security-definer function only. Select by tenant member with `audit.view`. No update/delete for anyone.
7. **Storage RLS:** path `{tenant_id}/{module}/{entity}/{uuid}.{ext}`. Policies check the first path segment against membership. Private buckets. Downloads via short-lived signed URLs.
8. **Platform admins do not bypass RLS** in the app. Cross-tenant admin views use dedicated security-definer functions that check `platform_admins` + MFA (aal2) and write an audit row.
9. Every tenant table is documented in `docs/database/rls-policies.md` and has a **pgTAP isolation test** (tenant A user cannot select/insert/update tenant B rows; anon gets nothing).
10. Policies always use the **set-based** form `tenant_id in (select helper())`, never a per-row function call that takes `tenant_id` as an argument (it cannot be cached and runs once per row).

---

## 14. Authorisation Design

Your requirement: *keep module activation, feature entitlements and user permissions as separate authorisation checks.*

```mermaid
flowchart LR
    R[Request] --> A{1. Authenticated?}
    A -- no --> X401[401]
    A -- yes --> M{2. Active tenant member?<br/>tenant active?}
    M -- no --> X403a[403]
    M -- yes --> S{3. Subscription status<br/>allows this action?<br/>active / trial / grace / read_only}
    S -- no --> X402[402 / renewal message]
    S -- yes --> E{4. ENTITLEMENT<br/>module in subscription?}
    E -- no --> X403b[403 upgrade message]
    E -- yes --> T{5. ACTIVATION<br/>tenant enabled module?}
    T -- no --> X403c[403 module disabled]
    T -- yes --> F{6. FEATURE FLAG<br/>feature on for tenant?}
    F -- no --> X404[404 / hidden]
    F -- yes --> P{7. PERMISSION<br/>role grants action?}
    P -- no --> X403d[403]
    P -- yes --> B{8. BRANCH SCOPE}
    B -- no --> X403e[403]
    B -- yes --> Q{9. QUOTA<br/>create actions only}
    Q -- exceeded --> X402q[402 QUOTA_EXCEEDED<br/>upgrade message]
    Q -- ok --> OK[Service executes<br/>RLS re-checks tenant]
```

| Check | Answers | Source | Changed by |
|---|---|---|---|
| Entitlement | "Has the tenant **paid for** this module/feature?" | `tenant_entitlements` (computed from subscription + add-ons) | Billing / Super Admin |
| Activation | "Has the tenant **turned on** this module?" | `tenant_modules.is_enabled` | Tenant admin |
| Feature flag | "Is this feature **released** for this tenant?" | `feature_flags` + rules | Super Admin / engineering |
| Permission | "Is **this user allowed** to do this action?" | roles → permissions | Tenant admin |
| Quota | "Is the tenant **within its limits**?" | `usage_counters` vs `plan_limits` | Usage service |

The same evaluation result also drives **navigation**: a menu item shows only if checks 4–7 pass for the "view" permission.

---

## 15. RBAC Design & Role-Permission Matrix

### 15.1 Model
- **Permission key format:** `{module}.{resource}.{action}`, e.g. `appointments.appointment.create`.
- **Actions:** `view, create, update, delete, export, approve, manage` (`manage` = settings/configuration of that resource, and implies the others only if explicitly granted).
- Permissions are **seeded from the module registry** (code defines what exists; DB defines who has what).
- **System role templates** are copied into each tenant at provisioning (`is_system = true`, locked for Owner). Tenants can clone them into **custom roles** (CR).
- A user can hold **multiple roles**. Effective permissions = union.
- **Branch scope** on the membership (`all_branches` or a list of branches).
- **Platform roles** (Super Admin, Support Admin) live in separate tables (`platform_admins`, `platform_role_permissions`) and are **never mixed** with tenant roles.
- Guard rails: nobody can grant permissions they don't hold. Owner cannot be demoted except by ownership transfer. The last Owner cannot be removed. All changes are audited.

### 15.2 Tenant Role-Permission Matrix (default seed)

Legend: **V** view · **C** create · **U** update · **D** delete · **E** export · **A** approve · **M** manage · (B) = assigned branches only · — = no access

| Resource | Owner | Biz Admin | Branch Mgr | Staff | Accountant | Inventory Mgr | Sales Exec |
|---|---|---|---|---|---|---|---|
| Business profile & settings | VUM | VUM | V | — | V | — | — |
| Subscription & billing (platform) | VUM | V | — | — | V | — | — |
| Branches | VCUDM | VCUD | V(B)U(B) | V(B) | V | V | V |
| Users & invitations | VCUDM | VCUD | V(B)C(B) | — | — | — | — |
| Roles & permissions | VCUDM | VCUD | — | — | — | — | — |
| Module configuration | VM | VM | — | — | — | — | — |
| Customers | VCUDEM | VCUDE | VCUE(B) | VCU(B) | VE | V | VCUE |
| Services catalogue | VCUDM | VCUD | VU(B) | V | V | — | V |
| Staff profiles & schedules | VCUDM | VCUD | VCU(B) | V(own) | V | — | — |
| Staff leave | VCUDA | VCUDA | VCA(B) | VC(own) | V | — | — |
| Appointments | VCUDE | VCUDE | VCUDE(B) | VCU(B) | VE | — | VCU |
| Booking policies | VM | VM | V | — | — | — | — |
| Invoices / billing | VCUEA | VCUEA | VCU(B) | VC(B) | VCUEA | — | VC |
| Payments | VCUE | VCUE | VC(B) | VC(B) | VCUE | — | VC |
| Refunds / credit notes | VCA | VCA | VC(B) | — | VCA | — | — |
| Discounts above limit | A | A | A(B) | — | — | — | — |
| CRM notes / tags / follow-ups | VCUD | VCUD | VCUD(B) | VC(B) | V | — | VCUD |
| Products | VCUDEM | VCUDE | V(B) | V | V | VCUDE | V |
| Stock / inventory transactions | VE | VE | VC(B) | V(B) | VE | VCE | V |
| Stock adjustments | VCA | VCA | VC(B) | — | V | VCA | — |
| Purchase orders / suppliers | VCUDEA | VCUDEA | VC(B) | — | VEA | VCUDE | — |
| Orders (sales / online) | VCUDE | VCUDE | VCU(B) | VCU(B) | VE | V | VCUE |
| Reports | VE | VE | VE(B) | — | VE | VE (inventory) | V (sales) |
| Staff commissions (Salon) | VEM | VEM | VE(B) | V(own) | VE | — | — |
| Patients (Clinic) | VCUD | VCUD | VCU | VCU | — | — | — |
| Audit logs | V | V | — | — | — | — | — |
| Import / export jobs | VCE | VCE | VC(B) | — | E | VCE | VC |
| Integrations & API keys | VCUDM | VCUD | — | — | — | — | — |
| Notification templates/prefs | VUM | VUM | V | V(own) | — | — | — |
| Support tickets | VCU | VCU | VC | VC | VC | VC | VC |

**Customer (portal role):** view/update own profile, view/create/cancel/reschedule own appointments (within policy), place/view own orders, wishlist, reviews, own invoices.

### 15.3 Platform Role Matrix

| Capability | Super Admin | Support Admin |
|---|---|---|
| Tenants (view / suspend / activate) | VCUDM | V |
| Plans, modules, pricing, feature flags | VCUDM | V |
| Subscriptions, payments, refunds | VCUDA | V |
| Revenue analytics | V | — |
| Platform users | VCUDM | — |
| Support tickets | VCUDM | VCU |
| Support session into tenant | A (approve) | C (request, needs tenant consent) |
| Audit logs (all tenants) | VE | V (own actions + tickets) |
| System configuration | M | — |

---

## 16. Subscription & Billing Architecture

### 16.1 Configuration Model

```mermaid
flowchart LR
    MOD[modules] --> PM[plan_modules]
    PL[plans] --> PM
    PL --> PP[plan_prices<br/>monthly / yearly, currency]
    PL --> PF[plan_features]
    PL --> PLIM[plan_limits]
    MOD --> MP[module_prices<br/>add-on pricing]
    PL & MP --> SUB[subscriptions]
    SUB --> SI[subscription_items<br/>base plan + add-on modules + quota packs]
    SUB & SI & TLO[tenant_limit_overrides] --> ENT[tenant_entitlements<br/>computed]
    ENT --> GUARD[Guard + UsageService]
```

- `recompute_entitlements(tenant_id)` (SQL function) runs after **every** subscription change. The result is a flat table: `module_key, features jsonb, limits jsonb, source, valid_until`.
- **Dependencies are auto-resolved:** buying Salon automatically entitles Appointments (included or priced, per configuration).

### 16.2 Subscription Lifecycle (state machine)

```mermaid
stateDiagram-v2
    [*] --> trialing: signup + trial plan
    trialing --> active: payment verified (webhook)
    trialing --> expired: trial ends, no payment
    active --> past_due: renewal charge failed
    past_due --> active: retry succeeds
    past_due --> grace: retries exhausted
    grace --> active: payment received
    grace --> read_only: grace period ends
    read_only --> active: payment received
    read_only --> suspended: read-only period ends
    suspended --> active: payment / admin reactivation
    active --> active: tenant cancels → cancel_at_period_end = true (can be undone)
    active --> expired: period ends with cancel_at_period_end = true
    expired --> [*]: resubscribe creates a NEW subscription row
    suspended --> closed: deletion workflow
```

| Status | Access |
|---|---|
| trialing, active | Full (within entitlements) |
| past_due, grace | Full + banner, owner notified |
| read_only | View + export only. No creates/updates (bookings from portal disabled) |
| suspended, expired | Login → billing page only. **Data preserved** |
| closed | Deletion workflow (§8.N) |

- **Cancellation** is not a status. It is the `cancel_at_period_end` flag on an `active` subscription. The tenant keeps full access until `current_period_end`, then the status becomes `expired`. Undoing the cancellation just clears the flag.
- **One live subscription per tenant:** every status except `expired` and `closed` counts as live (enforced by a partial unique index). Resubscribing after expiry creates a new row; the old row stays as history.

All durations (trial, grace, read-only) are configurable per plan.

### 16.3 Razorpay Payment Flow (platform subscriptions)

```mermaid
sequenceDiagram
    participant U as Tenant Owner
    participant APP as MakerZone API
    participant RZ as Razorpay
    participant WH as Webhook Handler
    participant DB as Postgres

    U->>APP: Choose plan + add-ons
    APP->>DB: Create pending subscription_change (amount computed server-side)
    APP->>RZ: Create subscription / order
    RZ-->>APP: subscription_id / order_id
    APP-->>U: Open Razorpay Checkout
    U->>RZ: Pay
    RZ-->>U: Payment response (handler)
    U->>APP: Verify signature (UX only — NOT activation)
    RZ->>WH: Webhook (subscription.charged / payment.captured)
    WH->>WH: Verify HMAC on raw body
    WH->>DB: INSERT webhook_events(event_id) ON CONFLICT DO NOTHING
    WH->>DB: rpc apply_subscription_payment() (one transaction)
    DB->>DB: subscription active, invoice + payment rows, recompute_entitlements
    WH-->>RZ: 200
    DB-->>U: Realtime / poll → workspace unlocked
```

- **Activation only from verified webhooks** (your requirement). The frontend response only improves UX.
- **Idempotency:** `webhook_events (provider, event_id) unique`. Handlers are safe to re-run.
- **Reconciliation cron:** daily pull of Razorpay payments/subscriptions to catch missed webhooks.
- **Upgrade:** immediate, prorated charge (configurable). **Downgrade:** at period end. If current usage exceeds the new limits, the downgrade is blocked or the user is asked to reduce usage first.
- **Platform invoices** (`subscription_invoices`) with GST, gap-free numbering, PDF, credit notes for refunds/downgrades.
- **Separate from tenant billing:** customer→tenant invoices live in `invoices` (Core). See §25 conflict D3.
- **Stripe later** behind the same `PaymentProvider` interface (`createCheckout`, `verifyWebhook`, `parseEvent`, `refund`).

---

## 17. Dynamic Module Configuration

**When a tenant subscribes to a module** (your 5 steps, implemented):
1. **Verify subscription**: webhook-verified payment or Super Admin assignment.
2. **Activate**: `recompute_entitlements()` → insert/enable `tenant_modules` (auto-enable on purchase; tenant can disable).
3. **Enable navigation**: nav built at runtime from `registry.ts` filtered by entitlement + activation + flags + permissions.
4. **Grant permissions**: module permissions become effective. System roles get the module's default permissions (seeded `role_template_permissions`). Custom roles are left untouched (admin assigns).
5. **Available in workspace**: module routes pass the Guard. A module **onboarding checklist** is shown.

**When a subscription expires or a module is removed:**
1. **Prevent new access**: entitlement removed → Guard returns 403 with an upgrade/renew message, and the nav item shows a "locked" state.
2. **Preserve data**: no deletes and no cascades from entitlement tables to business data.
3. **Renewal/upgrade message**: consistent `MODULE_NOT_ENTITLED` error code → UI renders an upgrade card.
4. **Never auto-delete customer business data**: only the explicit, audited account deletion workflow deletes data.
5. **Read-only access to historical data** (configurable): e.g. view and export past appointments for 90 days after removal.

**Module registry (code) ↔ modules table (DB):**
```ts
// src/modules/registry.ts (shape only)
export const moduleRegistry = [{
  key: 'appointments',
  dependsOn: ['core'],
  permissions: ['appointments.appointment.view', ...],
  features: ['appointments.recurring', 'appointments.waitlist', ...],
  usageMetrics: ['appointments_per_month'],
  nav: [{ label: 'Calendar', href: '/app/appointments', permission: 'appointments.appointment.view' }],
}];
```
A seed/sync script upserts modules, permissions, features and metrics from the registry. Prices, plans and limits stay **DB-only** (Super Admin).

---

## 18. Domain Routing & White Label

### 18.1 Hostname Resolution

```mermaid
flowchart LR
    H[Host header] --> N[normalise: lowercase,<br/>strip port, punycode]
    N --> K{known platform host?}
    K -- app. --> W[Workspace: tenant from membership + X-Tenant-Id]
    K -- admin. --> AD[Super Admin: platform_admins + MFA]
    K -- www./help. --> MK[Marketing / help centre]
    K -- no --> SUB{"&lt;slug&gt;.platform?"}
    SUB -- yes --> TS[tenant by slug<br/>status active]
    SUB -- no --> CD{tenant_domains:<br/>verified AND active?}
    CD -- yes --> TC[tenant by domain]
    CD -- no --> NF[404 page<br/>never fall back to a tenant]
    TS & TC --> PUB[Store / Booking / Branded login<br/>tenant context = public, read via public SQL functions]
```

- **Centralised `HostnameResolver`** with a short-TTL cache, invalidated on domain change.
- A Host header is **never trusted** unless it matches a verified, active record.

### 18.2 Custom Domain Lifecycle
`pending_verification` → (DNS TXT `_makerzone-verify.<domain>` = token; checked by a cron job) → `verified` → add to Vercel project via **Vercel Domains API** → `ssl_pending` → `active` → (optional) `is_primary` → `removing` → `removed`.
- Replacement: add new → verify → set primary → remove old.
- **Removal cleanup:** delete from Vercel immediately to prevent **subdomain takeover**. Periodic re-verification (TXT still present, DNS still pointing at us), otherwise alert and deactivate.
- SSL/expiry monitoring alerts (§8.O).

### 18.3 White Label
- `tenant_branding`: app name, logo, favicon, primary/secondary colours, email sender name, invoice footer, theme (light/dark default).
- Applied to: booking portal, store, branded login page, emails (templates take branding variables), PDF invoices, notification templates.
- **Branded auth emails:** Supabase **Send Email Hook** → our handler → Resend with tenant branding.
- **No custom CSS/HTML/JS** (XSS risk). Structured settings only.
- 💡 The workspace stays on `app.` (single host), which keeps sessions simple. A white-label workspace host for Enterprise can come later through the same resolver.

---

## 19. API Architecture & Endpoint Catalogue

### 19.1 Conventions
- Base: `/api/v1`. JSON. Resource-oriented REST. Nouns in plural, kebab-case.
- **Auth:** Supabase session cookie (web) or `Authorization: Bearer <jwt>` (mobile) or `X-Api-Key` (integrations, ADV).
- **Tenant context:** `X-Tenant-Id` header (workspace) or resolved host (public). Optional `X-Branch-Id`.
- **Idempotency:** `Idempotency-Key` header required on payment, booking, import and order-creation POSTs.
- **Pagination:** cursor-based `?limit=50&cursor=...` → `{ data, nextCursor }`. Filters `?filter[status]=booked`, sort `?sort=-created_at`.
- **Errors:** `{ error: { code: 'MODULE_NOT_ENTITLED', message, details?, requestId } }`. Standard codes: `UNAUTHENTICATED, FORBIDDEN, NOT_A_MEMBER, MODULE_NOT_ENTITLED, MODULE_DISABLED, FEATURE_DISABLED, QUOTA_EXCEEDED, SUBSCRIPTION_READ_ONLY, VALIDATION_FAILED, NOT_FOUND, CONFLICT, SLOT_UNAVAILABLE, INSUFFICIENT_STOCK, RATE_LIMITED, INTERNAL`.
- **Validation:** Zod schemas shared between client forms, route handlers and OpenAPI generation.
- **Concurrency:** `ETag`/`version` field for optimistic locking on editable documents.
- **Versioning:** breaking changes → `/api/v2`. Mobile clients send `X-Client-Version`.
- **Rate limits:** per IP (public/auth), per user, per API key.

### 19.2 Endpoint Catalogue (MVP + CR; ADV listed briefly)

**Auth & Session**
| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/signup` | Owner registration (wraps Supabase) |
| POST | `/auth/login`, `/auth/logout`, `/auth/logout-all` | Session |
| POST | `/auth/password/forgot`, `/auth/password/reset` | Password reset |
| POST | `/auth/mfa/enroll`, `/auth/mfa/verify` | MFA |
| GET | `/me` | Profile + memberships + active tenant |
| GET | `/me/context` | Entitlements, flags, permissions, nav for active tenant |

**Onboarding & Tenant**
| Method | Path | Permission |
|---|---|---|
| POST | `/tenants` | authenticated (provisions workspace) |
| GET/PATCH | `/onboarding` | owner |
| GET/PATCH | `/tenant` | `business.profile.view/update` |
| GET/PATCH | `/tenant/settings` | `business.settings.manage` |
| GET/PATCH | `/tenant/branding` | `business.branding.manage` |
| GET/POST/PATCH | `/branches`, `/branches/{id}` | `business.branch.*` |
| GET/POST | `/users`, `/invitations`; POST `/invitations/{token}/accept` | `business.user.*` |
| PATCH/DELETE | `/users/{membershipId}` (roles, branches, status) | `business.user.update` |
| GET/POST/PATCH/DELETE | `/roles`, `/roles/{id}` ; GET `/permissions` | `business.role.*` |
| GET/PATCH | `/modules`, `/modules/{key}` (activate/deactivate, settings) | `business.module.manage` |
| GET | `/subscription`, `/subscription/usage`, `/subscription/history`, `/subscription/invoices` | `billing.subscription.view` |
| POST | `/subscription/checkout`, `/subscription/change`, `/subscription/cancel` | `billing.subscription.manage` (CR) |

**Shared Core**
| Method | Path | Notes |
|---|---|---|
| CRUD | `/customers`, `/customers/{id}` ; GET `/customers/{id}/timeline` | dedupe on create |
| CRUD | `/staff`, `/staff/{id}` ; `/staff/{id}/schedules`, `/staff/{id}/breaks`, `/staff/{id}/leaves` | |
| CRUD | `/services`, `/service-categories` | |
| CRUD | `/tax-rates`, `/tax-groups` | |
| GET/POST | `/invoices` ; GET `/invoices/{id}`, `/invoices/{id}/pdf` ; POST `/invoices/{id}/cancel` | create via RPC; numbering atomic |
| POST | `/invoices/{id}/payments` ; GET `/payments` | Idempotency-Key |
| POST | `/credit-notes` ; `/refunds` | CR |
| POST | `/files/upload-url` ; GET `/files/{id}/signed-url` | signed URLs |

**Appointments**
| Method | Path | Notes |
|---|---|---|
| GET | `/appointments/availability?serviceId&staffId&branchId&date` | slot engine |
| GET | `/appointments?from&to&branchId&staffId` | calendar |
| POST | `/appointments` | Idempotency-Key; exclusion constraint → `SLOT_UNAVAILABLE` |
| GET/PATCH | `/appointments/{id}` | |
| POST | `/appointments/{id}/reschedule`, `/cancel`, `/check-in`, `/complete`, `/no-show` | policy checks |
| POST | `/appointments/{id}/invoice` | appointment → invoice |
| CRUD | `/holidays`, `/booking-policies` | |
| CRUD | `/appointments/recurring-series`, `/waitlist` | ADV |

**Public Booking Portal / Store** (host-resolved tenant, no workspace auth)
| Method | Path |
|---|---|
| GET | `/public/business` (branding, branches, hours) |
| GET | `/public/services`, `/public/staff`, `/public/availability` |
| POST | `/public/bookings/otp/send`, `/public/bookings/otp/verify` (guest phone verification) |
| POST | `/public/bookings` (verified phone or `pending` status + CAPTCHA + per-IP/per-phone rate limit + Idempotency-Key) |
| POST | `/public/customer/otp/send`, `/public/customer/otp/verify` (CR) |
| GET/POST | `/public/me/bookings`, `/public/me/bookings/{id}/cancel` (CR) |
| GET | `/public/products`, `/public/products/{slug}`; CRUD `/public/cart`; POST `/public/checkout` (ADV) |

**CRM**
| Method | Path |
|---|---|
| CRUD | `/customers/{id}/notes`, `/tags`, `/customers/{id}/tags` |
| CRUD | `/customer-groups`, `/follow-ups` (CR) ; `/segments`, `/loyalty/*` (ADV) |
| GET/POST | `/feedback` (CR) |

**Reports**
| Method | Path |
|---|---|
| GET | `/reports/dashboard`, `/reports/sales`, `/reports/appointments`, `/reports/customers`, `/reports/staff`, `/reports/tax` |
| POST | `/reports/{type}/export` → export job (format: csv/xlsx/pdf) |

**Import / Export**
| Method | Path |
|---|---|
| GET | `/imports/templates/{entity}` |
| POST | `/imports` (upload) → `/imports/{id}/mapping` → `/imports/{id}/preview` → `/imports/{id}/commit` |
| GET | `/imports`, `/imports/{id}`, `/imports/{id}/errors` ; `/exports`, `/exports/{id}` |

**Notifications**
| Method | Path |
|---|---|
| GET/PATCH | `/notifications` (in-app, mark read) |
| GET/PATCH | `/notification-settings` (tenant channels), `/me/notification-preferences` |
| CRUD | `/notification-templates` (tenant overrides) |
| GET | `/notification-logs` |

**Audit / Support**
| Method | Path |
|---|---|
| GET | `/audit-logs?entity&actor&from&to` |
| CRUD | `/support/tickets`, POST `/support/tickets/{id}/comments` ; GET `/help/articles`, `/help/faqs` |

**Inventory (ADV)**: `/products`, `/product-categories`, `/product-variants`, `/warehouses`, `/stock-balances`, `/inventory-transactions`, `/goods-receipts`, `/goods-issues`, `/stock-adjustments` (+ `/approve`), `/stock-transfers` (+ `/dispatch`, `/receive`), `/suppliers`, `/purchase-orders`, `/supplier-invoices`, `/purchase-returns`, `/sales-orders`, `/reports/inventory/*`

**E-commerce (ADV)**: `/orders` (+ `/status`), `/returns`, `/refunds`, `/shipping-zones`, `/shipping-rates`, `/shipments`, `/coupons`, `/discount-rules`, `/reviews` (moderation), `/abandoned-carts`, `/store-settings`

**Integrations (ADV)**: `/api-keys`, `/webhooks`, `/webhooks/{id}/deliveries`, `/webhooks/{id}/deliveries/{d}/redeliver`, `/integrations`, `/integration-logs`

**Webhooks in (system)**: `POST /webhooks/razorpay`, `POST /webhooks/resend`, `POST /webhooks/sms`, `POST /webhooks/whatsapp`, `POST /hooks/supabase/send-email`

**Super Admin** (`/api/v1/admin/*`, platform admin + MFA): `tenants` (+ `/suspend`, `/activate`), `plans`, `plan-prices`, `plan-features`, `plan-limits`, `modules`, `module-dependencies`, `module-prices`, `subscriptions` (+ assign/extend/comp), `payments`, `revenue`, `feature-flags`, `platform-users`, `system-settings`, `audit-logs`, `support/tickets`, `support-sessions`, `domains`, `health`

**System:** `GET /health`, `GET /health/ready`, `POST /cron/{job}` (cron-secret protected)

Full request/response schemas are generated as **OpenAPI** from Zod (`docs/api/openapi.json`) as each task is built.

---

## 20. Background Jobs, Events & Notifications Architecture

```mermaid
flowchart LR
    SVC[Service transaction] -->|same TX| OB[(outbox_events)]
    SVC -->|same TX| NQ[(notifications<br/>status=queued, send_at)]
    OB --> DISP[Dispatcher<br/>pg_cron / worker]
    DISP --> Q[(pgmq queues)]
    NQ --> Q
    Q --> WK[Worker handlers]
    WK --> EM[Resend]
    WK --> SM[SMS]
    WK --> WA[WhatsApp]
    WK --> INAPP[(in-app notifications<br/>+ Realtime)]
    WK --> WHO[Outbound tenant webhooks]
    WK --> IMP[Import/Export/Report jobs]
    EM & SM & WA -- delivery webhooks --> LOG[(notification_logs)]
    WK -- failures --> DLQ[(dead letter + alert)]
```

- **Domain events** (examples): `tenant.provisioned`, `appointment.booked/rescheduled/cancelled`, `invoice.issued`, `payment.received`, `subscription.changed`, `usage.threshold_reached`, `stock.low`, `order.placed`.
- **Outbox pattern** = events are written in the same transaction as the change, so they are never lost and never sent for rolled-back changes.
- **Worker phasing:** MVP uses **Vercel Cron + pg_cron + pgmq**, with short handlers run in route handlers (email only). A dedicated **Node worker** (container on a small host such as Railway/Fly/Render, or Supabase Edge Functions where suitable) is added when imports, WhatsApp volume or report generation need longer runtimes (❓ hosting choice at that time).

---

## 21. Deployment Architecture & DevOps

### 21.1 Environments

```mermaid
flowchart LR
    DEV[Local dev<br/>Next.js + cloud Supabase dev project<br/>seed data] -->|PR| PREV[Vercel Preview<br/>→ Staging Supabase]
    PREV -->|merge to main| STG[Staging<br/>staging.platform<br/>Supabase staging project]
    STG -->|manual approval + tag| PROD[Production<br/>platform domain<br/>Supabase prod project<br/>PITR, paid plan]
```

| Env | Frontend | DB | Data | Secrets |
|---|---|---|---|---|
| Local | `pnpm dev` | Cloud Supabase **dev** project (no Docker on dev machines); migrations pushed with `supabase db push` | Seed + fixtures | `.env.local` (never committed) |
| CI | GitHub Actions | Supabase CLI local stack (Docker is preinstalled on GitHub runners) | Seed + fixtures | GitHub Actions secrets |
| Preview/Staging | Vercel Preview / Staging | Supabase staging project | Synthetic data only | Vercel env (Preview) |
| Production | Vercel Production | Supabase prod project (Mumbai) | Real | Vercel env (Production) + Supabase Vault |

### 21.2 CI/CD Pipeline (GitHub Actions)

```
PR opened →
  1. install (pnpm, cached)  2. lint + format check  3. typecheck
  4. unit tests (Vitest)
  5. start Supabase CLI → apply migrations → pgTAP DB/RLS tests → "RLS on every table" check
  6. integration tests (API + cross-tenant) against the CI Supabase stack
  7. build
  8. Playwright E2E smoke (critical flows) against Vercel Preview
  → all green required to merge (branch protection)

Merge to main →
  9. apply migrations to STAGING (supabase db push) → deploy staging → smoke tests

Release tag / manual approval →
  10. backup checkpoint → apply migrations to PROD → deploy prod → smoke tests → notify
  ✖ any critical test failure blocks production deployment
```

### 21.3 Migration Strategy
- Supabase CLI SQL migrations in Git. **Forward-only**, reviewed in PR.
- **Expand → migrate → contract** for breaking changes (add new column → backfill → switch code → drop old column in a later release). This keeps instant rollback of app code safe.
- Never edit an applied migration. Seed data split into `seed/platform` (modules, permissions, plans: all environments) and `seed/dev` (fixtures: local only).

### 21.4 Rollback Strategy
- **App:** Vercel instant rollback to the previous deployment.
- **DB:** backward-compatible migrations make app rollback safe. For a bad data change: roll-forward fix migration, PITR as last resort (runbook).
- Feature flags as **kill switches** for risky features.

### 21.5 Health & Monitoring
Health endpoints, monitoring and alerting are specified in §8.O. Supabase usage/billing alerts are added on top in each environment.

---

# PART D – DATABASE

## 22. Database Design Principles

| Topic | Decision |
|---|---|
| Normalisation | 3NF for transactional data. Read models (`stock_balances`, `tenant_entitlements`, `usage_counters`) are maintained transactionally |
| PKs | `uuid default gen_random_uuid()` (UUIDv7 when available, for index locality) |
| Tenant FKs | `unique (tenant_id, id)` on every tenant table. Children use composite FKs `(tenant_id, x_id)` |
| Standard columns | `id, tenant_id, created_at timestamptz default now(), updated_at timestamptz (trigger), created_by uuid, updated_by uuid`, plus `branch_id`, `deleted_at`, `version int` where relevant |
| Schemas | `public` (tenant business tables, RLS) · `platform` (plans, modules, flags, platform admins) · `audit` (append-only) · `app_private` (security-definer helpers, not exposed via Data API) |
| Money | `numeric(18,2)` amounts, `numeric(18,4)` rates/unit prices, `currency char(3)`. Integer paise only at the gateway boundary |
| Quantity | `numeric(18,3)` |
| Time | `timestamptz` (UTC). `date` for legal/business dates (invoice date, FY) computed in tenant/branch timezone |
| Enumerations | `text` + `CHECK` constraint, or lookup tables for tenant-configurable lists |
| Delete behaviour | Master data: **soft delete** (`deleted_at`), FKs `ON DELETE RESTRICT`. Child line items: `ON DELETE CASCADE` from their document only while the document is draft. Financial/ledger/audit rows: **never deleted** (reversal entries). Platform config referenced by subscriptions: `RESTRICT` |
| Uniqueness | Scoped per tenant: `unique (tenant_id, lower(email))`, `unique (tenant_id, sku)`, partial indexes `where deleted_at is null` |
| Atomic workflows | `plpgsql` functions invoked via `supabase.rpc()` (provisioning, booking, invoice, payment, stock movement, subscription apply) |
| Double booking | `btree_gist` exclusion on **`appointment_services`** `(tenant_id, staff_id, blocked_range)` where `is_active`. `blocked_range` includes the service buffers, so buffers can't overlap. Same for `resource_id`. Covers multi-staff / multi-service appointments |
| Gap-free numbering | `document_sequences` row-locked increment inside the transaction |
| Idempotency | `idempotency_keys`, `webhook_events (provider, event_id) unique`, `import_jobs` |
| Large tables | Plan monthly partitioning for `audit.logs`, `notification_logs`, `inventory_transactions`, `api_request_logs` once > ~10M rows |
| Search | `pg_trgm` GIN indexes on customer name/phone and product name |
| Types | `supabase gen types` → `src/types/database.ts`, verified in CI |

---

## 23. ER Diagrams

### 23.1 SaaS Core, Identity & Authorisation

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : has
    AUTH_USERS ||--o{ TENANT_USERS : "member via"
    AUTH_USERS ||--o| PLATFORM_ADMINS : "may be"
    TENANTS ||--|| TENANT_SETTINGS : has
    TENANTS ||--o| TENANT_BRANDING : has
    TENANTS ||--o{ TENANT_BRANCHES : has
    TENANTS ||--o{ TENANT_USERS : has
    TENANTS ||--o{ ROLES : defines
    TENANTS ||--o{ TENANT_DOMAINS : has
    TENANTS ||--o| ONBOARDING_PROGRESS : tracks
    TENANT_USERS ||--o{ USER_ROLES : has
    ROLES ||--o{ USER_ROLES : "assigned"
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : ""
    MODULES ||--o{ PERMISSIONS : owns
    TENANT_USERS ||--o{ TENANT_USER_BRANCHES : "scoped to"
    TENANT_BRANCHES ||--o{ TENANT_USER_BRANCHES : ""
    TENANTS ||--o{ INVITATIONS : sends

    TENANTS {
        uuid id PK
        text slug UK
        text legal_name
        text display_name
        text business_type
        text status "active|suspended|closed"
        timestamptz created_at
    }
    TENANT_USERS {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        text status "invited|active|suspended|removed"
        bool is_owner
        bool all_branches
    }
    TENANT_BRANCHES {
        uuid id PK
        uuid tenant_id FK
        text name
        text code
        text gstin
        text state_code
        text timezone
        bool is_active
    }
    ROLES {
        uuid id PK
        uuid tenant_id FK
        text key
        text name
        bool is_system
    }
    PERMISSIONS {
        text key PK "module.resource.action"
        text module_key FK
        text action
    }
```

### 23.2 Modules, Plans, Subscriptions, Usage, Flags

```mermaid
erDiagram
    MODULES ||--o{ MODULE_DEPENDENCIES : requires
    MODULES ||--o{ MODULE_PRICES : "priced"
    PLANS ||--o{ PLAN_PRICES : has
    PLANS ||--o{ PLAN_MODULES : includes
    MODULES ||--o{ PLAN_MODULES : ""
    PLANS ||--o{ PLAN_FEATURES : has
    PLANS ||--o{ PLAN_LIMITS : has
    USAGE_METRICS ||--o{ PLAN_LIMITS : "limits"
    TENANTS ||--o{ SUBSCRIPTIONS : has
    PLANS ||--o{ SUBSCRIPTIONS : ""
    SUBSCRIPTIONS ||--o{ SUBSCRIPTION_ITEMS : contains
    SUBSCRIPTIONS ||--o{ SUBSCRIPTION_EVENTS : history
    SUBSCRIPTIONS ||--o{ SUBSCRIPTION_INVOICES : bills
    SUBSCRIPTION_INVOICES ||--o{ SUBSCRIPTION_PAYMENTS : "paid by"
    TENANTS ||--o{ TENANT_MODULES : activates
    TENANTS ||--o{ TENANT_ENTITLEMENTS : computed
    TENANTS ||--o{ TENANT_LIMIT_OVERRIDES : has
    TENANTS ||--o{ USAGE_COUNTERS : tracks
    FEATURE_FLAGS ||--o{ FEATURE_FLAG_RULES : has

    SUBSCRIPTIONS {
        uuid id PK
        uuid tenant_id FK
        uuid plan_id FK
        text status
        text billing_cycle
        timestamptz trial_ends_at
        timestamptz current_period_start
        timestamptz current_period_end
        timestamptz grace_ends_at
        bool cancel_at_period_end
        text provider
        text provider_subscription_id
    }
    TENANT_MODULES {
        uuid tenant_id FK
        text module_key FK
        bool is_enabled
        jsonb settings
    }
    TENANT_ENTITLEMENTS {
        uuid tenant_id FK
        text module_key
        jsonb features
        jsonb limits
        timestamptz valid_until
    }
    USAGE_COUNTERS {
        uuid tenant_id FK
        text metric_key
        text period "gauge|2026-11"
        numeric used
    }
```

### 23.3 Shared Core, Appointments & CRM (MVP focus)

```mermaid
erDiagram
    TENANTS ||--o{ CUSTOMERS : has
    CUSTOMERS ||--o{ CUSTOMER_ADDRESSES : has
    CUSTOMERS ||--o{ CUSTOMER_NOTES : has
    CUSTOMERS ||--o{ CUSTOMER_TAGS : tagged
    CUSTOMERS ||--o| CUSTOMER_ACCOUNTS : "portal login"
    TENANT_BRANCHES ||--o{ STAFF_BRANCHES : ""
    STAFF ||--o{ STAFF_BRANCHES : "works at"
    STAFF ||--o{ STAFF_SERVICES : performs
    SERVICES ||--o{ STAFF_SERVICES : ""
    SERVICE_CATEGORIES ||--o{ SERVICES : groups
    STAFF ||--o{ STAFF_AVAILABILITY : "weekly hours"
    STAFF ||--o{ STAFF_BREAKS : has
    STAFF ||--o{ STAFF_LEAVES : takes
    TENANT_BRANCHES ||--o{ HOLIDAYS : observes
    CUSTOMERS ||--o{ APPOINTMENTS : books
    STAFF ||--o{ APPOINTMENT_SERVICES : serves
    TENANT_BRANCHES ||--o{ APPOINTMENTS : at
    APPOINTMENTS ||--o{ APPOINTMENT_SERVICES : includes
    SERVICES ||--o{ APPOINTMENT_SERVICES : ""
    APPOINTMENTS ||--o{ APPOINTMENT_STATUS_HISTORY : tracks
    RESOURCES ||--o{ APPOINTMENT_SERVICES : "optional room/chair"
    CUSTOMERS ||--o{ INVOICES : billed
    APPOINTMENTS ||--o| INVOICES : "billed as"
    INVOICES ||--o{ INVOICE_ITEMS : has
    INVOICES ||--o{ PAYMENTS : "paid by"
    TAX_RATES ||--o{ INVOICE_ITEMS : "taxed"

    APPOINTMENTS {
        uuid id PK
        uuid tenant_id FK
        uuid branch_id FK
        uuid customer_id FK
        uuid primary_staff_id FK
        timestamptz start_at
        timestamptz end_at
        text status
        text source "staff|portal|api"
        int version
    }
    APPOINTMENT_SERVICES {
        uuid id PK
        uuid tenant_id FK
        uuid appointment_id FK
        uuid service_id FK
        uuid staff_id FK
        uuid resource_id FK
        timestamptz start_at
        timestamptz end_at
        tstzrange blocked_range "incl. buffers"
        bool is_active "exclusion constraint filter"
    }
    INVOICES {
        uuid id PK
        uuid tenant_id FK
        uuid branch_id FK
        text invoice_number
        date invoice_date
        text financial_year
        text place_of_supply
        numeric subtotal
        numeric discount_total
        numeric tax_total
        numeric grand_total
        text status "draft|issued|paid|partially_paid|cancelled"
    }
    PAYMENTS {
        uuid id PK
        uuid tenant_id FK
        uuid invoice_id FK
        text method
        numeric amount
        text status
        text provider_payment_id
    }
```

### 23.4 Products, Inventory & E-commerce (ADV)

```mermaid
erDiagram
    PRODUCT_CATEGORIES ||--o{ PRODUCT_CATEGORIES : "parent (subcategory)"
    PRODUCT_CATEGORIES ||--o{ PRODUCTS : groups
    PRODUCTS ||--o{ PRODUCT_VARIANTS : has
    PRODUCTS ||--o{ PRODUCT_IMAGES : has
    TENANT_BRANCHES ||--o{ WAREHOUSES : has
    PRODUCT_VARIANTS ||--o{ STOCK_BALANCES : "on hand"
    WAREHOUSES ||--o{ STOCK_BALANCES : ""
    PRODUCT_VARIANTS ||--o{ INVENTORY_TRANSACTIONS : moves
    WAREHOUSES ||--o{ INVENTORY_TRANSACTIONS : at
    INVENTORY_BATCHES ||--o{ INVENTORY_TRANSACTIONS : "batch"
    SUPPLIERS ||--o{ PURCHASE_ORDERS : receives
    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_ITEMS : has
    PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : "received"
    SUPPLIERS ||--o{ SUPPLIER_INVOICES : sends
    SUPPLIERS ||--o{ PURCHASE_RETURNS : "returned to"
    STOCK_TRANSFERS ||--o{ STOCK_TRANSFER_ITEMS : has
    STOCK_ADJUSTMENTS ||--o{ STOCK_ADJUSTMENT_ITEMS : has
    CUSTOMERS ||--o{ ORDERS : places
    ORDERS ||--o{ ORDER_ITEMS : has
    PRODUCT_VARIANTS ||--o{ ORDER_ITEMS : ""
    ORDERS ||--o{ ORDER_STATUS_HISTORY : tracks
    ORDERS ||--o{ SHIPPING_DETAILS : ships
    ORDERS ||--o{ RETURNS : "returned"
    RETURNS ||--o{ REFUNDS : refunds
    ORDERS ||--o| INVOICES : "invoiced"
    CUSTOMERS ||--o{ CARTS : has
    CARTS ||--o{ CART_ITEMS : has
    CUSTOMERS ||--o{ WISHLIST_ITEMS : saves
    PRODUCTS ||--o{ PRODUCT_REVIEWS : reviewed

    INVENTORY_TRANSACTIONS {
        uuid id PK
        uuid tenant_id FK
        uuid variant_id FK
        uuid warehouse_id FK
        uuid batch_id FK
        text txn_type "grn|issue|sale|return|adjust|transfer_out|transfer_in|opening"
        numeric qty_in
        numeric qty_out
        numeric unit_cost
        text source_type
        uuid source_id
        timestamptz occurred_at
    }
    STOCK_BALANCES {
        uuid tenant_id FK
        uuid variant_id FK
        uuid warehouse_id FK
        numeric qty_on_hand
        numeric qty_reserved
        numeric avg_cost
    }
    ORDERS {
        uuid id PK
        uuid tenant_id FK
        uuid branch_id FK
        text order_number
        text channel "pos|online|b2b"
        text status
        numeric grand_total
    }
```

---

## 24. Table Catalogue

Complete table list grouped by domain. **Full `CREATE TABLE` SQL (columns, types, defaults, FKs, indexes, constraints, RLS) is written in Phase 2 (core) and at the start of each module phase**, one migration per task, following the Definition of Done. Each table below lists its purpose, key columns, important constraints/indexes, delete behaviour and RLS class.

**RLS classes:** **T** = tenant member (standard 4 policies, no delete) · **T+P** = tenant member + permission check in RLS · **PUB** = public read via security-definer function only · **PLAT-R** = platform config, authenticated read, write via platform admin function · **PLAT** = platform admins only · **AUD** = append-only audit · **SELF** = user's own rows · **CUST** = portal customer's own rows

### 24.1 SaaS Core (`public` / `platform`)

| Table | Purpose / key columns | Constraints & indexes | Delete | RLS |
|---|---|---|---|---|
| `tenants` | id, slug, legal_name, display_name, business_type, status, owner_user_id | `unique(slug)` (citext), status check | Soft (status=closed) | T (members read own; update via fn) |
| `tenant_settings` | tenant_id PK, timezone, currency, locale, date_format, fy_start_month, tax_mode, invoice settings jsonb, booking settings jsonb | 1:1 tenant | Cascade with tenant closure fn | T+P |
| `tenant_branding` | tenant_id PK, app_name, logo_file_id, favicon_file_id, colours, email_from_name, invoice_footer | | Cascade | T+P / PUB (subset) |
| `tenant_branches` | id, tenant_id, name, code, address jsonb, gstin, state_code, timezone, phone, is_active | `unique(tenant_id, code)`, `unique(tenant_id,id)` | Soft (is_active) | T |
| `tenant_users` | id, tenant_id, user_id, status, is_owner, all_branches, invited_by, joined_at | `unique(tenant_id, user_id)`, idx(user_id) | Status=removed | T (+ SELF) |
| `tenant_user_branches` | tenant_id, tenant_user_id, branch_id | PK(tenant_user_id, branch_id) | Cascade from tenant_user | T |
| `invitations` | id, tenant_id, email, role_ids uuid[], branch_ids uuid[], token_hash, expires_at, status | `unique(tenant_id, lower(email)) where status='pending'` | Expire | T+P |
| `onboarding_progress` | tenant_id PK, steps jsonb, completed_at | | Cascade | T |
| `tenant_modules` | tenant_id, module_key, is_enabled, settings jsonb, enabled_at | PK(tenant_id, module_key) | Never (disable) | T+P |
| `tenant_domains` | id, tenant_id, hostname, type (subdomain/custom), verification_token, verified_at, ssl_status, is_primary, status, last_checked_at | `unique(hostname)`, partial `unique(tenant_id) where is_primary` | Status=removed | T+P |
| `modules` | key PK, name, description, category, is_core, is_sellable, is_active, sort | | Restrict | PLAT-R |
| `module_dependencies` | module_key, requires_module_key, type (hard/soft) | PK(both), no self-ref check | Restrict | PLAT-R |
| `module_prices` | id, module_key, billing_cycle, currency, amount, valid_from/to | | Restrict | PLAT-R |
| `plans` | id, key, name, description, is_public, is_custom, trial_days, grace_days, read_only_days, sort, is_active | `unique(key)` | Restrict | PLAT-R |
| `plan_prices` | id, plan_id, billing_cycle, currency, amount, provider_plan_id, valid_from/to | `unique(plan_id,cycle,currency,valid_from)` | Restrict | PLAT-R |
| `plan_modules` | plan_id, module_key | PK | Restrict | PLAT-R |
| `plan_features` | plan_id, feature_key, enabled, value jsonb | PK(plan_id, feature_key) | Restrict | PLAT-R |
| `plan_limits` | plan_id, metric_key, soft_limit, hard_limit | PK | Restrict | PLAT-R |
| `subscriptions` | id, tenant_id, plan_id, status, billing_cycle, trial_ends_at, current_period_start/end, grace_ends_at, cancel_at_period_end, provider, provider_subscription_id | status check (`trialing, active, past_due, grace, read_only, suspended, expired, closed`); partial `unique(tenant_id) where status not in ('expired','closed')` | Never | T (read) / write via fn |
| `subscription_items` | id, tenant_id, subscription_id, item_type (plan/module/quota_pack), ref_key, quantity, unit_amount | | Never | T (read) |
| `subscription_events` | id, tenant_id, subscription_id, event_type, from_status, to_status, payload, actor | idx(tenant_id, created_at) | Never | T (read) |
| `subscription_invoices` | id, tenant_id, number, period, subtotal, tax, total, status, pdf_file_id | `unique(number)` | Never | T+P (read) |
| `subscription_payments` | id, tenant_id, invoice_id, provider, provider_payment_id, amount, status, paid_at | `unique(provider, provider_payment_id)` | Never | T+P (read) |
| `tenant_entitlements` | tenant_id, module_key, features jsonb, limits jsonb, source, valid_until | PK(tenant_id, module_key) | Recomputed | T (read) |
| `tenant_limit_overrides` | tenant_id, metric_key, soft_limit, hard_limit, reason, expires_at | PK | Expire | PLAT (write) / T (read) |
| `usage_metrics` | key PK, name, type (gauge/period), unit | | Restrict | PLAT-R |
| `usage_counters` | tenant_id, metric_key, period, used, updated_at | PK(tenant_id, metric_key, period) | Keep | T (read) |
| `usage_alerts` | id, tenant_id, metric_key, threshold, triggered_at | | Keep | T (read) |
| `feature_flags` | key PK, description, type, default_enabled, module_key | | Restrict | PLAT-R |
| `feature_flag_rules` | id, flag_key, scope (global/plan/tenant), scope_id, enabled, rollout_percent | | Delete ok | PLAT |
| `platform_admins` | user_id PK, role (super_admin/support_admin), is_active, mfa_required | | Deactivate | PLAT |
| `platform_settings` | key PK, value jsonb | | — | PLAT |
| `support_sessions` | id, tenant_id, admin_user_id, reason, approved_by, starts_at, ends_at | | Keep | PLAT + T (read) |

### 24.2 Authentication & Authorisation

| Table | Purpose / key columns | Constraints | Delete | RLS |
|---|---|---|---|---|
| `profiles` | user_id PK (→ auth.users), full_name, phone, avatar, locale, timezone | | Anonymise | SELF (+ co-members read name) |
| `permissions` | key PK, module_key, resource, action, description | action check (view/create/update/delete/export/approve/manage) | Restrict | PLAT-R |
| `role_templates` / `role_template_permissions` | System role definitions copied per tenant | | Restrict | PLAT-R |
| `roles` | id, tenant_id, key, name, description, is_system, is_locked | `unique(tenant_id, key)` | Delete if unassigned & not system | T+P |
| `role_permissions` | tenant_id, role_id, permission_key | PK(role_id, permission_key) | Cascade from role | T+P |
| `user_roles` | tenant_id, tenant_user_id, role_id | PK(tenant_user_id, role_id) | Cascade | T+P |
| `audit.logs` | id, tenant_id (nullable for platform), actor_type, actor_id, action, entity_type, entity_id, changes jsonb, ip, user_agent, request_id, occurred_at | idx(tenant_id, occurred_at desc), idx(entity_type, entity_id) | **Never** | AUD |
| `audit.auth_events` | id, user_id, tenant_id, event (login/logout/failed/mfa), ip, user_agent, occurred_at | idx(user_id, occurred_at) | Never | AUD |

### 24.3 Shared Business Core

| Table | Purpose / key columns | Constraints | Delete | RLS |
|---|---|---|---|---|
| `customers` | id, tenant_id, code, full_name, phone_e164, email, gender, dob, anniversary, notes_summary, marketing_consent, consent_at, source, deleted_at | partial `unique(tenant_id, phone_e164) where deleted_at is null`, trigram idx(name) | Soft | T |
| `customer_addresses` | id, tenant_id, customer_id, type, address fields, is_default | | Cascade from customer (soft) | T |
| `customer_accounts` | id, tenant_id, customer_id, auth_user_id | `unique(tenant_id, auth_user_id)` | Revoke | CUST |
| `staff` | id, tenant_id, tenant_user_id (nullable), display_name, phone, email, designation, colour, is_bookable, deleted_at | | Soft | T |
| `staff_branches` | tenant_id, staff_id, branch_id | PK | Cascade | T |
| `service_categories` | id, tenant_id, name, parent_id, sort | `unique(tenant_id, name, parent_id)` | Soft | T / PUB |
| `services` | id, tenant_id, category_id, name, description, duration_min, buffer_before_min, buffer_after_min, price, tax_rate_id, sac_code, is_online_bookable, deleted_at | | Soft | T / PUB |
| `service_branches` | tenant_id, service_id, branch_id, price_override | PK | Cascade | T |
| `tax_rates` | id, tenant_id, name, rate, components jsonb (cgst/sgst/igst/cess), is_active | | Deactivate | T |
| `tax_groups` | id, tenant_id, name, regime | | Deactivate | T |
| `document_sequences` | tenant_id, branch_id, doc_type, financial_year, prefix, next_value | PK(all key cols) | Keep | T (via fn) |
| `invoices` | id, tenant_id, branch_id, customer_id, invoice_number, invoice_date, financial_year, doc_type (tax_invoice/bill_of_supply), place_of_supply, is_tax_inclusive, subtotal, discount_total, tax_total, round_off, grand_total, amount_paid, status, source_type, source_id, version | `unique(tenant_id, branch_id, doc_type, financial_year, invoice_number)`; `check (char_length(invoice_number) <= 16 and invoice_number ~ '^[A-Za-z0-9/-]+$')` (GST rule); branches sharing a GSTIN must have **distinct prefixes** (validated in `document_sequences` setup) so numbers are unique per GSTIN per FY. `source_type/source_id` is the **only** appointment/order → invoice link | **Never** (cancel) | T+P |
| `invoice_items` | id, tenant_id, invoice_id, item_type (service/product/package), item_id, description, hsn_sac, qty, unit_price, discount, taxable_value, tax_rate, cgst, sgst, igst, cess, line_total, staff_id | | Never (after issue) | T+P |
| `payments` | id, tenant_id, branch_id, invoice_id, customer_id, method (cash/upi/card/online/wallet/membership), amount, status, provider, provider_payment_id, reference, received_at, received_by | `unique(tenant_id, provider, provider_payment_id)` | Never (reverse) | T+P |
| `credit_notes` / `credit_note_items` | Returns / refunds / adjustments against invoices | numbering like invoices | Never | T+P |
| `refunds` | id, tenant_id, payment_id, credit_note_id, amount, status, provider_refund_id | | Never | T+P |
| `discount_reasons` | id, tenant_id, name, max_percent_without_approval | | Soft | T |
| `files` | id, tenant_id, bucket, path, mime, size_bytes, entity_type, entity_id, uploaded_by | `unique(bucket, path)` | Soft + storage cleanup job | T |
| `idempotency_keys` | tenant_id, key, request_hash, response jsonb, status, created_at | PK(tenant_id, key); TTL cleanup | Expire | T (via service) |
| `outbox_events` | id, tenant_id, event_type, payload, status, attempts, available_at | idx(status, available_at) | Purge after processing (retention) | service only |
| `webhook_events` | id, provider, event_id, payload, status, processed_at | `unique(provider, event_id)` | Retention purge | service only |

### 24.4 Appointments

| Table | Purpose / key columns | Constraints | Delete | RLS |
|---|---|---|---|---|
| `staff_services` | tenant_id, staff_id, service_id, duration_override, price_override | PK | Cascade | T |
| `staff_availability` | id, tenant_id, staff_id, branch_id, weekday (0–6), start_time, end_time, effective_from/to | check start<end | Delete ok | T |
| `staff_breaks` | id, tenant_id, staff_id, branch_id, break_type (`recurring` / `one_off`), weekday (0–6, recurring only), break_date (one-off only), start_time, end_time | check: `(break_type='recurring' AND weekday IS NOT NULL AND break_date IS NULL) OR (break_type='one_off' AND break_date IS NOT NULL AND weekday IS NULL)`; check start_time < end_time | Delete ok | T |
| `staff_leaves` | id, tenant_id, staff_id, start_at, end_at, type, status (requested/approved/rejected), approved_by | exclusion: no overlapping approved leave per staff | Cancel | T |
| `holidays` | id, tenant_id, branch_id (null = all), date, name, is_full_day, start_time, end_time | `unique(tenant_id, branch_id, date)` | Delete ok | T / PUB |
| `resources` | id, tenant_id, branch_id, name, type (room/chair/machine), is_active | | Soft | T |
| `booking_policies` | id, tenant_id, branch_id, min_advance_min, max_advance_days, cancel_cutoff_hours, reschedule_cutoff_hours, max_reschedules, deposit_type, deposit_value, refund_rules jsonb | | Versioned | T / PUB |
| `appointments` | id, tenant_id, branch_id, customer_id, primary_staff_id (display only), start_at, end_at (overall span), status, source, notes, deposit_amount, series_id, reschedule_count, cancelled_reason, version | check end>start; idx(tenant_id, branch_id, start_at). **No exclusion constraint here** (see `appointment_services`). Link to invoice is held only by `invoices.source_type/source_id` | Never (cancel) | T |
| `appointment_services` | id, tenant_id, appointment_id, service_id, staff_id, resource_id, start_at, end_at, buffer_before_min, buffer_after_min, **blocked_range tstzrange** (= `[start_at − buffer_before, end_at + buffer_after)`), **is_active bool** (denormalised from the appointment status, kept in sync by the booking/status functions), price | **EXCLUDE USING gist (tenant_id WITH =, staff_id WITH =, blocked_range WITH &&) WHERE (is_active)**; same for `resource_id` `WHERE (is_active AND resource_id IS NOT NULL)`; idx(tenant_id, staff_id, start_at) | Cascade while booked | T |
| `appointment_status_history` | id, tenant_id, appointment_id, from_status, to_status, changed_by, reason, changed_at | | Never | T |
| `appointment_reminders` | id, tenant_id, appointment_id, channel, send_at, notification_id, status | | Cancel on change | T |
| `recurring_series` (ADV) | id, tenant_id, rule (RRULE), until, exceptions | | Cancel | T |
| `waitlist_entries` (ADV) | id, tenant_id, customer_id, service_id, staff_id, preferred window, status | | Expire | T |

### 24.5 CRM

| Table | Purpose / key columns | Delete | RLS |
|---|---|---|---|
| `customer_notes` | id, tenant_id, customer_id, body, is_pinned, created_by | Soft | T |
| `tags`, `customer_tags` | Tenant tag list; mapping | Delete mapping ok | T |
| `customer_groups`, `customer_group_members` (CR) | Static groups | Delete ok | T |
| `follow_ups` (CR) | id, tenant_id, customer_id, assigned_to, due_at, status, note | Complete/cancel | T |
| `communication_logs` (CR) | id, tenant_id, customer_id, channel, direction, notification_id, summary, occurred_at | Never | T |
| `customer_feedback` (CR) | id, tenant_id, customer_id, appointment_id/order_id, rating, comment | Soft | T / CUST (own insert) |
| `customer_segments` (ADV) | id, tenant_id, name, rules jsonb, last_computed_at | Delete ok | T |
| `loyalty_programs`, `loyalty_ledger` (ADV) | Rules; points earn/burn ledger (append-only) | Never (ledger) | T / CUST (own read) |

### 24.6 Salon & Clinic packs (CR)

| Table | Purpose |
|---|---|
| `packages`, `package_items` | Bundled services at a price |
| `memberships`, `customer_memberships`, `membership_redemptions` | Prepaid sessions/value with validity; redemption ledger |
| `commission_rules`, `commission_entries` | Rule definitions; computed commission per invoice line (append-only) |
| `clinic_patients` | Extends `customers` (patient_number, blood group optional, emergency contact). Administrative data only |
| `consultation_types` | New / follow-up / procedure with duration & fee |
| *(future, separate module)* `clinical_records`, `clinical_record_access_log` | Encrypted clinical notes, strict T+P RLS, access audit |

### 24.7 Products & Inventory (ADV)

| Table | Purpose / key columns | Constraints | RLS |
|---|---|---|---|
| `product_categories` | id, tenant_id, parent_id (subcategory), name, slug | `unique(tenant_id, parent_id, name)` | T / PUB |
| `products` | id, tenant_id, category_id, name, slug, description, brand, unit, hsn_code, tax_rate_id, track_inventory, track_batch, track_serial, is_online, deleted_at | `unique(tenant_id, slug)` | T / PUB |
| `product_variants` | id, tenant_id, product_id, sku, barcode, attributes jsonb, purchase_price, selling_price, mrp, min_stock, reorder_qty | `unique(tenant_id, sku)`, partial `unique(tenant_id, barcode)` | T / PUB |
| `product_images` | id, tenant_id, product_id, file_id, sort | | T / PUB |
| `warehouses` | id, tenant_id, branch_id, name, code, is_default | `unique(tenant_id, code)` | T |
| `stock_balances` | tenant_id, variant_id, warehouse_id, qty_on_hand, qty_reserved, avg_cost, updated_at | PK(tenant, variant, warehouse); check qty_on_hand >= 0 unless tenant allows negative | T (read), write **only via fn** |
| `inventory_batches` | id, tenant_id, variant_id, batch_no, mfg_date, expiry_date | `unique(tenant_id, variant_id, batch_no)` | T |
| `inventory_serials` | id, tenant_id, variant_id, serial_no, status, warehouse_id | `unique(tenant_id, variant_id, serial_no)` | T |
| `inventory_transactions` | (see ERD) append-only ledger | idx(tenant_id, variant_id, warehouse_id, occurred_at) | T (read), insert **only via fn** |
| `suppliers` | id, tenant_id, name, gstin, contact, payment_terms, deleted_at | | T |
| `purchase_orders` / `purchase_order_items` | PO header/lines, status (draft/approved/partially_received/received/cancelled) | numbering via document_sequences | T+P |
| `goods_receipts` / `goods_receipt_items` | GRN against PO or direct | | T+P |
| `supplier_invoices` / `supplier_invoice_items` | Purchase bills | `unique(tenant_id, supplier_id, supplier_invoice_no)` | T+P |
| `purchase_returns` / `purchase_return_items` | Return to supplier | | T+P |
| `stock_transfers` / `stock_transfer_items` | from_warehouse, to_warehouse, status (draft/dispatched/received) | check from≠to | T+P |
| `stock_adjustments` / `stock_adjustment_items` | reason_code, status (draft/pending_approval/approved/rejected), approved_by | | T+P |
| `adjustment_reasons` | Tenant-configurable reasons | | T |

### 24.8 E-commerce (ADV)

| Table | Purpose / key columns | RLS |
|---|---|---|
| `orders` | id, tenant_id, branch_id, customer_id, order_number, channel (pos/online/b2b), status, totals, payment_status, fulfilment_status, coupon_id, version | T+P / CUST (own) |
| `order_items` | id, tenant_id, order_id, variant_id, qty, unit_price, discount, tax, total | T / CUST |
| `order_status_history` | id, tenant_id, order_id, from, to, changed_by, at | T / CUST |
| `stock_reservations` | id, tenant_id, order_id, variant_id, warehouse_id, qty, expires_at | service only |
| `carts`, `cart_items` | Guest (token) or customer carts, last_activity_at (for abandoned carts) | CUST / service |
| `wishlist_items` | customer_id, variant_id | CUST |
| `coupons` | id, tenant_id, code, type, value, min_order, usage_limit, per_customer_limit, valid_from/to | T / PUB (validate fn) |
| `coupon_redemptions` | coupon_id, order_id, customer_id | T |
| `discount_rules` | id, tenant_id, rule jsonb, priority, active window | T |
| `shipping_zones`, `shipping_rates` | Zones (pincodes/states), rate rules | T / PUB |
| `shipping_details` / `shipments` | order_id, carrier, awb, tracking_url, status, events jsonb | T / CUST |
| `returns` / `return_items` | RMA with reason, status, inspection | T / CUST (create own) |
| `refunds` | (shared with core) | T+P |
| `product_reviews` | product_id, customer_id, rating, title, body, status (pending/approved/rejected) | T / PUB (approved) / CUST |
| `abandoned_carts` (view or table) | cart_id, customer, value, reminded_at, recovered_order_id | T |
| `store_settings` | tenant_id, theme, seo, policies (returns/shipping/privacy) | T / PUB |

### 24.9 Notifications, Import/Export, Support, Integrations

| Table | Purpose / key columns | RLS |
|---|---|---|
| `notification_templates` | id, tenant_id (null = platform default), event_key, channel, locale, subject, body, provider_template_id, is_active | T / PLAT-R (defaults) |
| `tenant_notification_channels` | tenant_id, channel, is_enabled, sender config (secrets in Vault) | T+P |
| `notification_preferences` | user_id / customer_id, tenant_id, event_key, channel, enabled | SELF / CUST |
| `notifications` | id, tenant_id, recipient_type, recipient_id, channel, event_key, template_id, payload, status, send_at, attempts, last_error, provider_message_id | T (read) / service write |
| `notification_logs` | id, tenant_id, notification_id, status, provider_event, occurred_at | T (read) |
| `in_app_notifications` | id, tenant_id, user_id, title, body, link, read_at | SELF |
| `import_jobs` | id, tenant_id, entity, file_id, mapping jsonb, status (uploaded/mapped/validated/processing/completed/failed/partially_completed), rows_total/succeeded/failed, error_file_id, created_by | T+P |
| `import_mappings` | saved field mappings per tenant + entity | T |
| `export_jobs` | id, tenant_id, entity/report, filters, format, status, file_id, expires_at | T+P |
| `support_tickets` | id, tenant_id, number, category, priority, status, subject, created_by, assigned_to (platform admin), sla_due_at, rating | T (own) / PLAT |
| `support_ticket_messages` | id, ticket_id, author_type, author_id, body, is_internal | T (non-internal) / PLAT |
| `support_ticket_attachments`, `support_ticket_events` | files, history | T / PLAT |
| `help_categories`, `help_articles`, `faqs` | Platform-managed help centre | PUB / PLAT |
| `api_keys` (ADV) | id, tenant_id, name, prefix, key_hash, scopes text[], expires_at, last_used_at, revoked_at | T+P |
| `api_request_logs` (ADV) | api_key_id, route, status, duration, at (partitioned) | T+P |
| `webhook_endpoints` (ADV) | id, tenant_id, url, secret (Vault ref), events text[], is_active, failure_count | T+P |
| `webhook_deliveries` (ADV) | id, tenant_id, endpoint_id, event_id, attempt, status_code, response_ms, next_retry_at | T+P |
| `integrations` (ADV) | id, tenant_id, provider, config jsonb, secret_ref (Vault), status | T+P |
| `integration_logs` (ADV) | id, tenant_id, integration_id, level, message, at | T+P |
| `data_requests` | id, tenant_id, type (export/deletion), status, requested_by, scheduled_for, completed_at | T+P / PLAT |
| `deletion_audit` | id, tenant_id, request_id, entity summary, performed_at (append-only) | AUD |
| `translations` (ADV) | tenant_id (nullable), locale, key, value | T / PLAT-R |
| `currencies`, `exchange_rates` (ADV) | Currency list, rates | PLAT-R |

---

# PART E – VALIDATION & PLAN

## 25. Final Architecture Validation (Section U)

I reviewed the architecture against **all** requirements in the three documents and your notes.

### 25.1 Missing Business Requirements
See §10. `resources` and multi-staff `appointment_services` are already in the MVP schema (§24.4). The rest is decided per release.

### 25.2 Database Design Conflicts Found & Resolved

| # | Conflict | Resolution |
|---|---|---|
| D1 | `customers` listed under **E-commerce** tables, but also needed by Inventory, Appointments and CRM | One shared **`customers`** table in Core. E-commerce adds `customer_accounts`, addresses, carts |
| D2 | `products` used by both Inventory and E-commerce | One shared **product catalogue** (`products` + `product_variants`). Stock lives on **variant** level (a simple product = one default variant) |
| D3 | `payments` / `invoices` listed under **SaaS Core** = ambiguous (platform billing vs tenant billing) | Platform billing → **`subscription_invoices`, `subscription_payments`**. Tenant's own customer billing → **`invoices`, `payments`** in Core |
| D4 | "Sales orders" (Inventory) vs "orders" (E-commerce) | One **`orders`** table with `channel` (pos/online/b2b) |
| D5 | `tenant_modules` vs subscription entitlements | Both kept, with distinct meaning: **entitlement** = paid for (computed), **tenant_modules** = tenant switched it on |
| D6 | `staff` vs `tenant_users` | `staff` = bookable/working person profile. Optional link to a `tenant_users` login. Not every staff member logs in |
| D7 | "Customer" as a tenant RBAC role | Separate customer identity (`customer_accounts`). Never a `tenant_users` row (§3.1) |
| D8 | `staff_availability` only, while breaks/leave/holidays are required | Added `staff_breaks`, `staff_leaves`, `holidays`, `booking_policies` |
| D9 | Clinic "basic patient records" vs "no medical records in generic module" | Admin-only `clinic_patients` in CR. Clinical records = separate future module |
| D10 | Stock on `products` vs warehouses/branches | Stock only in `stock_balances (variant, warehouse)`. Warehouses belong to branches (branch-wise inventory) |
| D11 | Invoice numbering gap-free vs Postgres sequences (which can have gaps) | `document_sequences` with row lock |
| D12 | Your folder structure has top-level `services/` and `repositories/` **and** `modules/` | Business services and repositories live **inside each module**. Top-level `services/` is used only for **infrastructure adapters** (Razorpay, Resend, SMS, WhatsApp, Vercel Domains, PDF). See §28 |
| D13 | Your proposed folder `supabase/policies/` vs migrations | Supabase CLI applies only `migrations/`. **RLS lives in migrations**. `supabase/policies/` holds **human-readable policy docs** (or we drop it and keep `docs/database/rls-policies.md`) ❓ |

### 25.3 Tenant Isolation Risks
| Risk | Control |
|---|---|
| Table without RLS | CI check + pgTAP |
| Child row pointing to another tenant's parent | Composite tenant FKs |
| Service-role code paths (webhooks, cron, worker) | Isolated `admin` client, explicit tenant filter, dedicated tests, code review checklist |
| Security-definer functions leaking data | `set search_path = ''`, explicit membership checks inside, tests for each function |
| Public portal endpoints | Public SQL functions return whitelisted columns only; rate limits; no anon table grants |
| Storage paths | tenant-prefixed paths + Storage RLS + signed URLs |
| Caches (hostname, entitlements, flags) | Cache keys always include `tenant_id`; short TTL; invalidate on change |
| Realtime | Realtime respects RLS; channel names include tenant_id; private channels only |
| Reports / exports | Built through the same RLS-scoped queries; exported files stored under tenant path |
| Support access | Consented, time-boxed, audited support sessions; no blanket bypass |
| Logs / Sentry | Scrub PII; include tenant_id only as an identifier |

### 25.4 Subscription & Billing Risks
| Risk | Control |
|---|---|
| Activation from a fake frontend success | Webhook-only activation (§16.3) |
| Duplicate/missed webhooks | Idempotent `webhook_events` + daily reconciliation |
| Proration/upgrade edge cases | Simple rules at CR: upgrade immediate prorated; downgrade at period end; documented |
| Downgrade below current usage | Block or require cleanup; never delete data |
| Price changes for existing customers | `plan_prices` versioned with `valid_from`; existing subscriptions keep their price until renewal (grandfathering configurable) |
| GST on platform invoices | Platform GSTIN, place-of-supply logic, CA review |
| Mixing platform money and tenant money | Separate flows; tenant collections via tenant's own Razorpay/Route (A8) |
| Usage counter races | Quota check + increment in the same DB transaction; nightly reconciliation |
| Razorpay Subscriptions limitations (e.g. add-on changes mid-cycle) | Model add-ons ourselves; may use Razorpay Orders for one-off charges. Verify current Razorpay capabilities during Phase 9 |

### 25.5 Module Dependency Risks
- Circular dependencies → registry build fails if a cycle is detected (unit test).
- Disabling a module others depend on → blocked with a clear message listing the dependants.
- Cross-module data (e.g. CRM timeline reading appointments, orders, invoices) → through each module's public read service, and only when that module is entitled.

### 25.6 Domain Routing Risks
| Risk | Control |
|---|---|
| Host header spoofing | Only verified, active domains resolve; else 404 |
| Subdomain takeover after removal | Immediate Vercel removal + periodic re-verification |
| Wildcard subdomains on Vercel | Needs the platform domain's DNS on Vercel nameservers for wildcard SSL (verify at Phase 3/11) |
| Vercel domain limits per project/plan | Verify current Vercel limits before CR. Fallback option: Cloudflare for SaaS (❓ approval) |
| Cookies across domains | Workspace on single `app.` host; portals use their own session cookies per host |
| SEO duplicate content (subdomain + custom domain) | Primary domain + 301 redirects + canonical tags |
| CAA / SSL issuance failures | SSL status polling + alerting + tenant-facing DNS instructions |

### 25.7 Performance Bottlenecks & Mitigations
| Area | Mitigation |
|---|---|
| RLS overhead | `(select auth.uid())`, security-definer helpers, `tenant_id` leading indexes, avoid joins inside policies, EXPLAIN on hot queries |
| Slot availability engine | Compute in SQL per staff/day using ranges; index `(tenant_id, staff_id, start_at)`; cache public availability for ~30–60 s |
| Calendar views | Range queries with composite indexes; TanStack Query caching; Realtime diffs |
| Reports on large tables | Pre-aggregated daily summary tables (`daily_sales_summary`, `daily_appointment_summary`) updated by events; heavy exports async |
| Audit/notification/ledger growth | Partitioning plan + retention/archival |
| Serverless DB connections | Supabase Data API/Supavisor pooler (transaction mode) for direct connections; no long-lived connections from functions |
| Cold starts / region latency | Vercel functions pinned to Mumbai near the DB |
| Imports | Batch inserts in the worker; streaming parsers |
| Noisy tenants | Per-tenant rate limits + quotas; enterprise tenants can be moved to a dedicated project later |

### 25.8 Operational Costs (rough monthly estimate – ⚠️ **verify current pricing before committing**)

| Item | Dev/Staging | Production at launch | Notes |
|---|---|---|---|
| Vercel | Free/Hobby (non-commercial) → Pro needed for commercial use | Pro, roughly US$20 per member/month + usage | Commercial use requires a paid plan |
| Supabase | Free (staging) | Pro, roughly US$25/month + compute upgrades + **PITR add-on** + egress/storage overage | Larger compute as tenants grow |
| Resend | Free tier | Paid tier as volume grows | Per email volume |
| SMS (India, DLT) | — | Pay per SMS (paise per message) + DLT registration | Pass cost to tenants via credits |
| WhatsApp (via BSP or Meta Cloud API) | — | Per-message/conversation charges by category + BSP fee | Pass cost to tenants via credits |
| Razorpay | — | Per-transaction fee (%), no fixed fee on standard plan | Deducted from collections |
| Sentry | Free | Free → Team tier | Event volume |
| Uptime monitoring | Free | Free/low | |
| Domain + DNS | ~₹1,000–2,000/year | same | |
| Worker host (later) | — | Small container, low tens of US$/month | Only when needed |
| Pentest / legal review | — | One-time | Before commercial launch |

**Ballpark:** roughly **US$60–150/month** at launch, scaling with usage. Messaging costs should be **metered and passed through** (credits/add-ons) so they never erode margins.

### 25.9 Third-Party Service Dependencies

| Service | Used for | Risk | Fallback / abstraction |
|---|---|---|---|
| Supabase | DB, Auth, Storage, Realtime, Queues | Vendor lock-in, outages | Plain Postgres + portable SQL; auth abstracted in `lib/auth`; storage behind `FileStorage` interface |
| Vercel | Hosting, domains, cron | Limits, cost at scale | Standard Next.js (can run on any Node host); domains behind `DomainProvider` |
| Razorpay | Payments | Downtime, policy/KYC | `PaymentProvider` interface (Stripe later) |
| Resend | Email | Deliverability | `EmailProvider` interface |
| SMS provider (DLT) | SMS | DLT template rejection, delivery issues | `SmsProvider` interface; 2 providers possible |
| WhatsApp BSP / Meta Cloud API | WhatsApp | Template approval, pricing changes | `WhatsAppProvider` interface |
| Sentry | Errors | — | Optional, removable |
| Shipping aggregator (ADV) | Delivery | API changes | `ShippingProvider` interface |

### 25.10 Final Recommendation

✅ **Proceed with:** modular monolith (Next.js + Supabase), shared-schema multi-tenancy with **three-layer isolation** (Guard + RLS + composite FKs), **four separate access checks** (entitlement, activation, feature flag, permission) plus quota, a **Shared Business Core**, **webhook-driven billing**, an **outbox-based notification/job system**, and **versioned REST APIs** shared with the web UI.
✅ **Go-to-market:** appointment businesses first (MVP + CR), then Inventory (ADV Stage 2), then E-commerce (ADV Stage 3), then Enterprise, then Mobile.
✅ **Build the platform foundation fully in the MVP. Keep advanced features out of the MVP** (per your Section U rule).

---

## 26. Security, Compliance & Risk Register

### 26.1 Security Controls (§8.P)

| Control | Implementation | Pri |
|---|---|---|
| Secure sessions | Supabase SSR cookies (HttpOnly, Secure, SameSite=Lax), refresh in proxy, logout-all, session list (CR) | MVP |
| MFA | TOTP. Mandatory for platform admins (aal2 enforced), optional → enforceable per tenant (ENT) | MVP / CR |
| Password policy & reset | Supabase Auth + leaked-password protection, reset via branded email | MVP |
| Login attempt monitoring | `audit.auth_events`, alerts on bursts, temporary lockout/CAPTCHA | CR |
| Rate limiting | Vercel WAF rules (auth, public booking, OTP), per-user and per-API-key limits | MVP / ADV |
| Input validation | Zod at every boundary + DB constraints | MVP |
| CSRF | SameSite cookies + Origin check on mutating requests; Server Actions protections | MVP |
| XSS | React escaping, strict CSP, no tenant HTML/CSS, sanitise rich text | MVP |
| Secure file uploads | MIME sniffing, size limits, image re-encoding, private buckets, signed URLs (short TTL), tenant paths | MVP |
| Secrets | Vercel env per environment; never `NEXT_PUBLIC_` for secrets; tenant secrets in **Supabase Vault**; GitHub secret scanning; rotation runbook | MVP |
| Service-role key | Server-only module (`import 'server-only'`), lint rule forbidding import in client code | MVP |
| Encryption | TLS in transit; at-rest by Supabase; field-level encryption for clinical data / tenant secrets | MVP / ENT |
| Least privilege | Minimal default roles; no anon table grants; DB functions with `security definer` only where needed | MVP |
| Webhook security | HMAC verification on raw body, timestamp tolerance, idempotency | CR |
| Dependency security | Dependabot/Renovate, `pnpm audit` in CI | MVP |
| Security testing | Tenant isolation + authorisation tests in CI, OWASP ZAP baseline, pentest before CR | MVP / CR |

### 26.2 Compliance (India-first)

| Area | Action | When |
|---|---|---|
| **DPDP Act 2023 & Rules** | Role clarity (platform = processor for tenants' customer data; fiduciary for tenant users' data), privacy policy, DPA with tenants, consent records, purpose limitation, data export & deletion, breach-response runbook, grievance contact. **Legal review before commercial launch** | Before CR |
| GST | Correct invoice formats, HSN/SAC, place of supply, credit notes, sequential numbering; platform GST registration; CA review | MVP (tenant invoices) / CR (platform invoices) |
| SMS – TRAI DLT | Register entity, headers and templates | Start during MVP build |
| WhatsApp Business | BSP/Meta onboarding, template approvals, opt-in | Start during MVP build |
| Payments | Razorpay KYC for platform; tenant onboarding model for collections (A8) | Before CR |
| Health data | Keep clinical data out until the separate module + legal review | Always |
| Consent management | `marketing_consent` + timestamp + source on customers; unsubscribe links; preference centre | CR |
| Terms, refund & cancellation policies | Required for payment gateway activation | Before CR |

### 26.3 Top Risk Register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Cross-tenant data leak | Low (with controls) | Critical | 3-layer isolation + automated tests as release gate |
| R2 | Scope creep / burnout (part-time build) | **High** | High | Appointment-first MVP, strict phase gates, velocity review after Phase 2 |
| R3 | DLT / WhatsApp approvals delay reminders | Medium | Medium | Start paperwork early; email reminders in MVP |
| R4 | Payment state bugs | Medium | High | Webhook-only activation, idempotency, reconciliation, tests |
| R5 | Double bookings / stock races | Low | High | DB constraints + concurrency tests |
| R6 | Custom-domain scale limits | Medium | Medium | Verify limits, fallback provider |
| R7 | Supabase cost growth | Medium | Medium | Monitoring, query optimisation, pre-aggregations, pass-through messaging costs |
| R8 | Compliance gaps (DPDP, GST) | Medium | High | Legal + CA review before CR |
| R9 | Data loss | Low | Critical | PITR + tested restores + no hard deletes |

---

## 27. Architecture Decision Log

Status: **P** = Proposed (needs your approval), **A** = Accepted (given in your requirements).

| ADR | Decision | Alternatives | Status |
|---|---|---|---|
| 001 | Modular monolith, single Next.js app | Monorepo packages, microservices | A |
| 002 | Shared DB + shared schema + `tenant_id` + RLS | Schema/DB per tenant | A |
| 003 | Three-layer isolation: Guard + RLS + composite tenant FKs | RLS only | P |
| 004 | Active tenant via `X-Tenant-Id` + server-side membership check | JWT claim, subdomain-only | P |
| 005 | Workspace on single `app.` host; subdomain/custom domain for portal, store, branded login | Per-tenant workspace hosts | P |
| 006 | supabase-js with user JWT + Postgres functions for transactions | Prisma/Drizzle direct connection (RLS bypass risk) | P |
| 007 | Four separate checks: entitlement / activation / feature flag / permission (+ quota) | Single "access" table | P (matches your Section Q) |
| 008 | Shared Business Core layer | Per-module copies | P |
| 009 | Separate platform billing tables from tenant billing tables | Shared invoices/payments | P |
| 010 | Webhook-only subscription activation + reconciliation | Frontend verification | A |
| 011 | Append-only inventory transactions + balance read model, changes only via DB function | Mutable stock column | A |
| 012 | Exclusion constraints for staff and resource double-booking | App checks | A |
| 013 | Outbox + pgmq + pg_cron; Node worker added when needed | Inngest / Trigger.dev / BullMQ+Redis | P |
| 014 | Versioned REST `/api/v1`, shared services with Server Actions, OpenAPI from Zod | Server Actions only, tRPC, GraphQL | P |
| 015 | Customer identity separate from tenant users | Customer as tenant role | P |
| 016 | Clinical records as a separate future module | Inside clinic/appointments | P |
| 017 | Testing: Vitest, pgTAP, Playwright; CI gate | Jest, Cypress | P |
| 018 | pnpm, Node LTS, Sentry, Vercel WAF rate limiting | npm, Upstash | P |
| 019 | Environments: cloud dev project (no Docker locally), Supabase CLI stack in CI only, staging project, prod project (Mumbai) | Local Supabase CLI (Docker) on dev machines; Supabase Branching | P |
| 020 | E-commerce hard-depends on Inventory (configurable) | Soft dependency | P ❓ |
| 021 | Appointment-first go-to-market | Inventory/e-commerce first | A (your note) |

---

## 28. Next.js Folder Structure

Based on **your proposed `makerzone/` structure**, refined to keep business logic inside modules (⚠️ D12).

```
makerzone/
├── .github/
│   └── workflows/                 # ci.yml, deploy-staging.yml, deploy-prod.yml
├── docs/
│   ├── adr/                       # 001-modular-monolith.md …
│   ├── api/                       # openapi.json (generated), api-conventions.md
│   ├── database/                  # schema.md, erd.md, rls-policies.md
│   ├── runbooks/                  # backup-restore, incident, key-rotation, deployment
│   ├── requirements/              # this document (PRD/SRS/architecture)
│   └── CHECKLIST.md
├── public/
├── src/
│   ├── app/
│   │   ├── (marketing)/           # www: landing, pricing
│   │   ├── (auth)/                # login, signup, forgot/reset, invite/accept, mfa
│   │   ├── (onboarding)/onboarding/
│   │   ├── (dashboard)/           # business workspace (app. host)
│   │   │   ├── dashboard/
│   │   │   ├── appointments/      # calendar, list, settings
│   │   │   ├── customers/         # CRM
│   │   │   ├── services/
│   │   │   ├── staff/
│   │   │   ├── billing/           # invoices, payments, POS
│   │   │   ├── products/          # ADV
│   │   │   ├── inventory/         # ADV
│   │   │   ├── suppliers/         # ADV
│   │   │   ├── orders/            # ADV
│   │   │   ├── reports/
│   │   │   ├── support/
│   │   │   └── settings/          # business, branches, users, roles, modules, subscription, branding, domains, notifications, integrations
│   │   ├── super-admin/           # admin. host (rewritten)
│   │   ├── store/                 # tenant storefront (host-resolved)
│   │   ├── book/                  # tenant booking portal (host-resolved)
│   │   ├── help/                  # help centre
│   │   └── api/
│   │       ├── v1/                # REST route handlers (thin)
│   │       ├── webhooks/          # razorpay, resend, sms, whatsapp
│   │       ├── hooks/             # supabase auth hooks
│   │       ├── cron/
│   │       └── health/
│   ├── components/
│   │   ├── ui/                    # shadcn/ui primitives
│   │   ├── shared/                # DataTable, FormField, ConfirmDialog, EmptyState, PageHeader…
│   │   └── layouts/               # DashboardShell, Sidebar (module-aware), SuperAdminShell, StoreLayout
│   ├── modules/                   # ⭐ business logic lives here
│   │   ├── saas/                  # super-admin services: plans, modules, flags, platform users
│   │   ├── tenants/               # provisioning, onboarding, branches, settings, branding, domains
│   │   ├── auth/                  # session, rbac, guards, permissions
│   │   ├── subscriptions/         # subscriptions, entitlements, usage/quota, billing provider orchestration
│   │   ├── customers/             # shared customers
│   │   ├── core/                  # staff, services catalogue, tax, invoices, payments, files
│   │   ├── appointments/
│   │   ├── crm/
│   │   ├── salon/ · clinic/       # CR packs
│   │   ├── inventory/             # ADV
│   │   ├── ecommerce/             # ADV
│   │   ├── reporting/
│   │   ├── notifications/
│   │   ├── import-export/
│   │   ├── support/
│   │   ├── integrations/          # ADV
│   │   ├── audit/
│   │   └── registry.ts            # module keys, deps, permissions, features, nav, metrics
│   │   # each module:
│   │   #   index.ts          public API (only import from here)
│   │   #   services/         use cases (business logic)
│   │   #   repositories/     data access (supabase client / rpc)
│   │   #   validations/      Zod schemas (shared with forms + API + OpenAPI)
│   │   #   types.ts
│   │   #   permissions.ts    module permission keys
│   │   #   __tests__/
│   ├── services/                  # infrastructure adapters ONLY
│   │   ├── payments/              # PaymentProvider: razorpay.ts, (stripe.ts later)
│   │   ├── email/                 # resend.ts
│   │   ├── sms/ · whatsapp/
│   │   ├── domains/               # vercel-domains.ts
│   │   ├── pdf/ · spreadsheets/
│   │   └── storage/
│   ├── lib/
│   │   ├── supabase/              # server.ts, browser.ts, admin.ts (server-only)
│   │   ├── http/                  # route wrapper, error mapping, pagination, idempotency
│   │   ├── errors/                # AppError + codes
│   │   ├── logger/
│   │   ├── env.ts                 # Zod-validated env
│   │   ├── money.ts · dates.ts · i18n.ts
│   │   └── tenant-context.ts      # hostname resolver + request context
│   ├── hooks/                     # client hooks (TanStack Query wrappers)
│   ├── types/                     # database.ts (generated), shared types
│   ├── config/                    # site config, constants (no plan/permission values!)
│   └── proxy.ts                   # (middleware) host resolution + session refresh
├── supabase/
│   ├── config.toml
│   ├── migrations/                # SQL incl. RLS policies
│   ├── seed/
│   │   ├── platform.sql           # modules, permissions, role templates, plans (₹499/999/1999), flags
│   │   └── dev.sql                # demo tenants (local only)
│   ├── tests/                     # pgTAP: rls/, constraints/, functions/
│   └── policies/                  # RLS policy documentation per table (❓ or keep in docs/)
├── tests/
│   ├── integration/               # API + cross-tenant + RBAC + entitlement tests
│   ├── e2e/                       # Playwright
│   └── fixtures/
├── worker/                        # Node worker (added when required)
├── .env.example
├── package.json
└── README.md
```

---

## 29. Phase-Wise Implementation Roadmap

### 29.1 Mapping of Your Phase Lists → Final Plan

| Your Doc 2 phase | Your Doc 1 phases | Final plan |
|---|---|---|
| Phase 1: init, architecture, ERD, Supabase, auth, multi-tenant, RBAC, Super Admin, registration | P0–P4 | **Phases 0–5** |
| Phase 2: subscriptions, module config, business dashboard | P4–P5, P10 | Phases 4–5 (config) + **Phase 9** (paid billing) |
| Phase 3: e-commerce, inventory, products, orders, import/export | P6, P7, P12 | **Phases 13–14** (after appointment-first launch); import/export framework in Phase 6 |
| Phase 4: appointments, CRM, notifications | P8, P9, P12 | **Phases 7–8** (MVP), notifications infra in Phase 3 |
| Phase 5: payments, online store, reports, production deployment | P10, P11, P14 | Phases 8, 9, 11, 12 (deployment from Phase 1) |
| Phase 6: mobile | P15 | **Phase 17** |

### 29.2 Timeline Assumption
About **12–15 hours/week** alongside your job. Estimates include tests and documentation, and will be re-planned after Phase 2.

### 29.3 Roadmap (Gantt)

```mermaid
gantt
    title MakerZone roadmap (part-time, approximate)
    dateFormat YYYY-MM-DD
    axisFormat %b %y
    section Foundation
    P0 Requirements & architecture (review) :p0, 2026-11-16, 2w
    P1 Project setup + CI/CD                :p1, after p0, 2w
    P2 Database foundation                  :p2, after p1, 4w
    P3 Auth, multi-tenancy, audit, notif    :p3, after p2, 4w
    P4 Super Admin core + flags             :p4, after p3, 3w
    P5 Onboarding & business admin          :p5, after p4, 3w
    section MVP (appointment businesses)
    P6 Shared business core + billing       :p6, after p5, 5w
    P7 Appointments + booking portal        :p7, after p6, 6w
    P8 CRM basic + reports + MVP hardening  :p8, after p7, 3w
    MVP pilot launch                        :milestone, after p8, 0d
    section First Commercial Release
    P9 Razorpay subscriptions + quotas      :p9, after p8, 4w
    P10 SMS/WhatsApp + booking payments     :p10, after p9, 3w
    P11 Salon & clinic packs + CRM CR       :p11, after p10, 4w
    P12 Support, domains, white label, data :p12, after p11, 4w
    P12B Security review + commercial launch:p12b, after p12, 2w
    section Advanced
    P13 Inventory module                    :p13, after p12b, 8w
    P14 E-commerce + online store           :p14, after p13, 10w
    P15 Advanced features                   :p15, after p14, 8w
    section Enterprise & Mobile
    P16 Enterprise features                 :p16, after p15, 6w
    P17 Mobile app                          :p17, after p16, 10w
```

**Rough milestones:** MVP pilot ≈ **8–9 months** · First commercial release ≈ **12–13 months** · Inventory ≈ +2 months · E-commerce ≈ +2.5 months. These are estimates, not commitments.

### 29.4 Detailed Phases

> Every phase follows the agreed format: **objective → ordered tasks → dependencies → expected output → task 1 only → (per task) files, explanation, commands, tests → your confirmation.**

#### Phase 0 – Requirements & Architecture *(current)*
This document → your review → answers to §34 → ADRs accepted → MVP scope frozen.

#### Phase 1 – Project Setup (~2 weeks) · *Dependencies: Phase 0 approved*
1.1 GitHub repo + branch protection + PR template + conventional commits
1.2 Next.js (App Router, TS strict) with pnpm
1.3 Tailwind + shadcn/ui + theme tokens (light/dark + tenant brand CSS variables)
1.4 Supabase CLI (dev dependency, no Docker) linked to a cloud dev project; create dev + staging + prod projects (Mumbai)
1.5 Zod-validated environment config + `.env.example`
1.6 Folder structure (§28) + module registry skeleton + ESLint boundary rules
1.7 ESLint, Prettier, Husky, lint-staged
1.8 Error model (`AppError`, codes), route-handler wrapper, structured logger with request IDs
1.9 Vitest + Playwright + first tests; TanStack Query provider
1.10 GitHub Actions CI, Vercel staging/prod, Sentry, `/api/health`
**Exit:** local app runs, CI green, staging URL live, README.

#### Phase 2 – Database Foundation (~4 weeks) · *Dep: P1*
2.1 Migration conventions, schemas, extensions (`pgcrypto`, `citext`, `btree_gist`, `pg_trgm`), `updated_at` trigger
2.2 `tenants`, `tenant_settings`, `tenant_branding`, `tenant_branches`, `profiles`
2.3 `tenant_users`, `tenant_user_branches`, `invitations`, `onboarding_progress`
2.4 `modules`, `module_dependencies`, `permissions`, `role_templates`, `roles`, `role_permissions`, `user_roles` + platform seed
2.5 `plans`, `plan_prices`, `plan_modules`, `plan_features`, `plan_limits`, `usage_metrics`, `subscriptions`, `subscription_items`, `subscription_events`, `tenant_modules`, `tenant_entitlements`, `tenant_limit_overrides`, `usage_counters` + `recompute_entitlements()` + seed plans (₹499/₹999/₹1,999/Enterprise)
2.6 `feature_flags`, `feature_flag_rules`, `platform_admins`, `platform_settings`
2.7 `tenant_domains`, `files`, `audit.logs`, `audit.auth_events`, `outbox_events`, `idempotency_keys`, `webhook_events`, `document_sequences`
2.8 RLS helpers + policies on all tables + "RLS everywhere" CI check
2.9 Indexes, composite FKs, unique constraints review
2.10 pgTAP tests (isolation, constraints, entitlement computation, dependency resolution) + schema/RLS docs + ERD update
**Exit:** `supabase db reset` + `supabase test db` green in CI.

#### Phase 3 – Authentication, Multi-Tenancy, Audit & Notification Infra (~4 weeks) · *Dep: P2*
3.1 Sign-up/login/email verification/reset (SSR cookies) + Bearer support
3.2 Logout/logout-all, session refresh in proxy, auth event logging
3.3 `provision_tenant()` RPC (one transaction) + API
3.4 Invitations (Resend email) + accept flow
3.5 Tenant switcher + branch switcher + active context
3.6 Branch management API
3.7 Hostname resolver (platform hosts + slug subdomains)
3.8 `getRequestContext()` + `requireAccess()` guard (all 9 checks) + `AuditService`
3.9 Notification service v1 (outbox → email + in-app, templates, logs, retry)
3.10 Cross-tenant, header-tampering, role-escalation, suspended-member tests
**Exit:** two demo tenants fully isolated in automated tests.

#### Phase 4 – Super Admin Core (~3 weeks) · *Dep: P3*
Platform admin auth (MFA enforced) → dashboard → tenants (list/detail/activate/suspend) → modules & dependencies → plans/prices/features/limits editor → manual subscription assignment, trial extension → entitlement & usage viewer → feature flag manager → platform users → system settings → audit viewer.

#### Phase 5 – Onboarding Wizard & Business Administration (~3 weeks) · *Dep: P4*
Onboarding wizard (10 steps + progress tracking + auto-provisioning) → business profile & settings (timezone, currency, FY, tax mode) → branches UI → users & invitations UI → roles (system) & branch scope → module activation (entitlement + dependency aware) → subscription & usage page (view) → branding (logo/colours) → module-aware navigation → business dashboard shell.

#### Phase 6 – Shared Business Core & Billing (~5 weeks) · *Dep: P5*
Customers (dedupe, search) → staff profiles & branches → service categories & services → tax rates/groups (GST engine + tests) → document sequences → invoices (RPC, GST split, rounding) → payments (split/partial) → discounts with approval threshold → PDF invoice → POS-style billing screen → file uploads (signed URLs) → import/export framework v1 (templates, preview, validation, error report, history) for customers & services → usage counters wired (customers, users, branches, storage).

#### Phase 7 – Appointments & Booking Portal (~6 weeks) · *Dep: P6*
Staff-service mapping → availability, breaks, leave, holidays → resources (optional) → booking policies → slot engine (timezone-tested) → `create_appointment()` RPC + **exclusion constraints** + idempotency → calendar UI (day/week/staff, drag reschedule, TanStack Query) → reschedule/cancel/check-in/complete/no-show + status history + policy enforcement → appointment → invoice → email reminders (scheduled notifications, auto-cancel on change) → public booking portal (guest, rate limited, CAPTCHA) → appointment usage counter → **conflict & concurrency tests**.

#### Phase 8 – CRM Basic, Reports & MVP Hardening (~3 weeks) · *Dep: P7*
Customer profile + notes + tags + timeline → dashboard KPIs → appointment/revenue/staff/service/customer reports + branch/date filters + Excel/CSV export → daily summary tables → security checklist, E2E suite for critical flows, **backup + restore test**, monitoring/alerts, production deploy.
🚩 **MVP gate:** onboard 3–10 pilot businesses (manual subscriptions). Collect feedback for 4–6 weeks.

#### Phase 9 – Razorpay Subscriptions & Quota Enforcement (~4 weeks) · *Dep: P8*
`PaymentProvider` abstraction → Razorpay plan sync → checkout → webhook endpoint (signature + idempotency) → `apply_subscription_payment()` → renewals & failed payments → grace/read-only/suspend automation → upgrade/downgrade → platform GST invoices + credit notes + PDF → reconciliation job → quota enforcement + usage alerts + upgrade prompts → subscription history UI → Super Admin payments & revenue analytics → **payment/webhook tests**.

#### Phase 10 – SMS/WhatsApp & Booking Payments (~3 weeks) · *Dep: P9 (+ DLT/WhatsApp approvals started during MVP build)*
SMS + WhatsApp providers → tenant channel configuration + preferences + consent → template management → delivery webhooks → messaging credits/quotas → booking deposits (tenant Razorpay keys in Vault or Route) → refund policies → customer portal login (phone OTP) + my bookings.

#### Phase 11 – Salon & Clinic Packs, CRM (CR) (~4 weeks) · *Dep: P10*
Salon: packages, memberships + redemptions, commissions + report → Clinic: consultation types, patient registration (admin data), visit history, consultation billing → CRM: groups, follow-ups + reminders, communication history, feedback → custom roles & permissions UI → tenant MFA.

#### Phase 12 – Support, Domains, White Label & Data Protection (~4 weeks) · *Dep: P11*
Support tickets (tenant + Super Admin, internal notes, attachments, SLA) + FAQs + help centre → custom domains (TXT verification, Vercel API, SSL status, primary, replace/remove, monitoring) → full white-label (branded login, auth emails via Send Email Hook, invoices, portal) → tenant data export → account deletion workflow + deletion audit → privacy policy/consent management → PDF report export.

#### Phase 12B – Security Review & Commercial Launch (~2 weeks)
Test gap closure → load tests (k6) on slot/calendar/billing → RLS performance review → OWASP ZAP → **external pentest** → DPDP/legal + CA review → launch checklist → operational runbook → 🚀 **commercial launch**.

#### Phase 13 – Inventory Module (ADV, ~8 weeks)
Products/categories/subcategories/variants/images/SKU/barcode → warehouses (branch-wise) → `stock_move()` function (ledger + balance in one transaction, row locks, negative-stock rule) → opening stock import → suppliers → purchase orders → GRN → supplier invoices → purchase returns → goods outward/sales orders (shared `orders`) → transfers (dispatch/receive) → adjustments with approvals → batch/expiry/serial → reorder levels + low-stock alerts → WAC valuation → stock reports + import/export → product consumption for salon services → **inventory concurrency tests**.

#### Phase 14 – E-commerce & Online Store (ADV, ~10 weeks)
Online catalogue settings → coupons & discount rules → customer accounts, addresses, wishlist → cart → checkout (server-side pricing) → stock reservations → Razorpay order payments (tenant collections) → order management + status history → shipping zones/rates, shipments, delivery tracking → returns, refunds, credit notes → invoices → reviews (moderation) → order notifications → abandoned-cart tracking & reminders → branded storefront (SEO, primary domain) → sales analytics.

#### Phase 15 – Advanced Features (~8 weeks)
Recurring appointments, waitlist → CRM segmentation, loyalty → integrations & API (keys, webhooks, logs, docs, rate limits) → multi-language & translation management → multi-currency → Stripe → feature-flag gradual rollout & beta → import field mapping/duplicate detection/large-file background processing → scheduled reports.

#### Phase 16 – Enterprise Features (~6 weeks)
SSO, multi-level approvals, enforced MFA/IP allow-lists/session policies, audit export, dedicated-resource option, custom contracts & invoicing, sandbox tenant, SLA tooling. Clinical Records module (only after legal review).

#### Phase 17 – Mobile Application (~10 weeks)
Mobile API review → Expo setup → auth (Bearer) → tenant/branch selection → module-based navigation → staff app (calendar, check-in, billing lookup, inventory ops) → push notifications → customer app (booking, order tracking, browsing) → store publishing.

---

## 30. Testing Strategy

| Test type | Tool | What | When |
|---|---|---|---|
| Unit | Vitest | Services, tax calculator, slot engine, entitlement/flag evaluation, money/date utils | Every task |
| API integration | Vitest + Supabase (CLI stack in CI; cloud dev project locally) | Route handlers end-to-end with real DB | Every API task |
| Database | pgTAP | Constraints, functions (`provision_tenant`, `create_appointment`, `stock_move`, `recompute_entitlements`) | Every migration |
| **RLS security** | pgTAP | Each table: member allowed, non-member denied, anon denied | Every tenant table |
| **Tenant isolation** | Vitest integration | Tenant A user calling every endpoint with tenant B IDs/headers → 403/404 | Every module |
| Role & permission | Vitest | Matrix-driven tests from the seeded role-permission matrix | Phase 3 onward |
| Subscription/entitlement | Vitest + pgTAP | Plan → entitlements, dependencies, expiry, read-only behaviour, quotas | Phase 2, 4, 9 |
| Payment webhooks | Vitest | Signature valid/invalid, duplicate events, out-of-order events, reconciliation | Phase 9, 10, 14 |
| Inventory concurrency | Vitest (parallel) + pgTAP | N parallel deductions never oversell; ledger = balance | Phase 13 |
| Appointment conflicts | Vitest (parallel) + pgTAP | Parallel bookings for same slot → exactly one succeeds | Phase 7 |
| E2E | Playwright | Signup → onboarding → booking → billing → report; portal booking; subscription | Phase 8 onward |
| Performance | k6 | Slot search, calendar, billing, public portal | Phase 12B |
| Security | OWASP ZAP, pentest | Baseline + manual | Phase 12B |

**CI gate:** lint, typecheck, unit, DB/RLS, isolation, integration and build must pass to merge. E2E smoke + migration dry-run must pass to deploy to production. **A failing critical test blocks production deployment.**

---

## 31. Development Rules & Definition of Done

### 31.1 Rules (combined from all documents)
1. One phase, one task at a time. Never the whole app in one response.
2. Explain the task and its purpose, then the file/folder plan, before code.
3. Complete, working code with the exact file path for every block. No placeholders or fake implementations.
4. Include migrations, validation, error handling, authorisation checks and tests.
5. No hardcoded secrets, tenant IDs, permissions, plans, prices, limits or module access.
6. TypeScript everywhere, clean code, modular architecture, reusable components/services/repositories.
7. Business logic never inside React components or route handlers.
8. Never trust frontend authorisation. Tenant isolation at DB **and** backend.
9. Don't duplicate shared functionality. Avoid over-engineering and premature microservices.
10. Keep API contracts, DB schema, RLS and ADRs documented. Update docs after every task.
11. Consider mobile API reuse in every endpoint.
12. Important decisions: alternatives → recommendation → your approval.
13. Complete and test each phase before moving to the next.
14. Stack changes only with an explanation and your approval.

**Per phase:** objective → tasks in order → dependencies → expected output → start task 1.
**Per task:** files created/changed → explanation → commands → testing steps → wait for your confirmation.
**On error:** analyse → root cause → corrected code → no new task until resolved.

### 31.2 Definition of Done
- [ ] Code implemented (no placeholders)
- [ ] Migrations included where required
- [ ] Validation + error handling
- [ ] Authentication, permission and entitlement checks
- [ ] Tenant isolation maintained (tests where relevant)
- [ ] Tests provided **and passing in CI**
- [ ] No known critical security issue
- [ ] Documentation updated (README / ADR / API / schema / RLS / checklist)
- [ ] You understand how to run and verify it
- [ ] *(Backups / infra tasks)* verified by an actual test, not just configured

---

## 32. Suggestions Summary

| # | Suggestion | Benefit |
|---|---|---|
| 1 | Appointment-first MVP (your note) with **booking portal + POS billing** | Fastest path to paying salons/clinics |
| 2 | **Shared Business Core** (customers, staff, services, products, tax, invoices, payments) | No duplication across modules |
| 3 | **Three-layer tenant isolation** incl. composite tenant FKs | Defence in depth |
| 4 | **Separate platform billing vs tenant billing tables** | No accounting/legal confusion |
| 5 | **Customer identity separate** from tenant users | Customers can never reach the workspace |
| 6 | **Resources + multi-service appointments** in schema from day one | Avoids painful retrofits for spas/clinics |
| 7 | **Webhook-only activation + reconciliation** | Reliable billing |
| 8 | **Outbox pattern** for events & notifications | No lost or phantom notifications |
| 9 | **Pre-aggregated daily summaries** for reports | Fast dashboards at scale |
| 10 | **Start DLT + WhatsApp approvals during MVP build** | Removes the slowest external dependency |
| 11 | **Legal (DPDP) + CA (GST) review before commercial launch** | Compliance |
| 12 | **Pass-through messaging costs** via credits/add-ons | Protects margins |
| 13 | **CI/CD, monitoring and backups from Phase 1**; restore tested before launch | Fewer launch surprises |
| 14 | **Velocity review after Phase 2** | Realistic plan, avoids burnout |
| 15 | **Verify Vercel domain limits and Razorpay subscription capabilities** before Phases 9/12 | Avoids late surprises |
| 16 | Keep clinical records out until a dedicated module + legal review | Lower regulatory risk |
| 17 | No custom CSS/HTML in branding | Security |
| 18 | OpenAPI generated from Zod | Documentation always current; mobile-ready |

---

## 33. Running Checklist & Decision Log

### Phase 0 – Requirements & Architecture
- [x] Vision & go-to-market consolidated (§1–2)
- [x] Personas, roles, interfaces (§3)
- [x] Module catalogue & release scope (MVP/CR/ADV/ENT/MOB) (§4–5)
- [x] Functional + cross-cutting (A–S) + non-functional requirements (§7–9)
- [x] Assumptions & missing requirements (§10)
- [x] Architecture, module diagram, dependency matrix (§11–12)
- [x] Tenant isolation & RLS strategy (§13)
- [x] Authorisation & RBAC matrix (§14–15)
- [x] Subscription & billing architecture (§16)
- [x] Dynamic module configuration, domain routing (§17–18)
- [x] API architecture & endpoint catalogue (§19)
- [x] Jobs/notifications & deployment architecture (§20–21)
- [x] Database principles, ER diagrams, table catalogue (§22–24)
- [x] Final validation: conflicts, risks, costs, dependencies (§25–26)
- [x] Folder structure & roadmap (§28–29)
- [ ] ADRs approved (§27): **awaiting you**
- [ ] Open questions answered (§34): **awaiting you**

### Decision Log
| Date | Decision | Status |
|---|---|---|
| 2026-11-21 | v0.1 architecture proposed | Superseded |
| 2026-11-21 | v0.2: merged all requirement documents; appointment-first MVP; conflicts D1–D13 resolved | Superseded |
| 2026-11-21 | v0.3: review fixes (set-based RLS helpers, double-booking constraint moved to `appointment_services` with buffers, cancellation as a flag, dependency matrix, quota code 402, GST numbering, guest-booking OTP, `staff_breaks` split); duplicate requirements removed (each requirement has one source section) | Proposed |

---

## 34. Open Questions

Short answers are enough. My recommended default is in brackets.

1. **MVP scope:** Appointments + Shared Core (billing/POS) + basic CRM + Reports + basic booking portal, with Inventory and E-commerce after the commercial launch? *(Yes)*
2. **Pilot customers:** Do you have 3–10 salons/clinics/consultants ready to try it? Which types?
3. **Clinic pack** in the first commercial release (admin data only), or salons only first? *(Both; clinic without clinical data)*
4. **E-commerce → Inventory** as a hard dependency? *(Yes, configurable)*
5. **Tenant payment collection** (booking deposits, online orders): tenant's own Razorpay keys vs Razorpay Route? *(Tenant's own keys first; evaluate Route later)*
6. **Approve proposed ADRs** 003–009, 013–020 and the tool additions (pnpm, Vitest, Playwright, pgTAP, Sentry, Supabase Queues, Vercel WAF)? *(Yes)*
7. **`supabase/policies/` folder:** keep as documentation, or keep RLS docs only in `docs/database/`? *(Keep docs in `docs/database/`; RLS SQL in migrations)*
8. **Platform domain name** (e.g. `makerzone.in`)? It is needed for subdomains in Phase 3.
9. **SMS & WhatsApp providers:** any preference (Meta Cloud API direct vs a BSP such as Gupshup/Interakt/AiSensy; SMS via MSG91/Twilio/etc.)? *(Decide in Phase 10, but start DLT registration early)*
10. **Weekly hours available:** is 12–15 h/week realistic?
11. **Plan contents:** which modules and limits should Starter/Growth/Professional include? (I can propose a default matrix in Phase 2 seed data.)

---

### ✅ Next Step
Once you approve (or send changes), we start **Phase 1 – Project Setup → Task 1.1: GitHub repository & branch protection**, using the agreed per-task format.
