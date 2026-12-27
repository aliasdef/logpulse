import { db } from "@/db";
import { sql } from "drizzle-orm";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const result = await db.execute(sql`select current_database() as database`);
    const instance = process.env.LOGPULSE_TEST_INSTANCE || "";
    const isolated = process.env.LOGPULSE_TEST_MODE === "isolated" && /^[a-f0-9]{32}$/.test(instance) && result.rows[0]?.database === `logpulse_test_${instance}`;
    return Response.json({ ok: true, ...(isolated ? { testInstance: instance } : {}) }, { headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } }); }
}
