import { describe, expect, it } from "vitest";

import { previewVariables, unknownVariables } from "./catalogue";

describe("previewVariables", () => {
  it("fills samples, the business's name, and names the rest", () => {
    expect(previewVariables(["customer_name", "business_name", "loyalty_points"], "Glow")).toEqual({
      customer_name: "Priya Sharma",
      business_name: "Glow",
      loyalty_points: "[loyalty_points]",
    });
  });

  it("never reads inherited properties", () => {
    expect(previewVariables(["constructor"])).toEqual({ constructor: "[constructor]" });
  });
});

describe("unknownVariables", () => {
  it("lists each variable the event doesn't have, once, in order", () => {
    expect(
      unknownVariables("Hi {{ customer_name }}, {{code}} and {{Customer_Name}} {{code}}", [
        "customer_name",
      ]),
    ).toEqual(["code", "Customer_Name"]);
  });

  it("is empty when every variable is known", () => {
    expect(unknownVariables("{{date}} at {{time}}", ["date", "time"])).toEqual([]);
  });
});
