# Nish Productions

The public project directory lives at `/home`; Cloud Phone opens from the Vercel site root. Nish Chat and Nish AI Chat are served from Cloudflare Pages.

## ☁️📱 NishCloudPhone

Free cloud phones that run in your browser — no downloads, no installs.
Just create an account, tap **＋ New Cloud Phone**, and your phone appears on screen.

* 📱 A real phone screen you can tap, type and swipe
* 🔒 Private by default — only you can see your phones
* 👑 Trusted admins & moderators keep the free service safe for everyone
* 📜 [Terms of Service](/terms) · [Privacy Policy](/privacy)

**Created by nishgamerr**

## Shared account and Nish AI Chat

Cloud Phone, Nish Chat, and `/nishaichat` use the same Nish Productions account and one site session. Each product has its own branded sign-in route. The account menu lets a signed-in user edit their display name, username, or password, delete the account, and sign out all sessions across the site's products. Account edits and global sign-out rotate the account's session version so old tabs/cookies stop authenticating. The old `/tempaichat` page and login URLs redirect to the new `/nishaichat` paths; existing API clients may continue using the legacy API endpoint aliases during rollout.

Nish AI Chat stores conversations in browser IndexedDB, with a local-storage fallback; chat names, virtual-workspace text files, pinned context, and compact conversation summaries stay in this browser profile rather than a server-side transcript database. Chats survive refreshes until deleted or browser site data is cleared. Generated file bytes remain temporary and are not restored after refresh. Each new request can send recent conversation messages, a saved summary, and relevant pinned/workspace text to the configured AI providers. The server tries configured OpenRouter, Groq, Cerebras, Gemini, OpenAI, DeepSeek, and legacy Bazaarlink models in priority order, silently moving to the next configured model/provider after upstream failures. Provider errors stay server-side; if all configured providers fail, the user sees a generic error.

The assistant can use server-side tools for public web search, calculations, unit conversion, current time, chat-title generation, and temporary text/Markdown, JSON, CSV, PDF, and SVG artifacts. It can also request browser tools for webpage scraping and link extraction, sandboxed HTML previews, Pyodide Python, restricted JavaScript workers and Lua sandbox frames, Pollinations image generation, QR codes, interactive Chart.js charts, Mermaid diagrams, ZIP bundles, YouTube metadata/captions, Wikipedia/Wiktionary lookup, Open-Meteo weather/AQI, Coinbase rates, Roblox/Minecraft lookups, and browser-native speech synthesis. Virtual workspace tools provide a browser-only CLI, bounded output checks, queued text-file edits, and per-chat pinned project context; they never access the user's real device, filesystem, or host shell. Local OCR, image conversion, and PDF merge/split implementations remain in the codebase but are not exposed through the current chat UI or assistant tool list.

Browser code runs in restricted workers or sandboxed frames. Some tools load libraries/WASM from public CDNs on first use. Public lookups send the relevant entered URL, prompt, city, video ID, currency code, username/server address, or query to the named public provider. YouTube captions use an authenticated same-origin API that fetches only fixed YouTube timed-text endpoints. Text results and tool activity remain in the browser-saved transcript; uploaded/generated file bytes are not retained after refresh. Browser text-to-speech reads replies aloud (some selected operating-system/browser voices may use online services); server-side audio-file creation is not implemented. Provider API keys are server-only; keys shared in chat or source code should be revoked and rotated.

## Deploy to Cloudflare Pages (Cloudflare UI, Vercel API, Aiven Postgres)

1. In Cloudflare, open **Workers & Pages → Create application → Pages → Connect to Git** and select this repository. Use the repository root as the project root and `main` as the production branch.
2. Set the build configuration:
   - Framework preset: **None**
   - Build command: `npm run build`
   - Build output directory: `cloudflare-pages-dist`
   - Build environment variable: `NODE_VERSION=22.19.0` (the repo also has `.nvmrc`; Wrangler's current runtime requires Node.js 22.19.0 or newer)
3. Keep the root `wrangler.jsonc` configuration file. It sets the Pages output directory and `nodejs_compat`; the `functions/` directory is detected automatically. Leave Placement off unless you have a separate reason to change it. **Do not add a Hyperdrive or D1 binding.** On the production `main` branch, Pages serves the UI and proxies `/api/*` requests over HTTPS to the production Vercel API, which connects to Aiven. This avoids the failing Cloudflare PostgreSQL TCP socket path. The HilltopAds loader remains only in the Cloudflare UI; Vercel serves API requests, not the Cloudflare pages or ad loader.

   Set `DATABASE_CONNECTION_KEY` as an encrypted **Production secret** in Cloudflare Pages and as a **sensitive Production environment variable** in Vercel. Use the exact same high-entropy value in both. Generate one locally with `openssl rand -hex 32`; do not commit it, expose it to browser code, place it in a URL/body, or paste it into chat. The Pages middleware sends it only in a server-to-server HTTPS header, and Vercel compares it before dispatching proxied API calls. If either value is missing or mismatched, the proxy fails closed. After setting or rotating the key in both providers, deploy both production environments again so the deployments load the configured values. Merging a commit to `main` triggers the connected production deployments; that does not verify that the two secret values match.

   The browser UI sends same-origin session-authenticated requests to `/api/ai-chat`; Cloudflare Pages proxies production calls to Vercel, and no service Bearer token is embedded in browser code. The separate `/nishaichat/api` and `/nishaichat/api/` endpoints (plus backward-compatible `/tempaichat/api` aliases) are for authorized direct clients and require an explicitly configured encrypted Cloudflare Pages `TEMPAICHAT_API_TOKEN` (1–4,096 characters, no whitespace); there is no built-in default. A high-entropy token of at least 32 characters is recommended but not required. Generate one locally with `openssl rand -hex 32` and distribute it only to authorized clients. Do not commit it, place it in a URL/body/browser bundle, or paste it into chat. The former source-embedded token is compromised; rotate it. Set the optional `VERCEL_AI_URL` as a Cloudflare Pages Function variable to an HTTPS Vercel URL or exact `/api/ai-chat` URL; when unset, the handler uses `https://nishcloudphone.vercel.app/api/ai-chat`. After validating the Bearer token, the handler attaches the trusted-proxy markers and the existing shared `DATABASE_CONNECTION_KEY`; Vercel checks that key before allowing sessionless AI requests, and the Pages relay fails closed if the key is missing. API clients therefore do not need a browser session cookie; site-session cookies are forwarded when present. The protected GET health check verifies the same server-to-server key against Vercel and reports the provider names configured in Vercel, never key values. For a targeted authenticated API smoke test only, adding `"debugProviderFailures": true` to the POST JSON opts into a `provider_diagnostics` SSE event containing provider names, attempt numbers, HTTP status codes, and safe failure categories. If the Pages-to-Vercel relay itself fails before streaming, the same opt-in includes only a safe relay stage/reason/status. Neither diagnostic includes keys, prompts, or upstream response bodies. Normal chat requests remain provider-silent. Keep `DATABASE_CONNECTION_KEY` server-only; if changing `TEMPAICHAT_API_TOKEN`, update the authorized clients to use the same Bearer value. The Pages middleware also replaces any caller-supplied client-IP header with a server-owned header sourced from Cloudflare's `cf-connecting-ip`, allowing the trusted Vercel telemetry handler to count sessions without trusting `x-forwarded-for`.

   Set AI provider credentials as sensitive **Vercel Production secrets** for all AI requests routed through Vercel. The server silently tries configured providers in this order: OpenRouter's free-model pool, Groq, Cerebras, Gemini, OpenAI, DeepSeek, then the legacy Bazaarlink provider. Current defaults include `openrouter/free`; Groq's `openai/gpt-oss-120b`, `qwen/qwen3-32b`, and `meta-llama/llama-4-scout-17b-16e-instruct`; Cerebras' `qwen-3-32b` and `llama-3.3-70b`; Gemini's `gemini-2.5-flash` and `gemini-2.5-flash-lite`; OpenAI's `gpt-4o-mini`; and DeepSeek's `deepseek-reasoner`. Both the Cloudflare `/api/*` proxy and the TempAIChat relay target Vercel, where provider selection and failover use Vercel's own environment secrets. The Pages middleware strips browser-supplied provider-key headers and never forwards Pages provider secrets to Vercel. TempAIChat fails closed if the Vercel relay URL is invalid or unavailable; it never switches to a Pages-only provider pool. Keys are never sent to browser code or included in logs/responses. Redeploy Vercel after changing its provider secrets. Pages previews use the existing relay/auth secrets when needed; provider secrets stay on Vercel.
4. Configure Vercel with Production secrets in **Settings → Variables and Secrets**:
   - `DATABASE_CONNECTION_KEY` — the same random value configured as the Cloudflare Pages Production secret; store it as sensitive.
   - `AIVEN_DATABASE_URL` — the Aiven PostgreSQL connection URI, e.g. `postgres://USER:PASSWORD@HOST:PORT/defaultdb?sslmode=require`.
   - `SESSION_SECRET` — a long random secret (for example, generate one with `openssl rand -hex 32`).
   - `ADMIN_PASSWORD` — the password used to seed the `admin` account on first startup.
   - `GITHUB_TOKEN` — a repository-scoped GitHub fine-grained token for this repo with **Actions: Read and write** permission. It is used to dispatch, list, cancel, and delete cloud-phone workflow runs.
   - `OPENROUTER_API_KEY` — first provider; the server tries the free model pool beginning with `openrouter/free`.
   - `GROQ_API_KEY` — Groq model pool beginning with `openai/gpt-oss-120b`, then `qwen/qwen3-32b` and `meta-llama/llama-4-scout-17b-16e-instruct`.
   - `CEREBRAS_API_KEY` — Cerebras pool beginning with `qwen-3-32b`, then `llama-3.3-70b`.
   - `GEMINI_API_KEY` — Gemini pool beginning with `gemini-2.5-flash`, then `gemini-2.5-flash-lite`.
   - `OPENAI_API_KEY` — OpenAI model `gpt-4o-mini`.
   - `DEEPSEEK_API_KEY` — DeepSeek model `deepseek-reasoner`.
   - `BAZAARLINK_API_KEY` — legacy last-resort provider; the server uses the configured `auto:free` model.

     Store each provider credential as a sensitive Vercel Production secret (or an encrypted Pages secret for direct Pages runtimes). Optional per-provider `*_MODEL` and `*_BACKUP_MODELS` variables can override the models; known deprecated model IDs are ignored. The server silently fails over across configured models and providers.

     Configure only server-side secrets; never add `NEXT_PUBLIC_`/`VITE_` versions, put keys in browser code, or send them from the browser. Production chat calls are authenticated, streamed through the server, and keep provider-specific failures out of user-facing errors. Direct Cloudflare Pages preview/local API calls need their own encrypted Function secrets.

   **Optional plain-text runtime variables** (the code has defaults, but setting them explicitly is fine):
   - `GITHUB_OWNER=Nish12345678910111`
   - `GITHUB_REPO=Robloxstudio`
   - `GITHUB_WORKFLOW=cloud-phone.yml`
   - `GITHUB_API_BASE=https://api.github.com`

   Optional fallback token secrets are `GITHUB_TOKEN_FALLBACK_1`, `GITHUB_TOKEN_FALLBACK_2`, and `GITHUB_TOKEN_FALLBACK_3`. Add them only if you have additional repository-scoped tokens.
5. In the GitHub repository, add the same `AIVEN_DATABASE_URL` as a repository **Actions secret** under **Settings → Secrets and variables → Actions**. The phone workflow needs it to save the viewer URL and password to the owner's database row.
6. Deploy the project. Cloudflare Pages previews on non-`main` branches continue to use the Pages Functions directly; set preview secrets only if previews should access the real database or dispatch real GitHub Actions workflows.

For local Pages development, `npm run dev` applies the compatibility date and `nodejs_compat` flag on the Wrangler CLI; non-production development uses the local Pages handlers. Never commit real credentials. Do not add the HilltopAds loader to Vercel.

## Optional Vercel deployment

Vercel uses `vercel.json` and `npm run vercel:build`. It hosts the shared API handlers and connects directly to the same Aiven database with `AIVEN_DATABASE_URL`; Cloudflare Pages continues to serve its own Vite-built UI. This keeps owner matching, login behavior, and the official noVNC viewer consistent while leaving ads Cloudflare-only.

## Cloud Phone display and input

Android 11 and Android 15 x86_64 run on the standard hosted runner. Android 15 ARM64 uses the native Cuttlefish ARM64 phone build on a self-hosted Linux ARM64 runner with working KVM. Register the runner with its standard labels `self-hosted`, `linux`, and `ARM64`; no custom `kvm` label is needed because the workflow verifies the actual architecture, readable/writable `/dev/kvm`, memory, and vCPU count before starting. Use the `preflight_only` workflow input with Android 15 ARM64 to verify a runner without provisioning a phone. Give the runner passwordless `sudo`, at least 16 GB RAM, and 4 vCPUs for the configured phone profile. Use one dedicated ARM64 runner host per simultaneously running ARM64 phone; the workflow uses Cuttlefish's local ADB endpoint and a shared per-user ADB server. Android Emulator and Cuttlefish run headlessly and mirror only the device display with scrcpy into Xvfb. The official noVNC client over x11vnc/websockify handles viewing and input; emulator host dialogs and controls stay out of the mirrored display.

The SDK/runtime cache reduces repeat startup work after its first successful preparation, but a cold runner cannot start literally instantly.
