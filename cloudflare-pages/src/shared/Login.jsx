"use client";
import { useEffect, useState } from "react";
import { clearClientIssue, reportClientIssue } from "./client-issue-feed.js";
import { useAccountBotVerification } from "./useAccountBotVerification.js";
import ClientIssuePanel from "./ClientIssuePanel.jsx";
import "./account-portal.css";

export default function Login({ configured, adSlot = null, initialMode = "login", next = "/home", productTitle = "Nish Productions", authBase = "/home/account" }) {
  const mode = initialMode === "register" ? "register" : "login";
  const nextQuery = next && next !== "/home" ? `?next=${encodeURIComponent(next)}` : "";
  const [name, setName] = useState(""), [username, setUsername] = useState(""), [pw, setPw] = useState("");
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const isAccountPortal = productTitle === "Nish Productions" && authBase === "/home/account";
  const verification = useAccountBotVerification(mode === "register" ? "signup" : "login");
  const logo = isAccountPortal ? "n" : productTitle === "Nish AI Chat" ? "✧" : productTitle === "Nish Chat" ? "✦" : "☁️📱";

  useEffect(() => {
    if (!configured) reportClientIssue("account", mode === "register" ? "signup_unavailable" : "login_unavailable");
  }, [configured, mode]);

  async function go(event) {
    event.preventDefault();
    if (!configured || busy) return;
    if (verification.status !== "ready") {
      setErr(verification.message || "Security verification is not ready. Refresh the page and try again.");
      return;
    }
    setBusy(true);
    setErr("");
    const isRegistering = mode === "register";
    const pendingIssue = isRegistering ? "signup_pending" : "login_pending";
    clearClientIssue("account", pendingIssue);
    reportClientIssue("account", pendingIssue);
    try {
      const authBody = mode === "register"
        ? { mode, name, username, password: pw, agree }
        : { mode, username, password: pw };
      const sendAuth = async credential => {
        const body = { ...authBody };
        if (credential.provider === "turnstile") body["cf-turnstile-response"] = credential.token;
        else {
          body["nish-auth-challenge"] = credential.challenge;
          body["nish-auth-proof"] = credential.proof;
        }
        const response = await fetch("/api/auth", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        return { response, data: await response.json().catch(() => ({})) };
      };

      let credential = await verification.requestToken();
      let result = await sendAuth(credential);
      if (!result.response.ok && result.data.code === "TURNSTILE_UNAVAILABLE" && credential.provider === "turnstile") {
        credential = await verification.requestFallbackToken({ forceFresh: true });
        result = await sendAuth(credential);
      }
      const { response, data } = result;
      if (response.ok) {
        clearClientIssue("account", pendingIssue);
        clearClientIssue("account", "session_unavailable");
        clearClientIssue("account", isRegistering ? "signup_rejected" : "login_rejected");
        clearClientIssue("account", isRegistering ? "signup_unavailable" : "login_unavailable");
        location.replace(next || "/home");
        return;
      }
      clearClientIssue("account", pendingIssue);
      reportClientIssue("account", response.status >= 500
        ? (isRegistering ? "signup_unavailable" : "login_unavailable")
        : (isRegistering ? "signup_rejected" : "login_rejected"));
      setErr(data.error || "The service is temporarily unavailable. Please try again.");
    } catch (caught) {
      clearClientIssue("account", pendingIssue);
      reportClientIssue("account", isRegistering ? "signup_unavailable" : "login_unavailable");
      const isVerificationError = caught instanceof Error && /security verification/i.test(caught.message);
      setErr(isVerificationError ? caught.message : "Could not reach the account service. Please try again.");
    } finally {
      verification.reset();
      setBusy(false);
    }
  }

  const form = <form className={`loginCard account-portal-form account-portal-form-${mode}`} onSubmit={go}>
    <header className="account-portal-heading">
      <div className="logo" aria-hidden="true">{logo}</div>
      <p className="account-portal-kicker">{mode === "register" ? "CREATE YOUR ACCOUNT" : "ACCOUNT ACCESS"}</p>
      <h1>{mode === "register" ? "Create your account" : "Welcome back"}</h1>
      <p>{mode === "register" ? "One shared Nish Productions account for the services your account is allowed to use." : "Sign in to continue to your requested Nish Productions page."}</p>
    </header>
    {!configured && <p className="warn" role="status">Service setup is in progress — please try again shortly.</p>}
    <div ref={verification.containerRef} className="account-portal-turnstile-mount" />
    {(verification.status !== "ready" || verification.provider === "proof-of-work") && <p className={verification.status === "error" ? "warn" : "turnstile-verification-status"} role={verification.status === "error" ? "alert" : "status"}>{verification.message}</p>}
    {mode === "register" && <label className="account-portal-field" htmlFor="account-display-name">Display name
      <input id="account-display-name" required minLength={2} maxLength={60} value={name} onChange={event => setName(event.target.value)} placeholder="Your name" autoComplete="name" />
    </label>}
    <label className="account-portal-field" htmlFor="account-username">Username
      <input id="account-username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_.-]{3,32}" value={username} onChange={event => setUsername(event.target.value)} placeholder="3–32 letters, numbers, . _ or -" autoComplete="username" autoFocus={mode === "login"} />
    </label>
    <label className="account-portal-field" htmlFor="account-password">Password
      <input id="account-password" required type="password" minLength={mode === "register" ? 8 : undefined} maxLength={256} value={pw} onChange={event => setPw(event.target.value)} placeholder={mode === "register" ? "At least 8 characters" : "Your password"} autoComplete={mode === "register" ? "new-password" : "current-password"} />
    </label>
    {mode === "register" && <label className="agree"><input type="checkbox" checked={agree} onChange={event => setAgree(event.target.checked)} />
      <span>I agree to the <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a></span></label>}
    {mode === "register" && <p className="account-portal-security-note">New accounts use the standard member role. Cloud Phone and Nish Chat are administrator-only; Nish AI Chat remains available to signed-in accounts.</p>}
    {err && <p className="err" role="alert">{err}</p>}
    <button className="primary account-portal-submit" disabled={!configured || busy || verification.status !== "ready" || (mode === "register" && !agree)}>
      {busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}
    </button>
    <p className="switch">{mode === "register"
      ? <>Already have an account? <a href={`${authBase}/login${nextQuery}`}>Sign in</a></>
      : <>New to Nish Productions? <a href={`${authBase}/signup${nextQuery}`}>Create account</a></>}</p>
    <p className="tiny">🔒 Sessions use HttpOnly cookies and protected services verify your role on the server. Use a unique, strong administrator password and never share it.</p>
    <p className="tiny turnstile-verification-note">Cloudflare Turnstile is used when available. If it cannot load or Cloudflare’s verification service is unavailable, a short proof-of-work check runs in your browser and is validated by this site without contacting another verification provider. When Turnstile is active, Cloudflare may process your IP address and browser or device signals. See <a href="/terms">our Terms of Service</a> and <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noreferrer">Cloudflare’s Privacy Policy</a>.</p>
    <p className="tiny"><a href="/terms">Terms of Service</a> · <a href="/privacy">Privacy Policy</a></p>
    <p className="tiny"><a href="/home">← Nish Productions home</a></p>
  </form>;

  if (!isAccountPortal) return <main className="loginWrap">{adSlot ? <div className="loginStack">{form}{adSlot}</div> : form}<ClientIssuePanel /></main>;

  return <main className="loginWrap account-portal-shell">
    <div className="account-portal-layout">
      <aside className="account-portal-intro">
        <a className="account-portal-brand" href="/home"><span className="account-portal-brand-mark">n</span><span>Nish Productions</span></a>
        <div className="account-portal-copy">
          <p className="account-portal-kicker">ONE SHARED ACCOUNT PORTAL</p>
          <h2>Your account.<br /><em>Your destination.</em></h2>
          <p>Sign in or create an account here, then continue to the internal page you requested.</p>
          <ul className="account-portal-apps" aria-label="Nish Productions apps">
            <li><i>☁</i>Cloud Phone<small>ADMIN ONLY</small></li>
            <li><i>✦</i>Nish Chat<small>ADMIN ONLY</small></li>
            <li><i>✧</i>Nish AI Chat<small>MEMBER ACCESS</small></li>
          </ul>
        </div>
        <p className="account-portal-privacy">Your sign-in stays on this site. Redirect destinations are restricted to safe same-origin paths.</p>
      </aside>
      <section className="account-portal-form-wrap" aria-label={mode === "register" ? "Create account" : "Sign in"}>
        {adSlot ? <div className="loginStack">{form}{adSlot}</div> : form}
        <ClientIssuePanel />
      </section>
    </div>
  </main>;
}
