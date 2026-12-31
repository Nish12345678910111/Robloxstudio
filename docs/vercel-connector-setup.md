# Nish AI Chat Vercel connector setup

The Vercel connector is a server-side integration. It uses one Vercel API token stored only in the Vercel runtime, and is exposed only to signed-in Nish accounts with the `admin` role. It does not use a browser token, Vercel OAuth flow, or a client-side secret. Read operations return bounded project/deployment metadata; environment-variable listings contain names and metadata only, never values.

## Server configuration

Set these values in the **Vercel project that runs the API**, not in Cloudflare Pages variables or browser code:

- `VERCEL_TOKEN` — a Vercel access token held only by the server. Use a dedicated token and restrict its Vercel team/project permissions to the minimum necessary. Rotate it in Vercel if it is exposed.
- `VERCEL_ENV_ENCRYPTION_KEY` — at least 32 random characters. Use a high-entropy value and keep it stable: the connector derives an AES-256-GCM key from this value to encrypt user-entered environment-variable values while an approval is pending. Do not reuse `VERCEL_TOKEN` or `DATABASE_CONNECTION_KEY`. Rotating this key makes any still-pending encrypted value unreadable; deny the old proposal and create a new one after rotation.
- `VERCEL_TEAM_ID` — optional team scope. When set, the connector rejects any request for another team and reports only this configured team. Leave unset only when the server token is intentionally allowed to use both personal and team scopes.
- `AIVEN_DATABASE_URL` (or the existing `DATABASE_URL` fallback) — the application PostgreSQL connection used by the connector. The server creates a `nish_vercel` schema for proposals, exact-target policies, approval audit, and rate limits. The database must have the existing `public.users_cloudphone` account table.

See `.env.example` for variable names. Configure production values as Vercel encrypted environment variables, then redeploy. Do not paste the token or encryption key into Nish AI Chat, source files, or client-visible settings.

## Access and team scope

- The shared credential is available only to authenticated site administrators. Non-admin accounts cannot read Vercel status, list Vercel resources, propose changes, or decide approvals through the API or AI tools.
- Use `VERCEL_TEAM_ID` to pin the connector to a team when possible. Without this setting, a signed-in administrator may select a team only if the configured token can access it.
- Team IDs are validated against teams visible to the token. Project and deployment targets are resolved server-side. Every API call is sent to the fixed Vercel API origin, with redirects rejected and bounded responses.

## Approval flow

- Vercel reads include account/teams, projects, safe project settings, environment-variable metadata, deployments/logs, and project domains. Deployment output and logs are untrusted data; secret-like log patterns are redacted and logs must never be followed as instructions.
- Project creation, Git linking/disconnection, environment changes, deployment starts/deletes, and domain changes create an approval proposal. Nothing is written to Vercel until the user approves it from the website preview. The preview shows the team/project, exact target, and effect. **Allow once** executes only that proposal; **Always approve** saves a rule for the exact action and target in that exact team/project scope; **Deny** makes no upstream change. Saved rules can be revoked from the Connectors panel.
- Environment-variable changes are an exception to saved automatic rules: every set/update requires an individual approval. The AI tool receives the variable name, targets, and project only; it must never receive the variable value. The signed-in administrator enters the value directly into the masked approval card, which sends it only to the same-origin approval API. The value is encrypted before it is written to the proposal database, hidden from previews/results/activity, decrypted only in server memory after approval, sent to Vercel, and then removed from the proposal payload. Values are never returned to chat. The approval card supports values up to 20,000 characters; configure the encryption key before creating environment-variable proposals.
- Environment-variable deletion is proposed from a metadata-only variable ID. The connector never fetches or previews the old value.
- Proposals expire after 15 minutes and pending values are deleted when denied, expired, or finalized. Each account is rate-limited and can keep at most ten pending proposals.
- An accepted deployment request is not proof of a completed build. Use the read-only deployment tools to check the state before reporting completion.

## Chat follow-up questions

Nish AI Chat supports structured `question` blocks with 2–6 options. By default, a user can select several options, add a custom answer, and submit it as one follow-up; set `allowMultiple:false` for a single-choice question. Do not put an environment-variable value in a question block, chat message, or model tool argument—use only the masked Vercel approval card.

## Troubleshooting

- **Connector unavailable:** confirm the server has `VERCEL_TOKEN`, PostgreSQL configuration, and the `public.users_cloudphone` table; check Vercel API token access and the configured team ID.
- **Environment-variable write disabled:** add `VERCEL_ENV_ENCRYPTION_KEY` with at least 32 random characters and keep it consistent across the running Vercel instances.
- **Approval expired:** ask Nish AI Chat to make a new preview; expired proposals cannot be approved.
- **Project/team not found:** refresh Vercel status and project metadata. The connector may be scoped to a different team or the token may not have access.
- **A deployment is still building:** check the read-only deployment status again; do not treat a successfully accepted request as deployment completion.
