/**
 * Writing the help centre on the Super Admin pages (Task 12.3) in a
 * browser-like DOM. The Server Actions are stand-ins; the forms are real.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdminHelpArticle } from "@/modules/support";

import { saveFaqAction, saveHelpArticleAction, saveHelpCategoryAction } from "./actions";
import { ArticleForm, CategoryForm, FaqForm } from "./help-forms";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  saveHelpArticleAction: vi.fn(),
  deleteHelpArticleAction: vi.fn(),
  saveFaqAction: vi.fn(),
  deleteFaqAction: vi.fn(),
  saveHelpCategoryAction: vi.fn(),
  deleteHelpCategoryAction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const CATEGORIES = [
  { id: "c-1", name: "Getting started" },
  { id: "c-2", name: "Appointments" },
];
const ARTICLE: AdminHelpArticle = {
  id: "a-1",
  categoryId: "c-2",
  slug: "book-an-appointment",
  title: "Book an appointment",
  summary: null,
  body: "Open the **calendar**.",
  category: { slug: "appointments", name: "Appointments" },
  topics: ["appointments", "calendar"],
  status: "published",
  sort: 10,
  publishedAt: "2026-12-30T05:00:00Z",
  updatedAt: "2026-12-30T05:00:00Z",
};

beforeEach(() => {
  vi.mocked(saveHelpArticleAction).mockReset();
  vi.mocked(saveFaqAction).mockReset();
  vi.mocked(saveHelpCategoryAction).mockReset();
  vi.mocked(toast.success).mockReset();
  push.mockReset();
});

describe("ArticleForm", () => {
  it("fills the address from the title and saves a new draft", async () => {
    vi.mocked(saveHelpArticleAction).mockResolvedValue({ ok: true, data: { id: "a-9" } });
    render(<ArticleForm categories={CATEGORIES} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Move an appointment" } });
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(
      "move-an-appointment",
    );
    fireEvent.change(screen.getByLabelText("Article"), { target: { value: "Drag it." } });
    fireEvent.change(screen.getByLabelText("Topics (optional)"), {
      target: { value: "Calendar, appointments" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/help/articles/a-9"));
    expect(saveHelpArticleAction).toHaveBeenCalledWith(null, {
      categoryId: "c-1",
      slug: "move-an-appointment",
      title: "Move an appointment",
      summary: "",
      body: "Drag it.",
      status: "draft",
      topics: ["calendar", "appointments"],
      sort: 0,
    });
    expect(toast.success).toHaveBeenCalledWith("Draft saved.");
  });

  it("keeps an article's address when its title changes", () => {
    render(<ArticleForm article={ARTICLE} categories={CATEGORIES} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Booking" } });
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(
      "book-an-appointment",
    );
    expect(screen.getByRole("button", { name: "Save and publish" })).toBeTruthy();
  });

  it("previews the Markdown", () => {
    const { container } = render(<ArticleForm article={ARTICLE} categories={CATEGORIES} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.queryByLabelText("Article")).toBeNull();
    expect(container.querySelector("strong")?.textContent).toBe("calendar");
  });

  it("shows the database's refusal on its field", async () => {
    vi.mocked(saveHelpArticleAction).mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Another article uses this address.",
        issues: [{ path: "slug", message: "Another article uses this address." }],
        requestId: "r-1",
      },
    });
    render(<ArticleForm article={ARTICLE} categories={CATEGORIES} />);
    fireEvent.click(screen.getByRole("button", { name: "Save and publish" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Address").getAttribute("aria-invalid")).toBe("true"),
    );
    expect(screen.getAllByText("Another article uses this address.")).toHaveLength(1);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("FaqForm", () => {
  it("saves a question without a category", async () => {
    vi.mocked(saveFaqAction).mockResolvedValue({ ok: true, data: { id: "f-9" } });
    render(<FaqForm categories={CATEGORIES} />);
    fireEvent.change(screen.getByLabelText("Question"), {
      target: { value: "Can I use it offline?" },
    });
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Not yet." } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "published" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and publish" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/help/faqs/f-9"));
    expect(saveFaqAction).toHaveBeenCalledWith(null, {
      categoryId: null,
      question: "Can I use it offline?",
      answer: "Not yet.",
      status: "published",
      topics: [],
      sort: 0,
    });
  });
});

describe("CategoryForm", () => {
  it("shows a refusal that isn't about one field above the form", async () => {
    vi.mocked(saveHelpCategoryAction).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Platform admins only.", requestId: "r-2" },
    });
    render(<CategoryForm />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Billing & plans" } });
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("billing-plans");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Platform admins only.")).toBeTruthy());
    expect(saveHelpCategoryAction).toHaveBeenCalledWith(null, {
      name: "Billing & plans",
      slug: "billing-plans",
      description: "",
      sort: 0,
    });
  });
});
