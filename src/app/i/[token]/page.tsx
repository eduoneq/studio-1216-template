import { Suspense } from "react";
import { InviteClient } from "@/components/interview/invite-client";

export default function InvitePage() {
  return (
    <Suspense fallback={null}>
      <InviteClient />
    </Suspense>
  );
}
