import { db } from "@/db";
import { servers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { authenticateCollector } from "@/lib/collector";
import { collectionPolicy } from "@/lib/collection";
import { apiError } from "@/lib/api";
import { getSettings } from "@/lib/data";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const server = await authenticateCollector(request);
    const settings = await getSettings();
    await db.update(servers).set({ policyFetchedAt: new Date() }).where(eq(servers.id, server.id));
    return Response.json({ server: { id: server.id, name: server.name, kind: server.kind }, policy: collectionPolicy(server.collectionPolicy, server.kind), policyUpdatedAt: server.policyUpdatedAt.toISOString(), retentionDays: settings.retentionDays, refreshSeconds: 60 }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
