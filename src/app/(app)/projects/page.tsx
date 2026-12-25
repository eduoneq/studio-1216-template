import type { Metadata } from "next";
import { ProjectsPage } from "@/components/projects/projects-page";

export const metadata: Metadata = { title: "인터뷰" };

export default function Page() {
  return <ProjectsPage />;
}
