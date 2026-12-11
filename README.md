# Nigeria Oil & Gas Tax Intelligence

Web app built from the single-file prototype: a public landing page with tiers, subscription requests, a subscriber portal with tier-gated briefs, and an admin console (revenue gauge, activate/pause subscribers, publish/unpublish/delete briefs).

## Run

Needs Node 22.13 or newer (uses the built-in `node:sqlite`; no npm packages).

```
npm start            # http://localhost:3000
```

| Env var          | Purpose                                              | Default                 |
|------------------|------------------------------------------------------|-------------------------|
| `ADMIN_PASSWORD` | Admin console passcode (required in production)      | `admin-dev-only` in dev |
| `PORT`           | HTTP port                                            | `3000`                  |
| `DATA_DIR`       | Where `app.db` (SQLite) is kept; mount a volume here | `./data`                |
| `NODE_ENV`       | `production` turns on Secure cookies and requires `ADMIN_PASSWORD` | |

## What changed from the prototype

- Data lives in a server-side SQLite database instead of browser storage, so it persists and is shared properly.
- The admin passcode is no longer in the page source; it is an env var checked on the server, with session cookies and login throttling.
- Subscribers set a password when they request access; the portal no longer lets anyone in by typing an email.
- Tier gating happens on the server: the public home page shows only the first paragraph of each brief, and full briefs are sent only to active subscribers of a high enough tier.
- The seed brief now actually appears (the prototype only seeded it when storage threw an error).
- Admin extras: search/filter subscribers, drafts, unpublish, delete.

## Not done yet

- Online payment (Paystack/Flutterwave) — activation is still manual by the admin.
- Email (confirmation, password reset, new-brief alerts).

## Deployment (Railway)

Deployed on Railway as project `ng-oilgas-tax-intelligence`, service `web`:
https://web-production-65732873.up.railway.app

- Volume `app-data` mounted at `/data` holds the SQLite database.
- Variables: `NODE_ENV=production`, `DATA_DIR=/data`, `PORT=8080`, and `ADMIN_PASSWORD` (set in the dashboard; admin stays locked until it is).
- Manual deploy from this folder: `railway up --service web`.
