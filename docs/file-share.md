# File Share deployment notes

File Share uses the trusted Vercel API relay. Cloudflare Pages forwards `/api/file-share/*` to Vercel on the production branch; non-production Pages deployments fail closed. Provider credentials belong only in Vercel environment variables—never in Cloudflare Pages, browser code, Aiven, or the repository.

## Vercel environment variables

### Provider keys

Configure one comma-separated variable. The key name selects the provider and also becomes the safe account label shown in the File Share server picker. The value after the first `=` is the secret token/account ID.

```text
FILE_SHARE_API_KEYS=buzzheavier=bh_key_from_account,gofile.io=gofile_api_token,buzzheavier2=second_bh_key,gofile.io2=second_gofile_api_token
```

Add as many uniquely named entries as needed; the app does not impose an account-count cap (the Vercel environment-variable size limit still applies). BuzzHeavier aliases can use `buzzheavier`, `buzzheavier2`, `buzzheavier3`, or labels such as `buzzheavier-work`. GoFile aliases can use `gofile.io`, `gofile.io2`, `gofile.io3`, or labels such as `gofile.io-backup` (`gofile` is accepted too). Alias suffixes may contain letters, digits, periods, underscores, and hyphens. Names are case-insensitive and must be unique. Separate entries with commas; whitespace around entries is ignored. Do not include commas inside a token. The app returns provider names and aliases to the signed-in owner UI, never token values.

Keep an alias assigned to the same provider account while files uploaded with that alias still exist. The alias is saved with each file so downloads and deletion use the right account; removing it or pointing it at a different account can make those files inaccessible. Rotating a token for the same account is okay.

### Existing app configuration

- `AIVEN_DATABASE_URL` or `DATABASE_URL` — the existing Aiven PostgreSQL connection string. Aiven stores metadata only, never file contents.
- `DATABASE_CONNECTION_KEY` — existing Pages-to-Vercel relay secret. Keep the same value in Cloudflare Pages and Vercel, at least 32 bytes, and do not rotate casually.
- `SESSION_SECRET` — existing account-session secret, if configured. File Share uses it for signing when present; otherwise it uses `DATABASE_CONNECTION_KEY`.
- `FILE_SHARE_LINK_ENCRYPTION_KEY` — recommended dedicated, stable secret (at least 32 bytes) for encrypting GoFile direct-download URLs in the metadata manifest. If omitted, File Share falls back to `SESSION_SECRET` or `DATABASE_CONNECTION_KEY`. Keep it unchanged while GoFile files using it exist.

### Optional GoFile upload region override

GoFile uploads default to its documented `https://upload.gofile.io/uploadfile` endpoint. To pin a region, set one of these optional Vercel variables:

- `GOFILE_UPLOAD_HOST=upload-ap-sgp.gofile.io`
- `GOFILE_UPLOAD_BASE_URL=https://upload-ap-sgp.gofile.io`

Use a real GoFile upload host under `gofile.io`. Do not add a trailing `/uploadfile` unless using the base URL form; the app appends that endpoint itself.

The user-facing maximum is 45 MiB per file, sent as 3 MiB provider objects (up to 15 per logical file). Downloads verify each chunk and stream the reassembled file. Owner downloads and generated public-share links run their same-origin Cloudflare download page in an off-screen, hidden iframe, then trigger the browser download without opening a visible tab. Small files use the relay's bounded full-response recovery path; larger files are verified in 3 MiB chunks. Provider pages are never opened in the browser, so GoFile/BuzzHeavier URLs stay server-side and users continue to see the Cloudflare site. Aiven stores owner/share metadata, provider account aliases and IDs, chunk manifests and hashes, and encrypted GoFile direct-link metadata—not bytes or plaintext passwords. There is no app-level file-count cap; provider quotas still apply.

## Provider capability notes

GoFile uses bearer-token authentication, the `upload.gofile.io/uploadfile` upload endpoint, and the authenticated `/contents/{id}` metadata endpoint for ordinary file links. Upload success does not depend on GoFile's Premium-only direct-link creation: File Share stores the provider object ID even when a link lookup is temporarily unavailable, then resolves and verifies the normal content link when downloading. Existing encrypted direct-link metadata remains supported; the Premium direct-link endpoint is only a compatibility fallback when GoFile does not return a usable content link. If an account withholds both download methods, the upload remains correctly listed and the download returns a clear provider-capability error rather than misreporting the upload as failed.

BuzzHeavier uses the account-folder, authenticated upload, delete, and `HX-Redirect` download flow. File Share now tries the usual GET handshake and falls back to HEAD for provider versions that only expose the redirect there; raw bytes are still size- and hash-verified before delivery. Its provider behavior and anti-bot handling should be validated against the account before production reliance. Test each configured key with a small upload, share download, revocation, and deletion. The app does not silently copy a failed upload to another account.
