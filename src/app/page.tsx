import { headers } from "next/headers";
import Dashboard from "@/components/dashboard";
import SecureSetup from "@/components/secure-setup";
import { adminConfigured } from "@/lib/auth";
import { requireAdmin } from "@/lib/api";

export const dynamic = "force-dynamic";
export default async function HomePage() {
  if (!adminConfigured()) return <SecureSetup/>;
  requireAdmin({ headers: await headers() });
  const { getDashboard } = await import("@/lib/data");
  return <Dashboard initialData={await getDashboard()}/>;
}
