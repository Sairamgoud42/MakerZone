import { describe, expect, it } from "vitest";

import { depositFor, describeDeposit, describeRefunds, minutesLeft, refundFor } from "./deposits";

describe("depositFor", () => {
  it("is a fixed amount, at most the price", () => {
    expect(depositFor({ type: "fixed", value: 200 }, 500)).toBe(200);
    expect(depositFor({ type: "fixed", value: 200 }, 150)).toBe(150);
  });

  it("is a percentage of the price, to the paisa", () => {
    expect(depositFor({ type: "percent", value: 25 }, 500)).toBe(125);
    expect(depositFor({ type: "percent", value: 33 }, 99.99)).toBe(33);
    expect(depositFor({ type: "percent", value: 10 }, 1234.5)).toBe(123.45);
  });

  it("is nothing without a rule, or under ₹1 (Razorpay's least)", () => {
    expect(depositFor(null, 500)).toBeNull();
    expect(depositFor({ type: "fixed", value: 200 }, 0)).toBeNull();
    expect(depositFor({ type: "percent", value: 10 }, 9)).toBeNull();
    expect(depositFor({ type: "percent", value: 10 }, 10)).toBe(1);
  });
});

describe("describeDeposit", () => {
  it("says what is paid", () => {
    expect(describeDeposit({ type: "fixed", value: 200 })).toBe(
      "A deposit of ₹200 (or the price, if less)",
    );
    expect(describeDeposit({ type: "percent", value: 25 })).toBe("A deposit of 25% of the price");
  });
});

describe("minutesLeft", () => {
  it("counts whole minutes up, never below 0", () => {
    const now = new Date("2030-01-07T10:00:00Z");
    expect(minutesLeft("2030-01-07T10:15:00Z", now)).toBe(15);
    expect(minutesLeft("2030-01-07T10:00:30Z", now)).toBe(1);
    expect(minutesLeft("2030-01-07T09:59:00Z", now)).toBe(0);
  });
});

describe("refundFor (Task 10.7)", () => {
  it("is the share of the deposit, to the paisa, nothing under ₹1", () => {
    expect(refundFor(200, 100)).toBe(200);
    expect(refundFor(200, 50)).toBe(100);
    expect(refundFor(99.99, 33)).toBe(33);
    expect(refundFor(200, 0)).toBe(0);
    expect(refundFor(1.5, 50)).toBe(0);
  });
});

describe("describeRefunds", () => {
  it("says what goes back, in time, late and for a no-show", () => {
    expect(
      describeRefunds({
        cancelCutoffHours: 48,
        cancelPercent: 100,
        lateCancelPercent: 50,
        noShowPercent: 0,
      }),
    ).toEqual([
      "Cancelled at least 2 days before: the deposit is refunded in full.",
      "Cancelled later: 50% of the deposit is refunded.",
      "Not turning up: the deposit isn't refunded.",
    ]);
    expect(
      describeRefunds({
        cancelCutoffHours: 5,
        cancelPercent: 80,
        lateCancelPercent: 0,
        noShowPercent: 0,
      })[0],
    ).toBe("Cancelled at least 5 hours before: 80% of the deposit is refunded.");
    expect(
      describeRefunds({
        cancelCutoffHours: 0,
        cancelPercent: 0,
        lateCancelPercent: 0,
        noShowPercent: 0,
      }),
    ).toEqual([
      "Cancelled before it starts: the deposit isn't refunded.",
      "Not turning up: the deposit isn't refunded.",
    ]);
  });
});
