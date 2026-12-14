import type { Metadata } from "next";
import { IssuesPage } from "@/components/pages/IssuesPage";

export const metadata: Metadata = { title: "المشاكل · Log Doctor" };

export default function Page() {
  return <IssuesPage />;
}
