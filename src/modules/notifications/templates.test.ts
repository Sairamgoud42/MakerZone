import { describe, expect, it } from "vitest";

import { renderEmail, renderInApp, renderMessage, renderText } from "./templates";

describe("renderText", () => {
  it("fills placeholders and blanks unknown ones", () => {
    expect(
      renderText("Hi {{ name }}, {{missing}}welcome to {{business_name}}.", {
        name: "Asha",
        business_name: "Glow",
      }),
    ).toBe("Hi Asha, welcome to Glow.");
  });

  it("ignores inherited properties", () => {
    expect(renderText("[{{constructor}}][{{__proto__}}][{{toString}}]", {})).toBe("[][][]");
  });
});

describe("renderEmail", () => {
  const template = {
    subject: "Welcome, {{business_name}}",
    body: "Hi {{name}},\n\nOpen {{app_url}}.\nThanks",
  };

  it("renders subject, text and escaped HTML with links", () => {
    const email = renderEmail(
      template,
      { business_name: "Glow", name: "<b>Asha</b>", app_url: "https://app.makerzone.in/x?a=1&b=2" },
      { businessName: "Glow & Co", primaryColour: "#e11d48" },
    );
    expect(email.subject).toBe("Welcome, Glow");
    expect(email.text).toBe("Hi <b>Asha</b>,\n\nOpen https://app.makerzone.in/x?a=1&b=2.\nThanks");
    expect(email.html).toContain("Hi &lt;b&gt;Asha&lt;/b&gt;,</p>");
    expect(email.html).toContain('<a href="https://app.makerzone.in/x?a=1&amp;b=2"');
    expect(email.html).toContain("</a>.<br>Thanks");
    expect(email.html).toContain("Glow &amp; Co");
    expect(email.html).toContain("#e11d48");
  });

  it("keeps the subject on one line and ignores invalid colours", () => {
    const email = renderEmail(
      { subject: "A {{x}}", body: "b" },
      { x: "line\r\nBcc: evil@example.com" },
      { primaryColour: "red;background:url(x)" },
    );
    expect(email.subject).toBe("A line Bcc: evil@example.com");
    expect(email.html).not.toContain("url(x)");
  });

  it("shows the business's logo above its name (Task 12.5), never a non-http one", () => {
    const logoUrl = 'https://app.makerzone.in/api/branding/glow/logo?v=abc&x="1"';
    const email = renderEmail(template, {}, { businessName: "Glow", logoUrl });
    expect(email.html).toContain(
      '<img src="https://app.makerzone.in/api/branding/glow/logo?v=abc&amp;x=&quot;1&quot;"',
    );
    expect(email.html.indexOf("<img")).toBeLessThan(email.html.indexOf("Glow</div>"));
    const unsafe = renderEmail(template, {}, { businessName: "Glow", logoUrl: "javascript:x" });
    expect(unsafe.html).not.toContain("<img");
  });

  it("ends with the footer in small print, escaped and linked (Task 12.8)", () => {
    const footer = "From <Glow>. Unsubscribe: https://glow.makerzone.in/unsubscribe/abc";
    const email = renderEmail({ subject: "Offer", body: "20% off" }, {}, {}, footer);
    expect(email.text).toBe(`20% off\n\n--\n${footer}`);
    expect(email.html).toContain("From &lt;Glow&gt;. Unsubscribe: <a href=");
    expect(email.html.indexOf("20% off")).toBeLessThan(email.html.indexOf("Unsubscribe"));
    expect(renderEmail({ subject: "Offer", body: "20% off" }, {}).text).toBe("20% off");
  });
});

describe("renderInApp", () => {
  it("allows only app-relative links", () => {
    const template = { subject: "T", body: "B" };
    expect(renderInApp(template, { link: "/settings/users" }).link).toBe("/settings/users");
    expect(renderInApp(template, { link: "https://evil.example" }).link).toBe("/");
    expect(renderInApp(template, { link: "//evil.example" }).link).toBe("/");
    expect(renderInApp(template, {}).link).toBe("/");
  });
});

describe("renderMessage", () => {
  const reminder = {
    subject: "Appointment reminder",
    body: "Hi {{customer_name}}, see you at {{ business_name }} on {{date}}. {{customer_name}}, {{missing}}bye.",
  };

  it("fills the body and lists each variable once, in order of first use", () => {
    expect(
      renderMessage(reminder, {
        customer_name: "Asha",
        business_name: "Glow",
        date: "Monday",
        unused: "x",
      }),
    ).toEqual({
      text: "Hi Asha, see you at Glow on Monday. Asha, bye.",
      parameters: [
        { name: "customer_name", value: "Asha" },
        { name: "business_name", value: "Glow" },
        { name: "date", value: "Monday" },
        { name: "missing", value: "" },
      ],
    });
  });

  it("never reads inherited properties", () => {
    expect(renderMessage({ subject: "", body: "{{constructor}}" }, {}).parameters).toEqual([
      { name: "constructor", value: "" },
    ]);
  });
});
