/** The data export settings (Task 12.6) in a browser-like DOM; the Server Action is mocked. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DataExport } from "@/modules/privacy";

import { requestDataExportAction } from "./actions";
import { DataExportList, RequestExportButton } from "./data-exports";

vi.mock("./actions", () => ({ requestDataExportAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const ID = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";

const dataExport = (overrides: Partial<DataExport> = {}): DataExport => ({
  id: ID,
  status: "ready",
  requestedAt: "2027-01-17T09:00:00Z",
  requestedBy: "Asha",
  completedAt: "2027-01-17T09:01:00Z",
  expiresAt: "2027-01-24T09:01:00Z",
  parts: [{ number: 1, sizeBytes: 2_400_000 }],
  summary: { tables: 12, rows: 3400, files: 20, missingFiles: 0, bytes: 2_400_000 },
  error: null,
  ...overrides,
});

beforeEach(() => {
  vi.mocked(requestDataExportAction).mockReset();
  refresh.mockReset();
});

describe("data exports", () => {
  it("asks for an export and says it will tell the owner", async () => {
    vi.mocked(requestDataExportAction).mockResolvedValue({ ok: true, data: { id: ID } });
    render(<RequestExportButton disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Export all data" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Export asked for. We'll tell you when it's ready.",
      ),
    );
  });

  it("shows why it can't ask", async () => {
    vi.mocked(requestDataExportAction).mockResolvedValue({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: "You can ask for 3 exports a day. Try again tomorrow.",
        requestId: "r-1",
      },
    });
    render(<RequestExportButton disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Export all data" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "You can ask for 3 exports a day. Try again tomorrow.",
    );
  });

  it("can't ask while one is being prepared", () => {
    render(<RequestExportButton disabled />);
    expect(
      (screen.getByRole("button", { name: "Export all data" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("links each part of a ready export", () => {
    render(
      <DataExportList
        exports={[
          dataExport({
            parts: [
              { number: 1, sizeBytes: 45_000_000 },
              { number: 2, sizeBytes: 1_000 },
            ],
          }),
        ]}
        timeZone="Asia/Kolkata"
      />,
    );
    expect(screen.getByText("Ready")).toBeTruthy();
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      `/api/v1/data-exports/${ID}/parts/1`,
      `/api/v1/data-exports/${ID}/parts/2`,
    ]);
    expect(links[0]!.textContent).toContain("Part 1 of 2");
    expect(screen.getByText(/3,400 records from 12 tables, 20 files/)).toBeTruthy();
  });

  it("says one being prepared is on its way, and looks again", () => {
    vi.useFakeTimers();
    try {
      render(
        <DataExportList
          exports={[
            dataExport({ status: "processing", parts: [], summary: null, completedAt: null }),
          ]}
          timeZone="Asia/Kolkata"
        />,
      );
      expect(screen.getByText("Being prepared")).toBeTruthy();
      expect(screen.queryByRole("link")).toBeNull();
      vi.advanceTimersByTime(10_000);
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("explains a failed one", () => {
    render(
      <DataExportList
        exports={[
          dataExport({
            status: "failed",
            parts: [],
            summary: null,
            error: "The export could not be finished.",
          }),
        ]}
        timeZone="Asia/Kolkata"
      />,
    );
    expect(screen.getByText("Couldn't be made")).toBeTruthy();
    expect(screen.getByText("The export could not be finished.")).toBeTruthy();
  });

  it("has nothing to list at first", () => {
    render(<DataExportList exports={[]} timeZone="Asia/Kolkata" />);
    expect(screen.getByText("No exports yet.")).toBeTruthy();
  });
});
