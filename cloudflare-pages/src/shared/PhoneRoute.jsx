"use client";
import { useEffect, useState } from "react";
import AccountMenu from "./AccountMenu.jsx";
import ProductionAccessDenied from "./ProductionAccessDenied.jsx";
import ProductionAvailabilityState from "./ProductionAvailabilityState.jsx";
import { clearClientIssue, reportClientIssue, resolveClientIssue } from "./client-issue-feed.js";
import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import { CLOUD_PHONE_DATA_FLOW_DISCLOSURE } from "./phone-data-disclosure.js";

export default function PhoneRoute({ phoneId, loginHref = "/home/account/login?next=%2Fcloudphone" }) {
  const [state, setState] = useState({ loading: true });
  const [hash, setHash] = useState("");
  useEffect(() => {
    let live = true;
    setState({ loading: true });
    setHash("");
    fetch("/api/me", { cache: "no-store" }).then(async response => ({ response, status: response.status, data: await response.json().catch(() => ({})) }))
      .then(async ({ response, status, data }) => {
        if (!live) return;
        if (status === 401) { reportClientIssue("cloud_phone", "account_required"); setState({ guest: true }); return; }
        if (response.status === 403) { setState({ denied: true }); return; }
        if (!response.ok) { reportClientIssue("cloud_phone", "service_unavailable"); setState({ offline: true }); return; }
        if (!data.user) { reportClientIssue("cloud_phone", "account_required"); setState({ guest: true }); return; }
        if (data.user.role !== "admin") { setState({ user: data.user, denied: true }); return; }
        clearClientIssue("cloud_phone", "account_required");
        resolveClientIssue("account", "session_unavailable");
        const r = await fetch("/api/phones/" + encodeURIComponent(phoneId), { cache: "no-store" });
        const phoneData = await r.json().catch(() => null);
        if (!live) return;
        if (r.status === 401) { reportClientIssue("cloud_phone", "account_required"); setState({ guest: true }); return; }
        if (r.status === 403) { setState({ denied: true }); return; }
        if (r.status === 404) { resolveClientIssue("cloud_phone", "service_unavailable"); setState({ user: data.user, missing: true }); return; }
        if (!r.ok || !phoneData || typeof phoneData !== "object" || Array.isArray(phoneData) || !phoneData.phone || typeof phoneData.phone !== "object" || Array.isArray(phoneData.phone)) { reportClientIssue("cloud_phone", "service_unavailable"); setState({ offline: true }); return; }
        resolveClientIssue("cloud_phone", "service_unavailable");
        setState({ user: data.user, phone: phoneData.phone });
      }).catch(() => { if (live) { reportClientIssue("cloud_phone", "service_unavailable"); setState({ offline: true }); } });
    return () => { live = false; };
  }, [phoneId]);
  useEffect(() => {
    const password = state.phone?.phone_password;
    if (!password) { setHash(""); return; }
    let live = true;
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(password)).then(buf => {
      if (live) setHash([...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, "0")).join(""));
    }).catch(() => { if (live) setHash(""); });
    return () => { live = false; };
  }, [state.phone?.phone_password]);
  if (state.loading) return <ProductionAvailabilityState mode="loading" product="Cloud Phone" title="Checking administrator access" description="Phone identifiers and credentials stay hidden until an administrator session is verified." />;
  if (state.denied) return <ProductionAccessDenied product="Cloud Phone" />;
  if (state.guest) return <ProductionAvailabilityState mode="guest" product="Cloud Phone" title="View Cloud Phone without signing in" description="Cloud Phone sessions are private and administrator-only. This public preview does not reveal whether a particular phone identifier exists." note="No phone record, password, or viewer URL is loaded or displayed." icon="☁" links={[{ href: loginHref, label: "Administrator sign-in" }, { href: "/home/productions", label: "Browse public productions" }]} />;
  if (state.offline || state.error) return <ProductionAvailabilityState mode="offline" product="Cloud Phone" title="Cloud Phone is temporarily unavailable" description="The account or phone service could not be verified. The requested phone details remain hidden." note="No phone data is read or written by this offline view, and no database fallback is used." icon="☁" links={[{ href: "/home/productions", label: "Browse public productions" }, { href: loginHref, label: "Account sign-in" }]} onRetry={() => { clearClientIssue("cloud_phone", "service_unavailable"); clearClientIssue("account", "session_unavailable"); location.reload(); }} />;
  if (state.missing) return <main className="wrap"><div className="notFound"><div className="nfIcon">📱🔍</div><h1>Cloud phone not found</h1>
    <p className="muted">This phone is not in your account. It may have been deleted, or it belongs to someone else.</p><a className="btnLink" href="/cloudphone">← My cloud phones</a></div></main>;

  const phone = state.phone;
  // The tunnel serves the official noVNC client at the token-gated /s/<hash>
  // path; the WebSocket uses the matching token-gated websockify route.
  const screen = phone.viewer_url && hash
    ? `${phone.viewer_url}/s/${hash}/vnc.html?autoconnect=true&resize=scale&host=&port=0&t=${hash}&path=/s/${hash}/websockify`
    : phone.viewer_url || null;
  const fallback = screen;

  return <main className="wrap">
    <header className="top"><div><h1>📱 Cloud Phone</h1><p className="muted">{phone.phone_id} · {phone.edition === "android15-arm64" ? "Android 15 ARM64 · KVM" : phone.edition === "android15" ? "Android 15 x86_64 test" : "Android 11"} · {phone.status}</p></div><a className="btnLink" href="/cloudphone">← My cloud phones</a><AccountMenu user={state.user} currentProduct="Cloud Phone" /></header>
    <div className="credBox"><p><b>Url -</b> {screen ? <a href={screen} target="_blank" rel="noreferrer">{phone.viewer_url}</a> : "starting…"}</p>
      <p><b>Password -</b> {phone.phone_password ? <code>{phone.phone_password}</code> : "•••••••• (appears when ready)"}</p></div>
    <p className="phone-privacy-note" role="note">{CLOUD_PHONE_DATA_FLOW_DISCLOSURE}</p>
    {fallback && <p className="footLinks" style={{ maxWidth: 430, margin: "0 auto 10px" }}><a href={fallback} target="_blank" rel="noreferrer">Fallback screen (noVNC) ↗</a></p>}
    <div className="phonePageBox">{screen
      ? <iframe src={screen} title="Cloud Phone" allow="fullscreen; clipboard-read; clipboard-write" />
      : <div className="phoneWait"><div className="spin" /><p>Cloud phone starting… refresh in a minute</p></div>}</div>
    <LegalPolicyLinks className="dashboard-legal-links" />
  </main>;
}
