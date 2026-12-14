"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Health } from "@/lib/types";

export default function Header({ crumb }: { crumb?: React.ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: Health) => setHealth(body))
      .catch(() => setHealth(null));
  }, []);

  const llm = health?.llm ?? "stub";
  const label =
    llm === "stub" ? "Local generator" : llm === "anthropic" ? "Anthropic" : "OpenAI";

  return (
    <header className="top">
      <Link href="/" className="brand">
        <span className="mark" aria-hidden="true" />
        Bench
      </Link>
      {crumb ? <div className="crumb">{crumb}</div> : <p className="top-note">Property-based website testing with Bombadil</p>}
      <span className={llm === "stub" ? "pill warn" : "pill"} title={health?.bombadil ?? ""}>
        {label}
      </span>
    </header>
  );
}
