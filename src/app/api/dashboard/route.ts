import { getDashboard } from "@/lib/data";
import { apiError, requireAdmin } from "@/lib/api";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    requireAdmin(request);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return Response.json(await getDashboard(params), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
