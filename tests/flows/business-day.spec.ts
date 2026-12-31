import { expect, test } from "@playwright/test";

import { addDays } from "@/modules/appointments/calendar";
import { formatBookingDate } from "@/modules/appointments/portal";
import { formatMoney } from "@/modules/core/catalog";

import { daytimeSlot, emailLink, expectOk, saveJourney } from "./support";

/*
 * The critical journey (requirements §22): a new owner signs up, creates the
 * business, books a customer, bills the appointment, takes the payment and
 * finds it in the reports. A customer books online on the business's own site
 * and the desk sees it. Then the owner signs in again. Everything a person does goes
 * through the UI. The catalogue (a service, a stylist and her hours) is set up
 * through the API, as the setup screens have their own tests, and doing it by
 * hand would only make this one slower.
 */
test("a new business signs up, books, bills, takes payment and sees it in reports", async ({
  page,
  browser,
}) => {
  const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const email = `owner-${run}@example.com`;
  const password = "Flow-check-2026";
  const customer = `Priya ${run}`;
  const api = page.request; // shares the browser's cookies: acts as the signed-in owner

  await test.step("sign up and confirm the email address", async () => {
    await page.goto("/signup");
    await page.getByLabel("Your name").fill("Meera Iyer");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByLabel(/I agree to the Terms of Service/).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Check your email")).toBeVisible();

    // Same browser that signed up, so the PKCE link can start the session.
    await page.goto(await emailLink(email));
    await expect(page).toHaveURL(/\/onboarding$/);
  });

  await test.step("create the business on a trial", async () => {
    await page.getByLabel("Business name").fill(`Flow Salon ${run}`);
    await page.getByRole("radio", { name: /^Growth/ }).check();
    await page.getByRole("button", { name: "Start my free trial" }).click();
    // /setup sends the owner to the first step of the setup wizard.
    await expect(page).toHaveURL(/\/setup\/[a-z]+$/);

    await page.getByRole("link", { name: "Finish later" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  const slot = daytimeSlot();
  let serviceId = "";
  let branchId = "";

  await test.step("set up a service and a stylist (API)", async () => {
    await expectOk(await api.patch("/api/v1/business/settings", { data: { timezone: slot.zone } }));
    const branches = (await (await expectOk(await api.get("/api/v1/branches"))).json()) as {
      data: { id: string }[];
    };
    branchId = branches.data[0]!.id;

    const staff = (await (
      await expectOk(
        await api.post("/api/v1/staff", { data: { displayName: "Asha", branchIds: [branchId] } }),
      )
    ).json()) as { id: string };
    const service = (await (
      await expectOk(
        await api.post("/api/v1/services", {
          data: { name: "Haircut", durationMin: 30, price: 500 },
        }),
      )
    ).json()) as { id: string };
    serviceId = service.id;

    await expectOk(
      await api.put(`/api/v1/services/${service.id}/staff`, {
        data: { staff: [{ staffId: staff.id }] },
      }),
    );
    const weekdays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    await expectOk(
      await api.put(`/api/v1/staff/${staff.id}/schedules`, {
        data: {
          hours: weekdays.map((weekday) => ({ weekday, branchId, start: "06:00", end: "22:00" })),
          breaks: [],
        },
      }),
    );
  });

  await test.step("book a new customer from the calendar", async () => {
    await page.goto(`/calendar?date=${slot.date}&view=day`);
    await page.getByRole("button", { name: "New appointment" }).click();
    const dialog = page.getByRole("dialog", { name: "New appointment" });

    await dialog.getByLabel("Customer", { exact: true }).fill(customer);
    await dialog.getByRole("button", { name: /as a new customer$/ }).click();
    await expect(dialog.getByLabel("New customer's name")).toHaveValue(customer);
    await dialog.getByRole("button", { name: "Add customer" }).click();
    await expect(dialog.getByRole("button", { name: "Change customer" })).toBeVisible();

    await dialog.getByLabel("Service 1", { exact: true }).selectOption(serviceId);
    await dialog.getByLabel("Day").fill(slot.date);
    await dialog.getByLabel("Starts").fill(slot.time);
    await dialog.getByRole("button", { name: "Book", exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText(`Booked ${customer}`)).toBeVisible();
  });

  let invoiceId = "";

  await test.step("bill the appointment", async () => {
    await page
      .getByRole("button", { name: new RegExp(`^${slot.time} to .*${customer}`) })
      .first()
      .click();
    const details = page.getByRole("dialog", { name: customer });
    await details.getByRole("button", { name: "Bill", exact: true }).click();
    await details.getByRole("button", { name: "Create invoice" }).click();

    const invoice = details.getByRole("region", { name: "Invoice" });
    await invoice.getByRole("link", { name: "Open invoice" }).click();
    await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/);
    invoiceId = page.url().split("/").pop()!;
  });

  let paid = "";

  await test.step("take the payment in cash", async () => {
    await page.getByRole("button", { name: "Record payment" }).click();
    const payment = page.getByRole("dialog", { name: "Record payment" });
    paid = await payment.getByLabel("Payment 1 amount").inputValue();
    expect(Number(paid)).toBeGreaterThanOrEqual(500);
    await expect(payment.getByLabel("Payment 1 method")).toHaveValue("cash");
    await payment.getByRole("button", { name: "Record", exact: true }).click();

    await expect(page.getByText("Paid in full.")).toBeVisible();
  });

  await test.step("find the sale in the reports", async () => {
    await page.goto("/reports?report=sales");
    const methods = page.getByRole("table", { name: "Payment methods" });
    const cash = methods.getByRole("row").filter({ hasText: "Cash" });
    // Payments, then amount, written the way the app writes money ("₹500", "₹590.50").
    await expect(cash.getByRole("cell")).toHaveText(["1", formatMoney(Number(paid))]);
  });

  // Tomorrow, so it can't clash with today's bookings (this one's, and the
  // restore drill's an hour after it).
  const onlineDay = addDays(slot.date, 1);
  const onlineCustomer = `Kavya ${run}`;

  await test.step("a customer books online on the business's site", async () => {
    await expectOk(
      await api.put("/api/v1/booking-policies/business", { data: { onlineBooking: true } }),
    );
    const business = (await (await expectOk(await api.get("/api/v1/business"))).json()) as {
      profile: { slug: string };
    };
    // The platform domain is localhost here, and Chromium sends *.localhost to this machine.
    const site = new URL(page.url());
    site.hostname = `${business.profile.slug}.localhost`;
    site.pathname = "/";

    // A visitor: a browser context of their own, not signed in.
    const visitor = await browser.newContext();
    try {
      const shop = await visitor.newPage();
      await shop.goto(site.href);
      await shop.getByRole("link", { name: "Book an appointment" }).click();
      await expect(shop).toHaveURL(/\/book$/);

      await shop.getByRole("radio", { name: /^Haircut/ }).check();
      await shop.getByLabel("Staff member").selectOption({ label: "Asha" });
      await shop.getByRole("button", { name: "Next day" }).click();
      await expect(shop.getByLabel("Day", { exact: true })).toHaveValue(onlineDay);
      await shop.getByRole("button", { name: "10:00 AM", exact: true }).click();
      await shop.getByLabel("Your name").fill(onlineCustomer);
      // A new number each run: the portal limits bookings per phone number.
      await shop.getByLabel("Phone number").fill(`9${Date.now().toString().slice(-9)}`);
      await shop.getByRole("button", { name: "Request booking" }).click();

      await expect(shop.getByRole("region", { name: "Booking requested" })).toContainText(
        `Haircut on ${formatBookingDate(onlineDay)} at 10:00 AM with Asha.`,
      );
    } finally {
      await visitor.close();
    }
  });

  await test.step("the desk sees the online booking in the calendar", async () => {
    await page.goto(`/calendar?date=${onlineDay}&view=day`);
    await expect(
      page.getByRole("button", {
        name: new RegExp(`^10:00 to .*${onlineCustomer}.*booked online$`),
      }),
    ).toBeVisible();
  });

  await test.step("get help with the calendar from the help centre", async () => {
    const [help] = await Promise.all([
      page.context().waitForEvent("page"),
      page.getByRole("link", { name: "Help with this page (opens in a new tab)" }).click(),
    ]);
    await expect(help).toHaveURL(/\/help\/topics\/calendar$/);
    await help.getByRole("link", { name: /^Book an appointment/ }).click();
    await expect(
      help.getByRole("heading", { level: 1, name: "Book an appointment" }),
    ).toBeVisible();

    await help.goBack();
    await help.getByRole("searchbox", { name: "Search the help centre" }).fill("booking rules");
    await help.getByRole("button", { name: "Search", exact: true }).click();
    await expect(help).toHaveURL(/\/help\/search\?q=booking\+rules$/);
    await expect(help.getByRole("link", { name: /^Let customers book online/ })).toBeVisible();

    // The help host serves the same pages at its root.
    const helpHost = new URL("/articles/book-an-appointment", page.url());
    helpHost.hostname = "help.localhost";
    await help.goto(helpHost.href);
    await expect(
      help.getByRole("heading", { level: 1, name: "Book an appointment" }),
    ).toBeVisible();
    await help.close();
  });

  await test.step("see the trial on the subscription page", async () => {
    await page.goto("/settings/subscription");
    await expect(page.getByRole("heading", { name: /^Growth plan/ })).toBeVisible();
    await expect(page.getByText(/Free trial: \d+ days? left/)).toBeVisible();
  });

  await test.step("start connecting the business's own domain", async () => {
    await page.goto("/settings/domains");
    await expect(page.getByTestId("free-address")).toContainText(".localhost");
    const hostname = `book.flow-${run}.in`;
    await page.getByRole("textbox", { name: "Domain" }).fill(hostname);
    await page.getByRole("button", { name: "Add domain" }).click();
    const added = page.getByTestId("custom-domain");
    await expect(added).toContainText(hostname);
    await expect(added.getByText("Waiting for the TXT record")).toBeVisible();
    await expect(added.getByText(/^mz-verify-[0-9a-f]{32}$/)).toBeVisible();
    // Growth allows one domain.
    await expect(page.getByText(/You have added 1 of 1 domain your plan allows/)).toBeVisible();
  });

  await test.step("sign out, and sign in again with the password", async () => {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  // For the restore drill (CI backs up this database, restores it into an empty
  // stack, then runs after-restore.spec.ts against the copy).
  const customers = (await (
    await expectOk(await api.get(`/api/v1/customers?${new URLSearchParams({ q: customer })}`))
  ).json()) as { items: { id: string }[] };
  const customerId = customers.items[0]!.id;
  const day = 24 * 60 * 60 * 1000;
  const appointments = (await (
    await expectOk(
      await api.get(
        `/api/v1/appointments?${new URLSearchParams({
          from: new Date(Date.now() - day).toISOString(),
          to: new Date(Date.now() + 2 * day).toISOString(),
          customerId,
        })}`,
      ),
    )
  ).json()) as { data: { startAt: string }[] };
  const invoice = (await (
    await expectOk(await api.get(`/api/v1/invoices/${invoiceId}`))
  ).json()) as {
    invoiceNumber: string;
  };
  saveJourney({
    email,
    password,
    branchId,
    serviceId,
    customerId,
    firstStartAt: appointments.data[0]!.startAt,
    invoiceNumber: invoice.invoiceNumber,
    paid: Number(paid),
  });
});
