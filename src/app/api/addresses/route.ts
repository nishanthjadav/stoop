// Address suggestions for the search boxes: /api/addresses?city=sf&q=1390+mar

import type { NextRequest } from "next/server";
import { suggestAddresses } from "@/lib/addresses";
import { parseCity } from "@/lib/params";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const city = parseCity(params.get("city") ?? undefined);
  const text = (params.get("q") ?? "").slice(0, 100);
  // A failed lookup just means no suggestions; the address can still be typed in full.
  const suggestions = await suggestAddresses(city, text).catch(() => []);
  return Response.json({ suggestions }, { headers: { "Cache-Control": "private, max-age=300" } });
}
