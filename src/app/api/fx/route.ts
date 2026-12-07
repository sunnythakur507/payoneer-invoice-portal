import { NextResponse } from "next/server";
import { getLiveFxRates } from "@/lib/fxRates";
import { requireAuthenticatedContext } from "@/lib/neonDb";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const forceRefresh = searchParams.get("refresh") === "1";
  const fxRates = await getLiveFxRates({ forceRefresh });
  return NextResponse.json({ fxRates });
}
