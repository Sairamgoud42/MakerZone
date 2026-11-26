import { useQuery } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { QueryProvider } from "./query-provider";

function Greeting() {
  const { data, status } = useQuery({
    queryKey: ["greeting"],
    queryFn: async () => "Hello from the query",
  });
  return <p>{status === "success" ? data : "Loading…"}</p>;
}

describe("QueryProvider", () => {
  it("lets Client Components run queries", async () => {
    render(
      <QueryProvider>
        <Greeting />
      </QueryProvider>,
    );

    expect(await screen.findByText("Hello from the query")).toBeTruthy();
  });
});
