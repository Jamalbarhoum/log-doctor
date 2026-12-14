import type { Metadata } from "next";
import { InsightsPage } from "@/components/pages/InsightsPage";

export const metadata: Metadata = { title: "التحليلات · Log Doctor" };

export default function Page() {
  return <InsightsPage />;
}
