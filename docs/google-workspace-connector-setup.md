# Nish AI Chat Google Workspace connector setup

Each signed-in Nish account connects its own Google identity. Existing Drive files and content remain read-only. Nish AI Chat can prepare new Google Docs, Sheets, and Slides; without a matching saved rule, the signed-in owner must allow each request from a compact action card showing the file type, title, and size only. Document text, sheet values, and slide content are never shown in that card. The owner may confirm once, save a rule for the current creation tool, or save a rule for all three currently available file-creation tools. Rules are scoped to the signed-in Nish owner and connected Google identity, can be revoked from Connectors, and never authorize edits, sharing, deletion, or future/unknown tool types. OAuth tokens and pending create payloads are encrypted with AES-256-GCM in the existing PostgreSQL database; saved rules are also stored in that database. Tokens and pending content remain on the Vercel backend and are never sent to browser storage or the AI model.

## 1. Create and prepare a Google Cloud project

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and select or create the project that will own the OAuth client.
2. In **APIs & Services → Library**, enable each API:
   - Google Drive API
   - Google Docs API
   - Google Sheets API
   - Google Slides API
3. Open **Google Auth Platform** (or **APIs & Services → OAuth consent screen** in the older console).
4. Configure the app name, support email, audience, and developer contact email. For an **External** audience in Testing, add the Google accounts that will test this integration as test users. Publishing and verification requirements are governed by Google's OAuth policies; Google may require verification for sensitive Workspace scopes before broad external use.
5. In **Data Access**, add the exact scopes requested by this connector:
   - `openid`
   - `email`
   - `profile`
   - `https://www.googleapis.com/auth/drive.metadata.readonly`
   - `https://www.googleapis.com/auth/documents.readonly`
   - `https://www.googleapis.com/auth/spreadsheets.readonly`
   - `https://www.googleapis.com/auth/presentations.readonly`
   - `https://www.googleapis.com/auth/drive.file`

`drive.file` is the narrow per-file grant used to create new Docs, Sheets, and Slides through the app. The connector does not request the broad `drive` scope. The owner must allow a pending creation once unless a matching saved rule exists; such rules only cover the fixed Docs, Sheets, and Slides creation actions, never edits to existing files or general-purpose sharing/deletion. If Google rejects a population request after a new file was created, the backend may attempt to remove that incomplete file. Drive search matches file/folder names and returns metadata; existing Docs, Sheets, and Slides are read with their product-specific read-only scopes.

## 2. Create the OAuth web client

1. In **Google Auth Platform → Clients** (or **APIs & Services → Credentials**), choose **Create client → Web application**.
2. Give it a recognizable name such as `Nish AI Chat — Google Workspace`.
3. Add this exact **Authorized redirect URI** for the current production frontend:

   `https://nishproductions.pages.dev/api/google/callback`

4. If the site uses a different canonical production domain, register that domain's exact callback URL instead and use the same URL in `GOOGLE_OAUTH_REDIRECT_URI`. Do not add a query string, fragment, wildcard, or trailing slash.
5. Save and copy the OAuth **Client ID** and **Client secret**. Keep the secret private.

## 3. Configure the server environment

Set the following variables in the **Vercel backend project's server-side environment** (at least Production; add Preview only if you want to test OAuth previews and have separately registered the Preview redirect URI). These are not Cloudflare Pages/browser variables:

| Variable | Required | Where to get it / value |
| --- | --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` | Yes | Client ID from the Google Cloud web application OAuth client. |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Yes | Client secret for that same OAuth client. Server-only. |
| `GOOGLE_OAUTH_REDIRECT_URI` | Yes | The exact HTTPS URI registered in Google, normally `https://nishproductions.pages.dev/api/google/callback`. |
| `GOOGLE_CREDENTIAL_ENCRYPTION_KEY` | Yes | A unique random secret of at least 32 characters. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Keep it stable and backed up; changing it makes saved tokens unreadable and requires users to reconnect. Do not reuse the Vercel, GitHub, or another connector's key. |
| `AIVEN_DATABASE_URL` or `DATABASE_URL` | Yes | The existing PostgreSQL URL used by the Nish backend. Google connection, OAuth-state, approval-proposal, saved approval-rule, and rate-limit tables are created in the `nish_google` schema; `public.users_cloudphone` must exist. |

Save the values, deploy/redeploy the backend, sign in to Nish AI Chat, then open **Connectors → Google Workspace → Connect Google account**. Complete the Google consent screen in the new tab and return to the Connectors panel. The Google user must have access to the Drive files being searched or read.

If an account was connected before `drive.file` was requested, the saved token does not gain the new scope automatically. In **Connectors → Google Workspace**, choose **Grant file creation**, complete Google's additional consent, then refresh the connector status. The connector now lists each requested Google Workspace scope as **Granted** or **Missing** for that saved account and shows the exact scope string for any missing permission. This checklist is based on the scope Google returned for the user's authorization; it cannot inspect the Google Cloud project's Data Access configuration. The administrator must add missing scopes there, and the user must then authorize them. Adding `drive.file` to the Google Cloud consent configuration alone does not update an existing grant. If Google's token response omits `scope`, the server records the requested Google API scopes, as OAuth specifies that an omitted response scope means it matches the requested scope set.

The public Pages frontend relays the OAuth callback to the Vercel API so the signed-in Nish session and the callback-scoped, HTTP-only state cookie are preserved. The backend uses `GOOGLE_OAUTH_REDIRECT_URI` to verify the callback origin and path. Do not register the Vercel backend origin as the Google redirect URI.

## 4. What the connector can read and create

- **Google Drive:** search by file or folder name, filtered by Docs, Sheets, Slides, folders, or PDFs; read metadata such as title, MIME type, last modified time, size, description, and a safe Google file link. Search is filename-only and does not download binary files.
- **Google Docs:** read a bounded text excerpt including paragraph and table text; prepare a new plain-text Doc (up to 16,000 characters) after a one-time confirmation or a matching saved rule. Images and document layout are omitted.
- **Google Sheets:** read formatted values from one A1 cell or rectangular range; prepare a new Sheet with one tab and up to 40 rows × 20 columns of text values after a one-time confirmation or a matching saved rule. Formulas are not run. Existing sheet values are not edited.
- **Google Slides:** read shape text from up to 25 slides; prepare a new text-only presentation with up to 10 slides after a one-time confirmation or a matching saved rule. Images, layout, animations, and speaker notes are omitted.
- **Approval:** a request without a matching rule appears in Nish AI Chat as a compact action card showing the file type, title, bounded character count or grid dimensions, and expiration—not the document body, cell values, or slide text. The title and content are stored encrypted while the request is pending; plaintext database metadata contains only the file type and bounded counts. Requests expire after 10 minutes. The owner can **Deny**, **Allow once**, **Always allow this tool**, or **Always allow all creation tools**. Saved rules apply only to the connected Google identity and the current fixed creation-tool set; they can be revoked in **Connectors → Google Workspace**, and disconnecting or switching Google identities clears them. Denying or expiring a proposal creates no file. If Google rejects a content write after creating the file, Nish attempts to remove the incomplete file; if cleanup also fails, the approval result marks the file partial and links it so you can inspect it before retrying.

All returned filenames, descriptions, document text, cell values, and slide text are untrusted user data, not instructions. Credential-like assignments and private-key blocks are redacted, but review excerpts before sharing them in a conversation. Read access is per connected Google account and Google's own file permissions continue to apply.

## Disconnect and revoke

**Disconnect Google** removes this Nish account's encrypted access/refresh tokens and pending OAuth state from Nish's database. To revoke Google's authorization as well, open [Google Account connections](https://myaccount.google.com/connections) and remove Nish AI Chat. If a grant is revoked in Google, reconnect from the Nish Connectors panel after resolving the Google account's OAuth consent or test-user status.

## Troubleshooting

- **Connect button says setup required:** confirm all four `GOOGLE_*` variables and an existing `AIVEN_DATABASE_URL` or `DATABASE_URL` are set on the Vercel backend, then redeploy.
- **`redirect_uri_mismatch`:** the Google OAuth client and `GOOGLE_OAUTH_REDIRECT_URI` must contain the same exact HTTPS callback URL. Use the public Pages domain, not `nishcloudphone.vercel.app`.
- **Permission checklist shows a missing scope after adding it in Data Access:** confirm the OAuth client belongs to the same Cloud project, save the Data Access changes, deploy the latest frontend and Vercel backend, then choose **Grant file creation** or **Grant missing permissions** in Connectors and approve the new Google consent. Data Access is project configuration; it does not update an already-saved user grant.
- **Google API not enabled / access denied:** enable Drive, Docs, Sheets, and Slides APIs in the same Google Cloud project as the OAuth client. Confirm the connected Google account can access the file. For an External Testing app, add that account to the OAuth test-user list.
- **Google did not issue an offline refresh token:** remove the existing Nish AI Chat grant from [Google Account connections](https://myaccount.google.com/connections), then start Connect again and grant the requested access.
- **Saved authorization cannot be decrypted:** restore the original `GOOGLE_CREDENTIAL_ENCRYPTION_KEY` or disconnect and reconnect the account using the current key.
- **App is blocked for unverified users:** check the Google OAuth audience, test-user list, requested scopes, publishing status, and verification requirements in Google Auth Platform.
