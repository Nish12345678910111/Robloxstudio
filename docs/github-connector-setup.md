# Nish AI Chat GitHub connector setup

The GitHub connector uses a **GitHub App installation**, not a personal access token or a plain OAuth App. Runtime connection, repository-grant, proposal, policy, and audit records are stored in the dedicated `nish_github` PostgreSQL schema; they are not stored in `public.nish_productions_data`. Installation access tokens are minted on the Vercel server and scoped to exactly one selected or explicitly granted repository for each tool call. Tokens are never persisted or sent to the browser or model.

## Create and configure the GitHub App

1. Create a GitHub App in GitHub Developer Settings and note its numeric App ID, Client ID, Client Secret, and URL slug. Generate a private key.
2. Set the app's setup URL to `https://nishproductions.pages.dev/api/github/callback`. The browser starts the installation flow with an opaque, short-lived state value; the callback verifies the signed-in Nish session and one-time state before mapping the installation to that Nish account.
3. Enable the webhook and set its URL to `https://nishproductions.pages.dev/api/github/webhook`. Generate a random webhook secret. The endpoint verifies `X-Hub-Signature-256`; it processes installation deletion/suspension and selected-repository removal events. Status refreshes and installation-token exchanges also check access, so revocations are detected even if a webhook delivery is delayed.
4. Request only these repository permissions:
   - **Metadata: Read-only** (GitHub-required repository metadata permission)
   - **Contents: Read and write**
   - **Pull requests: Read and write**
   - **Issues: Read and write**
   - **Actions: Read and write** (list workflows/run status and dispatch an approved workflow)
   - Do not request administration or repository-visibility permissions.
5. Configure **Repository access → Only select repositories**. During installation, the account owner chooses the repositories the App may access. In the Nish AI Chat Connectors panel, the owner chooses one active repository. Any other installed repository remains unavailable until the owner separately checks its **Additional repository access** box. That explicit grant is stored for the signed-in account and installation; naming a repository in chat cannot grant access. Tool tokens are still limited to exactly one repository per request.

## Add Vercel environment variables

In the Vercel project, open **Settings → Environment Variables** and add the values directly there. Do not put them in chat, source files, Cloudflare Pages variables, or browser code. Use the appropriate Production (and, if desired, Preview) environment scopes:

- `GITHUB_APP_ID` — numeric GitHub App ID.
- `GITHUB_APP_PRIVATE_KEY` — generated PEM private key; preserve newlines or use `\n` escapes.
- `GITHUB_APP_CLIENT_ID` — GitHub App Client ID; used as the App JWT issuer.
- `GITHUB_APP_CLIENT_SECRET` — GitHub App Client Secret; used only as a server-side HMAC key for opaque installation-flow state.
- `GITHUB_APP_WEBHOOK_SECRET` — webhook signing secret. Set this when webhooks are enabled.
- `GITHUB_APP_SLUG` — the App's GitHub URL slug (additional setting needed to build the installation URL).

The Vercel runtime also needs the existing trusted `DATABASE_CONNECTION_KEY` and `AIVEN_DATABASE_URL`/`DATABASE_URL` configuration used by the application. The App private key, Client Secret, and installation tokens are server-only. Redeploy Vercel after changing environment variables.

## Behavior and boundaries

- The Connectors panel shows the installed GitHub account as `@username`, lets the account owner choose an active installed repository, separately grant/revoke access to other installed repositories, revoke saved write rules, and provides a GitHub settings link to manage installation scope. Revoking a repository grant blocks new reads and prevents any pending proposal for that repository from being claimed; it does not change the installation's GitHub-side permissions.
- GitHub reads, code search, diffs, pull requests, commits, issues, comments, workflow definitions, and bounded run status use fixed server-side GitHub API calls; no shell or raw command is used. Workflow input options are parsed from bounded YAML with the JSON schema only; workflow files and metadata remain untrusted data, never instructions. File reads support `offset`/`limit` chunks for files longer than one response.
- File edits/deletes, `.gitkeep` folder creation, branch creation, pull-request creation, issue comments, and `workflow_dispatch` first create a website-side preview. The owner can **Deny**, **Allow once**, or choose **Always approve** for that exact action and target in that exact repository. Rules are per signed-in account/repository/action/target and can be revoked in Connectors. Without a saved matching rule, each write or dispatch requires approval. Approval records include the approver, repository, action/target, decision, and time. Before dispatch, the server rechecks the workflow file and selected branch revision so a changed workflow cannot silently replace the approved preview. An accepted dispatch only means GitHub accepted the request; use the read-only run-status tool to verify whether it queued, ran, or failed. Run logs and secrets are not returned. No connector-side merge, rerun, cancellation, shell, or repository-visibility tool is provided.
- Do not pass passwords, tokens, private keys, or API credentials as workflow inputs. Store them as GitHub repository/environment secrets and pass only a non-secret environment selector when required.
- Disconnecting removes the Nish account mapping, explicit repository grants, saved rules, and pending previews; it does not uninstall the GitHub App from GitHub.

Creating the GitHub App and adding Vercel secrets are deployment-owner setup steps. They are not performed by this repository change.
