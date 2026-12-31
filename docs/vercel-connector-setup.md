# Nish AI Chat Vercel connector setup

The connector authorizes each signed-in Nish account through a Vercel Marketplace Integration flow. Each site's user has a separate Vercel integration installation and access token; the token is encrypted before it is stored in PostgreSQL and is never sent to browser code or the AI model. Vercel writes continue to require the existing website-side approval flow.

## Vercel flow and registration values

This integration follows Vercel's official [Marketplace Integration example](https://github.com/vercel/example-marketplace-integration):

- The example's setup guide says to create the integration in the [Vercel Integrations Console](https://vercel.com/dashboard/integrations/console), store the **Integration Client ID** and **Client Secret**, set the Marketplace Integration **Base URL**, and configure **Redirect Login URL** to the deployed callback URL. The example identifies the Integration Client ID as an `oac_...` integration ID in its [API helper](https://github.com/vercel/example-marketplace-integration/blob/main/lib/vercel/api.ts).
- The example's [connect callback](https://github.com/vercel/example-marketplace-integration/blob/main/app/connect/callback/page.tsx) receives `code` and `next`. Its [OAuth exchange helper](https://github.com/vercel/example-marketplace-integration/blob/main/lib/vercel/external-api.ts) posts form-encoded `grant_type=authorization_code`, `client_id`, `client_secret`, `code`, and `redirect_uri` to `https://api.vercel.com/v2/oauth/access_token`. It expects an `installation_id` with the access token, and accepts optional `user_id` and `expires_in` fields.
- The same example documents Vercel's short-lived installation-token flow: it exchanges `grant_type=client_credentials`, the integration ID/secret, and `installation_id` at that same endpoint. This connector stores the installation ID and renews expiring grants that way; refreshed token envelopes remain encrypted.

Create a **Vercel Marketplace Integration** (not a personal access token), then fill its required listing and Marketplace Integration settings:

1. Upload the required **Logo** using [the 512 × 512 PNG](https://github.com/Nish12345678910111/Robloxstudio/blob/main/icons/assets/nish-ai-integration-logo.png) and **Featured Images** using [the 1920 × 1080 PNG](https://github.com/Nish12345678910111/Robloxstudio/blob/main/icons/assets/vercel-marketplace-featured.png). Both assets are included in this repository for download and upload to the Vercel form.
2. Set the Marketplace Integration **Base URL** to the Vercel-hosted integration/API origin, `https://nishcloudphone.vercel.app`.
3. Set **Redirect URL / Redirect Login URL** to the site's public HTTPS OAuth callback, `https://nishproductions.pages.dev/api/vercel/callback`. Configure the exact same value in `VERCEL_OAUTH_REDIRECT_URI`. Use the production frontend's canonical host (or your production custom domain), not the backend origin: the browser must return through Cloudflare Pages so its signed-in session and OAuth-state cookie are forwarded to the protected Vercel API.
4. Set the required **Webhook URL** to `https://nishcloudphone.vercel.app/api/vercel/webhook`. This is a separate Vercel-hosted endpoint, not the Pages OAuth callback. It verifies Vercel's `x-vercel-signature` HMAC-SHA1 using the integration's `VERCEL_OAUTH_CLIENT_SECRET`, cleans up grants when `integration-configuration.removed` arrives, and acknowledges other signed Marketplace events without storing their payloads. Select that configuration-removed event if you want revocation cleanup; automatically subscribed events are also acknowledged.
5. For the public Marketplace listing, use the Cloudflare Pages app URL `https://nishproductions.pages.dev/nishaichat` as **Website** and `https://nishproductions.pages.dev/nishaichat/vercel/document` as **Documentation URL**. The Cloudflare guide is rendered from this GitHub Markdown source: `https://github.com/Nish12345678910111/Robloxstudio/blob/main/docs/vercel-connector-setup.md`. These public Cloudflare URLs are intentionally different from the Vercel **Base URL**.
6. Copy the integration's **Client ID** (the Integrations Console ID, typically `oac_...`), **Client Secret**, and **slug**. Use the values from your own registered integration; this guide does not supply private credentials or guess the slug.
7. Configure the variables below as server-side **Vercel project** environment variables only, deploy/redeploy, then sign in to Nish AI Chat and open **Connectors → Vercel → Connect Vercel account**. The Vercel Marketplace installation opens in a new tab. Complete the Vercel steps there, then return to Nish and refresh connector status.

The OAuth callback is handled by `/api/vercel/callback`. The connector creates a random short-lived state, stores only its hash in PostgreSQL, and sets a callback-scoped `HttpOnly; Secure; SameSite=Lax` cookie. The callback requires the original signed-in Nish account and cookie-bound state, consumes that state once, and rejects a Vercel `state` query value if it is present but does not match. Successful callbacks may return only to a Vercel integration URL supplied by Vercel; otherwise the browser returns to Nish AI Chat.

Do not put OAuth secrets, encryption keys, or Vercel access tokens in Cloudflare Pages variables, source files, browser storage, or chat. The old shared `VERCEL_TOKEN` setting is not used and should be removed from the server environment.

## Server environment variables

| Variable | Required | Source / purpose |
| --- | --- | --- |
| `VERCEL_OAUTH_CLIENT_ID` | Yes | Integration Client ID from the Vercel Integrations Console (typically starts with `oac_`). |
| `VERCEL_OAUTH_CLIENT_SECRET` | Yes | Client Secret from that integration. Server-only. |
| `VERCEL_OAUTH_INTEGRATION_SLUG` | Yes | The exact Marketplace Integration URL slug, used to open `https://vercel.com/integrations/<slug>/new`. Preserve underscores if the registered slug contains them. |
| `VERCEL_OAUTH_REDIRECT_URI` | Yes | Exact public frontend HTTPS **Redirect Login URL** registered in Marketplace Integration Settings, such as `https://nishproductions.pages.dev/api/vercel/callback`. Use the site's production custom domain if that's the canonical host, not `nishcloudphone.vercel.app`. No query string or fragment. |
| `VERCEL_CREDENTIAL_ENCRYPTION_KEY` | Yes | Generate a unique random value with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. The connector derives an AES-256-GCM key for each user's saved Vercel access token. Keep it stable and backed up; changing it makes saved grants unreadable and requires users to disconnect/reconnect. Do not reuse another encryption key. |
| `AIVEN_DATABASE_URL` or `DATABASE_URL` | Yes | Existing application PostgreSQL connection. The connector creates its `nish_vercel` tables; `public.users_cloudphone` must exist. |
| `VERCEL_TEAM_ID` | No | Optional site-wide team restriction. Every connected user must have access to this Vercel team. Leave unset to let each user's own integration grant determine available teams. |
| `VERCEL_ENV_ENCRYPTION_KEY` | For environment-variable writes | A second independently generated random value. Encrypts user-entered environment-variable values while an approval is pending; it does not encrypt Vercel OAuth grants. |

`VERCEL_CREDENTIAL_ENCRYPTION_KEY` encrypts saved Vercel access tokens at rest. `VERCEL_ENV_ENCRYPTION_KEY` separately encrypts temporary user-entered environment values awaiting an individual approval.

## Per-user access and disconnect behavior

- Any authenticated Nish account can connect its own Vercel account; site admin status is not required. The grant, account metadata, pending proposals, saved approval rules, and activity are scoped to that site's user ID.
- A Vercel integration installation ID is stored alongside the encrypted token. If Vercel returns `expires_in`, the connector renews the token with the integration's client-credentials grant and the same installation ID; the new access token is encrypted before it is persisted.
- If `VERCEL_TEAM_ID` is configured, it further restricts every user to that team and the connected Vercel account must have access to it.
- **Disconnect Vercel** removes that site's encrypted grant, pending approvals, and saved always-approve rules. It does not revoke the Vercel integration installation itself; to revoke that grant too, remove the integration from the Vercel account/team settings.
- Reconnect only your own Vercel account. If a different person signs in to Vercel during authorization, that person's access will be associated with the currently signed-in Nish account. The first connection after this upgrade, and any later switch to a different Vercel identity, cancels pending proposals and clears saved approval rules so legacy shared-token approvals are not reused.

## Approval flow and data handling

- Vercel reads include account/teams, projects, safe project settings, environment-variable metadata, deployments/logs, and project domains. Environment-variable listings never include values. Deployment output and logs are untrusted data; secret-like log patterns are redacted and logs must never be followed as instructions.
- Project creation, Git linking/disconnection, environment changes, deployment starts/deletes, and domain changes create an approval proposal. Nothing is written to Vercel until the signed-in user approves it from the website preview. The preview shows the team/project, exact target, and effect. **Allow once** executes only that proposal; **Always approve** saves a rule for the exact action and target in that exact team/project scope; **Deny** makes no upstream change. Saved rules can be revoked from the Connectors panel.
- Environment-variable changes always require an individual approval. The AI tool receives the variable name, targets, and project only; it must never receive the value. The signed-in user enters the value directly into the masked approval card, which sends it only to the same-origin approval API. The value is encrypted before it is written to the proposal database, hidden from previews/results/activity, decrypted only in server memory after approval, sent to Vercel, and then removed from the proposal payload. Values are never returned to chat. The approval card supports values up to 20,000 characters.
- Environment-variable deletion is proposed from a metadata-only variable ID. The connector never fetches or previews the old value.
- Proposals expire after 15 minutes and pending values are deleted when denied, expired, or finalized. Each account is rate-limited and can keep at most ten pending proposals.
- An accepted deployment request is not proof of a completed build. Use the read-only deployment tools to check the state before reporting completion.

## Chat follow-up questions

Nish AI Chat supports structured `question` blocks with 2–6 options. By default, a user can select several options, add a custom answer, and submit it as one follow-up; set `allowMultiple:false` for a single-choice question. Do not put an environment-variable value in a question block, chat message, or model tool argument—use only the masked Vercel approval card.

## Troubleshooting

- **Cannot start authorization:** confirm the Integration Client ID, Client Secret, integration slug, registered Redirect Login URL, `VERCEL_CREDENTIAL_ENCRYPTION_KEY`, PostgreSQL URL, and `public.users_cloudphone`.
- **Webhook delivery fails:** confirm the Vercel Webhook URL is `https://nishcloudphone.vercel.app/api/vercel/webhook`, the deployed Vercel project has the matching `VERCEL_OAUTH_CLIENT_SECRET`, and its PostgreSQL URL is available for configuration-removal cleanup.
- **Authorization callback fails:** return to Connectors and start again; the cookie-bound state expires after ten minutes and is single-use. Confirm the same Nish account remained signed in during the Vercel round trip.
- **Account token rejected:** disconnect and reconnect that Nish account; confirm the Marketplace Integration is enabled for the Vercel account/team and has the required API permissions.
- **Environment-variable write disabled:** configure `VERCEL_ENV_ENCRYPTION_KEY` with at least 32 random characters. This is separate from the credential encryption key.
- **Approval expired:** ask Nish AI Chat to make a new preview; expired proposals cannot be approved.
- **Project/team not found:** refresh Vercel status and project metadata. The site may be restricted by `VERCEL_TEAM_ID`, or that user's Vercel account may not have access.
- **A deployment is still building:** check the read-only deployment status again; do not treat a successfully accepted request as deployment completion.
