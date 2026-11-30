import type { Metadata } from "next";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { AcceptInvitation } from "./accept-invitation";

export const metadata: Metadata = { title: "Join a business", robots: { index: false } };

// Target of invitation emails: /invitations/accept#token=…
export default function AcceptInvitationPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">You are invited</h1>
        </CardTitle>
        <CardDescription>Join your team on MakerZone.</CardDescription>
      </CardHeader>
      <CardContent>
        <AcceptInvitation />
      </CardContent>
    </Card>
  );
}
