"use client";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";

export function ToastDemo() {
  return (
    <Button
      variant="outline"
      onClick={() =>
        toast.success("Appointment booked", {
          description: "Priya · Haircut · Today 4:30 PM",
        })
      }
    >
      Show toast
    </Button>
  );
}
