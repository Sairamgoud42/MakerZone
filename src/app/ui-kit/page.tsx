import { Suspense } from "react";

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
import { brandStyle } from "@/lib/theme/brand";

import { AccountStatus } from "../_components/account-status";
import { ToastDemo } from "../_components/toast-demo";

// Sample tenant colours to show that brand overrides work. Real values will
// come from tenant_branding (Phase 2+).
const SAMPLE_BRANDS = [
  { name: "Platform default", colour: null },
  { name: "Rose salon", colour: "#e11d48" },
  { name: "Teal clinic", colour: "#0d9488" },
  { name: "Amber spa", colour: "#fbbf24" },
];

/**
 * Temporary home page (Task 1.3): a UI kit preview for checking components,
 * themes and tenant branding. Replaced by the real landing / login later.
 */
export default function Home() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-10">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">MakerZone</h1>
          <p className="text-sm text-muted-foreground">
            UI kit preview: components, light/dark theme and tenant brand colours.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* Reads the session: streams in, the rest of the page stays static. */}
          <Suspense fallback={null}>
            <AccountStatus />
          </Suspense>
          <ThemeToggle />
        </div>
      </header>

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
          <CardFooter className="flex gap-2">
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
    </div>
  );
}
