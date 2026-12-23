# MAMA WEB — starter MVP

A starter Cloudflare Worker for publishing static websites from ZIP files.

## What it does
- Publishes a static site from a ZIP (5 MB, 100 files, 20 MB unzipped) at `/s/<id>/`.
- Gives the owner a one-time delete key (`/manage`).
- Has Privacy, Terms, Refunds and Report pages.
- Protects with Turnstile, per-minute and daily limits, and sandboxed uploaded sites.

## Limitations
- Uploaded sites are sandboxed: they cannot use cookies or localStorage.
- No automatic malware or phishing scanning. Read reports and remove bad sites.
- The daily cap uses KV, which is not atomic, so parallel requests can slightly exceed it.
- A separate domain for uploaded sites would be stronger isolation.

## Admin
Set a long random secret (32+ characters): `npx wrangler secret put ADMIN_TOKEN`

    curl -H "Authorization: Bearer $ADMIN_TOKEN" https://YOUR-HOST/api/admin/reports
    curl -X DELETE -H "Authorization: Bearer $ADMIN_TOKEN" https://YOUR-HOST/api/sites/SITE_ID

Sites published by the old version have no delete key; only the admin can delete them.

## Deploy (requires a computer or Cloudflare-supported development environment)
1. Create a Cloudflare account.
2. Install Node.js and npm.
3. Download and unzip this project.
4. Run `npm install`.
5. Create an R2 bucket named `mama-web-sites`.
6. Create a KV namespace and replace `REPLACE_WITH_KV_NAMESPACE_ID` in `wrangler.toml`.
7. Create a Turnstile widget for your deployment hostname. Put its site key in `TURNSTILE_SITE_KEY`.
8. Add the secret with: `npx wrangler secret put TURNSTILE_SECRET_KEY`
9. Set `ADMIN_TOKEN` (see Admin), fill in the footer details in `wrangler.toml`.
10. Run `npm audit`, then `npx wrangler deploy`.

For local development, run `npm run dev` after configuring bindings and secrets.

## ZIP format
The ZIP must contain `index.html` at its root, plus any CSS, JavaScript and image assets referenced by that page.
