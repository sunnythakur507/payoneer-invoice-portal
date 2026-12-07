import { NextResponse } from "next/server";
import { loadBootstrapForSession } from "@/lib/neonDb";

export const dynamic = "force-dynamic";

export async function GET() {
  const payload = await loadBootstrapForSession();
  if (!payload) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(payload);
}
