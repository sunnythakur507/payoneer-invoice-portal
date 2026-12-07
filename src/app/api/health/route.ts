import { NextResponse } from "next/server";
import { ensureNeonSchema, getNeonSql, hasDatabaseUrl } from "@/lib/neonDb";

export const dynamic = "force-dynamic";

export async function GET() {
  const configured = hasDatabaseUrl();
  if (!configured) {
    return NextResponse.json(
      {
        ok: false,
        databaseConfigured: false,
        engine: "Neon Serverless Postgres",
        error: "DATABASE_URL is missing in .env.local",
      },
      { status: 503 }
    );
  }

  try {
    await ensureNeonSchema();
    // Ping live Neon compute so background health / warmup primes active connections
    await getNeonSql()`SELECT 1;`;
    return NextResponse.json({
      ok: true,
      databaseConfigured: true,
      engine: "Neon Serverless Postgres",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        databaseConfigured: true,
        engine: "Neon Serverless Postgres",
        error: err instanceof Error ? err.message : "Database connection failed",
      },
      { status: 500 }
    );
  }
}
