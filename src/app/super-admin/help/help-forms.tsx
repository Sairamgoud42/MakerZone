"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Markdown } from "@/components/shared/markdown";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ActionError } from "@/lib/http/action-result";
import {
  FAQ_ANSWER_MAX_LENGTH,
  HELP_ARTICLE_BODY_MAX_LENGTH,
  HELP_STATUSES,
  HELP_STATUS_LABEL,
  HELP_TOPIC_HINTS,
  parseTopics,
  slugify,
  type AdminHelpArticle,
  type AdminHelpCategory,
  type AdminHelpFaq,
  type HelpStatus,
} from "@/modules/support";

import {
  deleteFaqAction,
  deleteHelpArticleAction,
  deleteHelpCategoryAction,
  saveFaqAction,
  saveHelpArticleAction,
  saveHelpCategoryAction,
} from "./actions";

const STATUS_OPTIONS = HELP_STATUSES.map((s) => ({ value: s, label: HELP_STATUS_LABEL[s] }));
const TOPICS_HINT = `Pages of the app whose help shows this, e.g. ${HELP_TOPIC_HINTS.slice(0, 4).join(", ")}.`;
const MARKDOWN_HINT =
  "Markdown: ## headings, **bold**, *italic*, - lists, 1. steps, > tips, `code` and [links](/path).";

/** The message for a field (or its items: topics.0 …), if any. */
const issueOf = (error: ActionError | null, path: string) =>
  error?.issues?.find((i) => i.path === path || i.path.startsWith(`${path}.`))?.message;
/** The form-level message, when no field took it. */
const formMessage = (error: ActionError | null, fields: readonly string[]) =>
  error && !fields.some((f) => issueOf(error, f)) ? error.message : undefined;

/** Markdown with a Write / Preview switch. */
function MarkdownField({
  label,
  value,
  onChange,
  maxLength,
  rows,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  rows: number;
  error?: string;
}) {
  const id = useId();
  const [preview, setPreview] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <div role="group" aria-label={`${label}: write or preview`} className="flex gap-1">
          <Button
            type="button"
            size="sm"
            variant={preview ? "ghost" : "secondary"}
            aria-pressed={!preview}
            onClick={() => setPreview(false)}
          >
            Write
          </Button>
          <Button
            type="button"
            size="sm"
            variant={preview ? "secondary" : "ghost"}
            aria-pressed={preview}
            onClick={() => setPreview(true)}
          >
            Preview
          </Button>
        </div>
      </div>
      {preview ? (
        <div className="min-h-32 rounded-lg border bg-card p-4">
          {value.trim() ? (
            <Markdown source={value} />
          ) : (
            <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>
          )}
        </div>
      ) : (
        <Textarea
          id={id}
          rows={rows}
          maxLength={maxLength}
          value={value}
          className="font-mono text-sm"
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-message`}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <p
        id={`${id}-message`}
        className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
      >
        {error ?? MARKDOWN_HINT}
      </p>
    </div>
  );
}

function DeleteButton({
  what,
  description,
  onDelete,
}: {
  what: string;
  description: string;
  onDelete: () => Promise<boolean>;
}) {
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="ghost" className="text-destructive">
          <Trash2 aria-hidden /> Delete
        </Button>
      }
      title={`Delete this ${what}?`}
      description={description}
      confirmLabel="Delete"
      onConfirm={async () => {
        await onDelete();
      }}
    />
  );
}

/** A help centre article: a new one, or changes to one. */
export function ArticleForm({
  article,
  categories,
}: {
  article?: AdminHelpArticle;
  categories: readonly Pick<AdminHelpCategory, "id" | "name">[];
}) {
  const router = useRouter();
  const [values, setValues] = useState({
    categoryId: article?.categoryId ?? categories[0]?.id ?? "",
    title: article?.title ?? "",
    slug: article?.slug ?? "",
    summary: article?.summary ?? "",
    body: article?.body ?? "",
    topics: article?.topics.join(", ") ?? "",
    sort: String(article?.sort ?? 0),
    status: (article?.status ?? "draft") as HelpStatus,
  });
  // A new article's address follows its title until it is typed in.
  const [slugTouched, setSlugTouched] = useState(Boolean(article));
  const [error, setError] = useState<ActionError | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (patch: Partial<typeof values>) => setValues((v) => ({ ...v, ...patch }));

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await saveHelpArticleAction(article?.id ?? null, {
        categoryId: values.categoryId,
        slug: values.slug,
        title: values.title,
        summary: values.summary,
        body: values.body,
        status: values.status,
        topics: parseTopics(values.topics),
        sort: values.sort === "" ? 0 : Number(values.sort),
      });
      if (!result.ok) return setError(result.error);
      toast.success(values.status === "published" ? "Article published." : "Draft saved.");
      if (!article) router.push(`/help/articles/${result.data.id}`);
    });

  const fields = ["categoryId", "title", "slug", "summary", "body", "topics", "sort", "status"];
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-4"
    >
      <FormError message={formMessage(error, fields)} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Category"
          value={values.categoryId}
          onChange={(e) => set({ categoryId: e.target.value })}
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
          error={issueOf(error, "categoryId")}
        />
        <SelectField
          label="Status"
          value={values.status}
          onChange={(e) => set({ status: e.target.value as HelpStatus })}
          options={STATUS_OPTIONS}
          hint="Drafts are only seen here."
          error={issueOf(error, "status")}
        />
      </div>
      <FormField
        label="Title"
        value={values.title}
        maxLength={150}
        onChange={(e) =>
          set({ title: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })
        }
        error={issueOf(error, "title")}
      />
      <FormField
        label="Address"
        value={values.slug}
        maxLength={80}
        onChange={(e) => {
          setSlugTouched(true);
          set({ slug: e.target.value });
        }}
        hint={`/help/articles/${values.slug || "…"}`}
        error={issueOf(error, "slug")}
      />
      <FormField
        label="Summary (optional)"
        value={values.summary}
        maxLength={300}
        onChange={(e) => set({ summary: e.target.value })}
        hint="One line under the title, and in lists and search."
        error={issueOf(error, "summary")}
      />
      <MarkdownField
        label="Article"
        value={values.body}
        onChange={(body) => set({ body })}
        maxLength={HELP_ARTICLE_BODY_MAX_LENGTH}
        rows={18}
        error={issueOf(error, "body")}
      />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <FormField
          label="Topics (optional)"
          value={values.topics}
          onChange={(e) => set({ topics: e.target.value })}
          hint={TOPICS_HINT}
          error={issueOf(error, "topics")}
        />
        <FormField
          label="Order"
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          value={values.sort}
          onChange={(e) => set({ sort: e.target.value })}
          hint="Lower comes first."
          error={issueOf(error, "sort")}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : values.status === "published" ? "Save and publish" : "Save draft"}
        </Button>
        {article && (
          <DeleteButton
            what="article"
            description="It is taken off the help centre for good. Links to it will stop working."
            onDelete={async () => {
              const result = await deleteHelpArticleAction(article.id);
              if (!result.ok) {
                toast.error(result.error.message);
                return false;
              }
              toast.success("Article deleted.");
              router.push("/help");
              return true;
            }}
          />
        )}
      </div>
    </form>
  );
}

/** A frequently asked question: a new one, or changes to one. */
export function FaqForm({
  faq,
  categories,
}: {
  faq?: AdminHelpFaq;
  categories: readonly Pick<AdminHelpCategory, "id" | "name">[];
}) {
  const router = useRouter();
  const [values, setValues] = useState({
    categoryId: faq?.categoryId ?? "",
    question: faq?.question ?? "",
    answer: faq?.answer ?? "",
    topics: faq?.topics.join(", ") ?? "",
    sort: String(faq?.sort ?? 0),
    status: (faq?.status ?? "draft") as HelpStatus,
  });
  const [error, setError] = useState<ActionError | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (patch: Partial<typeof values>) => setValues((v) => ({ ...v, ...patch }));

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await saveFaqAction(faq?.id ?? null, {
        categoryId: values.categoryId || null,
        question: values.question,
        answer: values.answer,
        status: values.status,
        topics: parseTopics(values.topics),
        sort: values.sort === "" ? 0 : Number(values.sort),
      });
      if (!result.ok) return setError(result.error);
      toast.success(values.status === "published" ? "Question published." : "Draft saved.");
      if (!faq) router.push(`/help/faqs/${result.data.id}`);
    });

  const fields = ["categoryId", "question", "answer", "topics", "sort", "status"];
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-4"
    >
      <FormError message={formMessage(error, fields)} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Category (optional)"
          value={values.categoryId}
          onChange={(e) => set({ categoryId: e.target.value })}
          options={[
            { value: "", label: "None: only on the home page" },
            ...categories.map((c) => ({ value: c.id, label: c.name })),
          ]}
          error={issueOf(error, "categoryId")}
        />
        <SelectField
          label="Status"
          value={values.status}
          onChange={(e) => set({ status: e.target.value as HelpStatus })}
          options={STATUS_OPTIONS}
          hint="Drafts are only seen here."
          error={issueOf(error, "status")}
        />
      </div>
      <FormField
        label="Question"
        value={values.question}
        maxLength={300}
        onChange={(e) => set({ question: e.target.value })}
        error={issueOf(error, "question")}
      />
      <MarkdownField
        label="Answer"
        value={values.answer}
        onChange={(answer) => set({ answer })}
        maxLength={FAQ_ANSWER_MAX_LENGTH}
        rows={6}
        error={issueOf(error, "answer")}
      />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <FormField
          label="Topics (optional)"
          value={values.topics}
          onChange={(e) => set({ topics: e.target.value })}
          hint={TOPICS_HINT}
          error={issueOf(error, "topics")}
        />
        <FormField
          label="Order"
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          value={values.sort}
          onChange={(e) => set({ sort: e.target.value })}
          hint="Lower comes first."
          error={issueOf(error, "sort")}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : values.status === "published" ? "Save and publish" : "Save draft"}
        </Button>
        {faq && (
          <DeleteButton
            what="question"
            description="It is taken off the help centre for good."
            onDelete={async () => {
              const result = await deleteFaqAction(faq.id);
              if (!result.ok) {
                toast.error(result.error.message);
                return false;
              }
              toast.success("Question deleted.");
              router.push("/help?tab=faqs");
              return true;
            }}
          />
        )}
      </div>
    </form>
  );
}

/** A section of the help centre: a new one, or changes to one. */
export function CategoryForm({ category }: { category?: AdminHelpCategory }) {
  const router = useRouter();
  const [values, setValues] = useState({
    name: category?.name ?? "",
    slug: category?.slug ?? "",
    description: category?.description ?? "",
    sort: String(category?.sort ?? 0),
  });
  const [slugTouched, setSlugTouched] = useState(Boolean(category));
  const [error, setError] = useState<ActionError | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (patch: Partial<typeof values>) => setValues((v) => ({ ...v, ...patch }));

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await saveHelpCategoryAction(category?.id ?? null, {
        name: values.name,
        slug: values.slug,
        description: values.description,
        sort: values.sort === "" ? 0 : Number(values.sort),
      });
      if (!result.ok) return setError(result.error);
      toast.success("Category saved.");
      if (!category) router.push("/help?tab=categories");
    });

  const fields = ["name", "slug", "description", "sort"];
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-4"
    >
      <FormError message={formMessage(error, fields)} />
      <FormField
        label="Name"
        value={values.name}
        maxLength={80}
        onChange={(e) =>
          set({ name: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })
        }
        error={issueOf(error, "name")}
      />
      <FormField
        label="Address"
        value={values.slug}
        maxLength={80}
        onChange={(e) => {
          setSlugTouched(true);
          set({ slug: e.target.value });
        }}
        hint={`/help/categories/${values.slug || "…"}`}
        error={issueOf(error, "slug")}
      />
      <FormField
        label="Description (optional)"
        value={values.description}
        maxLength={300}
        onChange={(e) => set({ description: e.target.value })}
        error={issueOf(error, "description")}
      />
      <FormField
        label="Order"
        type="number"
        inputMode="numeric"
        min={0}
        max={10000}
        value={values.sort}
        onChange={(e) => set({ sort: e.target.value })}
        hint="Lower comes first."
        error={issueOf(error, "sort")}
        className="max-w-40"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {category && (
          <DeleteButton
            what="category"
            description={
              category.articleCount > 0
                ? "It has articles: move or delete them first."
                : "Its questions stay on the help centre, without a category."
            }
            onDelete={async () => {
              const result = await deleteHelpCategoryAction(category.id);
              if (!result.ok) {
                toast.error(result.error.message);
                return false;
              }
              toast.success("Category deleted.");
              router.push("/help?tab=categories");
              return true;
            }}
          />
        )}
      </div>
    </form>
  );
}
