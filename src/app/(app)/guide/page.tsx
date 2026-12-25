import type { Metadata } from "next";
import { GuidePage } from "@/components/guide/guide-page";

export const metadata: Metadata = { title: "운영 안내" };

export default function Page() {
  return <GuidePage />;
}
