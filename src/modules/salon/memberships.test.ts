import { describe, expect, it } from "vitest";

import {
  describeMembership,
  describeRemaining,
  membershipSchema,
  updateMembershipSchema,
} from "./memberships";

const FACIAL = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const CUT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const sessions = {
  kind: "sessions",
  name: " Glow club ",
  price: "8,000",
  validityDays: "365",
  services: [{ serviceId: FACIAL, sessions: "10" }],
};
const value = { kind: "value", name: "Gold", price: 5000, credit: "6,000", validityDays: 365 };
const messages = (input: unknown) =>
  membershipSchema.safeParse(input).error?.issues.map((i) => i.message) ?? [];
const rupees = (n: number) => `₹${n}`;

describe("membershipSchema", () => {
  it("reads sessions as the form sends them", () => {
    expect(
      membershipSchema.parse({
        ...sessions,
        description: " ",
        taxRateId: "",
        sacCode: "",
        priceIncludesTax: null,
      }),
    ).toEqual({
      kind: "sessions",
      name: "Glow club",
      description: null,
      price: 8000,
      validityDays: 365,
      isActive: true,
      taxRateId: null,
      priceIncludesTax: null,
      sacCode: null,
      services: [{ serviceId: FACIAL, sessions: 10 }],
    });
  });

  it("reads a balance, which has no tax or services of its own", () => {
    expect(membershipSchema.parse(value)).toMatchObject({ kind: "value", credit: 6000 });
    expect(messages({ ...value, credit: "" })).toEqual(["Enter what the customer can spend."]);
    expect(messages({ ...value, credit: 0 })).toEqual(["Enter what the customer can spend."]);
    expect(membershipSchema.safeParse({ ...value, taxRateId: FACIAL }).success).toBe(false);
    expect(membershipSchema.safeParse({ ...value, services: [] }).success).toBe(false);
  });

  it("needs a kind, services listed once, whole sessions and days", () => {
    expect(messages({ ...sessions, kind: "gift" })).toEqual(["Choose sessions or a balance."]);
    expect(messages({ ...sessions, services: [] })).toEqual(["Choose at least one service."]);
    expect(
      messages({
        ...sessions,
        services: [
          { serviceId: CUT, sessions: 1 },
          { serviceId: CUT, sessions: 2 },
        ],
      }),
    ).toEqual(["List each service once, with its sessions."]);
    expect(messages({ ...sessions, services: [{ serviceId: CUT, sessions: 101 }] })).toEqual([
      "Give at most 100 sessions.",
    ]);
    expect(messages({ ...sessions, validityDays: 0 })).toEqual(["Use 1 day or more."]);
    expect(messages({ ...sessions, credit: 5 })).toHaveLength(1);
  });
});

describe("updateMembershipSchema", () => {
  it("takes any field but the kind, and at least one", () => {
    expect(updateMembershipSchema.parse({ price: "900" })).toEqual({ price: 900 });
    expect(updateMembershipSchema.safeParse({}).success).toBe(false);
    expect(updateMembershipSchema.safeParse({ kind: "value" }).success).toBe(false);
  });
});

describe("in words", () => {
  it("says what is sold", () => {
    const names = (id: string) => (id === CUT ? "Cut" : "Facial");
    expect(
      describeMembership(
        {
          kind: "sessions",
          credit: null,
          validityDays: 1,
          services: [
            { serviceId: FACIAL, sessions: 10 },
            { serviceId: CUT, sessions: 2 },
          ],
        },
        names,
        rupees,
      ),
    ).toBe("10 × Facial, 2 × Cut, valid 1 day");
    expect(
      describeMembership(
        { kind: "value", credit: 6000, validityDays: 365, services: [] },
        names,
        rupees,
      ),
    ).toBe("₹6000 to spend, valid 365 days");
  });

  it("says what is left", () => {
    expect(
      describeRemaining(
        {
          kind: "sessions",
          credit: null,
          balance: null,
          services: [{ serviceId: CUT, name: "Cut", sessions: 10, used: 3 }],
        },
        rupees,
      ),
    ).toBe("Cut: 7 of 10 left");
    expect(
      describeRemaining({ kind: "value", credit: 6000, balance: 4200, services: [] }, rupees),
    ).toBe("₹4200 of ₹6000 left");
  });
});
