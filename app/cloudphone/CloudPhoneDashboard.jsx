"use client";

import { useEffect, useState } from "react";
import Dashboard from "../../cloudflare-pages/src/shared/Dashboard.jsx";
import ProductionAccessDenied from "../../cloudflare-pages/src/shared/ProductionAccessDenied.jsx";
import ProductionAvailabilityState from "../../cloudflare-pages/src/shared/ProductionAvailabilityState.jsx";
import { clearClientIssue, reportClientIssue, resolveClientIssue } from "../../cloudflare-pages/src/shared/client-issue-feed.js";

export default function CloudPhoneDashboard({ returnTo = "/cloudphone" }) {
  const [state, setState] = useState({ status: "loading" });
  const safeNext = typeof returnTo === "string" && returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/cloudphone";
  const loginHref = `/cloudphone/login?next=${encodeURIComponent(safeNext)}`;

  useEffect(() => {
    let live = true;
    fetch("/api/me", { cache: "no-store", credentials: "same-origin" })
      .then(async response => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (!live) return;
        if (response.status === 401) {
          reportClientIssue("cloud_phone", "account_required");
          setState({ status: "guest" });
          return;
        }
        if (response.status === 403) {
          setState({ status: "denied" });
          return;
        }
        if (!response.ok) {
          reportClientIssue("cloud_phone", "service_unavailable");
          setState({ status: "offline" });
          return;
        }
        if (!data?.user) {
          reportClientIssue("cloud_phone", "account_required");
          setState({ status: "guest" });
          return;
        }
        if (data.user.role !== "admin") {
          setState({ status: "denied" });
          return;
        }
        clearClientIssue("cloud_phone", "account_required");
        resolveClientIssue("cloud_phone", "service_unavailable");
        resolveClientIssue("account", "session_unavailable");
        setState({ status: "ready", user: data.user, tokenReady: Boolean(data.tokenReady) });
      })
      .catch(() => {
        if (!live) return;
        reportClientIssue("cloud_phone", "service_unavailable");
        setState({ status: "offline" });
      });
    return () => { live = false; };
  }, []);

  if (state.status === "loading") return <ProductionAvailabilityState mode="loading" product="Cloud Phone" title="Checking administrator access" description="Private phone records and controls stay hidden until the account-backed service verifies access." />;
  if (state.status === "guest") return <ProductionAvailabilityState mode="guest" product="Cloud Phone" title="View Cloud Phone without signing in" description="Cloud Phone sessions are private and administrator-only. The public preview keeps account-specific phone lists and controls hidden." note="No phone records, identifiers, or credentials are loaded or changed in this preview." icon="☁" links={[{ href: loginHref, label: "Administrator sign-in" }, { href: "/home/productions", label: "Browse public productions" }, { href: "/home", label: "Nish Productions home" }]} />;
  if (state.status === "offline") return <ProductionAvailabilityState mode="offline" product="Cloud Phone" title="Cloud Phone is temporarily unavailable" description="The account-backed phone service could not be verified. Private phone sessions and management controls are paused." note="No private phone information is shown or changed while this service is unavailable." icon="☁" links={[{ href: loginHref, label: "Account sign-in" }, { href: "/home/productions", label: "Browse public productions" }, { href: "/home", label: "Nish Productions home" }]} onRetry={() => { clearClientIssue("cloud_phone", "service_unavailable"); clearClientIssue("account", "session_unavailable"); window.location.reload(); }} />;
  if (state.status === "denied") return <ProductionAccessDenied product="Cloud Phone" />;
  return <Dashboard user={state.user} tokenReady={state.tokenReady} loginHref={loginHref} />;
}
