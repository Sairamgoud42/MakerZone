import { expect, test } from "@playwright/test";

import { formatMoney } from "@/modules/core/catalog";

import { expectOk, loadJourney } from "./support";

/*
 * Runs against a restored copy of the journey's database: the CI restore drill
 * backs it up, restores it into an empty Supabase stack, then runs this
 * (docs/runbooks/backup-restore.md). The owner can still sign in, the sale is
 * still there, and the business keeps working on the copy: a new appointment
 * is billed with the next invoice number, and the reports count it. The
 * readiness check (database + notification queue) passes against the copy.
 */
test("the restored database: sign in, find the sale, bill the next appointment", async ({
  page,
}) => {
  const journey = loadJourney();
  const api = page.request;

  await test.step("the readiness check passes", async () => {
    const ready = await api.get("/api/health/ready");
    expect(ready.status()).toBe(200);
    expect(await ready.json()).toEqual({
      status: "ok",
      checks: { database: "ok", notifications: "ok" },
    });
  });

  await test.step("sign in with the password set before the backup", async () => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(journey.email);
    await page.getByLabel("Password").fill(journey.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  await test.step("find the sale in the reports", async () => {
    await page.goto("/reports?report=sales");
    const cash = page
      .getByRole("table", { name: "Payment methods" })
      .getByRole("row")
      .filter({ hasText: "Cash" });
    await expect(cash.getByRole("cell")).toHaveText(["1", formatMoney(journey.paid)]);
  });

  await test.step("bill a new appointment: its invoice takes the next number", async () => {
    // An hour after the first one, the same day: inside the stylist's hours.
    const startAt = new Date(Date.parse(journey.firstStartAt) + 60 * 60 * 1000).toISOString();
    const booked = await expectOk(
      await api.post("/api/v1/appointments", {
        data: {
          branchId: journey.branchId,
          customerId: journey.customerId,
          startAt,
          services: [{ serviceId: journey.serviceId }],
          idempotencyKey: `after-restore-${journey.invoiceNumber}`,
        },
      }),
    );
    const appointment = (await booked.json()) as { id: string; version: number };

    const billed = await expectOk(
      await api.post(`/api/v1/appointments/${appointment.id}/invoice`, {
        data: { version: appointment.version },
      }),
    );
    const { invoice } = (await billed.json()) as { invoice: { invoiceNumber: string } };
    expect(invoice.invoiceNumber).toBe(nextNumber(journey.invoiceNumber));
  });

  await test.step("the reports count the new invoice", async () => {
    await page.goto("/reports?report=sales");
    await expect(page.getByText("2 invoices", { exact: true })).toBeVisible();
  });
});

/** "INV/26-27/0001" → "INV/26-27/0002": the gap-free numbering carries on. */
function nextNumber(invoiceNumber: string): string {
  const [, prefix = "", digits = ""] = /^(.*?)(\d+)$/.exec(invoiceNumber) ?? [];
  return `${prefix}${String(Number(digits) + 1).padStart(digits.length, "0")}`;
}
