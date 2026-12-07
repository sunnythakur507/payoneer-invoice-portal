"use client";

import React, { useState } from "react";
import { InvoiceDashboard } from "@/components/InvoiceDashboard";
import { LoginView } from "@/components/LoginView";
import { BootstrapPayload } from "@/types/invoice";

interface PortalShellProps {
  databaseConfigured: boolean;
  databaseError?: string | null;
  initialData: BootstrapPayload | null;
  todayYmd: string;
}

export function PortalShell({
  databaseConfigured,
  databaseError,
  initialData,
  todayYmd,
}: PortalShellProps) {
  const [data, setData] = useState<BootstrapPayload | null>(initialData);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const loadBootstrap = async (preloaded?: BootstrapPayload) => {
    setStatusNotice(null);
    if (preloaded) {
      setData(preloaded);
      return;
    }
    const res = await fetch("/api/bootstrap", { cache: "no-store" });
    if (res.ok) {
      const payload = (await res.json()) as BootstrapPayload;
      setData(payload);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        cache: "no-store",
      });
    } finally {
      setData(null);
      setStatusNotice(
        "Signed out securely. Log in with password or Face ID / Touch ID."
      );
    }
  };

  if (!data) {
    return (
      <LoginView
        databaseConfigured={databaseConfigured}
        databaseError={databaseError}
        statusNotice={statusNotice}
        onSuccess={(preloaded) => void loadBootstrap(preloaded)}
      />
    );
  }

  return (
    <InvoiceDashboard
      initialData={data}
      todayYmd={todayYmd}
      onLogout={handleLogout}
    />
  );
}
