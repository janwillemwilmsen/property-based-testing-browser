"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Health } from "@/lib/types";

export default function Header({ crumb }: { crumb?: React.ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    let stop = false;
    const load = () => {
      fetch("/api/health", { cache: "no-store" })
        .then((response) => response.json())
        .then((body: Health) => {
          if (!stop) setHealth(body);
        })
        .catch(() => {
          if (!stop) setHealth(null);
        });
    };
    load();
    window.addEventListener("bench-settings", load);
    return () => {
      stop = true;
      window.removeEventListener("bench-settings", load);
    };
  }, []);

  const llm = health?.llm ?? "stub";
  const label = health?.llmLabel ?? (llm === "stub" ? "Local generator" : llm);

  return (
    <header className="top">
      <Link href="/" className="brand">
        <span className="mark" aria-hidden="true" />
        Bench
      </Link>
      {crumb ? <div className="crumb">{crumb}</div> : <p className="top-note">Property-based website testing with Bombadil</p>}
      <Link href="/skills" className="settings-link">Skills</Link>
      <Link href="/settings" className="settings-link">Settings</Link>
      <span className={llm === "stub" ? "pill warn" : "pill"} title={health?.model || health?.bombadil || ""}>
        {label}
      </span>
    </header>
  );
}
