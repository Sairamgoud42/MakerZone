import { CalendarDays, CircleCheck, IndianRupee, Users } from "lucide-react";
import { Suspense } from "react";

import { ChoiceCard } from "@/components/shared/choice-card";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterTabs } from "@/components/shared/filter-tabs";
import { CardSkeleton, TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { SectionCard } from "@/components/shared/section-card";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { brandStyle } from "@/lib/theme/brand";

import { AccountMenu } from "../_components/account-status";
import { ToastDemo } from "../_components/toast-demo";
import { ConfirmDemo } from "./kit-demos";

// Sample tenant colours to show that brand overrides work. Real values will
// come from tenant_branding (Phase 2+).
const SAMPLE_BRANDS = [
  { name: "Platform default", colour: null },
  { name: "Rose salon", colour: "#e11d48" },
  { name: "Teal clinic", colour: "#0d9488" },
  { name: "Amber spa", colour: "#fbbf24" },
];

/**
 * The shared components on one page, for checking them in both themes and with
 * tenant colours. Sample content only: nothing here reads a business's data.
 */
export default function Home() {
  return (
    <PageContainer>
      <PageHeader
        title="MakerZone"
        description="UI kit preview: components, light/dark theme and tenant brand colours."
        breadcrumbs={[{ label: "Home", href: "/" }]}
        actions={
          <>
            {/* Reads the session: streams in, the rest of the page stays static. */}
            <Suspense fallback={null}>
              <AccountMenu />
            </Suspense>
            <ThemeToggle />
          </>
        }
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
            <CardDescription>Form controls (not wired up yet).</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" placeholder="you@business.in" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" />
            </div>
          </CardContent>
          <CardFooter>
            <Button className="w-full">Continue</Button>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Buttons & overlays</CardTitle>
            <CardDescription>Variants, dialog and toast.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive">Delete</Button>
            <Button variant="link">Link</Button>
          </CardContent>
          <CardFooter className="flex flex-wrap gap-2">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline">Open dialog</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Cancel appointment?</DialogTitle>
                  <DialogDescription>
                    The customer will be notified. This cannot be undone.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button variant="outline">Keep it</Button>
                  </DialogClose>
                  <DialogClose asChild>
                    <Button variant="destructive">Cancel appointment</Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <ConfirmDemo />
            <ToastDemo />
          </CardFooter>
        </Card>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-semibold">Tenant brand colours</h2>
        <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
          {SAMPLE_BRANDS.map(({ name, colour }) => (
            <Card key={name} style={brandStyle(colour)} size="sm">
              <CardHeader>
                <CardTitle>{name}</CardTitle>
                <CardDescription>{colour ?? "default"}</CardDescription>
              </CardHeader>
              <CardFooter>
                <Button className="w-full">Book now</Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-semibold">Stat cards</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Invoiced" value="₹45,600" note="12 invoices" icon={IndianRupee} />
          <StatCard label="Appointments" value="18" note="2 no-shows" icon={CalendarDays} />
          <StatCard label="Queue" value="0" note="On time" status="good" />
          <StatCard label="Not tracked yet" value={null} note="Needs a look" status="warning" />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-semibold">Status badges</h2>
        <div className="flex flex-wrap gap-2">
          <StatusBadge tone="success" icon={CircleCheck}>
            Paid
          </StatusBadge>
          <StatusBadge tone="warning">Unpaid</StatusBadge>
          <StatusBadge tone="info">Partially paid</StatusBadge>
          <StatusBadge tone="danger">Failed</StatusBadge>
          <StatusBadge tone="brand">Default</StatusBadge>
          <StatusBadge tone="neutral">Inactive</StatusBadge>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-semibold">List page</h2>
        <FilterTabs
          label="Filter by status"
          items={["All", "Unpaid", "Paid"].map((label, i) => ({
            href: `/ui-kit?status=${label.toLowerCase()}`,
            label,
            current: i === 0,
          }))}
        />
        <div className="flex flex-wrap gap-2">
          <SearchInput aria-label="Search samples" placeholder="Search" className="max-w-xs" />
          <NativeSelect aria-label="Status">
            <NativeSelectOption>Any status</NativeSelectOption>
            <NativeSelectOption>Paid</NativeSelectOption>
          </NativeSelect>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Customer</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col" className="text-right">
                Total
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="font-medium">Sample customer</TableCell>
              <TableCell>
                <StatusBadge tone="success">Paid</StatusBadge>
              </TableCell>
              <TableCell className="text-right tabular-nums">₹1,770</TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <Pagination page={1} pages={3} href={(page) => `/ui-kit?page=${page}`} />
        <EmptyState icon={Users}>No customers yet. Add your first customer.</EmptyState>
        <SectionCard title="Notes" description="One titled part of a detail page.">
          <p className="text-sm">Prefers morning appointments.</p>
        </SectionCard>
      </section>

      <fieldset className="grid gap-3 md:grid-cols-2">
        <legend className="mb-3 font-heading text-lg font-semibold">Choice cards</legend>
        <ChoiceCard type="radio" name="kit-choice" defaultChecked>
          <span className="text-sm font-medium">Haircut</span>
        </ChoiceCard>
        <ChoiceCard type="radio" name="kit-choice">
          <span className="text-sm font-medium">Hair spa</span>
        </ChoiceCard>
      </fieldset>

      <section className="grid gap-4 md:grid-cols-2">
        <TableSkeleton rows={3} />
        <CardSkeleton cards={1} />
      </section>
    </PageContainer>
  );
}
