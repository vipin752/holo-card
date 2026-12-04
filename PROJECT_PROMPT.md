# Holo Card — Project Prompt & Specification

## 1. What this project is

A shareable **digital holographic business card** for B2B use. The business
(client) sends a single link on WhatsApp. When a customer opens it, they see a
styled business card; with their consent, the app captures their location,
analyses what is around that location (hospitals, bus stops, landmarks), and
scores the area as a business opportunity. The business owner sees every visit
on a private dashboard and gets an email alert per lead.

**Primary user:** Vipin (business owner). **Visitors:** the client's customers.

---

## 2. Hard constraints (do not violate)

- **Location is consent-based only.** There is NO way to read a visitor's
  location silently. Browser history, past locations, WhatsApp location, and
  telecom/cell-tower data are all inaccessible to a web page and must never be
  attempted. The visitor's one tap ("Allow") is the consent that makes this legal.
- When a visitor **denies** location, the only permitted fallback is an
  **approximate, city-level IP lookup**, always clearly labelled as approximate.
- No covert tracking, no scraping of private data, no impersonation.

---

## 3. What was built (current state — v2.15)

### Tech stack
- **Backend:** Node.js + Express (single `server.js`).
- **Frontend:** one static page `public/card.html` (vanilla JS, no framework).
- **Map data:** OpenStreetMap Overpass API (free, no key), 4 mirrors.
- **Card image:** generated server-side as SVG → PNG via `@resvg/resvg-js`.
- **Storage:** Postgres via `DATABASE_URL` if set, else local JSON file fallback.
- **Email:** Resend HTTP API (optional, via env vars).
- **Hosting:** Render free tier (no credit card). Repo: `vipin752/holo-card`,
  branch `development` (auto-deploys on push).

### Features
1. **Per-client cards** at `/c/<id>` (e.g. `/c/pietrader`). Each client defined
   in a `clients` object (name, tagline, person, role, phone, email, website,
   gradient colors). Card IDs are case-insensitive.
2. **WhatsApp preview:** Open Graph tags + an auto-generated card image at
   `/og/<id>.png`, so pasting the link shows a card picture with "Tap to view".
3. **Location capture flow:**
   - On open, the visit is logged immediately (every open recorded).
   - If location is already granted → captured silently.
   - If undecided → waits for a single tap (so one-time "Allow this time" works).
   - Two-stage lookup: fast network location, then GPS fallback.
   - On denial/failure → records the reason; attempts IP approximate location.
   - Name/phone are optional; the button becomes "Save my details" so they can
     be submitted after location is captured. All merged into ONE row by `visitId`.
4. **Area analysis & score (0–100):** nearest-first, distance-weighted.
   Weights: hospital 5, bus stop 3, landmark 2. Nearest named place becomes the
   landmark. Handles HTTP 429 with retry/backoff across mirrors; 15-min cache by
   ~100 m grid to avoid rate limits.
5. **Private dashboard** at `/admin?key=<ADMIN_KEY>`: time, visitor name/phone,
   location (exact / approx-IP / not-shared-with-reason), landmark, nearest
   hospital, nearest bus stop, score. Auto-refreshes every 15 s.
6. **Email alert per visit (optional):** one complete email per visit via Resend,
   held through a grace window so name/phone are included alongside the score.

### Routes
`GET /c/:id` · `GET /og/:id.png` · `GET /api/client/:id` · `POST /api/visit`
· `GET /admin?key=` · `GET /health` · `GET /version`

### Environment variables
- `ADMIN_KEY` — dashboard password (required for security).
- `DATABASE_URL` — Postgres connection string (optional; file fallback if unset).
- `RADIUS_METERS` — analysis radius (default 1500).
- `RESEND_API_KEY`, `ALERT_EMAIL` — enable email alerts.
- `ALERT_FROM` — optional sender; free-mail domains auto-ignored (uses Resend
  test sender). To email arbitrary addresses / use a branded sender, verify a
  domain in Resend.
- `EMAIL_GRACE_SECONDS` — wait window for name/phone before emailing (default 45).

### Validation
Full regression suite of 26 checks passing: card/OG/image, auth, visit logging,
one-email-with-full-data, grace window, denied→IP approx, visitId de-duplication,
free-mail sender override, 429 retry, caching, health/version.

---

## 4. What we expect (behaviour & acceptance)

- Opening the link on a phone shows the card; a tap triggers the location prompt;
  "Allow this time" and "Allow for this site" both work.
- Every page open appears as a row in the dashboard, even with no location.
- A consenting visitor produces: exact location (Google Maps link), a score, and
  the nearest landmark/hospital/bus stop — within ~15 s (dashboard auto-refreshes).
- A denying visitor produces: a row marked "Not shared" with the reason, plus an
  approximate IP city when available (clearly labelled approx).
- One email per visit with the complete record (when Resend is configured).
- No duplicate rows per visitor.

---

## 5. Known limitations / honest caveats

- Render free server **sleeps after 15 min idle**; first open takes ~1 min.
- Without `DATABASE_URL`, visits reset on each redeploy (file is ephemeral).
- IP approximate location is city-level and often the ISP's location; on mobile
  it can be far off. It is a hint, not GPS.
- Overpass is a shared free service; heavy use can still rate-limit (mitigated by
  mirrors + cache).
- Resend free test sender only delivers to the Resend account's own email until a
  domain is verified.

---

## 6. Remaining setup (no code changes)

1. Add `DATABASE_URL` (e.g. a free Neon Postgres) so visits persist.
2. Put real phone/email into the `pietrader` (and other) client entries.
3. Optionally verify a domain in Resend to email clients/team and use a branded
   sender.
4. When finalised on `development`, merge to `main` for production, or point a
   second Render service at `main`.

---

## 7. Next ideas (not yet built)

- Per-client dashboards / login (currently one shared `ADMIN_KEY`).
- Export visits to CSV / Google Sheet.
- Configurable scoring weights per client.
- Rate-limit / bot filtering on `/api/visit`.
- Custom domain for a branded link and sender.
