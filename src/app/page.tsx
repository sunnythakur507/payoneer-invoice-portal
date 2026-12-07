import { PortalShell } from "@/components/PortalShell";
import { hasDatabaseUrl, loadBootstrapForSession } from "@/lib/neonDb";
import { BootstrapPayload } from "@/types/invoice";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const databaseConfigured = hasDatabaseUrl();
  const todayYmd = new Date().toISOString().slice(0, 10).replaceAll("-", "/");

  let initialData: BootstrapPayload | null = null;
  let databaseError: string | null = null;

  if (databaseConfigured) {
    try {
      initialData = await loadBootstrapForSession();
    } catch (err) {
      databaseError =
        err instanceof Error ? err.message : "Could not connect to Neon DB.";
    }
  }

  return (
    <PortalShell
      databaseConfigured={databaseConfigured}
      databaseError={databaseError}
      initialData={initialData}
      todayYmd={todayYmd}
    />
  );
}
