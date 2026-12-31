import { describe, expect, it } from "vitest";

import {
  MAKERZONE_BRAND,
  businessInRedirect,
  composeAuthEmails,
  sendEmailHookSchema,
  type AuthEmailBrand,
} from "./auth-emails";

const SUPABASE = "https://abc.supabase.co";
const REDIRECT = "https://app.makerzone.in/auth/confirm?next=/reset-password&business=glow";

function payload(type: string, data: Record<string, unknown> = {}, user = {}) {
  return sendEmailHookSchema.parse({
    user: { id: "u-1", email: "asha@example.com", ...user },
    email_data: {
      email_action_type: type,
      token: "123456",
      token_hash: "pkce_hash",
      redirect_to: REDIRECT,
      site_url: "https://app.makerzone.in",
      token_new: "",
      token_hash_new: "",
      ...data,
    },
  });
}

const compose = (p: ReturnType<typeof payload>, brand: AuthEmailBrand = MAKERZONE_BRAND) =>
  composeAuthEmails(p, { supabaseUrl: SUPABASE, brand });

/** The verify link in an email's text. */
const linkIn = (text: string) => new URL(/https:\/\/abc\.supabase\.co\S+/.exec(text)![0]);

describe("composeAuthEmails", () => {
  it("links a password reset through Supabase's verify endpoint, back to the app", () => {
    const [email, ...rest] = compose(payload("recovery"));
    expect(rest).toEqual([]);
    expect(email.to).toBe("asha@example.com");
    expect(email.subject).toBe("Reset your password");
    expect(email.tag).toBe("auth_recovery");
    const link = linkIn(email.text);
    expect(link.pathname).toBe("/auth/v1/verify");
    expect(Object.fromEntries(link.searchParams)).toEqual({
      token: "pkce_hash",
      type: "recovery",
      redirect_to: REDIRECT,
    });
    expect(email.html).toContain(link.toString().replaceAll("&", "&amp;"));
    expect(email.text).toContain("asha@example.com");
    // The code is only for re-authentication: the app takes links.
    expect(email.text).not.toContain("123456");
  });

  it.each([
    ["signup", "Confirm your email address", "Confirm email address"],
    ["invite", "You're invited", "Accept the invitation"],
    ["magiclink", "Your sign-in link", "Sign in"],
  ])("writes a %s email with its link", (type, subject, action) => {
    const [email] = compose(payload(type));
    expect(email.subject).toBe(subject);
    expect(email.text).toContain(
      `${action}: ${SUPABASE}/auth/v1/verify?token=pkce_hash&type=${type}`,
    );
  });

  it("sends an email change to both addresses, with Supabase's reversed hashes", () => {
    const emails = compose(
      payload(
        "email_change",
        {
          token: "111111",
          token_hash: "hash_for_new",
          token_new: "222222",
          token_hash_new: "hash_for_current",
        },
        { new_email: "new@example.com" },
      ),
    );
    expect(emails.map((e) => e.to)).toEqual(["asha@example.com", "new@example.com"]);
    const [current, next] = emails;
    expect(linkIn(current.text).searchParams.get("token")).toBe("hash_for_current");
    expect(linkIn(next.text).searchParams.get("token")).toBe("hash_for_new");
    expect(linkIn(next.text).searchParams.get("type")).toBe("email_change");
    expect(current.text).toContain("from asha@example.com to new@example.com");
    expect(next.subject).toBe("Confirm your new email address");
  });

  it("sends only the new address one without secure email change", () => {
    const emails = compose(
      payload("email_change", { token_hash: "hash_for_new" }, { new_email: "new@example.com" }),
    );
    expect(emails.map((e) => e.to)).toEqual(["new@example.com"]);
  });

  it("gives the code for re-authentication, with no link", () => {
    const [email] = compose(payload("reauthentication", { token_hash: "" }));
    expect(email.text).toContain("123456");
    expect(email.html).toContain("123456");
    expect(email.text).not.toContain(SUPABASE);
  });

  it.each([
    ["password_changed_notification", "Your password was changed"],
    ["phone_changed_notification", "Your phone number was changed"],
    ["identity_linked_notification", "A sign-in method was added"],
    ["identity_unlinked_notification", "A sign-in method was removed"],
    ["mfa_factor_enrolled_notification", "An authenticator was added"],
    ["mfa_factor_unenrolled_notification", "An authenticator was removed"],
  ])("writes the %s security notice, with no link", (type, subject) => {
    const [email] = compose(payload(type, { token_hash: "", token: "" }));
    expect(email.subject).toBe(subject);
    expect(email.to).toBe("asha@example.com");
    expect(email.text).not.toContain("http");
  });

  it("warns the replaced address when the email address changed", () => {
    const [email] = compose(
      payload("email_changed_notification", { token_hash: "", old_email: "old@example.com" }),
    );
    expect(email.to).toBe("old@example.com");
    expect(email.text).toContain("from old@example.com to asha@example.com");
  });

  it("still delivers a kind it doesn't know, with its link", () => {
    const [email] = compose(payload("something_new"));
    expect(email.subject).toBe("About your account");
    expect(email.tag).toBe("auth_something_new");
    expect(email.text).toContain("type=something_new");
  });

  it("sends nothing without an address", () => {
    expect(compose(payload("recovery", {}, { email: "" }))).toEqual([]);
  });

  it("comes from the business when it is given, escaped", () => {
    const brand = {
      name: "Glow <Spa>",
      colour: "#0f766e",
      logoUrl: "https://app.makerzone.in/api/branding/glow/logo?v=abc",
      fromName: "Glow Team",
    };
    const [email] = compose(payload("recovery"), brand);
    expect(email.fromName).toBe("Glow Team");
    expect(email.html).toContain("Glow &lt;Spa&gt;");
    expect(email.html).not.toContain("<Spa>");
    expect(email.html).toContain(
      '<img src="https://app.makerzone.in/api/branding/glow/logo?v=abc"',
    );
    expect(email.html).toContain("background:#0f766e");
    expect(email.html + email.text).not.toContain("MakerZone");
  });

  it("is MakerZone's otherwise", () => {
    const [email] = compose(payload("recovery"));
    expect(email.fromName).toBeUndefined();
    expect(email.html).toContain("MakerZone");
  });
});

describe("sendEmailHookSchema", () => {
  it("takes Supabase's payload with missing optional fields", () => {
    const parsed = sendEmailHookSchema.parse({
      user: { id: "u-1", email: "a@example.com", aud: "authenticated" },
      email_data: { email_action_type: "recovery", token_hash: "h" },
    });
    expect(parsed.email_data).toMatchObject({ token: "", redirect_to: "", token_hash_new: "" });
  });

  it("refuses anything else", () => {
    expect(sendEmailHookSchema.safeParse({ user: {} }).success).toBe(false);
  });
});

describe("businessInRedirect", () => {
  it("reads ?business from the link's redirect", () => {
    expect(businessInRedirect(REDIRECT)).toBe("glow");
    expect(businessInRedirect("https://app.makerzone.in/auth/confirm?next=/")).toBeNull();
    expect(businessInRedirect("")).toBeNull();
    expect(businessInRedirect("not a url")).toBeNull();
  });
});
