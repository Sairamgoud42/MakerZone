import { describe, expect, it } from "vitest";

import { groupSlotsByTime, slotTime, slotsQuerySchema, type Slot } from "./slots";

const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const MASSAGE = "9b2c3a6e-6c1f-4f4b-9d7e-2b8f1a0c5d11";
const ASHA = "3f1d7b52-8a4e-4c2a-b6f0-7e9d2c4a1b22";
const RAVI = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("slotsQuerySchema", () => {
  it("parses a search, for anyone and not online unless told", () => {
    expect(
      slotsQuerySchema.parse({ branchId: MAIN, serviceId: MASSAGE, date: "2027-01-04" }),
    ).toEqual({ branchId: MAIN, serviceId: MASSAGE, date: "2027-01-04", online: false });
    expect(
      slotsQuerySchema.parse({
        branchId: MAIN,
        serviceId: MASSAGE,
        date: "2027-01-04",
        staffId: ASHA,
        online: "true",
      }),
    ).toEqual({
      branchId: MAIN,
      serviceId: MASSAGE,
      date: "2027-01-04",
      staffId: ASHA,
      online: true,
    });
  });

  it("takes a blank staff member as anyone (the form's 'Anyone')", () => {
    expect(
      slotsQuerySchema.parse({
        branchId: MAIN,
        serviceId: MASSAGE,
        date: "2027-01-04",
        staffId: " ",
      }).staffId,
    ).toBeUndefined();
  });

  it("names what is missing or wrong", () => {
    expect(messages(slotsQuerySchema.safeParse({}))).toEqual([
      "branchId: Choose a branch.",
      "serviceId: Choose a service.",
      expect.stringMatching(/^date: /),
    ]);
    expect(
      messages(
        slotsQuerySchema.safeParse({
          branchId: MAIN,
          serviceId: MASSAGE,
          date: "2027-02-30",
          staffId: "asha",
          online: "yes",
        }),
      ),
    ).toEqual([
      expect.stringMatching(/^date: /),
      "staffId: Choose a staff member.",
      "online: Use true or false.",
    ]);
  });
});

const slot = (localStart: string, staffId: string): Slot => ({
  startAt: `${localStart}+05:30`,
  endAt: `${localStart}+05:30`,
  localStart,
  staffId,
  resourceId: null,
});

describe("slotTime", () => {
  it("is the wall-clock hour and minute", () => {
    expect(slotTime("2027-01-04T09:30:00")).toBe("09:30");
    expect(slotTime("2027-03-14T03:00:00")).toBe("03:00");
  });
});

describe("groupSlotsByTime", () => {
  it("puts everyone free at a time together, keeping the engine's order", () => {
    const slots = [
      slot("2027-01-04T10:00:00", ASHA),
      slot("2027-01-04T10:00:00", RAVI),
      slot("2027-01-04T11:30:00", ASHA),
    ];
    expect(groupSlotsByTime(slots)).toEqual([
      { localStart: "2027-01-04T10:00:00", slots: [slots[0], slots[1]] },
      { localStart: "2027-01-04T11:30:00", slots: [slots[2]] },
    ]);
    expect(groupSlotsByTime([])).toEqual([]);
  });
});
