# Nigeria Oil & Gas Tax Intelligence

Web app built from the single-file prototype: a public landing page with tiers, subscription requests, a subscriber portal with tier-gated briefs, and an admin console (revenue gauge, activate/pause subscribers, publish/unpublish/delete briefs).

## Run

Needs Node 22.13 or newer.

```
npm install
npm start            # http://localhost:3000
```

Data is stored in Postgres. Locally, without `DATABASE_URL`, the app runs an embedded Postgres (PGlite) under `./data`, so no database install is needed.

| Env var          | Purpose                                              | Default                 |
|------------------|------------------------------------------------------|-------------------------|
| `ADMIN_PASSWORD` | Admin console passcode (required in production)      | `admin-dev-only` in dev |
| `PORT`           | HTTP port                                            | `3000`                  |
| `DATABASE_URL`   | Postgres connection string (production)              | embedded dev database   |
| `DATA_DIR`       | Local dev database folder; also where a legacy SQLite `app.db` is imported from | `./data` |
| `NODE_ENV`       | `production` turns on Secure cookies and requires `ADMIN_PASSWORD` | |

## What changed from the prototype

- Data lives in a server-side SQLite database instead of browser storage, so it persists and is shared properly.
- The admin passcode is no longer in the page source; it is an env var checked on the server, with session cookies and login throttling.
- Subscribers set a password when they request access; the portal no longer lets anyone in by typing an email.
- Tier gating happens on the server: the public home page shows only the first paragraph of each brief, and full briefs are sent only to active subscribers of a high enough tier.
- The seed brief now actually appears (the prototype only seeded it when storage threw an error).
- Admin extras: a formatting editor for briefs (headings, bold, italic, underline, lists; pasted Word/Google Docs text is cleaned), search/filter subscribers, drafts (editable until published), unpublish, delete, password reset, and backup download/restore.

## Not done yet

- Online payment (Paystack/Flutterwave) — activation is still manual by the admin.
- Email (confirmation, password reset, new-brief alerts).

## Deployment (Railway)

Deployed on Railway as project `ng-oilgas-tax-intelligence`, service `web`:
https://web-production-65732873.up.railway.app

- Data lives in the project's `Postgres` service; `web` gets `DATABASE_URL=${{Postgres.DATABASE_URL}}` over Railway's private network.
- On first start against an empty Postgres, the app copies any legacy SQLite data from `DATA_DIR/app.db` (the old `app-data` volume at `/data`), keeping IDs, passwords and sessions.
- Variables: `NODE_ENV=production`, `DATA_DIR=/data`, `PORT=8080`, `DATABASE_URL`, and `ADMIN_PASSWORD` (set in the dashboard).
- Pushing to `main` on GitHub deploys automatically.
- Scaling out: once the `app-data` volume is detached, the number of `web` replicas can be raised. Sessions are in Postgres, so users stay signed in across copies; the login-attempt limit is counted per copy.

## Backups

Railway's automatic backups need its Pro plan. Until then, use **Admin → Backup → Download backup** regularly (weekly) and keep the JSON files somewhere safe: they contain subscriber details and password hashes. **Restore from backup** replaces all subscribers and briefs with the file's contents in one transaction; subscribers are signed out, the admin session is kept.
