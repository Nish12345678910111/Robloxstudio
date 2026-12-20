"use client";

import { useState } from "react";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";

export default function ProductionAccessDenied({ product = "This production app" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function switchAccount() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/logout", { method: "POST", cache: "no-store" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error || "Could not sign out. Please try again.");
        setBusy(false);
        return;
      }
      const next = `${location.pathname}${location.search}`;
      location.replace(`/home/account/login?next=${encodeURIComponent(next)}`);
    } catch {
      setError("Could not reach the account service. Please try again.");
      setBusy(false);
    }
  }

  return <main className="wrap production-access-wrap">
    <section className="production-access-card" role="alert" aria-labelledby="production-access-title">
      <span className="production-access-mark" aria-hidden="true">⌑</span>
      <p className="production-access-kicker">PROTECTED PRODUCTION</p>
      <h1 id="production-access-title">Administrator access required</h1>
      <p><b>{product}</b> is locked to the administrator account. Your current account cannot open this app.</p>
      <p className="muted">Your account can still access the other Nish Productions services available to it.</p>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="production-access-actions">
        <button className="primary" type="button" disabled={busy} onClick={() => void switchAccount()}>
          {busy ? "Signing out…" : "Sign out and switch account"}
        </button>
        <a className="btnLink" href="/home">Back to Nish Productions</a>
      </div>
      <small>Administrator access is checked again by the server for every protected request.</small>
      <LegalPolicyLinks className="dashboard-legal-links" />
    </section>
  </main>;
}
