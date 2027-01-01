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

The user-facing maximum is 45 MiB per file, sent as 3 MiB provider objects (up to 15 per logical file). Downloads verify each chunk and stream the reassembled file. Aiven stores owner/share metadata, provider account aliases and IDs, chunk manifests and hashes, and encrypted GoFile direct-link metadata—not bytes or plaintext passwords. There is no app-level file-count cap; provider quotas still apply.

## Provider capability notes

GoFile's API documentation describes bearer-token authentication and the `upload.gofile.io/uploadfile` upload endpoint. It marks direct links as a Premium feature; this implementation creates a direct link per stored object so it can safely reassemble chunks behind the app's password, expiry, and revocation checks. Every GoFile key used for File Share therefore needs an account that can create direct links. The app recognizes GoFile's `error-notPremium` response and reports that requirement.

BuzzHeavier uses the account-folder, authenticated upload, delete, and `HX-Redirect` download flow. Its provider behavior and anti-bot handling should be validated against the account before production reliance. Test each configured key with a small upload, share download, revocation, and deletion. The app does not silently copy a failed upload to another account.
