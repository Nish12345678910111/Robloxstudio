"use client";

import LegalPolicyLinks from "./LegalPolicyLinks.jsx";
import { usePageMeta } from "./usePageMeta.js";
import { getLegalSeo } from "./legal-seo.js";
import { PRESENCE_DATA_FLOW_DISCLOSURE } from "./production-presence-disclosure.js";
import { CLOUD_PHONE_DATA_FLOW_DISCLOSURE } from "./phone-data-disclosure.js";

const PRODUCTS = "Cloud Phone, Nish Chat, Nish AI Chat, Nish Text Share, Nish DevTools, Nish Discord Tools, BloxForge, PDF Studio, production suites, and browser-based tools";

export default function LegalRoute({ privacy = false }) {
  const title = privacy ? "Privacy Policy" : "Terms of Service";
  usePageMeta(getLegalSeo(privacy));
  return (
    <main className="wrap legal" id="top">
      <div className="logo" aria-hidden="true">n</div>
      <h1>{title}</h1>
      <p className="muted">Last updated: December 12, 2026 · Nish Productions</p>
      <p>This policy applies across Nish Productions, including {PRODUCTS}. It replaces product-specific notices previously shown for individual services.</p>
      {privacy ? <>
        <h2>Information you provide</h2>
        <p>We process account details such as your name and username, authentication and security information, and the content you choose to submit. When you use community features, we process friend connections, requests, blocks, group membership, and messages needed to provide those features.</p>
        <h2>Service and security information</h2>
        <p>Our services may process network and device information, such as an IP address, browser details, timestamps, and feature activity, to keep accounts secure, prevent abuse, troubleshoot problems, and operate the services. We do not sell personal information.</p>
        <h2>Bot verification</h2>
        <p>Account sign-in and account-creation requests use Cloudflare Turnstile when it is available. Your browser then contacts Cloudflare, and we send its one-time token and your client IP address to Cloudflare's Siteverify service. Cloudflare may process browser or device signals and challenge interactions. If Turnstile cannot load or its verification service is unavailable, the form falls back to a short proof-of-work challenge computed in your browser and validated by our server; this fallback does not contact another verification provider. See <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noreferrer">Cloudflare's Privacy Policy</a> and <a href="https://www.cloudflare.com/terms/" target="_blank" rel="noreferrer">Terms of Service</a> for Cloudflare's own processing.</p>
        <h2>Presence and visit counts</h2>
        <p>{PRESENCE_DATA_FLOW_DISCLOSURE}</p>
        <h2>Cloud Phone and community features</h2>
        <p>Cloud Phone session details are processed so your session can start and connect. {CLOUD_PHONE_DATA_FLOW_DISCLOSURE} Sessions are temporary and may be reviewed by authorized staff when needed for service safety, abuse prevention, or support. Community messages are not end-to-end encrypted; people in a conversation can read them, and authorized staff may access them for safety or service operation.</p>
        <h2>Nish AI Chat and AI features</h2>
        <p>Saved chat history, chat names, and workspace files are stored in your browser on this device by default. The messages and context you submit are sent to the service to generate a response and may be processed by external AI services. If one service cannot complete a request, another may be used. Clearing browser data removes local saved history but cannot retract information already sent for processing. Do not submit passwords, payment details, or confidential information.</p>
        <h2>Browser tools and external services</h2>
        <p>Many production tools run in your browser. If a feature you choose needs an external service, the relevant query, URL, file, or other input may be sent to that service to complete the request. Each external service has its own privacy practices and retention rules. Review its notice before sending information, and avoid using external features with sensitive content.</p>
        <h2>Text Share</h2>
        <p>When you create a text share, the text and any password-verification hash are kept so the link can work. An optional password is checked before protected text is shown. Shares expire and are automatically deleted 30 days after creation; you can delete or expire them earlier. Anyone with an unprotected share link can read its text. Anonymous owner controls are kept in the browser that created the share, while signed-in accounts keep only share IDs in account data.</p>
        <h2>Cookies, advertising, and storage</h2>
        <p>Essential browser storage is used for sign-in, preferences, and features you request. Some account areas may display third-party advertising, which may process technical information under its own policies. Advertising is not shown on the public home page or phone-screen viewer.</p>
        <h2>Retention and your choices</h2>
        <p>Account and service information is kept for as long as needed to provide the features, meet safety needs, and comply with applicable requirements. You can delete browser-saved chats and workspace files from the relevant product, and you can request account deletion through your account settings. Messages already delivered to other participants and information already sent to an external service may not be removed by those actions.</p>
        <h2>Contact</h2>
        <p>For a privacy question or request, use the support or account-contact option available in the product you used.</p>
      </> : <>
        <h2>1. Services covered</h2>
        <p>These terms apply to the Nish Productions website and products, including {PRODUCTS}. Some features may have additional notices or usage limits presented in the product.</p>
        <h2>2. Accounts and security</h2>
        <p>You are responsible for keeping your account credentials private and for activity performed through your account. Provide accurate account information, use a strong password, and tell us through the available support option if you believe your account is being misused.</p>
        <h2>3. Acceptable use</h2>
        <p>Use the services lawfully and respectfully. Do not harass, threaten, impersonate, exploit, disrupt, or attempt to gain unauthorized access to another account, device, or service. Do not use Cloud Phone or community features for harmful or abusive activity or to bypass third-party rules.</p>
        <h2>4. Content, AI, and browser tools</h2>
        <p>You are responsible for the content you submit and for reviewing generated output before relying on it. AI-generated answers can be incomplete or incorrect. Some features run locally in your browser; other features may send the information required for your request to an external service. Do not submit passwords, payment details, confidential information, or content you are not authorized to share.</p>
        <h2>5. Cloud Phone and community features</h2>
        <p>Cloud Phone sessions are shared resources and may have time, capacity, or usage limits. Sessions and data on a session may end or be removed when the session expires or is deleted. Community messaging is not end-to-end encrypted; use it respectfully and do not share information that should remain private.</p>
        <h2>6. Availability and changes</h2>
        <p>The services are provided on a best-effort basis. Features may be changed, limited, paused, or discontinued, and temporary interruptions may occur. We do not promise that every feature or generated result will always be available, uninterrupted, or error-free.</p>
        <h2>7. Suspension and termination</h2>
        <p>We may limit or end access when needed to protect users, respond to abuse, or maintain the services. You may stop using a product at any time and can request account deletion through your account settings.</p>
        <h2>8. General notice</h2>
        <p>To the extent permitted by law, the services are provided without warranties and are not a substitute for professional advice. These terms do not limit rights that cannot legally be waived.</p>
        <h2>9. Bot verification</h2>
        <p>Account sign-in and account-creation requests use Cloudflare Turnstile when it is available. Your browser contacts Cloudflare and we send its one-time token and your client IP address to Cloudflare's Siteverify service for validation; Cloudflare may process browser or device signals and challenge interactions. If Turnstile cannot load or its verification service is unavailable, the form falls back to a short proof-of-work challenge computed in your browser and validated by our server, without contacting another verification provider. Use of Turnstile is subject to <a href="https://www.cloudflare.com/terms/" target="_blank" rel="noreferrer">Cloudflare's Terms of Service</a> and <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noreferrer">Privacy Policy</a>.</p>
      </>}
      <LegalPolicyLinks className="legal-page-links" />
      <p><a className="btnLink" href="/home">← Back to Nish Productions</a></p>
    </main>
  );
}
