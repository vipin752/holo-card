# Holo Card

A shareable digital holographic business card for B2B. A client sends one link
on WhatsApp; when a customer opens it they see a styled card, and — with their
consent — the app captures their location, analyses the surrounding area
(hospitals, bus stops, landmarks) and scores it as a business opportunity. Every
visit lands on a private dashboard, with an optional email alert per lead.

> Location is **consent-based only**. There is no silent tracking. See
> `PROJECT_PROMPT.md` for the full specification and constraints.

---

## Local development

### Prerequisites
- **Node.js 18 or newer** (`node -v` to check) — https://nodejs.org

### Setup & run
```bash
# 1. Install dependencies
npm install

# 2. Start the server
npm start

# 3. Open in a browser
#    Card:      http://localhost:3000/c/pietrader
#    Card image http://localhost:3000/og/pietrader.png
#    Dashboard: http://localhost:3000/admin?key=change-me
#    Version:   http://localhost:3000/version
```

On Windows you can also double-click **`start-windows.bat`** (it runs
`npm install` on first use, then `npm start`).

> **Note on location:** browsers only allow geolocation over HTTPS, so the
> location prompt will not work on `http://localhost` from a phone. Test the
> location flow after deploying (which gives you an HTTPS URL), or use a tunnel
> such as `cloudflared tunnel --url http://localhost:3000` for a temporary
> HTTPS link.

### Environment variables (all optional for local dev)
| Variable | Purpose | Default |
|---|---|---|
| `PORT` | Port to listen on | `3000` |
| `ADMIN_KEY` | Dashboard password (`/admin?key=...`) | `change-me` |
| `RADIUS_METERS` | Area analysis radius | `1500` |
| `DATABASE_URL` | Postgres connection string; file fallback if unset | _(file)_ |
| `GEOAPIFY_API_KEY` | Primary map/places source (recommended on cloud hosts; Overpass fallback) | _(Overpass only)_ |
| `OVERPASS_TIMEOUT_MS` | Per-attempt timeout for map lookups | `8000` |
| `RESEND_API_KEY` | Enable email alerts (with `ALERT_EMAIL`) | _(off)_ |
| `ALERT_EMAIL` | Where lead alerts are sent | _(off)_ |
| `ALERT_FROM` | Email sender (free-mail domains auto-ignored) | Resend test sender |
| `EMAIL_GRACE_SECONDS` | Wait for name/phone before emailing | `45` |
| `VISITOR_COOKIE_SECRET` | **Phase 2:** secret used to sign the anonymous visitor cookie | falls back to `ADMIN_KEY` |

> **Phase 2 needs a real database.** Consent and location history are stored in
> Postgres. Without `DATABASE_URL` they live in memory and reset on restart, so
> set a Neon (or other) Postgres `DATABASE_URL` before testing Phase 2.

Set them inline for a quick test:
```bash
ADMIN_KEY=mysecret RADIUS_METERS=1500 npm start
```

### Project structure
```
holo-card/
  server.js            Express server: routes, area analysis, storage, email
  public/
    card.html          The card page (vanilla JS, Geolocation + consent flow)
  package.json         Dependencies and start script
  start-windows.bat    One-click local run on Windows
  README.md            This file
  README.txt           Step-by-step deploy guide (GitHub + Render)
  PROJECT_PROMPT.md    Full product specification and constraints
  .gitignore           Ignores node_modules and visits.json
```

### Routes
| Method | Path | Purpose |
|---|---|---|
| GET | `/c/:id` | Card page for a client (case-insensitive id) |
| GET | `/og/:id.png` | Auto-generated card image (WhatsApp preview) |
| GET | `/api/client/:id` | Client details as JSON |
| POST | `/api/visit` | Record a visit (location / name / phone) |
| GET | `/admin?key=` | Private dashboard (needs `ADMIN_KEY`) |
| GET | `/health` | Health check (`ok`) |
| GET | `/version` | Running version + client ids |
| GET | `/api/location/consent` | **Phase 2:** is history consent enabled for this browser |
| POST | `/api/location/consent` | **Phase 2:** opt in / revoke (`{ "enabled": true|false }`) |
| DELETE | `/api/location/history` | **Phase 2:** delete saved history + revoke consent |

### Adding a client
Edit the `clients` object in `server.js` — copy the `pietrader` entry, give it a
new key (e.g. `abc`), and change the details. Its link becomes `/c/abc`.

### Changing the score
Edit `WEIGHTS` in `server.js` (hospital 5, busStop 3, landmark 2).

### Map data source
Area analysis uses **Geoapify Places** when `GEOAPIFY_API_KEY` is set, otherwise
the free **Overpass** mirrors. On cloud hosts (e.g. Render) the free Overpass
servers often block datacenter IPs (`Map service busy: fetch failed`), so set a
Geoapify key (free tier, no credit card) for reliable results. Overpass remains
the automatic fallback.

---

## Phase 2 — Location intelligence (consent-based)

On branch `feature/location-intelligence-mvp`. Adds an anonymous, consent-based
location history so a returning visitor who denies GPS can still get area
recommendations — clearly labelled **historical**, never current GPS.

**How it works**
- Each browser gets a random token in a signed, **HttpOnly** first-party cookie.
  Only the **hash** of the token is stored. It identifies a browser, not a person.
- The visitor must **explicitly opt in** ("Remember my location"). Granting GPS
  alone does not store history.
- On a later visit, if they **deny GPS**, the server reuses their most recent
  location **observed at or after the active consent** and labels it historical.
- If there's no eligible consented history, the existing **IP approximate**
  fallback is used.
- Visitors can **revoke** consent or **delete** their saved history at any time.
- Existing `visits` data is never modified. Two new tables are added:
  `visitor_location_consents`, `visitor_location_history`.

**Setup**
1. Set a strong `VISITOR_COOKIE_SECRET` (server-side only — never commit it or
   put it in `public/card.html`). Generate one with:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Set `DATABASE_URL` (Neon Postgres) so consent and history persist.

**Manual test sequence**
1. Fresh browser → new cookie, history disabled.
2. Tick "Remember my location" + allow GPS → observation saved.
3. Same browser, deny GPS → dashboard shows **Historical location** with age.
4. Revoke consent → deny GPS → history not used (IP approx instead).
5. Delete history → revisit → nothing stored.
6. Incognito → separate identity, cannot see the first browser's history.

A visitor who denies GPS on their very first visit has no consented history, so
the IP fallback is used.

---

## Branching & deployment

- Work on the **`development`** branch. Render auto-deploys it on every push.
- After each push, wait ~2 min and confirm the live `/version` before testing,
  so you are not testing an older build.
- When finalised, merge `development` → `main` (or point a second Render service
  at `main`) for production.

Full deploy walkthrough (GitHub + Render, free, no credit card): see
**`README.txt`**.

### Local data note
Without `DATABASE_URL`, visits are stored in a local `visits.json` (git-ignored)
and reset on restart/redeploy. Set `DATABASE_URL` to a Postgres instance to keep
them.
