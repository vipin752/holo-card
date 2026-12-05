// Holo Card v2.11 - final. Run: npm install && npm start
// Folder layout (Windows example):
//   C:\Users\Admin\public\holo-card\server.js
//   C:\Users\Admin\public\holo-card\package.json
//   C:\Users\Admin\public\holo-card\public\card.html
// All paths below are relative to this file, so the folder can live anywhere.
const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Resvg } = require("@resvg/resvg-js");

const app = express();
app.use(express.json());

// ===== Anonymous visitor identity (Phase 2) =====
// One random ID per browser, stored in a signed, HttpOnly first-party cookie.
// Only the hash of the token is ever stored in the database. The cookie
// identifies a browser, not a person; clearing cookies or switching browsers
// creates a new anonymous identity.
const VISITOR_COOKIE = "holo_visitor";
const VISITOR_COOKIE_SECRET =
  process.env.VISITOR_COOKIE_SECRET || process.env.ADMIN_KEY;

if (!VISITOR_COOKIE_SECRET || VISITOR_COOKIE_SECRET === "change-me") {
  console.warn("WARNING: Set a strong VISITOR_COOKIE_SECRET in production.");
}

function signVisitorToken(token) {
  return crypto
    .createHmac("sha256", VISITOR_COOKIE_SECRET || "development-only")
    .update(token)
    .digest("hex");
}

function hashVisitorToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

app.use((req, res, next) => {
  const cookies = {};

  String(req.headers.cookie || "").split(";").forEach(part => {
    const i = part.indexOf("=");
    if (i > 0) {
      cookies[part.slice(0, i).trim()] =
        decodeURIComponent(part.slice(i + 1).trim());
    }
  });

  const value = cookies[VISITOR_COOKIE] || "";
  const dot = value.lastIndexOf(".");
  const token = dot > 0 ? value.slice(0, dot) : "";
  const signature = dot > 0 ? value.slice(dot + 1) : "";

  let valid = false;

  if (token && /^[a-f0-9]{64}$/i.test(signature)) {
    const expected = Buffer.from(signVisitorToken(token), "hex");
    const actual = Buffer.from(signature, "hex");

    valid =
      expected.length === actual.length &&
      crypto.timingSafeEqual(expected, actual);
  }

  const visitorToken = valid
    ? token
    : crypto.randomBytes(32).toString("hex");

  if (!valid) {
    const forwardedProto = String(
      req.headers["x-forwarded-proto"] || ""
    ).split(",")[0];

    const secure = req.secure || forwardedProto === "https";

    res.append(
      "Set-Cookie",
      VISITOR_COOKIE + "=" +
        encodeURIComponent(
          visitorToken + "." + signVisitorToken(visitorToken)
        ) +
        "; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax" +
        (secure ? "; Secure" : "")
    );
  }

  req.visitorHash = hashVisitorToken(visitorToken);
  next();
});

app.use(express.static(path.join(__dirname, "public"), { index: false }));

const VERSION = "Holo Card v5.1 (prompt on load + high-accuracy GPS; removed IP baseline that masked exact location)";
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || "change-me";
const RADIUS = Number(process.env.RADIUS_METERS || 1500);
const DATA_FILE = path.join(__dirname, "visits.json");

// Email alert on each lead (optional, for POC). Set these env vars to enable:
//   RESEND_API_KEY = your Resend API key
//   ALERT_EMAIL    = where to send the alert (your inbox)
//   ALERT_FROM     = optional sender; defaults to Resend's test sender
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const ALERT_EMAIL = process.env.ALERT_EMAIL;
let ALERT_FROM = process.env.ALERT_FROM || "Holo Card <onboarding@resend.dev>";
// You can't send FROM a free-mail domain on Resend (it can't be verified).
// If someone sets ALERT_FROM to a gmail/yahoo/etc address, fall back to the test sender.
if (/@(gmail|googlemail|yahoo|outlook|hotmail|live|msn|icloud|me|proton|protonmail|aol)\./i.test(ALERT_FROM)) {
  console.warn("ALERT_FROM uses a free-mail domain that Resend can't verify; using onboarding@resend.dev instead");
  ALERT_FROM = "Holo Card <onboarding@resend.dev>";
}

const SOURCE_LABELS = {
  gps: "GPS (exact)",
  "consented-history": "Historical",
  "ip-approx": "IP Approximate",
  processing: "Processing",
  pending: "Pending",
  unavailable: "Unavailable",
};

function visitSource(visit) {
  return visit.locationSource ||
    (visit.location ? "gps" :
     visit.locationHistoryUsed ? "consented-history" :
     visit.locationApprox ? "ip-approx" : "unavailable");
}

async function emailVisit(visit) {
  if (!RESEND_API_KEY || !ALERT_EMAIL) return;
  const a = visit.analysis && visit.analysis.score != null ? visit.analysis : null;
  const source = visitSource(visit);
  const sourceLabel = SOURCE_LABELS[source] || source;
  const locLine = visit.location
    ? `<a href="https://www.google.com/maps?q=${visit.location.lat},${visit.location.lon}">Open in Google Maps</a> (GPS exact)`
    : visit.locationHistoryUsed
      ? `Historical - observed ${visit.locationHistoryUsed.observedAt} (${visit.locationHistoryUsed.ageHours}h old), not live GPS`
      : visit.locationApprox
        ? `~${visit.locationApprox.city || "area"} (approximate, from IP)`
        : "Unavailable";
  const escName = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // Show an exact distance only for live GPS; otherwise locality context only.
  const poi = (p, exact) => p ? `${escName(p.name || "(unnamed)")}${exact && p.distance != null ? " (" + p.distance + " m)" : " (in area)"}` : "-";
  const html = `<h3>New card visit - ${visit.clientId}</h3>
    <p><b>Time:</b> ${visit.time}</p>
    ${visit.visitorName ? `<p><b>Visitor name:</b> ${escName(visit.visitorName)}</p>` : ""}
    ${visit.contactAction ? `<p><b>Enquiry:</b> ${escName(visit.contactAction)}${visit.contactedAt ? " at " + visit.contactedAt : ""}</p>` : ""}
    <p><b>Location source:</b> ${sourceLabel}</p>
    <p><b>Location:</b> ${locLine}</p>
    ${a && a.approximate ? `<p style="color:#b45309"><b>⚠ Approximate (IP) — city-level, may be 10–50 km from the visitor; locality context only, not exact distance.</b></p>` : ""}
    ${a && a.historical ? `<p style="color:#b45309"><b>⚠ Historical location (not live GPS) — observed earlier; treat as approximate.</b></p>` : ""}
    ${a ? `<p><b>Score:</b> ${a.score}/100 (${a.verdict})${a.isApproximate ? " (approx)" : ""}<br>
      <b>Nearby business:</b> ${poi(a.primaryBusiness, a.canUseForDistance)}<br>
      <b>Healthcare:</b> ${poi(a.nearestHealthcare, a.canUseForDistance)}<br>
      <b>Transport:</b> ${poi(a.nearestTransport, a.canUseForDistance)}<br>
      <b>Civic landmark:</b> ${poi(a.nearestCivic, a.canUseForDistance)}</p>` : ""}`;
  // Try up to 3 times with backoff. Returns true only on a confirmed 2xx from
  // Resend, so the caller knows whether delivery actually succeeded.
  let lastErr = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + RESEND_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ from: ALERT_FROM, to: [ALERT_EMAIL], subject: `New visit: ${visit.clientId} (${sourceLabel})`, html }),
      });
      if (r.ok) return true;
      lastErr = "HTTP " + r.status + " " + (await r.text()).slice(0, 150);
      if (r.status < 500 && r.status !== 429) break; // client error (bad config) - no point retrying
    } catch (e) { lastErr = e.message; }
    if (attempt < 3) await sleep(1000 * attempt);
  }
  console.error("email failed after retries:", lastErr);
  return false;
}

// Contact-first: there is no visitor form, so the email is sent once as soon as
// the area analysis reaches a terminal state (score ready or failed). `emailed`
// is set only after a confirmed send, so a transient failure can be retried on a
// later trigger; `emailing` prevents overlapping/duplicate sends.
function maybeEmail(visit) {
  if (visit.emailed || visit.emailing) return;
  const a = visit.analysis;
  if (!a) return;                         // nothing to report yet (or unavailable)
  if (a.status === "processing") return;  // analysis still running
  visit.emailing = true;
  emailVisit(visit)
    .then(ok => {
      visit.emailing = false;
      visit.emailStatus = ok ? "sent" : "failed";
      if (ok) visit.emailed = true;
      persist(visit);
      if (!ok) setTimeout(() => { if (!visit.emailed) maybeEmail(visit); }, 30000); // one delayed retry
    })
    .catch(() => { visit.emailing = false; visit.emailStatus = "failed"; });
}

// ===== 1. Clients: each gets link /c/<id> =====
const clients = {
  demo: {
    name: "Vipin Enterprises",
    tagline: "B2B Supplies & Solutions",
    phone: "+91 90000 00000",
    email: "hello@example.com",
    website: "https://example.com",
  },
  pietrader: {
    name: "PIE Trader",
    tagline: "Personal Institutional Engine",
    person: "Vipin",
    role: "Founder",
    phone: "+91 72082 51464",
    email: "hello@pitrader.in",
    website: "https://pitrader.in",
    colors: ["#00e5ff", "#a855f7"], // card gradient
  },
};

// ===== 2. Scoring weights by POI category (higher = more important) =====
// Commercial activity + transport make a stronger business area; civic places
// (schools, parks) are context, not the headline.
const WEIGHTS = { commercial_business: 3, transport: 3, healthcare: 2, landmark_civic: 1 };
const MAX_PER_TYPE = 5; // nearest 5 of each category are counted

// Search radius grows as location confidence drops (exact GPS vs coarse IP).
function getSearchRadiusMeters(source) {
  switch (source) {
    case "gps": return RADIUS;                 // exact: tight (default 1500 m)
    case "consented-history": return Math.max(RADIUS, 3500);
    case "ip-approx": return 4500;             // coarse: wide locality
    default: return RADIUS;
  }
}

// ===== 3. Storage: Postgres if DATABASE_URL is set, else local JSON file =====
// Set DATABASE_URL in Render to keep visits across restarts/redeploys.
const DATABASE_URL = process.env.DATABASE_URL;
let visits = [];
let pg = null;

// Phase 2 in-memory fallback (local testing only; not preserved across restarts).
const locationConsents = new Map();
const locationHistory = [];

async function initStore() {
  if (DATABASE_URL) {
    try {
      const { Pool } = require("pg");
      pg = new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } });
      await pg.query("CREATE TABLE IF NOT EXISTS visits (id TEXT PRIMARY KEY, data JSONB NOT NULL, created TIMESTAMPTZ DEFAULT now())");

      // Phase 2 additive migrations: these create new tables only; the existing
      // visits table is never altered or truncated.
      await pg.query(`
        CREATE TABLE IF NOT EXISTS visitor_location_consents (
          visitor_hash TEXT PRIMARY KEY,
          consent_version TEXT NOT NULL,
          consented_at TIMESTAMPTZ,
          revoked_at TIMESTAMPTZ
        )
      `);
      await pg.query(`
        CREATE TABLE IF NOT EXISTS visitor_location_history (
          id BIGSERIAL PRIMARY KEY,
          visitor_hash TEXT NOT NULL,
          client_id TEXT,
          lat DOUBLE PRECISION NOT NULL,
          lon DOUBLE PRECISION NOT NULL,
          accuracy INTEGER,
          observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          consent_version TEXT NOT NULL
        )
      `);
      await pg.query(`
        CREATE INDEX IF NOT EXISTS idx_visitor_location_history_latest
        ON visitor_location_history(visitor_hash, observed_at DESC)
      `);

      const r = await pg.query("SELECT data FROM visits ORDER BY created");
      visits = r.rows.map(x => x.data);
      console.log(`DB connected: ${visits.length} visit(s) loaded`);
    } catch (e) {
      pg = null; // fall back to file so visits are still saved
      console.error("DB connect failed, using local file instead:", e.message);
      try { visits = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); } catch (_) {}
    }
  } else {
    try { visits = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); } catch (_) {}
    console.log("No DATABASE_URL set - using local file (resets on redeploy)");
  }
}

// Save one visit (upsert). Non-blocking: never makes the visitor wait.
function persist(visit) {
  if (pg) {
    pg.query("INSERT INTO visits (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2",
      [visit.id, visit]).catch(e => console.error("DB write failed:", e.message));
  } else {
    try { fs.writeFileSync(DATA_FILE, JSON.stringify(visits, null, 2)); } catch (_) {}
  }
}

// Approximate (city-level) location from IP - fallback only when GPS is denied/unavailable.
// Tries Geoapify IP info first (reliable from cloud hosts), then ipapi.co.
async function ipLocate(ip) {
  if (!ip || ip === "127.0.0.1" || ip === "::1" || ip.startsWith("::ffff:127")) return null;

  if (process.env.GEOAPIFY_API_KEY) {
    try {
      const r = await fetch(
        `https://api.geoapify.com/v1/ipinfo?ip=${encodeURIComponent(ip)}&apiKey=${process.env.GEOAPIFY_API_KEY}`,
        { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const j = await r.json();
        const lat = j.location && j.location.latitude;
        const lon = j.location && j.location.longitude;
        if (typeof lat === "number" && typeof lon === "number") {
          const city = [j.city && j.city.name, j.state && j.state.name].filter(Boolean).join(", ") || null;
          return { lat, lon, city, source: "ip-approx" };
        }
      }
    } catch (_) {}
  }

  try {
    const r = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const j = await r.json();
    if (typeof j.latitude === "number" && typeof j.longitude === "number")
      return { lat: j.latitude, lon: j.longitude, city: [j.city, j.region].filter(Boolean).join(", ") || null, source: "ip-approx" };
  } catch (_) {}
  return null;
}

// ===== Phase 2: consent + consented location history =====
const CONSENT_VERSION = "location-history-v1";
// Only reuse a consented location up to this age (default 7 days). Older history
// is treated as stale and the IP fallback is used instead.
const HISTORY_MAX_AGE_MS = Number(process.env.HISTORY_MAX_AGE_DAYS || 14) * 24 * 60 * 60 * 1000;

async function getLocationConsent(visitorHash) {
  if (pg) {
    const r = await pg.query(
      `SELECT consent_version, consented_at, revoked_at
       FROM visitor_location_consents
       WHERE visitor_hash = $1`,
      [visitorHash]
    );
    const c = r.rows[0];
    return !!(c && c.consented_at && !c.revoked_at);
  }
  const c = locationConsents.get(visitorHash);
  return !!(c && c.consentedAt && !c.revokedAt);
}

// Returns the most recent location observed AT OR AFTER the active consent, so a
// location stored before a revoke+re-enable cycle is never silently reused.
async function getLastConsentedLocation(visitorHash) {
  if (!(await getLocationConsent(visitorHash))) return null;

  const cutoff = new Date(Date.now() - HISTORY_MAX_AGE_MS); // ignore history older than this

  if (pg) {
    const r = await pg.query(
      `SELECT h.lat, h.lon, h.accuracy, h.observed_at
       FROM visitor_location_history h
       JOIN visitor_location_consents c
         ON c.visitor_hash = h.visitor_hash
       WHERE h.visitor_hash = $1
         AND c.consented_at IS NOT NULL
         AND c.revoked_at IS NULL
         AND h.observed_at >= c.consented_at
         AND h.observed_at >= $2
       ORDER BY h.observed_at DESC
       LIMIT 1`,
      [visitorHash, cutoff.toISOString()]
    );
    if (!r.rows.length) return null;
    const x = r.rows[0];
    return { lat: Number(x.lat), lon: Number(x.lon), accuracy: x.accuracy, observedAt: x.observed_at };
  }

  const consent = locationConsents.get(visitorHash);
  return locationHistory
    .filter(x =>
      x.visitorHash === visitorHash &&
      consent && consent.consentedAt &&
      new Date(x.observedAt) >= new Date(consent.consentedAt) &&
      new Date(x.observedAt) >= cutoff)
    .sort((a, b) => new Date(b.observedAt) - new Date(a.observedAt))[0] || null;
}

async function saveConsentedLocation(visitorHash, clientId, loc) {
  if (!(await getLocationConsent(visitorHash))) return false;

  if (pg) {
    await pg.query(
      `INSERT INTO visitor_location_history
       (visitor_hash, client_id, lat, lon, accuracy, consent_version)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [visitorHash, clientId, loc.lat, loc.lon, loc.accuracy || null, CONSENT_VERSION]
    );
  } else {
    locationHistory.push({
      visitorHash, clientId, lat: loc.lat, lon: loc.lon,
      accuracy: loc.accuracy || null,
      observedAt: new Date().toISOString(),
      consentVersion: CONSENT_VERSION,
    });
  }
  return true;
}

// ===== 4. Distance in meters (Haversine) =====
function distM(lat1, lon1, lat2, lon2) {
  const R = 6371000, toR = x => (x * Math.PI) / 180;
  const dLat = toR(lat2 - lat1), dLon = toR(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

// ===== 5. Area analysis: nearest first =====
// Several public Overpass mirrors. We rotate through them and retry on 429
// (rate limit), which the free servers return when hit too often.
// Public Overpass mirrors. We rotate through them and retry, since the free
// servers frequently rate-limit or refuse requests from cloud hosts.
const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.osm.ch/api/interpreter",
];
const UA = "HoloCard/3.0 (business-card area finder)";
const OVERPASS_TIMEOUT = Number(process.env.OVERPASS_TIMEOUT_MS || 8000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchPlaces(lat, lon, radius) {
  const a = `(around:${radius},${lat},${lon})`;
  const q = `[out:json][timeout:15];(
    nwr["amenity"~"^(hospital|clinic|doctors|pharmacy)$"]${a};
    nwr["healthcare"]${a};
    nwr["highway"="bus_stop"]${a};
    nwr["public_transport"="platform"]${a};
    nwr["railway"="station"]${a};
    nwr["shop"]["name"]${a};
    nwr["office"]["name"]${a};
    nwr["amenity"~"^(restaurant|cafe|fast_food|bank|marketplace|fuel|pub|bar|cinema)$"]["name"]${a};
    nwr["tourism"]["name"]${a};
    nwr["historic"]["name"]${a};
    nwr["leisure"="park"]["name"]${a};
    nwr["amenity"~"^(place_of_worship|school|college|university)$"]["name"]${a};
  );out tags center;`;

  let lastErr;
  // Two passes over the mirrors with a short per-attempt timeout, so any single
  // slow/blocked/429 mirror is abandoned quickly and we move on. A network
  // "fetch failed" is treated the same as any other failure: try the next one.
  for (let pass = 0; pass < 2; pass++) {
    for (const url of OVERPASS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), OVERPASS_TIMEOUT);
      try {
        const r = await fetch(url, {
          method: "POST", signal: ctrl.signal,
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
          body: "data=" + encodeURIComponent(q),
        });
        if (r.status === 429 || r.status === 503 || r.status === 504) { lastErr = new Error("HTTP " + r.status); await sleep(800); continue; }
        if (!r.ok) { lastErr = new Error("HTTP " + r.status); continue; }
        return (await r.json()).elements || [];
      } catch (e) { lastErr = e; }
      finally { clearTimeout(timer); }
    }
    if (pass === 0) await sleep(2000); // wait before the second pass
  }
  throw new Error("Map service busy: " + (lastErr && lastErr.message));
}

// Four clean buckets. A school or diagnostic centre is never treated as the
// business/commercial headline.
function classify(t) {
  const a = t.amenity;
  if (a === "hospital" || a === "clinic" || a === "doctors" || a === "pharmacy" ||
      t.healthcare || /laborator|diagnost/i.test(t.healthcare || "")) return "healthcare";
  if (t.highway === "bus_stop" || t.public_transport || t.railway === "station" ||
      a === "bus_station") return "transport";
  if (a === "school" || a === "college" || a === "university" || a === "kindergarten" ||
      a === "place_of_worship" || t.leisure === "park" || t.tourism || t.historic) return "landmark_civic";
  if (t.shop || t.office || a === "bank" || a === "atm" || a === "restaurant" ||
      a === "cafe" || a === "fast_food" || a === "marketplace" || a === "fuel" ||
      a === "pub" || a === "bar" || a === "cinema") return "commercial_business";
  return "landmark_civic"; // unknown named place: context, not a business
}

// Normalize Overpass elements into {type, name, distance}
function overpassToPlaces(lat, lon, elements) {
  const places = [];
  for (const el of elements) {
    const t = el.tags || {};
    const pLat = el.lat ?? (el.center && el.center.lat);
    const pLon = el.lon ?? (el.center && el.center.lon);
    if (pLat == null || pLon == null) continue;
    places.push({ type: classify(t), name: t.name || null, distance: distM(lat, lon, pLat, pLon) });
  }
  return places;
}

// ===== Geoapify Places (primary when GEOAPIFY_API_KEY is set) =====
// A keyed API that accepts server/datacenter traffic, unlike the free Overpass
// mirrors which often block cloud hosts. Falls back to Overpass on any failure.
const GEOAPIFY_API_KEY = process.env.GEOAPIFY_API_KEY;

function geoapifyType(cats = []) {
  const has = p => cats.some(c => c.startsWith(p));
  if (has("healthcare")) return "healthcare";
  if (has("public_transport") || has("railway")) return "transport";
  if (has("education") || has("leisure.park") || has("tourism") || has("religion") || has("heritage")) return "landmark_civic";
  if (has("commercial") || has("catering") || has("service.financial") || has("office")) return "commercial_business";
  return "landmark_civic";
}

async function fetchPlacesGeoapify(lat, lon, radius) {
  const cats = [
    "healthcare.hospital", "healthcare.clinic_or_praxis",
    "public_transport.bus", "public_transport.train",
    "tourism.sights", "religion.place_of_worship", "education", "leisure.park",
    "commercial", "catering.restaurant", "catering.cafe", "service.financial",
  ].join(",");
  const url = `https://api.geoapify.com/v2/places?categories=${cats}`
    + `&filter=circle:${lon},${lat},${radius}&bias=proximity:${lon},${lat}`
    + `&limit=100&apiKey=${GEOAPIFY_API_KEY}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), OVERPASS_TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error("Geoapify HTTP " + r.status);
    const data = await r.json();
    return (data.features || []).map(f => {
      const p = f.properties || {};
      const coords = (f.geometry && f.geometry.coordinates) || [];
      const plon = typeof p.lon === "number" ? p.lon : coords[0];
      const plat = typeof p.lat === "number" ? p.lat : coords[1];
      const d = typeof p.distance === "number"
        ? p.distance
        : (plat != null && plon != null ? distM(lat, lon, plat, plon) : NaN);
      return { type: geoapifyType(p.categories), name: p.name || null, distance: Math.round(d) };
    }).filter(x => Number.isFinite(x.distance));
  } finally { clearTimeout(timer); }
}

// Get area places from the best available source. Returns { places, source }.
async function getAreaPlaces(lat, lon, radius) {
  if (GEOAPIFY_API_KEY) {
    try {
      const p = await fetchPlacesGeoapify(lat, lon, radius);
      if (p.length) return { places: p, source: "geoapify" };
      console.warn("Geoapify returned 0 places; trying Overpass");
    } catch (e) {
      console.error("Geoapify failed, falling back to Overpass:", e.message);
    }
  }
  const el = await fetchPlaces(lat, lon, radius);
  return { places: overpassToPlaces(lat, lon, el), source: "overpass" };
}

// Cache results by ~100 m grid for 15 min; coalesce concurrent identical lookups.
const areaCache = new Map();
const areaInflight = new Map();
const CACHE_TTL = 15 * 60 * 1000;

// opts.source is the LOCATION source (gps | consented-history | ip-approx).
// Exact distances are only meaningful for gps; for history/IP we keep the
// locality context but never present an exact "X m" visitor distance.
async function analyseArea(lat, lon, opts = {}) {
  const source = (typeof opts === "string" ? opts : opts.source) || "gps";
  const radius = getSearchRadiusMeters(source);
  const canUseForDistance = source === "gps";
  const isApproximate = source !== "gps";
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${radius},${source}`;
  const hit = areaCache.get(key);
  if (hit && Date.now() - hit.t < CACHE_TTL) return hit.v;
  if (areaInflight.has(key)) return areaInflight.get(key); // reuse an in-flight request

  const task = (async () => {
    const { places, source: provider } = await getAreaPlaces(lat, lon, radius);
    places.sort((x, y) => x.distance - y.distance); // near -> far

    const used = { commercial_business: 0, transport: 0, healthcare: 0, landmark_civic: 0 };
    let raw = 0;
    for (const p of places) {
      if (used[p.type] == null || used[p.type] >= MAX_PER_TYPE) continue;
      used[p.type]++;
      raw += (WEIGHTS[p.type] || 0) * Math.max(0, 1 - p.distance / radius) * 2;
    }
    const score = Math.min(100, Math.round(raw));
    const verdict = score >= 60 ? "Strong opportunity" : score >= 30 ? "Moderate" : "Low";
    const named = places.filter(p => p.name);
    const nearestOf = cat => named.find(p => p.type === cat) || places.find(p => p.type === cat) || null;

    const result = {
      score, verdict, radiusMeters: radius, provider, placeCount: places.length,
      source, isApproximate, canUseForDistance,
      primaryBusiness: nearestOf("commercial_business"),
      nearestHealthcare: nearestOf("healthcare"),
      nearestTransport: nearestOf("transport"),
      nearestCivic: nearestOf("landmark_civic"),
      counts: used,
      top5: named.slice(0, 5),
    };
    areaCache.set(key, { t: Date.now(), v: result });
    return result;
  })();

  areaInflight.set(key, task);
  try {
    return await task;
  } finally {
    if (areaInflight.get(key) === task) areaInflight.delete(key);
  }
}

// ===== 6. WhatsApp preview: card image + Open Graph tags =====
const FONT_DIR = path.join(path.dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf");
const FONTS = ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"].map(f => path.join(FONT_DIR, f));
const xml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
const imgCache = {};

function cardSvg(c) {
  const [c1, c2] = c.colors || ["#00e5ff", "#a855f7"];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b1020"/><stop offset="1" stop-color="#1b2340"/></linearGradient>
    <linearGradient id="holo" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c1}" stop-opacity="0.55"/><stop offset="0.5" stop-color="#ffd500" stop-opacity="0.25"/>
      <stop offset="1" stop-color="${c2}" stop-opacity="0.55"/></linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect x="70" y="60" width="1060" height="510" rx="36" fill="#11162b" stroke="url(#bar)" stroke-width="4"/>
  <rect x="70" y="60" width="1060" height="510" rx="36" fill="url(#holo)" opacity="0.35"/>
  <circle cx="1010" cy="190" r="70" fill="url(#bar)" opacity="0.9"/>
  <text x="1010" y="212" text-anchor="middle" font-family="DejaVu Sans" font-weight="bold" font-size="60" fill="#0b1020">${xml((c.name || "?").trim().charAt(0))}</text>
  <text x="130" y="200" font-family="DejaVu Sans" font-weight="bold" font-size="76" fill="#eef2ff">${xml(c.name)}</text>
  <text x="130" y="260" font-family="DejaVu Sans" font-size="34" fill="#9aa4c7">${xml(c.tagline)}</text>
  <rect x="130" y="295" width="220" height="6" rx="3" fill="url(#bar)"/>
  ${c.person ? `<text x="130" y="370" font-family="DejaVu Sans" font-weight="bold" font-size="36" fill="#eef2ff">${xml(c.person)}${c.role ? " · " + xml(c.role) : ""}</text>` : ""}
  <text x="130" y="430" font-family="DejaVu Sans" font-size="30" fill="#7dd3fc">${xml(c.phone)}</text>
  <text x="130" y="475" font-family="DejaVu Sans" font-size="30" fill="#7dd3fc">${xml(c.email)}</text>
  <text x="130" y="530" font-family="DejaVu Sans" font-size="26" fill="#9aa4c7">Tap to view the full card</text>
</svg>`;
}

app.get("/og/:clientId.png", (req, res) => {
  req.params.clientId = normId(req.params.clientId);
  const c = clients[req.params.clientId];
  if (!c) return res.status(404).end();
  if (!imgCache[req.params.clientId]) {
    const r = new Resvg(cardSvg(c), { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "DejaVu Sans" } });
    imgCache[req.params.clientId] = r.render().asPng();
  }
  res.set("Content-Type", "image/png");
  res.set("Cache-Control", "public, max-age=86400");
  res.send(imgCache[req.params.clientId]);
});

const CARD_HTML = fs.readFileSync(path.join(__dirname, "public", "card.html"), "utf8");
function baseUrl(req) {
  const proto = (req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0];
  return `${proto}://${req.headers["x-forwarded-host"] || req.headers.host}`;
}

// ===== 7. Routes =====
app.get("/", (_, res) => res.redirect("/c/pietrader"));

// Accept any case / extra spaces: /c/PIETRADER, /c/pietrader/ etc.
const normId = s => String(s || "").trim().toLowerCase();
function notFound(req, res) {
  const links = Object.keys(clients).map(k => `<li><a href="/c/${k}">/c/${k}</a></li>`).join("");
  res.status(404).send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
  <body style="font-family:sans-serif;padding:16px"><h3>Card not found: "${esc(req.params.clientId)}"</h3>
  <p>Available cards on this server (${VERSION}):</p><ul>${links}</ul></body>`);
}

app.get("/c/:clientId", (req, res) => {
  const id = normId(req.params.clientId);
  if (!clients[id]) return notFound(req, res);
  const c = clients[id], base = baseUrl(req);
  const og = `
<meta property="og:type" content="website">
<meta property="og:title" content="${xml(c.name)}">
<meta property="og:description" content="${xml(c.tagline)} · Tap to view the business card">
<meta property="og:url" content="${base}/c/${id}">
<meta property="og:image" content="${base}/og/${id}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<title>${xml(c.name)}</title>`;
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(CARD_HTML.replace("<!--OG-->", og).replace("<!--IMG-->", `<img class="cardimg" src="/og/${id}.png" alt="${xml(c.name)} card">`));
});

app.get("/api/client/:clientId", (req, res) => {
  const c = clients[normId(req.params.clientId)];
  if (!c) return res.status(404).json({ error: "not found" });
  res.json(c);
});

// ===== Phase 2: consent APIs =====
// Check whether this browser has enabled location-history consent.
app.get("/api/location/consent", async (req, res) => {
  try {
    res.json({ enabled: await getLocationConsent(req.visitorHash), consentVersion: CONSENT_VERSION });
  } catch (e) {
    console.error("Consent lookup failed:", e.message);
    res.status(500).json({ error: "Could not check consent" });
  }
});

// Explicit opt-in or revocation.
app.post("/api/location/consent", async (req, res) => {
  try {
    const enabled = req.body && req.body.enabled === true;
    if (pg) {
      if (enabled) {
        await pg.query(
          `INSERT INTO visitor_location_consents
           (visitor_hash, consent_version, consented_at, revoked_at)
           VALUES ($1, '${CONSENT_VERSION}', NOW(), NULL)
           ON CONFLICT (visitor_hash)
           DO UPDATE SET consent_version = '${CONSENT_VERSION}', consented_at = NOW(), revoked_at = NULL`,
          [req.visitorHash]
        );
      } else {
        await pg.query(
          `UPDATE visitor_location_consents SET revoked_at = NOW() WHERE visitor_hash = $1`,
          [req.visitorHash]
        );
      }
    } else {
      const previous = locationConsents.get(req.visitorHash);
      locationConsents.set(req.visitorHash, enabled
        ? { version: CONSENT_VERSION, consentedAt: new Date().toISOString(), revokedAt: null }
        : { version: (previous && previous.version) || CONSENT_VERSION, consentedAt: previous && previous.consentedAt || null, revokedAt: new Date().toISOString() });
    }
    res.json({ ok: true, enabled });
  } catch (e) {
    console.error("Consent update failed:", e.message);
    res.status(500).json({ error: "Could not update consent" });
  }
});

// Delete saved history and revoke consent.
app.delete("/api/location/history", async (req, res) => {
  try {
    if (pg) {
      await pg.query("DELETE FROM visitor_location_history WHERE visitor_hash = $1", [req.visitorHash]);
      await pg.query(`UPDATE visitor_location_consents SET revoked_at = NOW() WHERE visitor_hash = $1`, [req.visitorHash]);
    } else {
      for (let i = locationHistory.length - 1; i >= 0; i--) {
        if (locationHistory[i].visitorHash === req.visitorHash) locationHistory.splice(i, 1);
      }
      const previous = locationConsents.get(req.visitorHash);
      if (previous) previous.revokedAt = new Date().toISOString();
    }
    res.json({ ok: true, deleted: true, consentRevoked: true });
  } catch (e) {
    console.error("History deletion failed:", e.message);
    res.status(500).json({ error: "Could not delete location history" });
  }
});

// Contact-first visit endpoint. No visitor name/phone are accepted or stored.
// Location is recorded with an explicit `locationSource`, and GPS is never
// overwritten by historical or IP coordinates.
app.post("/api/visit", async (req, res) => {
  const { visitId, lat, lon, accuracy, geoError, visitorName, contactAction } = req.body || {};
  const clientId = normId((req.body || {}).clientId);
  if (!clients[clientId]) return res.status(400).json({ error: "bad client" });

  const hasLoc =
    typeof lat === "number" && typeof lon === "number" &&
    Number.isFinite(lat) && Number.isFinite(lon) &&
    lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;

  // Upsert by visitId so one page open is a single row.
  let visit = visitId ? visits.find(v => v.id === visitId) : null;
  if (!visit) {
    visit = {
      id: visitId || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)),
      time: new Date().toISOString(),
      clientId,
      location: null,
      locationApprox: null,
      locationHistoryUsed: null,
      locationSource: "pending",
      geoError: null,
      analysis: null,
    };
    visits.push(visit);
  }

  // Optional, voluntary visitor name. String only, trimmed, max 80 chars.
  // Never overwrite an existing name with an empty value. Phone is never accepted.
  if (typeof visitorName === "string") {
    const n = visitorName.trim().slice(0, 80);
    if (n) visit.visitorName = n;
  }

  // Contact enquiry (e.g. a call) driven by the card's link click.
  if (typeof contactAction === "string" && contactAction.trim()) {
    visit.contactAction = contactAction.trim().slice(0, 20);
    visit.contactedAt = new Date().toISOString();
  }

  const justGotGps = hasLoc && !visit.location;

  if (justGotGps) {
    visit.location = { lat, lon, accuracy: accuracy || null };
    visit.locationSource = "gps";
    visit.geoError = null;
    visit.analysis = { status: "processing" };

    persist(visit);
    res.json({ ok: true, locationSource: "gps" });

    // Store precise coordinates only when this browser has active history consent.
    saveConsentedLocation(req.visitorHash, clientId, { lat, lon, accuracy })
      .catch(e => console.error("Location history save failed:", e.message));

    analyseArea(lat, lon, { source: "gps" })
      .then(result => { visit.analysis = result; persist(visit); maybeEmail(visit); })
      .catch(error => {
        visit.analysis = { status: "failed", error: error.message, failedAt: new Date().toISOString() };
        persist(visit); maybeEmail(visit);
      });
    return;
  }

  // Existing GPS must not be replaced by historical or approximate coordinates.
  if (visit.location) {
    persist(visit);
    return res.json({ ok: true, locationSource: "gps" });
  }

  // No GPS and no error yet (e.g. the initial visit ping): just record the open.
  if (!geoError) {
    persist(visit);
    return res.json({ ok: true, locationSource: visit.locationSource || "pending" });
  }

  visit.geoError = String(geoError).slice(0, 250);

  // Historical fallback only with active, in-window consent for THIS browser.
  let historyFallback = null;
  try {
    historyFallback = await getLastConsentedLocation(req.visitorHash);
  } catch (error) {
    console.error("Location history lookup failed:", error.message);
  }

  if (historyFallback) {
    const observedAt = historyFallback.observedAt;
    const ageHours = Math.max(0, (Date.now() - new Date(observedAt).getTime()) / 3600000);

    visit.locationSource = "consented-history";
    visit.locationHistoryUsed = { observedAt, ageHours: Math.round(ageHours * 10) / 10 };
    visit.analysis = { status: "processing" };

    persist(visit);
    res.json({ ok: true, locationFallback: "consented-history", locationSource: "consented-history" });

    analyseArea(historyFallback.lat, historyFallback.lon, { source: "consented-history" })
      .then(result => {
        visit.analysis = {
          ...result, historical: true,
          historicalObservedAt: observedAt, historyAgeHours: Math.round(ageHours * 10) / 10,
        };
        persist(visit); maybeEmail(visit);
      })
      .catch(error => {
        visit.analysis = {
          status: "failed", error: error.message, historical: true,
          source: "consented-history", failedAt: new Date().toISOString(),
        };
        persist(visit); maybeEmail(visit);
      });
    return;
  }

  // No eligible history: approximate from IP.
  visit.locationSource = "processing";
  visit.analysis = { status: "processing" };
  persist(visit);
  res.json({ ok: true, locationFallback: "ip-approx-pending", locationSource: "processing" });

  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  ipLocate(ip)
    .then(approx => {
      if (visit.location) return; // GPS arrived meanwhile - don't overwrite
      if (!approx) {
        visit.locationSource = "unavailable";
        visit.analysis = null;
        persist(visit);
        return;
      }
      visit.locationApprox = approx;
      visit.locationSource = "ip-approx";
      return analyseArea(approx.lat, approx.lon, { source: "ip-approx" })
        .then(result => {
          visit.analysis = { ...result, approximate: true, city: approx.city };
          persist(visit); maybeEmail(visit);
        })
        .catch(error => {
          visit.analysis = { status: "failed", error: error.message, source: "ip-approx", failedAt: new Date().toISOString() };
          persist(visit); maybeEmail(visit);
        });
    })
    .catch(error => {
      console.error("IP location fallback failed:", error.message);
      visit.locationSource = "unavailable";
      visit.analysis = null;
      persist(visit);
    });
});

app.get("/health", (_, res) => res.send("ok"));

app.get("/version", (_, res) => res.json({ version: VERSION, clients: Object.keys(clients) }));

// Clear ALL data: empties the DB tables AND the in-memory state (no restart
// needed, no table drops). Protected by ADMIN_KEY. POST only (destructive).
app.post("/admin/clear", async (req, res) => {
  if (req.query.key !== ADMIN_KEY) return res.status(401).send("Unauthorized");
  try {
    if (pg) {
      await pg.query("DELETE FROM visits");
      await pg.query("DELETE FROM visitor_location_history");
      await pg.query("DELETE FROM visitor_location_consents");
    } else {
      try { fs.writeFileSync(DATA_FILE, "[]"); } catch (_) {}
    }
    visits.length = 0;
    locationHistory.length = 0;
    locationConsents.clear();
    areaCache.clear();
    console.log("ALL DATA CLEARED via /admin/clear");
    res.json({ ok: true, cleared: true });
  } catch (e) {
    console.error("clear failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Diagnostic: see exactly what each map source returns for a point.
// /admin/mapcheck?key=ADMIN_KEY&lat=19.0732&lon=72.9973
app.get("/admin/mapcheck", async (req, res) => {
  if (req.query.key !== ADMIN_KEY) return res.status(401).send("Unauthorized");
  const lat = Number(req.query.lat || 19.0732);
  const lon = Number(req.query.lon || 72.9973);
  const out = { lat, lon, radius: RADIUS, geoapifyKeySet: !!GEOAPIFY_API_KEY };
  if (GEOAPIFY_API_KEY) {
    try {
      const p = await fetchPlacesGeoapify(lat, lon, RADIUS);
      out.geoapify = { ok: true, count: p.length, sample: p.slice(0, 5) };
    } catch (e) { out.geoapify = { ok: false, error: e.message }; }
  }
  try {
    const el = await fetchPlaces(lat, lon, RADIUS);
    out.overpass = { ok: true, rawCount: el.length, places: overpassToPlaces(lat, lon, el).slice(0, 5) };
  } catch (e) { out.overpass = { ok: false, error: e.message }; }
  res.json(out);
});

// ===== 8. Admin dashboard: /admin?key=ADMIN_KEY =====
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// Exact distance only for live GPS; otherwise locality context only (no fake metres).
const fmt = (p, exact) => p ? `${esc(p.name || "(no name)")}${exact && p.distance != null ? ` <small>(${p.distance} m)</small>` : ` <small>(in area)</small>`}` : "-";

app.get("/admin", (req, res) => {
  if (req.query.key !== ADMIN_KEY) return res.status(401).send("Unauthorized");
  const rows = visits.slice().reverse().map(v => {
    let loc;
    if (v.location) {
      loc = `<a href="https://www.google.com/maps?q=${v.location.lat},${v.location.lon}" target="_blank">Map</a> <small>(exact)</small>`;
    } else if (v.locationHistoryUsed) {
      const h = v.locationHistoryUsed;
      loc = `<small>Historical location</small><br>
        <small>Last consented observation: ${esc(h.observedAt)}</small><br>
        <small>${h.ageHours} hours old</small>`;
    } else if (v.locationApprox) {
      const ap = v.locationApprox;
      loc = `<a href="https://www.google.com/maps?q=${ap.lat},${ap.lon}" target="_blank">~${esc(ap.city || "area")}</a>`
          + `<br><small>approx (IP)${v.geoError ? " - " + esc(v.geoError) : ""}</small>`;
    } else {
      loc = v.geoError ? `Not shared<br><small>${esc(v.geoError)}</small>` : "Not shared";
    }
    // Basis column from the explicit location source
    const source = visitSource(v);
    const basis = source === "consented-history"
      ? `<b>Historical</b><br><small>${(v.locationHistoryUsed && v.locationHistoryUsed.ageHours) ?? "-"}h old</small>`
      : esc(SOURCE_LABELS[source] || source);

    const a = v.analysis;
    let score = "-", lm = "-", hosp = "-", bus = "-";
    if (a && a.status === "processing") score = "Processing…";
    else if (a && (a.status === "failed" || a.error)) score = "Failed: " + esc(a.error || "analysis error");
    else if (a) {
      // IP-approx is city-level only (can be 10-50 km off), so flag it as
      // low-confidence and don't present the score as reliable targeting.
      const lowConf = a.approximate
        ? `<br><small style="color:#b45309">⚠ approx IP — locality only, may be far; no exact distance</small>`
        : a.historical ? `<br><small style="color:#b45309">historical (not live GPS)</small>` : "";
      score = `<b>${a.score}/100</b>${a.isApproximate ? " <small>(approx)</small>" : ""}<br>${esc(a.verdict)}${a.provider ? `<br><small>src: ${esc(a.provider)} (${a.placeCount || 0} places)</small>` : ""}${lowConf}`;
      lm = fmt(a.primaryBusiness, a.canUseForDistance);
      hosp = fmt(a.nearestHealthcare, a.canUseForDistance);
      bus = fmt(a.nearestTransport, a.canUseForDistance);
    }
    // Visitor: voluntarily entered name, else "Anonymous visitor". Legacy phone kept readable.
    const contactTag = v.contactAction
      ? `<br><small>📞 ${esc(v.contactAction)}${v.contactedAt ? " @ " + esc(v.contactedAt.slice(11, 19)) : ""}</small>` : "";
    const visitorCell = (v.visitorName ? esc(v.visitorName) : "<small>Anonymous visitor</small>")
      + contactTag
      + (v.visitorPhone ? `<br><small>${esc(v.visitorPhone)}</small>` : "");
    return `<tr><td>${esc(v.time.replace("T", " ").slice(0, 19))}</td><td>${esc(v.clientId)}</td>
      <td>${visitorCell}</td><td>${loc}</td><td>${basis}</td>
      <td>${lm}</td><td>${hosp}</td><td>${bus}</td><td>${score}</td></tr>`;
  }).join("");
  const key = encodeURIComponent(req.query.key);
  res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="15"><title>Visits</title>
  <style>body{font-family:sans-serif;padding:12px}table{border-collapse:collapse;width:100%;font-size:13px}
  td,th{border:1px solid #ccc;padding:6px;vertical-align:top}th{background:#eef}
  #clr{background:#b91c1c;color:#fff;border:0;border-radius:6px;padding:8px 12px;cursor:pointer;font-weight:600}</style>
  <h2 style="display:flex;justify-content:space-between;align-items:center">Card visits (${visits.length})
    <button id="clr" onclick="clearAll()">Clear all data</button></h2>
  <table><tr><th>Time (UTC)</th><th>Client</th><th>Visitor</th><th>Location</th><th>Basis</th><th>Nearby business</th>
  <th>Healthcare</th><th>Transport</th><th>Score</th></tr>${rows}</table>
  <script>
    async function clearAll(){
      if(!confirm("Delete ALL visits, location history and consents? This cannot be undone.")) return;
      const r = await fetch("/admin/clear?key=${key}", { method:"POST" });
      if(r.ok){ alert("All data cleared."); location.reload(); }
      else { alert("Clear failed: " + r.status); }
    }
  </script>`);
});

if (require.main === module) {
  initStore().catch(e => console.error("Store init failed, continuing with file:", e.message)).finally(() => {
    app.listen(PORT, () => {
      console.log(`${VERSION} running from: ${__dirname}`);
      console.log("Open these links:");
      for (const k of Object.keys(clients)) console.log(`  http://localhost:${PORT}/c/${k}`);
      console.log(`  Dashboard: http://localhost:${PORT}/admin?key=${ADMIN_KEY}`);
    }).on("error", e => {
      if (e.code === "EADDRINUSE") console.error(`Port ${PORT} is busy - an old server is still running. Close that window, or run: set PORT=3001 && npm start`);
      else console.error(e);
    });
  });
}
module.exports = { app, analyseArea, distM, initStore };
