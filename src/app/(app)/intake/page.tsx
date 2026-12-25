import type { Metadata } from "next";
import { IntakePage } from "@/components/intake/intake-page";

export const metadata: Metadata = { title: "신청함" };

export default function Page() {
  return <IntakePage />;
}
