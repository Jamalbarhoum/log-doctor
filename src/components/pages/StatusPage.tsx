"use client";

import { PageHead, useApp } from "../AppShell";
import { StatusView } from "../StatusSheet";
import { ago } from "../format";

export function StatusPage() {
  const { status, store, auto, setAuto, pwa } = useApp();
  return (
    <>
      <PageHead title="الحالة والإعدادات" sub={`الاتصالات والتنبيهات والحساب · آخر فحص ${ago(store.lastScan?.at)}`} />
      {status ? (
        <StatusView status={status} scan={store.lastScan} auto={auto} onAuto={setAuto} pwa={pwa} />
      ) : (
        <div className="skeleton" style={{ height: 240 }} />
      )}
    </>
  );
}
