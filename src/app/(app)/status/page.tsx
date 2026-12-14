import type { Metadata } from "next";
import { StatusPage } from "@/components/pages/StatusPage";

export const metadata: Metadata = { title: "الحالة والإعدادات · Log Doctor" };

export default function Page() {
  return <StatusPage />;
}
