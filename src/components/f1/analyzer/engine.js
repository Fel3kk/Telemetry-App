// Browser-only retained analyzer renderer. Dependencies and lifecycle belong to the React host.
export function mountAnalyzer({ document, window, location, Chart, setTimeout, setInterval, requestAnimationFrame }) {
const globalThis = window;
(function (root) {
  const normalizeDriver = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
  function driverMatches(a, b) {
    const x = normalizeDriver(a), y = normalizeDriver(b);
    if (!x || !y) return false;
    if (x === y) return true;
    // Surname shorthand is allowed; two distinct full names never merge.
    return (!x.includes(" ") || !y.includes(" ")) && x.split(" ").at(-1) === y.split(" ").at(-1);
  }
  function canonicalTeam(value) {
    const s = String(value ?? "").trim().replace(/[’']/g, "").replace(/[\s_-]*(?:19|20)?\d{2}\s*$/, "").replace(/\s+/g, " ").trim();
    const aliases = [
      [/aston martin/i, "Aston Martin"], [/red bull/i, "Red Bull"], [/mercedes/i, "Mercedes"],
      [/ferrari/i, "Ferrari"], [/mclaren/i, "McLaren"], [/williams/i, "Williams"],
      [/racing bulls|visa cash app|^rb$|alphatauri/i, "Racing Bulls"], [/haas/i, "Haas"],
      [/alpine/i, "Alpine"], [/sauber|audi/i, "Audi"], [/cadillac/i, "Cadillac"],
    ];
    return aliases.find(([pattern]) => pattern.test(s))?.[1] ?? s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
  }
  root.F1Identity = { normalizeDriver, driverMatches, canonicalTeam };
})(globalThis);
// ---------------------------------------------------------------
// Security: HTML escaping / sanitization for untrusted telemetry text.
// Uploaded JSON and DB rows are user-controlled and are rendered via
// innerHTML in many places, so all strings are neutralized on ingest.
// ---------------------------------------------------------------
function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function sanitizeText(value) {
  if (value == null) return value;
  return String(value).replace(/[<>"'`&\\]/g, "").slice(0, 300);
}
function sanitizeDeep(value, depth) {
  depth = depth || 0;
  if (depth > 12) return null;
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map((v) => sanitizeDeep(v, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value)) out[sanitizeText(k)] = sanitizeDeep(value[k], depth + 1);
    return out;
  }
  return value;
}

let allSessions = [];
let currentData = null;
let currentSeason = 1;
let sessionLoadToken = 0;
let qualiGapMode = "leader";
let qualiTimeMode = "lap"; // "lap" | "sectors"

// Normalizes team names so variants like "Aston Martin 26" or
// "aston martin" are treated as the same team ("Aston Martin").
function canonicalTeam(t) {
  return globalThis.F1Identity.canonicalTeam(t);
}

// Exact matches take priority. A surname must not select between two full names.
function matchingDriverName(name, candidates) {
  const identity = globalThis.F1Identity;
  const key = identity.normalizeDriver(name);
  if (!key) return "";
  const names = [...new Set(candidates.map(identity.normalizeDriver).filter(Boolean))];
  if (names.includes(key)) return key;
  const matches = names.filter((candidate) => identity.driverMatches(key, candidate));
  return matches.length === 1 ? matches[0] : "";
}

function standingsDriverName(name, season = currentSeason) {
  const identity = globalThis.F1Identity;
  const key = identity.normalizeDriver(name);
  if (key.includes(" ")) return key;
  const fullNames = allSessions.filter((s) => Number(s.season) === Number(season))
    .flatMap((s) => [s.driver_name, ...(s.results || []).map((r) => r.name)])
    .map(identity.normalizeDriver).filter((n) => n.includes(" "));
  return matchingDriverName(key, fullNames) || key;
}

// Team lookup that tolerates casing differences between the
// telemetry driver names (UPPERCASE) and manually saved keys.
function teamForDriver(teams, name, season = currentSeason, sessionTeam = "") {
  const recordedTeam = canonicalTeam(sessionTeam);
  if (recordedTeam && recordedTeam.toLowerCase() !== "unassigned") return recordedTeam;
  if (!name) return "";
  const inferred = teamFromTelemetry(name, season);
  if (inferred) return inferred;
  if (teams) {
    const key = matchingDriverName(name, Object.keys(teams));
    const entry = Object.keys(teams).find((n) => globalThis.F1Identity.normalizeDriver(n) === key);
    const fallback = canonicalTeam(entry ? teams[entry] : "");
    if (fallback.toLowerCase() !== "unassigned") return fallback;
  }
  return "";
}

// Only the requested season can supply a missing constructor. Rebuild from
// current rows so replacing a file cannot leave a stale same-length cache.
function teamFromTelemetry(upperName, season = currentSeason) {
  const sessions = (typeof allSessions !== "undefined" && allSessions) || [];
    const map = {};
    const put = (n, t) => {
      if (!n || !t) return;
      const k = globalThis.F1Identity.normalizeDriver(n);
      const v = canonicalTeam(t);
      if (!k || !v || v.toLowerCase() === "unassigned") return;
      if (!map[k]) map[k] = v;
    };
    sessions.forEach((s) => {
      if (Number(s.season) !== Number(season)) return;
      (Array.isArray(s.results) ? s.results : []).forEach((r) =>
        put(r && r.name, r && r.team),
      );
      const rs = s && s.race_story;
      if (rs) {
        put(rs.player_name || s.driver_name, rs.player_team);
        (Array.isArray(rs.starting_grid) ? rs.starting_grid : []).forEach((e) =>
          put(e && e.name, e && e.team),
        );
        (Array.isArray(rs.classification) ? rs.classification : []).forEach((e) =>
          put(e && (e.name || e.driver_name || e["driver-name"]), e && (e.team || e["team-name"])),
        );
      }
    });
  return map[matchingDriverName(upperName, Object.keys(map))] || "";
}

// Sector times of a driver's best lap (from the packet session history).
function bestLapSectors(entry) {
  const sh = (entry && entry["session-history"]) || {};
  const laps = sh["lap-history-data"] || [];
  const idx = (sh["best-lap-time-lap-num"] || 0) - 1;
  const lap = laps[idx] || null;
  if (!lap) return { s1: "", s2: "", s3: "" };
  return {
    s1: lap["sector-1-time-str"] || "",
    s2: lap["sector-2-time-str"] || "",
    s3: lap["sector-3-time-str"] || "",
  };
}
const charts = {};

// ---------------------------------------------------------------
// Embed / deep-link bootstrap
// The React shell iframes this app with ?season=&track=&view=
// to render a single focused view (standings, race-story, etc).
// ---------------------------------------------------------------
const EMBED_QP = (() => {
  try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); }
})();
const EMBED_VIEW   = EMBED_QP.get("view");    // e.g. "race-story"
const EMBED_SEASON = EMBED_QP.get("season");  // "1" | "2" ...
const EMBED_TRACK  = EMBED_QP.get("track");   // track_name
const EMBED_CAT    = EMBED_QP.get("cat");     // optional category filter
if (EMBED_VIEW) {
  const cls = EMBED_VIEW === "upload" ? "embed-upload" : "embed-mode";
  document.documentElement.classList.add(cls);
  document.body && document.body.classList.add(cls);
  document.addEventListener("DOMContentLoaded", () => document.body.classList.add(cls));
}

// Report content height to the host page so the upload iframe
// can grow only while busy (processing / errors).
if (EMBED_VIEW === "upload" && window.parent !== window) {
  const postHeight = () => {
    const h = Math.ceil(document.body.scrollHeight);
    window.parent.postMessage({ type: "f1-embed-height", view: "upload", height: h }, "*");
  };
  window.addEventListener("load", () => {
    postHeight();
    try { new ResizeObserver(postHeight).observe(document.body); } catch {}
  });
}

function _embedApplyView() {
  if (!EMBED_VIEW) return;
  const targetId = "section-" + EMBED_VIEW;
  document.querySelectorAll(".collapsible-section").forEach((s) => {
    s.classList.toggle("active", s.id === targetId);
    if (s.id !== targetId) s.style.display = "none";
  });
  document.querySelectorAll(".section-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.target === targetId);
  });
}
function _embedNotifyReady(status) {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "f1-embed-ready", status: status || "ok", view: EMBED_VIEW }, "*");
    }
  } catch (error) {
    console.error("Could not notify the parent that telemetry sessions were saved.", error);
  }
}
function _embedSelectSession() {
  if (!EMBED_TRACK) { _embedNotifyReady("no-track"); return Promise.resolve(false); }
  const wanted = normalizeTrackName(EMBED_TRACK);
  const wantedCat = EMBED_CAT ? String(EMBED_CAT).toLowerCase() : null;
  const seasonN = Number(EMBED_SEASON || currentSeason);

  const isPracticeView = EMBED_VIEW === "practice";
  // For the practice view we pick a Practice or Sprint session regardless of
  // `cat`, so the "Race → Practice" link surfaces every uploaded practice
  // AND the sprint for the same weekend.
  const isPracticeLikeSession = (s) => {
    const c = (s.category || "").toLowerCase();
    const st = (s.session_type || "").toLowerCase();
    // Only Practice sessions and the (race) Sprint. Exclude Qualifying and Sprint Shootout/Qualifying.
    return (
      c === "practice" || c.startsWith("practice") ||
      c === "sprint" ||
      /^p[123]$/.test(st) || st.includes("practice") || st.includes("fp")
    );
  };
  const sprintCats = ["sprint", "sprint qualifying", "sprint shootout"];
  const inBucket = (s) => {
    const c = (s.category || "").toLowerCase();
    if (c === "practice") return true; // practice belongs to either weekend bucket
    return wantedCat === "sprint" ? sprintCats.includes(c) : !sprintCats.includes(c);
  };
  const rank = (s) => {
    const c = (s.category || "").toLowerCase();
    if (c === "race") return 0;
    if (c === "sprint") return 1;
    if (c === "qualifying") return 2;
    if (c === "sprint qualifying" || c === "sprint shootout") return 3;
    if (c === "practice") return 4;
    return 5;
  };
  const trackSessions = allSessions.filter(
    (s) =>
      Number(s.season) === seasonN &&
      normalizeTrackName(s.track_name) === wanted,
  );

  let candidates;
  if (isPracticeView) {
    candidates = trackSessions.filter(isPracticeLikeSession);
  } else {
    const exact = wantedCat
      ? trackSessions.filter((s) => (s.category || "").toLowerCase() === wantedCat)
      : [];
    // No Race/Sprint uploaded yet: fall back to the best session actually
    // uploaded for THIS weekend (quali, then practice) instead of another track.
    candidates = exact.length ? exact : trackSessions.filter(inBucket);
  }
  const match = candidates.slice().sort((a, b) => rank(a) - rank(b))[0];
  if (match) {
    const _es = document.getElementById("embedEmptyState");
    if (_es) _es.style.display = "none";
    const _error = document.getElementById("embedLoadError");
    if (_error) _error.style.display = "none";
    return activateSession(match, `section-${EMBED_VIEW}`).then((loaded) => {
      if (isPracticeView) { try { _embedRenderPracticePicker(); } catch (e) { console.warn(e); } }
      _embedNotifyReady(loaded ? "ok" : "error");
      return loaded;
    });
  } else {
    sessionLoadToken++;
    currentData = null;
    _embedShowEmptyState();
    if (isPracticeView) { try { _embedRenderPracticePicker(); } catch (e) { console.warn(e); } }
    _embedNotifyReady("no-match");
    return Promise.resolve(false);
  }
}

const TELEMETRY_FIELDS_BY_SECTION = {
  "section-graphs": ["lap_history", "other_driver_lap_histories", "race_story", "stints", "results", "starting_fuel"],
  "section-data": ["lap_history", "stints", "starting_fuel"],
  "section-practice": ["lap_history", "stints", "starting_fuel"],
  "section-race-story": ["lap_history", "stints", "race_story", "results"],
  "section-compare": ["lap_history", "other_driver_lap_histories", "race_story"],
};

const SEASON_ANALYSIS_SECTIONS = new Set([
  "section-standings",
  "section-season-stats",
  "section-progress",
  "section-records",
]);
const WEEKEND_ANALYSIS_SECTIONS = new Set(["section-quali-results", "section-grid"]);
const ANALYSIS_FIELDS_BY_SECTION = {
  "section-standings": "results,race_story",
  "section-season-stats": "results",
  "section-progress": "results",
  "section-records": "results,race_story",
  "section-quali-results": "results",
  "section-grid": "results,race_story",
};

function activeSectionId() {
  if (EMBED_VIEW) return `section-${EMBED_VIEW}`;
  try {
    return localStorage.getItem("active_collapsible_section") || "section-standings";
  } catch {
    return "section-standings";
  }
}

function showSessionTelemetryError(sectionId, message) {
  const section = document.getElementById(sectionId);
  const target = section?.querySelector(".section-body") || document.getElementById("content");
  if (!target) {
    showError(message);
    return;
  }
  let alert = document.getElementById("sessionTelemetryError");
  if (!alert) {
    alert = document.createElement("div");
    alert.id = "sessionTelemetryError";
    alert.className = "race-story-empty";
    alert.setAttribute("role", "alert");
  }
  alert.textContent = message;
  target.prepend(alert);
}

async function ensureSectionAnalysis(session, sectionId, requestToken) {
  const seasonWide = SEASON_ANALYSIS_SECTIONS.has(sectionId);
  if (!seasonWide && !WEEKEND_ANALYSIS_SECTIONS.has(sectionId)) return true;
  if (!session.id) return true;

  const db = getSupabaseClient();
  if (!db) {
    showSessionTelemetryError(sectionId, "Telemetry database is not ready yet. Please retry in a moment.");
    return false;
  }

  try {
    const trackNames = WEEKEND_ANALYSIS_SECTIONS.has(sectionId)
      ? [...new Set(
          allSessions
            .filter(
              (row) =>
                row.season === session.season &&
                normalizeTrackName(row.track_name) === normalizeTrackName(session.track_name),
            )
            .map((row) => row.track_name)
            .concat(session.track_name)
            .filter(Boolean),
        )]
      : [];
    let query = db
      .from("telemetry_sessions")
      .select(`id,${ANALYSIS_FIELDS_BY_SECTION[sectionId]}`)
      .order("session_date", { ascending: true });
    if (!SEASON_ANALYSIS_SECTIONS.has(sectionId)) {
      query = query
        .eq("season", Number(session.season))
        .in("track_name", trackNames);
    } else if (sectionId !== "section-records") {
      query = query.eq("season", Number(session.season));
    }
    const careerSlot = getCareerSlot();
    if (careerSlot) query = query.eq("career_slot", careerSlot);
    const { data, error } = await query;
    if (error) throw error;
    if (requestToken !== sessionLoadToken || currentData?.id !== session.id) return false;

    const rows = data || [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    allSessions = allSessions.map((row) =>
      byId.has(row.id) ? { ...row, ...byId.get(row.id) } : row,
    );
    currentData = { ...currentData, ...(byId.get(session.id) || {}) };
    return true;
  } catch (error) {
    console.error("Failed to load section telemetry summaries", error);
    if (requestToken === sessionLoadToken && currentData?.id === session.id) {
      showSessionTelemetryError(sectionId, "Could not load telemetry summaries. Please try selecting this section again.");
    }
    return false;
  }
}

async function ensureSessionTelemetry(session, sectionId, requestToken) {
  const fields = TELEMETRY_FIELDS_BY_SECTION[sectionId] || [];
  const missing = fields.filter((field) => !Object.prototype.hasOwnProperty.call(session, field));
  if (!missing.length || !session.id) return true;

  const db = getSupabaseClient();
  if (!db) {
    showSessionTelemetryError(sectionId, "Telemetry database is not ready yet. Please retry in a moment.");
    return false;
  }

  try {
    const { data, error } = await db
      .from("telemetry_sessions")
      .select(missing.join(","))
      .eq("id", session.id)
      .single();
    if (error) throw error;
    if (requestToken !== sessionLoadToken || currentData?.id !== session.id) return false;
    currentData = { ...currentData, ...data };
    return true;
  } catch (error) {
    console.error("Failed to load selected session telemetry", error);
    if (requestToken === sessionLoadToken && currentData?.id === session.id) {
      showSessionTelemetryError(sectionId, "Could not load telemetry for this session. Please try selecting it again.");
    }
    return false;
  }
}

async function activateSession(session, sectionId = activeSectionId()) {
  const requestToken = ++sessionLoadToken;
  currentData = session;
  hideError();
  document.getElementById("sessionTelemetryError")?.remove();
  const summaryLoaded = await ensureSectionAnalysis(session, sectionId, requestToken);
  if (!summaryLoaded || requestToken !== sessionLoadToken) return false;
  const loaded = await ensureSessionTelemetry(currentData, sectionId, requestToken);
  if (!loaded || requestToken !== sessionLoadToken || currentData?.id !== session.id) return false;
  renderContent();
  renderSavedSessions(allSessions);
  return true;
}

function _embedShowEmptyState() {
  const content = document.getElementById("content");
  if (content) content.style.display = "none";
  let box = document.getElementById("embedEmptyState");
  if (!box) {
    box = document.createElement("div");
    box.id = "embedEmptyState";
    box.style.cssText =
      "margin:40px auto;max-width:520px;text-align:center;padding:28px;border:1px solid rgba(255,255,255,0.12);border-radius:12px;background:rgba(255,255,255,0.03);color:var(--secondary-text,#9aa)";
    box.innerHTML =
      '<div style="font-size:2rem;margin-bottom:8px">\uD83D\uDCED</div>' +
      '<div style="font-weight:800;color:#fff;margin-bottom:6px">No data for this session yet</div>' +
      '<div style="font-size:0.9rem">Upload the telemetry file for this weekend to see it here.</div>';
    (document.querySelector(".main-content") || document.body).appendChild(box);
  }
  box.style.display = "block";
}

function _embedShowErrorState(message) {
  const content = document.getElementById("content");
  if (content) content.style.display = "none";
  let box = document.getElementById("embedLoadError");
  if (!box) {
    box = document.createElement("div");
    box.id = "embedLoadError";
    box.setAttribute("role", "alert");
    box.style.cssText =
      "margin:40px auto;max-width:520px;text-align:center;padding:28px;border:1px solid rgba(255,80,80,0.35);border-radius:12px;background:rgba(255,60,60,0.08);color:#fff";
    (document.querySelector(".main-pane") || document.body).appendChild(box);
  }
  box.textContent = message;
  box.style.display = "block";
}

// Render a session picker at the top of the practice section listing every
// Practice (and Sprint) session uploaded for this track so the user can
// switch between P1/P2/P3/Sprint.
function _embedRenderPracticePicker() {
  const section = document.getElementById("section-practice");
  if (!section) return;
  const wanted = normalizeTrackName(EMBED_TRACK || "");
  const seasonN = Number(EMBED_SEASON || currentSeason);
  const isPracticeLike = (s) => {
    const c = (s.category || "").toLowerCase();
    const st = (s.session_type || "").toLowerCase();
    // Only Practice, Sprint (race), and Race. Explicitly exclude Sprint Quali/Shootout.
    if (c === "sprint qualifying" || c === "sprint shootout") return false;
    return (
      c === "practice" || c.startsWith("practice") ||
      c === "sprint" ||
      c === "race" ||
      /^p[123]$/.test(st) || st.includes("practice") || st.includes("fp")
    );
  };
  const orderKey = (s) => {
    const c = (s.category || "").toLowerCase();
    const st = (s.session_type || "").toLowerCase();
    if (/^p1$/.test(st) || st.includes("practice 1") || st.includes("fp1")) return "1";
    if (/^p2$/.test(st) || st.includes("practice 2") || st.includes("fp2")) return "2";
    if (/^p3$/.test(st) || st.includes("practice 3") || st.includes("fp3")) return "3";
    if (c === "sprint") return "5";
    if (c === "race") return "6";
    return "9" + (s.session_type || "");
  };
  const list = allSessions
    .filter((s) =>
      Number(s.season) === seasonN &&
      normalizeTrackName(s.track_name) === wanted &&
      isPracticeLike(s),
    )

    .sort((a, b) => orderKey(a).localeCompare(orderKey(b)));

  let picker = document.getElementById("embedPracticePicker");
  if (!picker) {
    picker = document.createElement("div");
    picker.id = "embedPracticePicker";
    picker.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 18px;padding:12px;border:1px solid var(--border-color);border-radius:10px;background:rgba(255,255,255,0.04);";
    const body = section.querySelector(".section-body");
    if (body) body.prepend(picker); else section.prepend(picker);
  }
  if (list.length === 0) {
    const totalPract = allSessions.filter(isPracticeLike).length;
    picker.innerHTML = `<div style="color:var(--secondary-text);font-size:0.9rem">No Practice or Sprint sessions uploaded for this track yet (season ${seasonN}, track "${wanted}"). Total practice/sprint sessions across all tracks: ${totalPract}. Upload a Practice_*.json or Sprint_*.json to see the summary here.</div>`;
    return;
  }
  const currentId = currentData && (currentData.id || currentData.created_at);
  const labelFor = (s) => {
    const st = s.session_type || "";
    const c = (s.category || "").toLowerCase();
    if (c === "sprint") return "Sprint";
    if (c === "race") return "Race";
    if (st) return st;
    return "Practice";
  };
  picker.innerHTML =
    '<div style="width:100%;font-size:0.72rem;letter-spacing:0.14em;text-transform:uppercase;color:var(--secondary-text);margin-bottom:4px">Practice & Sprint Sessions</div>' +
    list.map((s) => {
      const id = s.id || s.created_at;
      const label = labelFor(s);
      const isActive = String(id) === String(currentId);
      const isSprint = (s.category || "").toLowerCase().startsWith("sprint");
      const accent = isSprint ? "#f59e0b" : "#ef4444";
      return `<button type="button" data-sid="${id}" style="padding:8px 14px;border-radius:8px;border:1px solid ${isActive ? accent : "rgba(255,255,255,0.15)"};background:${isActive ? "rgba(239,68,68,0.15)" : "rgba(255,255,255,0.03)"};color:#fff;font-weight:700;font-size:0.85rem;cursor:pointer">${label}</button>`;
    }).join("");
  picker.querySelectorAll("button[data-sid]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sid = btn.getAttribute("data-sid");
      const next = list.find((s) => String(s.id || s.created_at) === String(sid));
      if (next) {
        activateSession(next, "section-practice")
          .then(() => _embedRenderPracticePicker())
          .catch((e) => console.warn(e));
      }
    });
  });
}
if (EMBED_SEASON) currentSeason = Number(EMBED_SEASON) || 1;



// Global state for Practice Fuel Calculator
let selectedPracticeLaps = new Set();
let practiceFuelMap = new Map();
let lastPracticeSessionId = null;

const COMPOUND_COLORS = {
  SOFT: "#ff3333",
  MEDIUM: "#ffff33",
  HARD: "#ffffff",
  INTERMEDIATE: "#33ff33",
  WET: "#3333ff",
};

const TEAM_COLORS = {
  Mercedes: "#27f4d2",
  Ferrari: "#f91536",
  "Red Bull": "#3671C6",
  McLaren: "#f58020",
  "Aston Martin": "#229971",
  Alpine: "#0093cc",
  Williams: "#64c4ff",
  "Racing Bulls": "#6692ff",
  Haas: "#b6babd",
  Audi: "rgb(240, 70, 70)",
  Cadillac: "#7c7c7c",
  "My Team": "#b81d89",
};

// Mapping track IDs to country flags
const trackToFlag = {
  melbourne: "🇦🇺",
  shanghai: "🇨🇳",
  suzuka: "🇯🇵",
  sakhir: "🇧🇭",
  jeddah: "🇸🇦",
  miami: "🇺🇸",
  imola: "🇮🇹",
  monaco: "🇲🇨",
  catalunya: "🇪🇸",
  montreal: "🇨🇦",
  austria: "🇦🇹",
  silverstone: "🇬🇧",
  spa: "🇧🇪",
  hungaroring: "🇭🇺",
  zandvoort: "🇳🇱",
  monza: "🇮🇹",
  madrid: "🇪🇸",
  baku: "🇦🇿",
  singapore: "🇸🇬",
  texas: "🇺🇸",
  austin: "🇺🇸",
  mexico: "🇲🇽",
  mexico_city: "🇲🇽",
  interlagos: "🇧🇷",
  brazil: "🇧🇷",
  las_vegas: "🇺🇸",
  lasvegas: "🇺🇸",
  "las vegas": "🇺🇸",
  vegas: "🇺🇸",
  losail: "🇶🇦",
  qatar: "🇶🇦",
  abu_dhabi: "🇦🇪",
  yas_marina: "🇦🇪",
  abu: "🇦🇪",
  "abu dhabi": "🇦🇪",
  sepang: "🇲🇾",
  malaysia: "🇲🇾",
};
const trackToCountryCode = {
  melbourne: "AUS",
  shanghai: "CHN",
  suzuka: "JPN",
  sakhir: "BHR",
  jeddah: "KSA",
  miami: "USA",
  imola: "ITA",
  monaco: "MON",
  catalunya: "ESP",
  montreal: "CAN",
  austria: "AUT",
  silverstone: "GBR",
  spa: "BEL",
  hungaroring: "HUN",
  zandvoort: "NED",
  monza: "ITA",
  madrid: "ESP",
  baku: "AZE",
  singapore: "SGP",
  texas: "USA",
  austin: "USA",
  mexico: "MEX",
  mexico_city: "MEX",
  interlagos: "BRA",
  brazil: "BRA",
  las_vegas: "USA",
  lasvegas: "USA",
  "las vegas": "USA",
  vegas: "USA",
  losail: "QAT",
  qatar: "QAT",
  abu_dhabi: "UAE",
  yas_marina: "UAE",
  abu: "UAE",
  "abu dhabi": "UAE",
  austria_reverse: "AUT",
  silverstone_reverse: "GBR",
  zandvoort_reverse: "NED",
  madring: "ESP",
  sao_paulo: "BRA",
  india: "IND",
  hockenheim: "GER",
  nurburgring: "GER",
  istanbul: "TUR",
  portimao: "POR",
  sepang: "MAS",
  sochi: "RUS",
  paul_ricard: "FRA",
  mugello: "ITA",
  yeongam: "KOR",
  kyalami: "RSA",
  valencia: "ESP",
  fuji: "JPN",
};

// Full race lap counts per track (100 % race distance) matching the F1 26 game calendar.
const TRACK_RACE_LAPS = {
  melbourne: 58, shanghai: 56, suzuka: 53, sakhir: 57, jeddah: 50, miami: 57,
  montreal: 70, monaco: 78, catalunya: 66, austria: 71, austria_reverse: 71,
  silverstone: 52, silverstone_reverse: 52, spa: 44, hungaroring: 70,
  zandvoort_reverse: 72, zandvoort: 72, monza: 53,
  madring: 57, madrid: 57, baku: 51, singapore: 61, texas: 56, austin: 56,
  mexico: 71, mexico_city: 71, interlagos: 71, brazil: 71, sao_paulo: 71,
  las_vegas: 50, vegas: 50, losail: 57, qatar: 57, abu_dhabi: 58,
  yas_marina: 58, abu: 58, imola: 63, portimao: 66, sepang: 56,
};
function getTrackRaceLength(trackName) {
  const key = normalizeTrackName(trackName);
  return TRACK_RACE_LAPS[key] || null;
}

// Initialize Supabase lazily so the app stays interactive if the CDN is slow or blocked.
const SUPABASE_URL = "https://kbjjtiajugxvhoboqxwb.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imtiamp0aWFqdWd4dmhvYm9xeHdiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYwODE5NzUsImV4cCI6MjA5MTY1Nzk3NX0.VI2B5EcQXx_aaXyOB-eGXentTbMRG6obxu6IjUv7juI";
let supabaseClient = null;
let supabaseWarningShown = false;

function getSupabaseClient(options = {}) {
  if (supabaseClient) return supabaseClient;
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    if (!options.silent && !supabaseWarningShown) {
      console.warn("Supabase library is not available yet; DB features are temporarily disabled.");
      supabaseWarningShown = true;
    }
    return null;
  }
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return supabaseClient;
}

function loadDatabaseBackedData() {
  return loadSavedSessions().then(async () => {
    await autoLoadDriverTeams();
  });
}

// F1 2026 Calendar Order for sorting
const F1_2026_CALENDAR = [
  "melbourne",
  "shanghai",
  "suzuka",
  "sakhir",
  "jeddah",
  "miami",
  "montreal",
  "monaco",
  "catalunya",
  "austria_reverse",
  "austria",
  "silverstone_reverse",
  "silverstone",
  "spa",
  "hungaroring",
  "zandvoort_reverse",
  "zandvoort",
  "monza",
  "madring",
  "baku",
  "singapore",
  "texas",
  "mexico",
  "brazil",
  "las_vegas",
  "losail",
  "abu_dhabi",
];

// Tracks available for personal notes (F1 game roster incl. legacy tracks)
const NOTES_TRACKS = [
  { key: "melbourne", label: "Melbourne", flag: "🇦🇺" },
  { key: "shanghai", label: "Shanghai", flag: "🇨🇳" },
  { key: "suzuka", label: "Suzuka", flag: "🇯🇵" },
  { key: "sakhir", label: "Bahrain", flag: "🇧🇭" },
  { key: "jeddah", label: "Jeddah", flag: "🇸🇦" },
  { key: "miami", label: "Miami", flag: "🇺🇸" },
  { key: "imola", label: "Imola", flag: "🇮🇹" },
  { key: "monaco", label: "Monaco", flag: "🇲🇨" },
  { key: "montreal", label: "Montreal", flag: "🇨🇦" },
  { key: "catalunya", label: "Catalunya", flag: "🇪🇸" },
  { key: "austria_reverse", label: "Red Bull Ring (Reverse)", flag: "🇦🇹" },
  { key: "austria", label: "Red Bull Ring", flag: "🇦🇹" },
  { key: "silverstone_reverse", label: "Silverstone (Reverse)", flag: "🇬🇧" },
  { key: "silverstone", label: "Silverstone", flag: "🇬🇧" },
  { key: "spa", label: "Spa", flag: "🇧🇪" },
  { key: "hungaroring", label: "Hungaroring", flag: "🇭🇺" },
  { key: "zandvoort_reverse", label: "Zandvoort (Reverse)", flag: "🇳🇱" },
  { key: "zandvoort", label: "Zandvoort", flag: "🇳🇱" },
  { key: "monza", label: "Monza", flag: "🇮🇹" },
  { key: "sepang", label: "Malaysia (Sepang)", flag: "🇲🇾" },
  { key: "madring", label: "Madring", flag: "🇪🇸" },
  { key: "baku", label: "Baku", flag: "🇦🇿" },
  { key: "singapore", label: "Singapore", flag: "🇸🇬" },
  { key: "texas", label: "COTA", flag: "🇺🇸" },
  { key: "mexico", label: "Mexico City", flag: "🇲🇽" },
  { key: "brazil", label: "Interlagos", flag: "🇧🇷" },
  { key: "las_vegas", label: "Las Vegas", flag: "🇺🇸" },
  { key: "losail", label: "Losail", flag: "🇶🇦" },
  { key: "abu_dhabi", label: "Yas Marina", flag: "🇦🇪" },
  { key: "portimao", label: "Portimão", flag: "🇵🇹" },
];
document
  .getElementById("fileInput")
  .addEventListener("change", handleFileUpload);

// Drag & drop: route dropped files through the same change handler as the
// file picker, and stop the browser from navigating away on stray drops.
(function () {
  const label = document.querySelector('label[for="fileInput"]');
  const input = document.getElementById("fileInput");
  if (!label || !input) return;
  ["dragenter", "dragover"].forEach((type) =>
    label.addEventListener(type, (e) => {
      e.preventDefault();
      label.classList.add("dragover");
    })
  );
  ["dragleave", "drop"].forEach((type) =>
    label.addEventListener(type, () => label.classList.remove("dragover"))
  );
  label.addEventListener("drop", (e) => {
    e.preventDefault();
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    try {
      const dt = new DataTransfer();
      for (const f of files) dt.items.add(f);
      input.files = dt.files;
    } catch {
      return;
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => e.preventDefault());
})();

window.addEventListener("DOMContentLoaded", () => {
  // Initialize Theme
  const themeToggle = document.getElementById("themeToggle");
  const savedTheme = localStorage.getItem("theme");

  const applyTheme = (isLight) => {
    document.body.classList.toggle("light-theme", isLight);
    const action = isLight ? "Switch to dark mode" : "Switch to light mode";
    themeToggle.setAttribute("aria-label", action);
    themeToggle.title = action;
    themeToggle.textContent = isLight ? "🌙" : "☀️";
  };

  applyTheme(savedTheme === "light");
  themeToggle.addEventListener("click", () => {
    const isLight = !document.body.classList.contains("light-theme");
    applyTheme(isLight);
    localStorage.setItem("theme", isLight ? "light" : "dark");
  });
  window.addEventListener("storage", (event) => {
    if (event.key === "theme") applyTheme(event.newValue === "light");
  });

  renderSeasonSelector();
  initCollapsibleSections();
  initChartCollapseControls();
  initMobileChartNavigation();
  _embedApplyView();

  // Load sessions then attempt to auto-load driver teams for the selected season.
  // This runs after the UI is wired so slow/failed DB startup cannot freeze clicks.
  window.addEventListener("supabase-ready", () => { loadDatabaseBackedData(); loadTrackNotes(); }, {
    once: true,
  });
  const onSupabaseError = () => {
    const message = "Could not connect to the telemetry service. Check your connection and retry.";
    console.error(message);
    if (EMBED_VIEW) {
      _embedShowErrorState(message);
      _embedNotifyReady("error");
    } else {
      showError(message);
    }
  };
  window.addEventListener("supabase-error", onSupabaseError, { once: true });
  loadDatabaseBackedData();
  loadTrackNotes();
  if (window.supabaseLoadFailed) onSupabaseError();

  const qualiGapToggleBtn = document.getElementById("qualiGapToggleBtn");
  if (qualiGapToggleBtn) {
    qualiGapToggleBtn.addEventListener("click", () => {
      qualiGapMode = qualiGapMode === "leader" ? "next" : "leader";
      updateQualiGapButton();
      renderQualiResults();
    });
    updateQualiGapButton();
  }

  const qualiSectorToggleBtn = document.getElementById("qualiSectorToggleBtn");
  if (qualiSectorToggleBtn) {
    qualiSectorToggleBtn.addEventListener("click", () => {
      qualiTimeMode = qualiTimeMode === "lap" ? "sectors" : "lap";
      updateQualiSectorButton();
      renderQualiResults();
    });
    updateQualiSectorButton();
  }
  // Setup download template button
  const dlBtn = document.getElementById("downloadTemplateBtn");
  if (dlBtn) dlBtn.addEventListener("click", handleDownloadTemplate);

  const dlQualiBtn = document.getElementById("downloadQualiTemplateBtn");
  if (dlQualiBtn)
    dlQualiBtn.addEventListener("click", handleDownloadQualiTemplate);
  const templateRow = dlBtn?.parentElement;
  if (templateRow && !document.getElementById("downloadStandingsTemplateBtn")) {
    const dlStandingsBtn = document.createElement("button");
    dlStandingsBtn.id = "downloadStandingsTemplateBtn";
    dlStandingsBtn.className = "download-btn small";
    dlStandingsBtn.title = "Download a standings-only manual race file";
    dlStandingsBtn.textContent = "Standings only";
    dlStandingsBtn.addEventListener("click", handleDownloadStandingsTemplate);
    templateRow.appendChild(dlStandingsBtn);
  }

  const _st = document.getElementById("searchTrack");
  if (_st) _st.addEventListener("input", () => renderSavedSessions(allSessions));
  const _fc = document.getElementById("filterCategory");
  if (_fc) _fc.addEventListener("change", () => renderSavedSessions(allSessions));
  const _ss = document.getElementById("sortSessions");
  if (_ss) _ss.addEventListener("change", () => renderSavedSessions(allSessions));
});

async function handleDownloadTemplate() {
  // Prefer serving the workspace template file if present
  try {
    const resp = await fetch("/app/telemetry_template.json");
    if (resp.ok) {
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "telemetry_template.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }
  } catch (err) {
    // fall through to fallback template
  }

  // Fallback: build a basic universal template
  const template = {
    track_name: "",
    created_at: new Date().toISOString(),
    driver_name: "X",
    category: "Race",
    season: 1,
    starting_position: null,
    finishing_position: null,
    starting_fuel: null,
    stints: [],
    lap_history: [],
    results: [],
  };

  const blob = new Blob([JSON.stringify([template], null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `telemetry_template.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function handleDownloadStandingsTemplate() {
  try {
    const resp = await fetch("/app/Race_Melbourne.json");
    if (resp.ok) {
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "Race_Melbourne.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }
  } catch {}

  const manualRace = {
    _about: "STANDINGS-ONLY race summary. This file intentionally contains no lap history or telemetry.",
    track_name: "Australia",
    created_at: "2026-03-08T05:00:00.000Z",
    driver_name: "Piotr Feledziak",
    category: "Race",
    session_type: "Race",
    season: 3,
    finishing_position: 1,
    stints: [],
    lap_history: [],
    classification: [
      { position: 1, name: "FELEDZIAK", team: "Ferrari", status: "FINISHED", points: 25, is_dnf: false },
      { position: 2, name: "LECLERC", team: "Ferrari", status: "FINISHED", points: 18, is_dnf: false },
      { position: 3, name: "NORRIS", team: "McLaren", status: "FINISHED", points: 15, is_dnf: false },
      { position: 4, name: "PIASTRI", team: "McLaren", status: "FINISHED", points: 12, is_dnf: false },
      { position: 5, name: "HAMILTON", team: "Williams", status: "FINISHED", points: 10, is_dnf: false },
      { position: 6, name: "SAINZ", team: "Williams", status: "FINISHED", points: 8, is_dnf: false },
      { position: 7, name: "ANTONELLI", team: "Mercedes", status: "FINISHED", points: 6, is_dnf: false },
      { position: 8, name: "HULKENBERG", team: "Audi", status: "FINISHED", points: 4, is_dnf: false },
      { position: 9, name: "RUSSELL", team: "Mercedes", status: "FINISHED", points: 2, is_dnf: false },
      { position: 10, name: "ALONSO", team: "Aston Martin", status: "FINISHED", points: 1, is_dnf: false },
      { position: 11, name: "OCON", team: "Haas", status: "FINISHED", points: 0, is_dnf: false },
      { position: 12, name: "LAWSON", team: "Haas", status: "FINISHED", points: 0, is_dnf: false },
      { position: 13, name: "HADJAR", team: "Red Bull", status: "FINISHED", points: 0, is_dnf: false },
      { position: 14, name: "BORTOLETO", team: "Audi", status: "FINISHED", points: 0, is_dnf: false },
      { position: 15, name: "COLAPINTO", team: "Alpine", status: "FINISHED", points: 0, is_dnf: false },
      { position: 16, name: "MARTI", team: "Racing Bulls", status: "FINISHED", points: 0, is_dnf: false },
      { position: 17, name: "BEARMAN", team: "Racing Bulls", status: "FINISHED", points: 0, is_dnf: false },
      { position: 18, name: "PEREZ", team: "Cadillac", status: "FINISHED", points: 0, is_dnf: false },
      { position: 19, name: "ALBON", team: "Red Bull", status: "FINISHED", points: 0, is_dnf: false },
      { position: 20, name: "GASLY", team: "Alpine", status: "FINISHED", points: 0, is_dnf: false },
      { position: 21, name: "BOTTAS", team: "Cadillac", status: "FINISHED", points: 0, is_dnf: false },
      { position: 22, name: "STROLL", team: "Aston Martin", status: "RETIRED", points: 0, is_dnf: true }
    ]
  };
  const blob = new Blob([JSON.stringify(manualRace, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "Race_Melbourne.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function handleDownloadQualiTemplate() {
  // Prefer serving the workspace qualifying template file if present
  try {
    const resp = await fetch("/app/qualifying_template.json");
    if (resp.ok) {
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "qualifying_template.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }
  } catch (err) {
    // fall through to fallback template
  }

  // Fallback: build a basic qualifying template
  const qualiTemplates = [
    {
      track_name: "Silverstone",
      created_at: new Date().toISOString(),
      driver_name: "X",
      category: "Qualifying",
      season: 1,
      session_type: "Q1",
      starting_position: null,
      finishing_position: null,
      starting_fuel: null,
      stints: [],
      lap_history: [],
      results: Array.from({ length: 22 }, (_, i) => ({
        name: `Driver ${i + 1}`,
        position: i + 1,
        q1: `1:${27 + Math.floor(i / 5)}:${(543 + i * 10).toString().padStart(3, "0")}`,
        q2: null,
        q3: null,
        best_lap: `1:${27 + Math.floor(i / 5)}:${(543 + i * 10).toString().padStart(3, "0")}`,
      })),
    },
    {
      track_name: "Silverstone",
      created_at: new Date().toISOString(),
      driver_name: "X",
      category: "Qualifying",
      season: 1,
      session_type: "Q2",
      starting_position: null,
      finishing_position: null,
      starting_fuel: null,
      stints: [],
      lap_history: [],
      results: Array.from({ length: 11 }, (_, i) => ({
        name: `Driver ${i + 1}`,
        position: i + 1,
        q1: null,
        q2: `1:${26 + Math.floor(i / 6)}:${(123 + i * 10).toString().padStart(3, "0")}`,
        q3: null,
        best_lap: `1:${26 + Math.floor(i / 6)}:${(123 + i * 10).toString().padStart(3, "0")}`,
      })),
    },
    {
      track_name: "Silverstone",
      created_at: new Date().toISOString(),
      driver_name: "X",
      category: "Qualifying",
      season: 1,
      session_type: "Q3",
      starting_position: null,
      finishing_position: null,
      starting_fuel: null,
      stints: [],
      lap_history: [],
      results: Array.from({ length: 10 }, (_, i) => ({
        name: `Driver ${i + 1}`,
        position: i + 1,
        q1: null,
        q2: null,
        q3: `1:${25 + Math.floor(i / 10)}:${(987 + i * 10).toString().padStart(3, "0")}`,
        best_lap: `1:${25 + Math.floor(i / 10)}:${(987 + i * 10).toString().padStart(3, "0")}`,
      })),
    },
  ];

  const blob = new Blob([JSON.stringify(qualiTemplates, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `qualifying_template.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Global track normalization for linking sessions
function normalizeTrackName(name) {
  const n = (name || "").toLowerCase().trim().replace(/[\s-]/g, "_");
  if (
    n === "malaysia" ||
    n === "malaysia_(sepang)" ||
    n === "malaysia_sepang" ||
    n === "sepang_international_circuit"
  ) return "sepang";
  if (n === "canada" || n === "canadian_grand_prix") return "montreal";
  if (n === "spain" || n === "spanish_grand_prix" || n === "barcelona") return "catalunya";
  if (n === "madrid" || n === "madring") return "madring";
  if (n === "vegas" || n === "lasvegas") return "las_vegas";
  if (n === "interlagos" || n === "sao_paulo" || n === "são_paulo") return "brazil";
  if (n === "mexico_city") return "mexico";
  if (n === "abu" || n === "yas_marina") return "abu_dhabi";
  if (n === "austin") return "texas";
  if (n === "qatar") return "losail";
  return n;
}


function getTrackCalendarIndex(trackName) {
  const index = F1_2026_CALENDAR.indexOf(normalizeTrackName(trackName));
  return index === -1 ? 999 : index;
}

// Round order = the order each track was first driven in that season, so
// modded tracks (India, Hockenheim, …) slot in where they were raced.
// Tracks with no dated session fall back to the official calendar order.
function trackFirstDriven(season, trackName) {
  const key = normalizeTrackName(trackName);
  let first = Infinity;
  for (const s of (typeof allSessions !== "undefined" && allSessions) || []) {
    if ((s.season || 1) !== season || normalizeTrackName(s.track_name) !== key) continue;
    const t = Date.parse(s.created_at || s.session_date || "");
    if (!isNaN(t) && t < first) first = t;
  }
  return first;
}

function sortSessionsByCalendar(a, b) {
  if ((a.season || 1) !== (b.season || 1)) return (a.season || 1) - (b.season || 1);
  const season = a.season || 1;
  const fa = trackFirstDriven(season, a.track_name);
  const fb = trackFirstDriven(season, b.track_name);
  if (fa !== fb && (isFinite(fa) || isFinite(fb))) return fa - fb;
  const calendarDiff = getTrackCalendarIndex(a.track_name) - getTrackCalendarIndex(b.track_name);
  if (calendarDiff !== 0) return calendarDiff;
  const categoryOrder = { Sprint: 0, Race: 1 };
  const categoryDiff = (categoryOrder[a.category] ?? 2) - (categoryOrder[b.category] ?? 2);
  if (categoryDiff !== 0) return categoryDiff;
  return new Date(a.created_at || a.session_date || 0) - new Date(b.created_at || b.session_date || 0);
}

let resizeTimeout;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    if (currentData) {
      renderContent();
    }
  }, 250);
});

const UPLOAD_MAX_BYTES = 40 * 1024 * 1024;

function uploadStatusEl() {
  let el = document.getElementById("uploadStatus");
  if (!el) {
    el = document.createElement("div");
    el.id = "uploadStatus";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    const anchor = document.getElementById("error");
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor);
    else document.body.prepend(el);
  }
  return el;
}

function escUp(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function renderUploadStatus(state) {
  const el = uploadStatusEl();
  window.parent.postMessage({
    type: "f1-upload-progress",
    progress: state ? {
      phase: state.phase,
      title: state.title,
      files: state.files.map((file) => ({ name: file.name, status: file.status, msg: file.msg || "" })),
    } : null,
  }, "*");
  if (!state) { el.innerHTML = ""; el.style.display = "none"; return; }
  el.style.display = "block";
  const done = state.files.filter((f) => f.status !== "pending" && f.status !== "working").length;
  const pct = state.files.length ? Math.round((done / state.files.length) * 100) : 0;
  const icon = { pending: "•", working: "⏳", ok: "✓", warn: "!", error: "✕" };
  const rows = state.files.map((f) =>
    `<li class="up-row up-${f.status}"><span class="up-ico">${icon[f.status] || "•"}</span>` +
    `<span class="up-name">${escUp(f.name)}</span>` +
    `<span class="up-msg">${escUp(f.msg || "")}</span></li>`).join("");
  el.className = "upload-status up-phase-" + state.phase;
  el.innerHTML =
    `<div class="up-head"><strong>${escUp(state.title)}</strong><span>${pct}%</span></div>` +
    `<div class="up-bar"><div style="width:${state.phase === "saving" ? 95 : pct}%"></div></div>` +
    (state.hint ? `<div class="up-hint">${escUp(state.hint)}</div>` : "") +
    `<ul class="up-list">${rows}</ul>` +
    (state.phase === "done" || state.phase === "failed"
      ? `<button type="button" class="up-dismiss">Dismiss</button>` : "");
  const btn = el.querySelector(".up-dismiss");
  if (btn) btn.onclick = () => renderUploadStatus(null);
}

async function handleFileUpload(e) {
  const input = e.target;
  const files = Array.from(input?.files || []);
  if (files.length === 0) return;

  hideError();
  const state = {
    phase: "reading",
    title: `Reading ${files.length} file${files.length > 1 ? "s" : ""}…`,
    hint: "",
    files: files.map((f) => ({ name: f.name, status: "pending", msg: "Waiting" })),
  };
  renderUploadStatus(state);
  showLoading(true);

  const sessionsToPersist = [];
  const sessionRow = [];
  let lastProcessedSession = null;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const row = state.files[i];
    row.status = "working";
    row.msg = "Reading…";
    renderUploadStatus(state);

    const filename = file.name.toLowerCase();
    if (!/\.(json|txt|jsonl)$/i.test(file.name)) {
      row.status = "error"; row.msg = "Not a JSON file — export the session as .json from the telemetry app.";
      continue;
    }
    if (file.size === 0) { row.status = "error"; row.msg = "File is empty."; continue; }
    if (file.size > UPLOAD_MAX_BYTES) {
      row.status = "error"; row.msg = `Too large (${(file.size / 1048576).toFixed(1)} MB, max 40 MB).`; continue;
    }

    let category = "Race";
    if (filename.includes("shootout") || filename.includes("sprint_shootout")) category = "Sprint Shootout";
    else if (filename.includes("qualifying") || filename.includes("quali")) category = "Qualifying";
    else if (filename.includes("sprint")) category = "Sprint";
    else if (/practi[cs]e|fp1|fp2|fp3/.test(filename)) category = "Practice";
    else if (filename.includes("time trial") || filename.includes("tt")) category = "Time Trial";

    try {
      const rawText = await file.text();
      let data = null;
      try {
        data = JSON.parse(rawText);
      } catch (error) {
        const parsedLines = [];
        for (const line of rawText.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try { parsedLines.push(JSON.parse(line)); } catch (err) { /* skip */ }
        }
        if (!parsedLines.length) {
          row.status = "error"; row.msg = "Couldn't read JSON — the file may be cut off or corrupted. Re-export it.";
          continue;
        }
        data = parsedLines;
      }

      row.msg = "Processing telemetry…";
      renderUploadStatus(state);
      data = sanitizeDeep(data);
      const playerData = processTelemetryData(data);
      if (playerData && playerData.length > 0) {
        // Pre-made summaries (e.g. the race/quali templates) can hold several
        // sessions in one file — save each one with its own category.
        const isSummary = isSessionSummary(data) || (Array.isArray(data) && data.length > 0 && data.every(isSessionSummary));
        const list = isSummary ? playerData.filter((s) => s && typeof s === "object") : [playerData[0]];
        const labels = [];
        list.forEach((session) => {
          session.category = (isSummary && session.category) || category;
          session.season = currentSeason;
          if (session.track_name === "Unknown" || !session.track_name) {
            const parts = filename.replace(".json", "").split(/[_-]/);
            const trackGuess = parts.find((p) => !["race", "sprint", "quali", "qualifying"].includes(p));
            if (trackGuess) session.track_name = trackGuess;
          }
          sessionsToPersist.push(session);
          lastProcessedSession = session;
          labels.push(session.session_type || session.category);
        });
        sessionRow.push(row);
        const first = list[0];
        row.status = "working";
        row.msg = `${list.length > 1 ? labels.join(", ") : first.category} · ${first.track_name || "Unknown track"} — ready to save`;
      } else {
        row.status = "error";
        row.msg = "No player driver found (is-player: true). Make sure this is your own session file.";
      }
    } catch (err) {
      console.error(`Error processing file ${file.name}:`, err);
      row.status = "error";
      row.msg = "Couldn't process this file: " + (err && err.message ? err.message : "unknown error");
    }
    renderUploadStatus(state);
  }

  if (sessionsToPersist.length > 0) {
    state.phase = "saving";
    state.title = `Saving ${sessionsToPersist.length} session${sessionsToPersist.length > 1 ? "s" : ""} to Season ${currentSeason}…`;
    renderUploadStatus(state);
    try {
      await saveSessions(sessionsToPersist);
      sessionRow.forEach((r) => { r.status = "ok"; r.msg = r.msg.replace(" — ready to save", " — saved"); });
      currentData = allSessions.find((s) => s.session_date === lastProcessedSession.created_at) || lastProcessedSession;
      renderContent();
    } catch (err) {
      console.error("Save failed:", err);
      const msg = err && err.message ? err.message : "Save failed";
      sessionRow.forEach((r) => { r.status = "error"; r.msg = "Not saved: " + msg; });
      state.hint = /signed in/i.test(msg)
        ? "Sign in again, then pick the same files — nothing was saved."
        : /network|fetch|Failed to fetch/i.test(msg)
          ? "Connection problem. Check your internet and upload the same files again."
          : "Nothing was saved. Try uploading the same files again.";
    }
  }

  const ok = state.files.filter((f) => f.status === "ok").length;
  const bad = state.files.filter((f) => f.status === "error").length;
  state.phase = ok > 0 ? "done" : "failed";
  state.title = ok > 0
    ? `Uploaded ${ok} of ${files.length} file${files.length > 1 ? "s" : ""}${bad ? ` · ${bad} skipped` : ""}`
    : "Upload failed";
  if (!state.hint && bad) state.hint = "Fix the files marked ✕ and upload just those again — saved ones don't need re-uploading.";
  renderUploadStatus(state);
  if (ok > 0 && !bad) setTimeout(() => { if (state.phase === "done") renderUploadStatus(null); }, 8000);

  showLoading(false);
  if (input) input.value = "";
}

function showLoading(show) {
  const el = document.getElementById("loading");
  el.style.display = show ? "block" : "none";
  el.classList.toggle("active", !!show);
}

function showError(message) {
  const errorEl = document.getElementById("error");
  errorEl.textContent = message;
  errorEl.style.display = "block";
}

function hideError() {
  document.getElementById("error").style.display = "none";
}

function buildRaceStory(rootData, playerName, playerTeam, classification_data) {
  if (!rootData || typeof rootData !== "object") return null;
  const positionHistoryRoot = rootData["position-history"] || [];
  const overtakeRecords = rootData["overtakes"]?.records || [];
  const speedTraps = rootData["speed-trap-records"] || [];

  // Driver names arrive with inconsistent casing/whitespace depending on the
  // career type (Driver career files often differ from My Team ones), so all
  // player matching below is normalized.
  const _norm = (v) => String(v == null ? "" : v).trim().toUpperCase();
  const PLAYER = _norm(playerName);
  const playerPos = positionHistoryRoot.find((p) => _norm(p.name) === PLAYER);
  if (!playerPos && !classification_data?.length) return null;

  const position_history = (playerPos?.["driver-position-history"] || [])
    .filter((p) => p["lap-number"] >= 0)
    .map((p) => ({ lap: p["lap-number"], position: p.position }));

  // Fallback when the file has no per-lap position history for the player
  // (seen in some Driver-career exports): derive a minimal start→finish line
  // from the final classification so the Race Story still renders.
  if (!position_history.length) {
    const own = (classification_data || []).find(
      (e) => _norm(e["driver-name"]) === PLAYER,
    );
    const fc = own?.["final-classification"] || {};
    const finishPos = Number(fc.position || 0);
    const lapsDone = Number(fc["num-laps"] || 0);
    if (finishPos > 0) {
      const gridPos = Number(fc["grid-position"] || finishPos);
      position_history.push({ lap: 0, position: gridPos });
      position_history.push({ lap: Math.max(1, lapsDone), position: finishPos });
    }
  }

  // Podium = top 3 by final-classification.position
  const podium = [];
  const sortedClass = [...(classification_data || [])]
    .filter((e) => e["final-classification"]?.position)
    .sort(
      (a, b) =>
        (a["final-classification"]?.position || 99) -
        (b["final-classification"]?.position || 99),
    )
    .slice(0, 3);
  sortedClass.forEach((entry) => {
    const name = _norm(entry["driver-name"]);
    if (name === PLAYER) return; // shown as the main line
    const ph = positionHistoryRoot.find((p) => _norm(p.name) === name);
    if (!ph) return;
    podium.push({
      name,
      team: entry.team || "",
      final: entry["final-classification"]?.position,
      history: (ph["driver-position-history"] || [])
        .filter((p) => p["lap-number"] >= 0)
        .map((p) => ({ lap: p["lap-number"], position: p.position })),
    });
  });

  const overtakes_made = overtakeRecords
    .filter((o) => _norm(o["overtaking-driver-name"]) === PLAYER)
    .map((o) => ({ lap: o["overtaking-driver-lap"], opponent: o["overtaken-driver-name"] }));
  const overtakes_suffered = overtakeRecords
    .filter((o) => _norm(o["overtaken-driver-name"]) === PLAYER)
    .map((o) => ({ lap: o["overtaken-driver-lap"], opponent: o["overtaking-driver-name"] }));

  // Pace delta vs field median (in ms)
  const driverLapTimes = (classification_data || []).map((e) => ({
    name: String(e["driver-name"] || "").toUpperCase(),
    laps: (e["lap-time-history"]?.["lap-history-data"] || []).map(
      (l) => l["lap-time-in-ms"] || 0,
    ),
  }));
  const playerLaps =
    driverLapTimes.find((d) => d.name === PLAYER)?.laps || [];
  const pace_delta = [];
  for (let i = 0; i < playerLaps.length; i++) {
    const playerMs = playerLaps[i];
    if (!playerMs || playerMs <= 0) continue;
    const others = driverLapTimes
      .map((d) => d.laps[i])
      .filter((v) => typeof v === "number" && v > 0);
    if (others.length < 3) continue;
    const sorted = [...others].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    pace_delta.push({
      lap: i + 1,
      delta_ms: playerMs - median,
      median_ms: median,
      player_ms: playerMs,
    });
  }

  const speed_traps = [...speedTraps]
    .sort(
      (a, b) =>
        (b["speed-trap-record-kmph"] || 0) - (a["speed-trap-record-kmph"] || 0),
    )
    .map((s) => ({
      name: s.name,
      team: s.team,
      kmph: Math.round(s["speed-trap-record-kmph"] || 0),
    }));

  // Fastest lap of the race (overall, across all drivers).
  // Guard against corrupted / stale telemetry entries (e.g. a lapped driver
  // showing a phantom 25s lap). Collect plausible laps, derive a race-wide
  // median, then reject anything unrealistically quick, with missing/zero
  // sectors, mismatched sector sum, or beyond the driver's completed laps.
  const flCandidates = [];
  (classification_data || []).forEach((e) => {
    const name = String(e["driver-name"] || "").toUpperCase();
    const team = e.team || "";
    const laps = e["lap-time-history"]?.["lap-history-data"] || [];
    const fc = e["final-classification"] || {};
    const completedLaps = fc["num-laps"] || laps.length;
    const driverBestMs = fc["best-lap-time-ms"] || 0;
    laps.forEach((l, i) => {
      const lapNum = i + 1;
      if (lapNum > completedLaps) return; // stale rows past retirement
      const ms = l["lap-time-in-ms"] || 0;
      if (ms <= 0) return;
      const s1 = l["sector-1-time-in-ms"] || 0;
      const s2 = l["sector-2-time-in-ms"] || 0;
      const s3 = l["sector-3-time-in-ms"] || 0;
      if (s1 <= 0 || s2 <= 0 || s3 <= 0) return;
      if (Math.abs(s1 + s2 + s3 - ms) > 500) return;
      const flags = l["lap-valid-bit-flags"];
      const valid = flags === undefined || (flags & 1);
      if (!valid) return;
      // Reject laps clearly faster than driver's own reported best
      if (driverBestMs > 0 && ms < driverBestMs - 50) return;
      flCandidates.push({ name, team, lap: lapNum, ms });
    });
  });
  let fastest_lap = null;
  if (flCandidates.length) {
    const sortedMs = flCandidates.map((c) => c.ms).sort((a, b) => a - b);
    const median = sortedMs[Math.floor(sortedMs.length / 2)];
    // Reject anything faster than 75% of median (impossible pace = corrupt)
    const floor = median * 0.75;
    const pool = flCandidates.filter((c) => c.ms >= floor);
    const finalPool = pool.length ? pool : flCandidates;
    finalPool.forEach((c) => {
      if (!fastest_lap || c.ms < fastest_lap.time_ms) {
        const totalSec = c.ms / 1000;
        const m = Math.floor(totalSec / 60);
        const s = (totalSec - m * 60).toFixed(3).padStart(6, "0");
        fastest_lap = { name: c.name, team: c.team, lap: c.lap, time_ms: c.ms, lap_time_str: `${m}:${s}` };
      }
    });
  }

  // Driver of the Day — pulled from common field names if game records it
  let driver_of_the_day = null;
  (classification_data || []).forEach((e) => {
    const fc = e["final-classification"] || {};
    if (fc["driver-of-the-day"] || fc["is-driver-of-the-day"] || e["driver-of-the-day"]) {
      driver_of_the_day = String(e["driver-name"] || "").toUpperCase();
    }
  });
  const rootDOTD = rootData?.["driver-of-the-day"] || rootData?.["records"]?.["driver-of-the-day"];
  if (!driver_of_the_day && rootDOTD) driver_of_the_day = String(rootDOTD).toUpperCase();

  // Final classification (every driver) with total time, best lap, status.
  // Include DNFs (no position / non-finished status / short on laps) with is_dnf flag.
  const rawEntries = (classification_data || []).map((e) => {
    const fc = e["final-classification"] || {};
    return {
      position: fc.position || null,
      name: String(e["driver-name"] || "").toUpperCase(),
      team: e.team || "",
      car_number:
        e["car-number"] ?? e.car_number ?? e["driver-number"] ?? e.number ?? null,
      laps: fc["num-laps"] || 0,
      time_s: fc["total-race-time"] || 0,
      time_str: fc["total-race-time-str"] || "",
      best_lap_ms: fc["best-lap-time-ms"] || 0,
      best_lap_str: fc["best-lap-time-str"] || "",
      status: fc["result-status"] || "",
      points: fc.points || 0,
      pits: fc["num-pit-stops"] || 0,
    };
  }).filter((e) => e.name);
  const maxLaps = rawEntries.reduce((m, e) => Math.max(m, e.laps || 0), 0);
  const decorated = rawEntries.map((e) => {
    const statusStr = String(e.status || "").toUpperCase();
    const statusDnf = statusStr && !/FINISHED|ACTIVE/.test(statusStr);
    const missingPos = !e.position || e.position <= 0;
    const shortLaps = maxLaps >= 5 && e.laps > 0 && e.laps < maxLaps - 2 && !e.time_s;
    const is_dnf = statusDnf || (missingPos && (e.laps === 0 || !e.time_s)) || shortLaps;
    return { ...e, is_dnf };
  });
  const finishers = decorated
    .filter((e) => e.position && !e.is_dnf)
    .sort((a, b) => a.position - b.position);
  const dnfs = decorated
    .filter((e) => e.is_dnf || !e.position)
    .sort((a, b) => (b.laps || 0) - (a.laps || 0));
  let nextPos = (finishers[finishers.length - 1]?.position || finishers.length) + 1;
  dnfs.forEach((e) => {
    if (!e.position || e.position <= 0) e.position = nextPos++;
    e.is_dnf = true;
    if (!e.status) e.status = "DNF";
  });
  const classification = [...finishers, ...dnfs];

  // Per-driver lap times for the Compare tab
  const driver_lap_times = (classification_data || []).map((e) => ({
    name: String(e["driver-name"] || "").toUpperCase(),
    team: e.team || "",
    car_number:
      e["car-number"] ?? e.car_number ?? e["driver-number"] ?? e.number ?? null,
    laps: (e["lap-time-history"]?.["lap-history-data"] || []).map((l, i) => ({
      lap: i + 1,
      ms: l["lap-time-in-ms"] || 0,
      s1: l["sector-1-time-in-ms"] || 0,
      s2: l["sector-2-time-in-ms"] || 0,
      s3: l["sector-3-time-in-ms"] || 0,
      valid: l["lap-valid-bit-flags"] === undefined || !!(l["lap-valid-bit-flags"] & 1),
    })),
  })).filter((d) => d.name && d.laps.length);

  // Starting grid — authoritative source is the race file itself (lap 0 of the
  // position history), which already reflects any grid penalties applied.
  const teamByName = {};
  (classification_data || []).forEach((e) => {
    const n = String(e["driver-name"] || "").toUpperCase();
    if (n) teamByName[n] = e.team || "";
  });

  const lapZeroGrid = (positionHistoryRoot || [])
    .map((p) => {
      const hist = p["driver-position-history"] || [];
      const zero = hist.find((h) => Number(h["lap-number"]) === 0);
      const name = String(p.name || "").toUpperCase();
      return {
        position: Number(zero?.position || 0),
        name,
        team: p.team || teamByName[name] || "",
      };
    })
    .filter((e) => e.name && e.position > 0);

  const fcGrid = (classification_data || [])
    .map((e) => {
      const fc = e["final-classification"] || {};
      const gp = Number(fc["grid-position"] || 0);
      return {
        position: gp,
        name: String(e["driver-name"] || "").toUpperCase(),
        team: e.team || "",
      };
    })
    .filter((e) => e.name && e.position > 0);

  const gridIsValid = (arr) =>
    arr.length > 2 && new Set(arr.map((e) => e.position)).size === arr.length;

  const chosenGrid = gridIsValid(lapZeroGrid)
    ? lapZeroGrid
    : gridIsValid(fcGrid)
      ? fcGrid
      : [];
  const starting_grid = chosenGrid;
  const validGrid = chosenGrid.length > 0;


  return {
    player_name: playerName,
    player_team: playerTeam,
    starting_grid: validGrid ? starting_grid.sort((a, b) => a.position - b.position) : [],
    position_history,
    podium,
    overtakes_made,
    overtakes_suffered,
    pace_delta,
    speed_traps,
    fastest_lap,
    driver_of_the_day,
    classification,
    driver_lap_times,
  };
}

// A hand-made or exported summary: one session per object with track_name
// plus a result (classification / results / finishing position). These have
// no raw game packets, so lap-by-lap charts stay empty but results count.
function isSessionSummary(o) {
  return !!o && typeof o === "object" && !Array.isArray(o) && !!o.track_name &&
    !o["session-info"] &&
    (Array.isArray(o.lap_history) || Array.isArray(o.classification) ||
      Array.isArray(o.results) || o.finishing_position != null ||
      (o.race_story && Array.isArray(o.race_story.classification)));
}

function normalizeSessionSummary(o) {
  const up = globalThis.F1Identity.normalizeDriver;
  const num = (v) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
  const rawCls = Array.isArray(o.classification)
    ? o.classification
    : Array.isArray(o.race_story?.classification) ? o.race_story.classification : [];
  const classification = rawCls
    .filter((e) => e && (e.name || e.driver_name || e["driver-name"]))
    .map((e) => {
      const status = String(e.status || e["result-status"] || "").toUpperCase();
      const is_dnf = e.is_dnf === true || (!!status && !/FINISHED|ACTIVE/.test(status));
      return {
        ...e,
        position: num(e.position),
        name: up(e.name || e.driver_name || e["driver-name"]),
        team: canonicalTeam(e.team || e["team-name"] || ""),
        status: status || (is_dnf ? "DNF" : "FINISHED"),
        points: num(e.points) || 0,
        is_dnf,
        is_player: e.is_player === true || e["is-player"] === true || undefined,
      };
    })
    .sort((a, b) => (a.position || 99) - (b.position || 99));

  // Find the player: explicit is_player flag, else match driver_name
  // ("Piotr FELEDZIAK" → "FELEDZIAK") against the classification.
  const fullName = up(o.driver_name);
  let me = classification.find((e) => e.is_player);
  if (!me && fullName) {
    const match = matchingDriverName(fullName, classification.map((e) => e.name));
    me = classification.find((e) => e.name === match);
  }
  const playerName = me?.name || up(o.race_story?.player_name) || fullName;

  const results = Array.isArray(o.results) && o.results.length
    ? o.results.map((r) => {
        const name = up(r.name || r.driver_name || r["driver-name"]);
        const match = matchingDriverName(name, classification.map((e) => e.name));
        const entry = classification.find((e) => e.name === match);
        return { ...r, name, team: canonicalTeam(r.team || r["team-name"] || entry?.team || "") };
      })
    : classification.map((e) => ({
        name: e.name,
        team: e.team,
        position: e.position,
        best_lap: e.best_lap || e.best_lap_time || e.best_lap_str || "N/A",
        q1: e.q1 || "",
        q2: e.q2 || "",
        q3: e.q3 || "",
      }));

  const gridFrom = classification
    .map((e) => ({ position: num(e.grid_position ?? e.starting_position ?? e.grid), name: e.name, team: e.team }))
    .filter((e) => e.position > 0);
  const gridValid = gridFrom.length > 2 && new Set(gridFrom.map((e) => e.position)).size === gridFrom.length;

  const category = o.category || o.session_type || null;
  const isRaceLike = /race|sprint/i.test(String(category || "")) && !/shootout|quali/i.test(String(category || ""));
  const baseStory = o.race_story && typeof o.race_story === "object" ? o.race_story : {};
  const race_story = isRaceLike
    ? {
        position_history: [],
        podium: [],
        overtakes_made: [],
        overtakes_suffered: [],
        pace_delta: [],
        speed_traps: [],
        fastest_lap: null,
        driver_of_the_day: null,
        driver_lap_times: [],
        starting_grid: gridValid ? gridFrom.sort((a, b) => a.position - b.position) : [],
        ...baseStory,
        player_name: playerName,
        player_team: baseStory.player_team || me?.team || "",
        classification: classification.length ? classification : (baseStory.classification || []),
      }
    : o.race_story || null;

  return {
    ...o,
    driver_name: playerName,
    category,
    session_type: o.session_type || category,
    created_at: o.created_at || new Date().toISOString(),
    starting_position: num(o.starting_position ?? me?.grid_position),
    finishing_position: num(o.finishing_position ?? me?.position),
    starting_fuel: num(o.starting_fuel),
    stints: Array.isArray(o.stints) ? o.stints : [],
    lap_history: Array.isArray(o.lap_history) ? o.lap_history : [],
    other_driver_lap_histories: Array.isArray(o.other_driver_lap_histories)
      ? o.other_driver_lap_histories
      : [],
    results,
    race_story,
  };
}

function normalizeFuelKg(value) {
  if (
    value == null ||
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && value.trim() === "")
  ) {
    return null;
  }
  const fuel = Number(value);
  return Number.isFinite(fuel) && fuel >= 0 ? Number(fuel.toFixed(3)) : null;
}

function fuelConsumedBetween(previousFuel, currentFuel) {
  const previous = normalizeFuelKg(previousFuel);
  const current = normalizeFuelKg(currentFuel);
  if (previous == null || current == null || previous <= current) return null;
  const consumed = Number((previous - current).toFixed(3));
  return consumed > 0 ? consumed : null;
}

function buildDriverLapHistory(driver, stints, redFlagPeriods) {
  const sessionHistory = driver["session-history"] || {};
  const lapTimes = sessionHistory["lap-history-data"] || [];
  const perLapInfo = driver["per-lap-info"] || [];
  const pitLapsFromStints = {};
  (stints || []).forEach((stint, index) => {
    if (index < stints.length - 1) pitLapsFromStints[stint["end-lap"]] = 1;
  });

  const lapZero = perLapInfo.find((lap) => lap["lap-number"] === 0);
  const startingFuel = lapZero
    ? normalizeFuelKg(lapZero["car-status-data"]?.["fuel-in-tank"])
    : null;
  const perLapByNum = new Map();
  perLapInfo.forEach((lap) => {
    const number = Number(lap["lap-number"]);
    if (Number.isFinite(number)) perLapByNum.set(number, lap);
  });
  const maxPerLap = perLapByNum.size
    ? Math.max(...perLapByNum.keys())
    : 0;
  const totalLapsSeen = Math.max(
    maxPerLap,
    lapTimes.filter((lap) => Number(lap?.["lap-time-in-ms"]) > 0).length,
  );
  const filledPerLap = [];
  let previousLap = perLapByNum.get(0) || null;

  for (let number = 1; number <= totalLapsSeen; number++) {
    let lap = perLapByNum.get(number);
    if (!lap) {
      lap = { ...(previousLap || {}), "lap-number": number };
      const stint = (stints || []).find(
        (item) =>
          number >= Number(item["start-lap"]) &&
          number <= Number(item["end-lap"]),
      );
      if (stint && lap["car-status-data"]) {
        lap["car-status-data"] = {
          ...lap["car-status-data"],
          "visual-tyre-compound":
            stint["tyre-set-data"]?.["visual-tyre-compound"] ||
            lap["car-status-data"]["visual-tyre-compound"],
        };
      }
    }
    filledPerLap.push(lap);
    previousLap = lap;
  }

  const scMap = {
    SAFETY_CAR: 1,
    FULL_SAFETY_CAR: 1,
    SC: 1,
    VIRTUAL_SAFETY_CAR: 2,
    VSC: 2,
    RED_FLAG: 3,
    RED: 3,
  };
  const pitMap = {
    PITTING: 1,
    PIT: 1,
    IN_PITS: 2,
    PIT_LANE: 2,
    IN_PIT_LANE: 2,
  };
  const lapHistory = filledPerLap
    .filter((lap) => lap["lap-number"] !== 0)
    .map((lap) => {
      const lapNumber = lap["lap-number"];
      const status = lap["car-status-data"] || {};
      const damage = lap["car-damage-data"] || {};
      const ers = lap["ers-stats"] || {};
      const lapData = lap["lap-data"] || {};
      const timeData = lapTimes[lapNumber - 1] || {};
      const scRaw = String(
        lap["max-safety-car-status"] ||
          lapData["safety-car-status"] ||
          lapData.sc_status ||
          "0",
      ).toUpperCase();
      const pitRaw = String(
        lapData["pit-status"] || lapData.pit_status || "0",
      ).toUpperCase();
      const fiaFlags = String(
        status["vehicle-fia-flags"] ||
          status["fia-flags"] ||
          lapData["fia-flags"] ||
          "NONE",
      ).toUpperCase();
      let scStatus =
        scMap[scRaw] || (isNaN(parseInt(scRaw)) ? 0 : parseInt(scRaw));
      let pitStatus =
        pitMap[pitRaw] || (isNaN(parseInt(pitRaw)) ? 0 : parseInt(pitRaw));
      if (pitLapsFromStints[lapNumber]) pitStatus = 1;
      if (fiaFlags === "4" || fiaFlags === "5" || fiaFlags === "RED")
        scStatus = 3;

      const tyreWear = damage["tyres-wear"] || [0, 0, 0, 0];
      return {
        lap: lapNumber,
        pit_status: pitStatus,
        sc_status: scStatus,
        lap_time: timeData["lap-time-str"] || "00:00.000",
        s1: timeData["sector-1-time-str"] || "0.000",
        s2: timeData["sector-2-time-str"] || "0.000",
        s3: timeData["sector-3-time-str"] || "0.000",
        current_tyre_compound: status["visual-tyre-compound"],
        fuel_kg: normalizeFuelKg(status["fuel-in-tank"]),
        tyre_wear: {
          FL: Number((tyreWear[0] || 0).toFixed(2)),
          FR: Number((tyreWear[1] || 0).toFixed(2)),
          RL: Number((tyreWear[2] || 0).toFixed(2)),
          RR: Number((tyreWear[3] || 0).toFixed(2)),
        },
        ers_deployed_j: Number((ers["ers-deployed-j"] || 0).toFixed(0)),
        ers_remaining_j: Number(
          (status["ers-store-energy"] || 0).toFixed(0),
        ),
        damage: {
          fl_wing: damage["front-left-wing-damage"] || 0,
          fr_wing: damage["front-right-wing-damage"] || 0,
          rear_wing: damage["rear-wing-damage"] || 0,
          floor: damage["floor-damage"] || 0,
          diffuser: damage["diffuser-damage"] || 0,
          sidepod: damage["sidepod-damage"] || 0,
          gearbox: damage["gear-box-damage"] || 0,
          engine: damage["engine-damage"] || 0,
          drs_fault: !!damage["drs-fault"],
          ers_fault: !!damage["ers-fault"],
        },
      };
    });

  if (redFlagPeriods > 0) {
    const milliseconds = (time) => {
      const match = String(time || "").match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
      return match
        ? (Number(match[1] || 0) * 60 + Number(match[2])) * 1000
        : 0;
    };
    const times = lapHistory
      .map((lap) => milliseconds(lap.lap_time))
      .filter((value) => value > 0)
      .sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] || 0;
    if (median > 0) {
      lapHistory.forEach((lap) => {
        if (
          milliseconds(lap.lap_time) > median * 1.8 &&
          lap.sc_status === 0
        )
          lap.sc_status = 3;
      });
    }
  }

  return { starting_fuel: startingFuel, lap_history: lapHistory };
}

// Keep speed provenance with each result; a trap reading is not a full-lap peak.
function qualifyingTopSpeed(entry, speedTraps) {
  const valid = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 100 && n <= 420 ? n : null;
  };
  const telemetry = valid(entry.top_speed_kmph ?? entry["top-speed-kmph"]);
  if (telemetry !== null) return { top_speed_kmph: telemetry, speed_source: entry.speed_source === "speed-trap" ? "speed-trap" : "telemetry" };
  const name = String(entry["driver-name"] || entry.name || entry.driver_name || "").trim().toUpperCase();
  const matching = (Array.isArray(speedTraps) ? speedTraps : []).filter((record) => {
    const other = String(record.name || record["driver-name"] || "").trim().toUpperCase();
    return name && other && (name === other || ((!name.includes(" ") || !other.includes(" ")) && name.split(/\s+/).at(-1) === other.split(/\s+/).at(-1)));
  });
  const speeds = matching.map((r) => valid(r["speed-trap-record-kmph"] ?? r.speed ?? r.top_speed_kmph)).filter((v) => v !== null);
  return speeds.length ? { top_speed_kmph: Math.max(...speeds), speed_source: "speed-trap" } : {};
}

function processTelemetryData(data) {
  // Already-processed summaries (get_data.py, the templates, or result-only
  // files with just a classification). A single object is accepted too.
  if (isSessionSummary(data)) data = [data];
  if (Array.isArray(data) && data.length > 0 && data.every(isSessionSummary)) {
    console.log("Loading pre-processed telemetry summary");
    return data.map(normalizeSessionSummary);
  }



  const results = [];
  let track_name = null;
  let session_type = null;
  let created_at = null;
  let telemetry_uid = null;
  let tyre_stints_v2 = [];
  let classification_data = [];
  let speed_traps_data = [];

  const dataList = Array.isArray(data) ? data : [data];

  // Thorough search for metadata across packets
  for (const entry of dataList) {
    if (entry && typeof entry === "object") {
      if (!track_name) track_name = entry["session-info"]?.["track-id"];
      if (!session_type) session_type = entry["session-info"]?.["session-type"];
      if (!tyre_stints_v2 || tyre_stints_v2.length === 0) {
        tyre_stints_v2 = entry["tyre-stint-history-v2"] || [];
      }
      if (!classification_data || classification_data.length === 0) {
        classification_data = entry["classification-data"] || [];
      }
      if (!speed_traps_data.length) speed_traps_data = entry["speed-trap-records"] || [];
      const timestamp_str = entry["debug"]?.["timestamp"];
      if (timestamp_str) {
        created_at = parseTimestamp(timestamp_str);
      }
      const sessionUid = entry["debug"]?.["session-uid"];
      if (telemetry_uid === null && sessionUid != null) {
        telemetry_uid = String(sessionUid);
      }
    }
  }

  if (!track_name) track_name = "Unknown";
  if (!created_at) {
    created_at = new Date().toISOString();
  }

  function findPlayerInObj(obj) {
    if (Array.isArray(obj)) {
      obj.forEach(findPlayerInObj);
      return;
    }
    if (obj && typeof obj === "object") {
      const isPlayerVal = obj["is-player"];
      if (
        isPlayerVal === true ||
        String(isPlayerVal).toLowerCase() === "true"
      ) {
        const driver_name = String(
          obj["driver-name"] || "PLAYER",
        ).toUpperCase();

        // Extract player-specific stints from global V2 history
        let player_stints_data = [];
        if (Array.isArray(tyre_stints_v2)) {
          const entry = tyre_stints_v2.find(
            (e) => String(e.name || "").trim().toUpperCase() === driver_name,
          );

          if (entry) {
            player_stints_data = entry["tyre-stint-history"] || [];
          }
        }

        const summary = {
          track_name,
          session_type,
          created_at,
          telemetry_uid,
          driver_name: driver_name,
          starting_position: null,
          finishing_position: null,
          starting_fuel: null,
          stints: player_stints_data,
          results:
            classification_data.length > 0
              ? classification_data.map((e) => ({
                  name: String(
                    e["driver-name"] || e.name || "UNKNOWN",
                  ).toUpperCase(),
                  team: e.team || e["team-name"] || "",
                  car_number:
                    e["car-number"] ?? e.car_number ?? e["driver-number"] ?? e.number ?? null,

                  position:
                    e["final-classification"]?.["position"] ||
                    e["track-position"] ||
                    e.position,
                  best_lap:
                    e["final-classification"]?.["best-lap-time-str"] ||
                    e["best-lap-time-str"] ||
                    "N/A",
                  q1:
                    e["final-classification"]?.["q1-time"] ||
                    e["q1-time"] ||
                    e["final-classification"]?.["best-lap-time-str"] ||
                    e["best-lap-time-str"] ||
                    "",
                  q2:
                    e["final-classification"]?.["q2-time"] ||
                    e["q2-time"] ||
                    "",
                  q3:
                    e["final-classification"]?.["q3-time"] ||
                    e["q3-time"] ||
                    "",
                  ...bestLapSectors(e),
                  ...qualifyingTopSpeed(e, speed_traps_data),
                }))
              : Array.isArray(tyre_stints_v2)
                ? tyre_stints_v2.map((e) => ({
                    name: String(
                      e.name || e.driver_name || "UNKNOWN",
                    ).toUpperCase(),
                    team: e.team || e["team-name"] || "",
                    car_number:
                      e["car-number"] ?? e.car_number ?? e["driver-number"] ?? e.number ?? null,
                    position:
                      e["final-classification"]?.["position"] ||
                      e["track-position"] ||
                      e.position,
                    best_lap:
                      e["best-lap-time-str"] || e["best_lap_time_str"] || "N/A",
                    q1: e["q1-time"] || e["q1_time"] || "",
                    q2: e["q2-time"] || e["q2_time"] || "",
                    q3: e["q3-time"] || e["q3_time"] || "",
                    ...qualifyingTopSpeed(e, speed_traps_data),
                  }))
                : [],
          lap_history: [],
          other_driver_lap_histories: [],
        };

        const final_classification = obj["final-classification"] || {};
        const lap_data = obj["lap-data"] || {};

        // Qualifying/shootout packets do not carry a real grid, and
        // lap-data.car-position is the *live* position at the moment the file
        // was written (mid out-lap), which is why Q1/Q2/Q3 exports for the same
        // weekend disagreed. Use the classification position instead.
        const stypeLower = String(session_type || "").toLowerCase();
        const isQualiLike =
          stypeLower.includes("qualifying") ||
          stypeLower.includes("quali") ||
          stypeLower.includes("shootout");

        if (isQualiLike) {
          summary.starting_position = null;
          summary.finishing_position =
            final_classification["position"] ??
            obj["track-position"] ??
            lap_data["car-position"] ??
            null;
        } else {
          summary.starting_position =
            final_classification["grid-position"] ?? null;
          // The lap packet is only a live position and can remain P3 after a
          // retirement. Final classification is authoritative for results.
          summary.finishing_position =
            final_classification["position"] ??
            lap_data["car-position"] ??
            null;
        }


        const sessionInfo =
          dataList.find((entry) => entry?.["session-info"])?.["session-info"] || {};
        const redFlagPeriods = Number(sessionInfo["num-red-flag-periods"] || 0);
        const playerHistory = buildDriverLapHistory(
          obj,
          player_stints_data,
          redFlagPeriods,
        );
        summary.starting_fuel = playerHistory.starting_fuel;
        summary.lap_history = playerHistory.lap_history;
        summary.other_driver_lap_histories = classification_data
          .map((entry) => {
            const name = String(entry["driver-name"] || entry.name || "")
              .trim()
              .toUpperCase();
            if (!name || name === driver_name) return null;
            const stintEntry = (Array.isArray(tyre_stints_v2) ? tyre_stints_v2 : []).find(
              (item) =>
                String(item.name || item.driver_name || "")
                  .trim()
                  .toUpperCase() === name,
            );
            const stints = stintEntry?.["tyre-stint-history"] || [];
            const driverHistory = buildDriverLapHistory(
              entry,
              stints,
              redFlagPeriods,
            );
            if (!driverHistory.lap_history.length) return null;
            return {
              name,
              team: entry.team || entry["team-name"] || "",
              car_number:
                entry["car-number"] ??
                entry.car_number ??
                entry["driver-number"] ??
                entry.number ??
                null,
              position:
                entry["final-classification"]?.position ??
                entry["track-position"] ??
                null,
              starting_fuel: driverHistory.starting_fuel,
              stints,
              lap_history: driverHistory.lap_history,
            };
          })
          .filter(Boolean);

        summary.race_story = buildRaceStory(
          data,
          driver_name,
          obj.team || "",
          classification_data,
        );
        results.push(summary);

      } else {
        Object.values(obj).forEach(findPlayerInObj);
      }
    }
  }

  findPlayerInObj(data);
  return results;
}

// Active career slot (driver-1..3 / team-1..3), chosen in the React shell.
function getCareerSlot() {
  try {
    const v = window.localStorage.getItem("f1.career");
    return /^(driver|team)-[123]$/.test(v || "") ? v : null;
  } catch (e) {
    return null;
  }
}

async function loadSavedSessions() {
  try {
    const db = getSupabaseClient();
    if (!db) return;

    let query = db
      .from("telemetry_sessions")
      .select(
        "id,season,driver_name,track_name,category,session_type,starting_pos,finishing_pos,created_at,session_date,starting_fuel,career_slot",
      )
      .order("season", { ascending: true })
      .order("session_date", { ascending: true });
    const embeddedSeason = Number(EMBED_SEASON);
    if (Number.isInteger(embeddedSeason) && embeddedSeason > 0) {
      query = query.eq("season", embeddedSeason);
    }
    const _careerSlot = getCareerSlot();
    if (_careerSlot) query = query.eq("career_slot", _careerSlot);
    const { data: sessions, error } = await query;

    if (error) throw error;

    if (sessions && sessions.length) {
      // Map Supabase column names back to our app's object structure if they differ
      const mappedSessions = sanitizeDeep(sessions).map((s) => {
        const row = {
          ...s,
          starting_position: s.starting_pos,
          finishing_position: s.finishing_pos,
          created_at: s.session_date,
          category: s.category || "Race",
          session_type: s.session_type,
          season: s.season || 1,
          starting_fuel: s.starting_fuel,
        };
        if (Array.isArray(s.stints)) row.stints = s.stints;
        if (Array.isArray(s.results)) row.results = s.results;
        if (s.race_story) row.race_story = s.race_story;
        return row;
      });

      // Custom sorting: Season -> F1 2026 Calendar -> Date
      mappedSessions.sort(sortSessionsByCalendar);

      allSessions = mappedSessions;
      renderSeasonSelector();

      renderSavedSessions(allSessions);

      if (!currentData && !EMBED_VIEW) {
        // Prioritize showing a Race or Sprint as the default session
        currentData =
          mappedSessions.find(
            (s) =>
              s.category !== "Qualifying" && s.category !== "Sprint Shootout",
          ) || mappedSessions[0];
      }
      // In embed mode never fall back to an unrelated track's session:
      // the embed picks its own session (or shows an empty state).
      if (EMBED_VIEW) await _embedSelectSession();
      else if (currentData) await activateSession(currentData);
      else renderContent();

      // Rebuild grids for races saved before grid capture existed.
      // No automatic database writes during navigation. Grids render from saved telemetry.
    } else if (EMBED_VIEW) {
      await _embedSelectSession();
    }
  } catch (err) {
    console.error("Failed to fetch sessions from Supabase", err);
    showError("Could not load saved telemetry. Check your connection and try again.");
    if (EMBED_VIEW) {
      _embedShowErrorState("Could not load saved telemetry. Check your connection and retry.");
      _embedNotifyReady("error");
    }
  }
}

async function saveSessions(sessions) {
  if (!sessions || sessions.length === 0) return;
  const db = getSupabaseClient();
  if (!db) {
    throw new Error("Database connection is still loading. Please try again in a moment.");
  }

  // Confirm the session before invoking the owner-scoped save function.
  const { data, error: authError } = await db.auth.getUser();
  if (authError) throw authError;
  const uid = data?.user?.id || null;
  if (!uid) {
    throw new Error("You must be signed in to save sessions.");
  }

  const dataToInsert = sessions.map((session) => ({
    driver_name: session.driver_name,
    track_name: session.track_name,
    session_date: session.created_at,
    starting_pos: session.starting_position,
    finishing_pos: session.finishing_position,
    lap_history: session.lap_history,
    category: session.category,
    session_type: session.session_type,
    season: session.season,
    starting_fuel: session.starting_fuel,
    stints: session.stints,
    results: session.results,
    race_story: session.race_story || null,
    other_driver_lap_histories: session.other_driver_lap_histories || [],
    user_id: uid,
    career_slot: getCareerSlot(),
  }));

  const { error } = await db.rpc("save_telemetry_sessions", {
    p_sessions: dataToInsert,
  });
  if (error) throw error;
  await loadSavedSessions();
  try {
    if (window.parent && window.parent !== window) {
      const uploadedSessions = sessions.map((session) => {
        const saved = allSessions.find(
          (row) =>
            row.driver_name === session.driver_name &&
            row.track_name === session.track_name &&
            row.season === session.season &&
            row.category === session.category &&
            (row.session_type || "") === (session.session_type || "") &&
            new Date(row.session_date || row.created_at || "").getTime() ===
              new Date(session.created_at || "").getTime(),
        );
        return {
          session_id: saved?.id || null,
          session_uid: session.telemetry_uid || null,
        };
      });
      window.parent.postMessage(
        { type: "f1-sessions-updated", reason: "upload", sessions: uploadedSessions },
        "*",
      );
    }
  } catch (e) { /* ignore */ }
}

// Compute Win / Pole / Fastest-lap / Grand-slam flags for a saved session
function getSessionBadges(session) {
  const cat = (session.category || "").toLowerCase();
  const isRaceLike = cat === "race" || cat === "sprint";
  if (!isRaceLike) return { win: false, pole: false, fl: false, grandSlam: false };
  const finish = Number(session.finishing_position ?? session.finishing_pos);
  const start = Number(session.starting_position ?? session.starting_pos);
  const rs = session.race_story || {};
  const playerName = (rs.player_name || session.driver_name || "").toUpperCase();
  const playerResult = Array.isArray(rs.classification)
    ? rs.classification.find((entry) => String(entry?.name || "").toUpperCase() === playerName)
    : null;
  const status = String(playerResult?.status || "").toUpperCase();
  const dnf = !!playerResult && (
    playerResult.is_dnf === true ||
    (!!status && !/FINISHED|ACTIVE/.test(status))
  );
  const classifiedFinish = Number(playerResult?.position || finish);
  const gridEntry = Array.isArray(rs.starting_grid)
    ? rs.starting_grid.find((entry) => String(entry?.name || "").toUpperCase() === playerName)
    : null;
  const classifiedStart = Number(gridEntry?.position || start);
  const win = !dnf && classifiedFinish === 1;
  const pole = classifiedStart === 1;
  const fl =
    !!(rs.fastest_lap && (rs.fastest_lap.name || "").toUpperCase() === playerName);
  const ledEveryLap =
    Array.isArray(rs.position_history) &&
    rs.position_history.length > 1 &&
    rs.position_history.filter((p) => p.lap >= 1).every((p) => p.position === 1);
  const grandSlam = cat === "race" && win && pole && fl && ledEveryLap;
  return { win, pole, fl, grandSlam, dnf };
}

async function clearSessionStatus(statusType) {
  if (!currentData || !currentData.id) {
    alert("Please select a saved session first.");
    return;
  }

  const label = statusType === 1 ? "Safety Car" : "VSC";
  if (
    !confirm(
      `Are you sure you want to clear all ${label} statuses for this session?`,
    )
  )
    return;

  currentData.lap_history.forEach((lap) => {
    if (parseInt(lap.sc_status) === statusType) {
      lap.sc_status = 0;
    }
  });

  try {
    const db = getSupabaseClient();
    if (!db) {
      alert("Database connection is still loading. Please try again in a moment.");
      return;
    }

    const { error } = await db
      .from("telemetry_sessions")
      .update({ lap_history: currentData.lap_history })
      .eq("id", currentData.id);

    if (error) throw error;

    renderContent();
    renderSavedSessions(allSessions);
  } catch (err) {
    console.error("Error clearing status:", err);
    alert("Failed to update session: " + (err.message || err));
  }
}

async function deleteSession(id, event) {
  event.stopPropagation();
  if (
    !confirm(
      "Are you sure you want to PERMANENTLY delete this session? This action cannot be undone.",
    )
  )
    return;

  try {
    const db = getSupabaseClient();
    if (!db) {
      alert("Database connection is still loading. Please try again in a moment.");
      return;
    }

    const { error } = await db
      .from("telemetry_sessions")
      .delete()
      .eq("id", id);

    if (error) throw error;
    await loadSavedSessions();
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "f1-sessions-updated", reason: "delete" }, "*");
      }
    } catch (e) { /* ignore */ }
  } catch (err) {
    console.error("Error deleting session", err);
    alert("Failed to delete session.");
  }
}

function renderSeasonSelector() {
  const container = document.getElementById("seasonSelector");
  if (!container) return;

  container.innerHTML = "";

  for (let i = 1; i <= 10; i++) {
    const box = document.createElement("div");
    box.className = `season-box ${currentSeason === i ? "active" : ""}`;
    box.textContent = i;
    box.onclick = () => {
      currentSeason = i;
      renderSeasonSelector();
      renderSavedSessions(allSessions);
    };
    container.appendChild(box);
  }
}

function renderSavedSessions(sessions) {
  const container = document.getElementById("savedSessions");
  const grid = document.getElementById("savedSessionsGrid");
  if (!grid) return;

  grid.innerHTML = "";

  // Build one row per (track, weekend-bucket). Practice/Quali/Shootout
  // fold into either the Race or Sprint row for the same track rather than
  // appearing as their own entries.
  const seasonAll = sessions
    .filter((s) => s.season === currentSeason)
    .slice()
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const bucketFor = (c) => {
    const x = (c || "").toLowerCase();
    if (x === "sprint" || x === "sprint qualifying" || x === "sprint shootout") return "Sprint";
    return "Race";
  };
  const priority = (c) => {
    const x = (c || "").toLowerCase();
    if (x === "race") return 0;
    if (x === "sprint") return 1;
    if (x === "qualifying") return 2;
    if (x === "sprint shootout" || x === "sprint qualifying") return 3;
    if (x === "practice") return 4;
    return 5;
  };

  const groups = new Map();
  for (const s of seasonAll) {
    const trackKey = (s.track_name || "").toLowerCase();
    const bucket = bucketFor(s.category);
    const key = `${trackKey}::${bucket}`;
    let g = groups.get(key);
    if (!g) {
      g = { track_name: s.track_name, bucket, sessions: [], rep: s };
      groups.set(key, g);
    }
    g.sessions.push(s);
    if (priority(s.category) < priority(g.rep.category)) g.rep = s;
    else if (
      priority(s.category) === priority(g.rep.category) &&
      new Date(s.created_at) > new Date(g.rep.created_at)
    ) g.rep = s;
  }

  const displayGroups = Array.from(groups.values()).sort(
    (a, b) => new Date(b.rep.created_at) - new Date(a.rep.created_at),
  );

  displayGroups.forEach((group) => {
    const rep = group.rep;
    const countryCode = trackToCountryCode[normalizeTrackName(group.track_name)] || "";
    // Aggregate badges across every session in the weekend.
    const agg = { grandSlam: false, win: false, pole: false, fl: false, dnf: false };
    group.sessions.forEach((s) => {
      const b = getSessionBadges(s);
      if (b.grandSlam) agg.grandSlam = true;
      if (b.win) agg.win = true;
      if (b.pole) agg.pole = true;
      if (b.fl) agg.fl = true;
      if (b.dnf) agg.dnf = true;
    });
    const bestPodium = group.sessions
      .filter(
        (s) =>
          ["race", "sprint"].includes((s.category || "").toLowerCase()) &&
          !getSessionBadges(s).dnf,
      )
      .map((s) => Number(s.finishing_position ?? s.finishing_pos))
      .filter((position) => Number.isInteger(position) && position > 1 && position <= 3)
      .sort((a, b) => a - b)[0];
    const badgeHtml = [
      agg.grandSlam ? '<span class="result-tag mini tag-gs" title="Grand Slam">GS</span>' : "",
      agg.win ? '<span class="result-tag mini tag-w" title="Win">W</span>' : "",
      agg.fl ? '<span class="result-tag mini tag-fl" title="Fastest Lap">FL</span>' : "",
      !agg.win && bestPodium
        ? `<span class="result-tag mini tag-p" title="Podium">P${bestPodium}</span>`
        : "",
      agg.dnf ? '<span class="result-tag mini tag-dnf" title="Did Not Finish">DNF</span>' : "",
    ].join("");

    // Small chips showing which session types are uploaded for this weekend.
    const seen = new Set();
    const chips = group.sessions
      .map((s) => {
        const c = (s.category || "").toLowerCase();
        let short = "";
        if (c === "race") short = "R";
        else if (c === "sprint") short = "S";
        else if (c === "qualifying") short = "Q";
        else if (c === "sprint shootout" || c === "sprint qualifying") short = "SQ";
        else if (c === "practice") short = "P";
        else short = (s.category || "?")[0];
        if (seen.has(short)) return "";
        seen.add(short);
        return `<span class="sr-chip">${short}</span>`;
      })
      .join("");

    const isActive =
      currentData && group.sessions.some((s) => s.id === currentData.id);

    const trackLabel = (group.track_name || "Unknown")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const hasRaceResult = group.sessions.some((s) =>
      ["race", "sprint"].includes((s.category || "").toLowerCase()),
    );
    const isNonRaceGroup = !hasRaceResult;
    const sessionLabel = hasRaceResult
      ? group.bucket
      : group.sessions.some((s) => (s.category || "").toLowerCase() === "practice")
        ? "Practice"
        : rep.category || group.bucket;

    const card = document.createElement("div");
    card.className =
      `session-row${isActive ? " active" : ""}` +
      `${group.bucket === "Sprint" ? " is-sprint" : ""}` +
      `${isNonRaceGroup ? " is-non-race" : ""}`;
    card.innerHTML = `
      <div class="sr-head">
        <span class="sr-cat ${group.bucket === "Sprint" ? "is-sprint" : ""}${isNonRaceGroup ? " is-non-race" : ""}">${sessionLabel.toUpperCase()}</span>
        ${badgeHtml ? `<span class="sr-tags">${badgeHtml}</span>` : ""}
        <span class="sr-actions">
          <button class="delete-btn" title="Delete weekend">Delete</button>
          <button class="expand-btn" title="Show individual sessions" aria-label="Show individual sessions" aria-expanded="false"><span class="sr-chevron" aria-hidden="true"></span></button>
        </span>
      </div>
      <div class="sr-track">
        <span class="sr-track-name">${trackLabel}</span>
        ${countryCode ? `<span class="sr-country">${countryCode}</span>` : ""}
      </div>
      <div class="sr-meta">
        <span class="sr-chips">${chips}</span>
        <span class="sr-count">${group.sessions.length} SESSION${group.sessions.length === 1 ? "" : "S"}</span>
      </div>
    `;

    card.querySelector(".delete-btn").onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete every uploaded session for ${group.track_name} (${group.bucket})?`)) return;
      for (const s of group.sessions) {
        try { await deleteSession(s.id, e); } catch {}
      }
    };

    // Per-session list with individual delete buttons.
    const sublist = document.createElement("div");
    sublist.className = "sr-sublist";
    sublist.style.display = "none";
    group.sessions
      .slice()
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
      .forEach((s) => {
        const row = document.createElement("div");
        row.className = "sr-subrow" + (currentData && currentData.id === s.id ? " active" : "");
        const label = s.session_type || s.category || "Session";
        const when = s.created_at ? new Date(s.created_at).toLocaleDateString() : "";
        row.innerHTML = `
          <span class="sr-sub-label">${label}</span>
          <span class="sr-sub-date">${when}</span>
          <button class="sr-sub-del" title="Delete this session">Delete</button>
        `;
        row.querySelector(".sr-sub-del").onclick = async (e) => {
          e.stopPropagation();
          await deleteSession(s.id, e);
        };
        row.addEventListener("click", (e) => {
          if (e.target.closest(".sr-sub-del")) return;
          activateSession(s).catch((err) => {
            console.error("Could not switch telemetry session", err);
          });
        });
        sublist.appendChild(row);
      });

    card.querySelector(".expand-btn").onclick = (e) => {
      e.stopPropagation();
      const open = sublist.style.display === "none";
      sublist.style.display = open ? "block" : "none";
      e.currentTarget.setAttribute("aria-expanded", String(open));
      e.currentTarget.title = open ? "Hide individual sessions" : "Show individual sessions";
      e.currentTarget.classList.toggle("is-open", open);
    };


    card.addEventListener("click", (e) => {
      if (e.target.closest(".delete-btn") || e.target.closest(".expand-btn")) return;
      activateSession(rep).catch((err) => {
        console.error("Could not switch telemetry session", err);
      });
    });

    grid.appendChild(card);
    grid.appendChild(sublist);

  });


  if (!EMBED_VIEW || (EMBED_VIEW === "standings" && currentData)) renderStandingsTable();

  container.style.display = sessions.length ? "block" : "none";
}

function determineWeatherIcon(session) {
  const laps = session.lap_history || [];
  if (laps.length === 0)
    return '<span class="weather-icon" title="Dry Conditions">☀️</span>';

  let hasDry = false;
  let hasWet = false;

  laps.forEach((l) => {
    const val = l.current_tyre_compound;
    if (val === undefined || val === null) return;

    const c = String(val).toUpperCase().trim();
    if (!c) return;

    // Check for Wet compounds (Keywords, Shorthand, or F1 Game IDs 7, 8, 15)
    if (
      c.includes("INTER") ||
      c.includes("WET") ||
      c.includes("RAIN") ||
      c === "I" ||
      c === "W" ||
      c === "7" ||
      c === "8" ||
      c === "15"
    ) {
      hasWet = true;
    }
    // Check for Dry compounds (Keywords, Shorthand, or F1 Game IDs 16-20)
    else if (
      c.includes("SOFT") ||
      c.includes("MEDIUM") ||
      c.includes("HARD") ||
      c === "S" ||
      c === "M" ||
      c === "H" ||
      (parseInt(c) >= 16 && parseInt(c) <= 20)
    ) {
      hasDry = true;
    }
  });

  if (hasDry && hasWet)
    return '<span class="weather-icon" title="Mixed Conditions">⛅</span>';
  if (hasWet)
    return '<span class="weather-icon" title="Rainy Conditions">🌧️</span>';
  return '<span class="weather-icon" title="Dry Conditions">☀️</span>';
}

function parseTimestamp(timestampStr) {
  try {
    const cleaned = String(timestampStr).split(" Central")[0].trim();
    const parsed = new Date(cleaned);
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  } catch (err) {
    // fall back
  }
  return new Date().toISOString();
}

function renderContent() {
  if (!currentData) return;

  // Each step is isolated and its progress recorded, so one failing (or
  // freezing) panel can't take the others down and we can see where it stopped.
  const onlyRaceStory = typeof EMBED_VIEW !== "undefined" && (EMBED_VIEW === "race-story" || EMBED_VIEW === "compare");
  const steps = onlyRaceStory
    ? [["raceStory", renderRaceStory]]
    : [
        ["sessionInfo", renderSessionInfo],
        ["charts", renderCharts],
        ["stints", renderStints],
        ["table", renderTable],
        ["quali", renderQualiResults],
        ["grid", renderStartingGrid],
        ["practice", renderPracticeSection],
        ["raceStory", renderRaceStory],
        ["compare", renderCompareTab],
      ];
  for (const [name, fn] of steps) {
    try { localStorage.setItem("f1.lastRenderStep", `${name}@${Date.now()}`); } catch {}
    try { fn(); } catch (err) { console.error(`[render] ${name} failed`, err); }
  }
  if (EMBED_VIEW === "progress") {
    try { renderSeasonProgress(); } catch (err) { console.error("[render] progress failed", err); }
  }
  try { localStorage.setItem("f1.lastRenderStep", `done@${Date.now()}`); } catch {}
  document.getElementById("content").style.display = "block";

}

function showPracticeSectionIfNeeded() {
  const practiceButton = document.querySelector(
    '.section-tab[data-target="section-practice"]',
  );
  if (!practiceButton) return;

  const practiceSection = document.getElementById("section-practice");
  if (!practiceSection) return;

  if (
    currentData &&
    (currentData.category === "Practice" || currentData.category === "Sprint")
  ) {
    practiceSection.style.display = "block";
  } else {
    practiceSection.style.display = "none";
  }
}

function renderPracticeSection() {
  const practiceStintSection = document.getElementById("practiceStintSection");
  const practiceLapContainer = document.getElementById("practiceLapContainer");
  const practiceNotice = document.getElementById("practiceNotice");
  if (!practiceStintSection || !practiceLapContainer) return;

  const isEligibleForReview =
    currentData &&
    (currentData.category === "Practice" || currentData.category === "Sprint" || currentData.category === "Race");

  if (!isEligibleForReview) {
    practiceStintSection.style.display = "none";
    practiceLapContainer.style.display = "none";
    if (practiceNotice) practiceNotice.style.display = "block";
    return;
  }

  // Reset selection if session changed
  const sessId = currentData.id || currentData.created_at;
  if (sessId !== lastPracticeSessionId) {
    selectedPracticeLaps.clear();
    lastPracticeSessionId = sessId;
  }

  practiceStintSection.style.display = "block";
  practiceLapContainer.style.display = "block";
  if (practiceNotice) practiceNotice.style.display = "none";

  // Ensure Fuel Calculator container exists
  let calcContainer = document.getElementById("practiceFuelCalculator");
  if (!calcContainer) {
    calcContainer = document.createElement("div");
    calcContainer.id = "practiceFuelCalculator";
    calcContainer.className = "fuel-calc-container";
    practiceLapContainer.insertAdjacentElement("beforebegin", calcContainer);
  }
  renderFuelCalculatorUI(calcContainer);

  renderPracticeStints();
  renderPracticeTable();
  updateFuelCalculator();
}

function renderPracticeStints() {
  const stintTableBody = document.getElementById("practiceStintTableBody");
  const stintSection = document.getElementById("practiceStintSection");
  if (!stintTableBody || !stintSection) return;

  const stints = calculateStints();
  if (stints.length === 0) {
    stintSection.style.display = "none";
    return;
  }

  stintSection.style.display = "block";
  stintTableBody.innerHTML = "";

  stints.forEach((stint, index) => {
    const compKey = String(stint.compound).toUpperCase();
    const dotColor = COMPOUND_COLORS[compKey] || "#888";
    const rgba = (hex, a) => {
      const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
      return `rgba(${r},${g},${b},${a})`;
    };
    const wearCls = (v) => v < 1.0 ? "wear-low" : v < 2.0 ? "wear-med" : "wear-high";
    const compoundBadge = `<span class="compound-badge" style="background:${rgba(dotColor, 0.12)};border-color:${rgba(dotColor, 0.45)};color:${dotColor}"><span class="compound-dot" style="background-color:${dotColor}"></span>${stint.compound}</span>`;
    const row = document.createElement("tr");
    row.innerHTML = `
        <td class="text-center"><strong>Stint ${index + 1}</strong></td>
        <td class="text-center">${compoundBadge}</td>
        <td class="text-center">${stint.lapCount}</td>
        <td class="text-center">${stint.avgLapSeconds ? secondsToTimeString(stint.avgLapSeconds) : "N/A"}</td>
        <td class="text-center">${stint.avgFuel == null ? "—" : stint.avgFuel.toFixed(3)}</td>
        <td class="text-center">${stint.status}</td>
        <td class="text-center group-start ${wearCls(stint.avgWear.FL)}">${stint.avgWear.FL.toFixed(2)}</td>
        <td class="text-center ${wearCls(stint.avgWear.FR)}">${stint.avgWear.FR.toFixed(2)}</td>
        <td class="text-center ${wearCls(stint.avgWear.RL)}">${stint.avgWear.RL.toFixed(2)}</td>
        <td class="text-center group-end ${wearCls(stint.avgWear.RR)}">${stint.avgWear.RR.toFixed(2)}</td>
      `;
    stintTableBody.appendChild(row);
  });
}

function renderPracticeTable() {
  const tbody = document.getElementById("practiceLapTableBody");
  const table = tbody?.closest("table");
  if (!tbody || !table) return;

  // Add selection column header if it doesn't exist
  const thead = table.querySelector("thead tr");
  if (thead && !thead.querySelector(".select-header")) {
    const th = document.createElement("th");
    th.className = "text-center select-header";
    th.style.width = "40px";
    // Header has two rows (grouped Sectors / Tire Wear / ERS); span both so
    // the second row doesn't shift left by one column.
    if (table.querySelectorAll("thead tr").length > 1) th.rowSpan = 2;
    th.innerHTML =
      '<input type="checkbox" id="selectAllPracticeLaps" style="cursor:pointer;" title="Select All Laps">';
    thead.prepend(th);

    const selectAllCb = th.querySelector("#selectAllPracticeLaps");
    selectAllCb.onclick = (e) => {
      e.stopPropagation();
      const isChecked = selectAllCb.checked;
      const rowCheckboxes = tbody.querySelectorAll(".lap-select-cb");

      currentData.lap_history.forEach((lap) => {
        if (isChecked) {
          selectedPracticeLaps.add(lap.lap);
        } else {
          selectedPracticeLaps.delete(lap.lap);
        }
      });

      rowCheckboxes.forEach((cb) => {
        cb.checked = isChecked;
        const row = cb.closest("tr");
        if (isChecked) row.classList.add("lap-row-selected");
        else row.classList.remove("lap-row-selected");
      });

      updateFuelCalculator();
    };
  }

  tbody.innerHTML = "";
  practiceFuelMap.clear();

  let lastCompound = null;
  currentData.lap_history.forEach((lap, index) => {
    const previousLap = index > 0 ? currentData.lap_history[index - 1] : null;
    const fuelConsumed = fuelConsumedBetween(previousLap?.fuel_kg, lap.fuel_kg);

    // Cache fuel usage for this lap
    practiceFuelMap.set(lap.lap, fuelConsumed);

    const pitStatus = Number(lap.pit_status || 0);
    const scStatus = Number(lap.sc_status || 0);
    let statusLabel = "";
    if (scStatus === 3 && pitStatus === 1) statusLabel = "Red Flag Pit";
    else if (scStatus === 3) statusLabel = "Red Flag";
    else if (pitStatus === 1) statusLabel = "Pitting";
    else if (pitStatus === 2) statusLabel = "In Pits";
    else if (scStatus === 1) statusLabel = "Safety Car";
    else if (scStatus === 2) statusLabel = "VSC";

    const getWearClass = (val) =>
      val >= 80 ? "wear-critical" : val >= 60 ? "wear-warning" : "";

    const row = document.createElement("tr");
    row.style.cursor = "pointer";
    if (selectedPracticeLaps.has(lap.lap)) {
      row.classList.add("lap-row-selected");
    }

    const currentComp = String(lap.current_tyre_compound).toUpperCase();
    if (
      index > 0 &&
      (currentComp !== lastCompound ||
        Number(currentData.lap_history[index - 1].pit_status) === 1)
    ) {
      row.classList.add("stint-boundary");
    }
    lastCompound = currentComp;

    const prCompKey = String(lap.current_tyre_compound).toUpperCase();
    const prDotColor = COMPOUND_COLORS[prCompKey] || "#888";
    const prRgba = (hex, a) => {
      const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
      return `rgba(${r},${g},${b},${a})`;
    };
    const prCompoundBadge = `<span class="compound-badge" style="background:${prRgba(prDotColor, 0.12)};border-color:${prRgba(prDotColor, 0.45)};color:${prDotColor}"><span class="compound-dot" style="background-color:${prDotColor}"></span>${lap.current_tyre_compound}</span>`;

    row.innerHTML = `
            <td class="text-center"><input type="checkbox" class="lap-select-cb" ${selectedPracticeLaps.has(lap.lap) ? "checked" : ""}></td>
            <td class="text-center" style="padding: 8px 4px;">${lap.lap}</td>
            <td class="text-center" style="padding: 8px 4px;">${statusLabel}</td>
            <td class="text-center" style="padding: 8px 4px;">${lap.lap_time}</td>
            <td class="text-center group-start" style="padding: 8px 4px;">${lap.s1}</td>
            <td class="text-center" style="padding: 8px 4px;">${lap.s2}</td>
            <td class="text-center group-end" style="padding: 8px 4px;">${lap.s3}</td>
            <td class="text-center" style="padding: 8px 4px;">${prCompoundBadge}</td>
            <td class="text-center" style="padding: 8px 4px;">${lap.fuel_kg == null ? "—" : lap.fuel_kg.toFixed(2)}</td>
            <td class="text-center" style="padding: 8px 4px;">${fuelConsumed == null ? "—" : fuelConsumed.toFixed(3)}</td>
            <td class="text-center group-start ${getWearClass(lap.tyre_wear.FL)}" style="padding: 8px 4px;">${lap.tyre_wear.FL.toFixed(2)}</td>
            <td class="text-center ${getWearClass(lap.tyre_wear.FR)}" style="padding: 8px 4px;">${lap.tyre_wear.FR.toFixed(2)}</td>
            <td class="text-center ${getWearClass(lap.tyre_wear.RL)}" style="padding: 8px 4px;">${lap.tyre_wear.RL.toFixed(2)}</td>
            <td class="text-center group-end ${getWearClass(lap.tyre_wear.RR)}" style="padding: 8px 4px;">${lap.tyre_wear.RR.toFixed(2)}</td>
            <td class="text-center" style="padding: 8px 4px;">${(lap.ers_deployed_j / 1000000).toFixed(2)}</td>
            <td class="text-center" style="padding: 8px 4px;">${(lap.ers_remaining_j / 1000000).toFixed(2)}</td>
        `;

    const cb = row.querySelector(".lap-select-cb");
    cb.onclick = (e) => {
      e.stopPropagation();
      if (cb.checked) {
        selectedPracticeLaps.add(lap.lap);
        row.classList.add("lap-row-selected");
      } else {
        selectedPracticeLaps.delete(lap.lap);
        row.classList.remove("lap-row-selected");
      }

      // Sync the select-all checkbox state
      const selectAllCb = document.getElementById("selectAllPracticeLaps");
      if (selectAllCb) {
        selectAllCb.checked =
          selectedPracticeLaps.size === currentData.lap_history.length;
      }

      updateFuelCalculator();
    };

    row.onclick = () => cb.click();

    tbody.appendChild(row);
  });
}

function renderFuelCalculatorUI(container) {
  const fullLaps = currentData ? getTrackRaceLength(currentData.track_name) : null;
  const pct25 = fullLaps ? Math.round(fullLaps * 0.25) : "";
  const pct50 = fullLaps ? Math.round(fullLaps * 0.5) : "";
  const presetInfo = fullLaps
    ? `Race length presets for ${escapeHtml(currentData.track_name)} (≈${fullLaps} laps).`
    : "Race length presets unavailable for this track.";

  container.innerHTML = `
    <div class="fuel-calc-item">
      <label>Avg Usage (Selected)</label>
      <div id="avgFuelResult" class="fuel-calc-result">0.000 kg/lp</div>
    </div>
    <div class="fuel-calc-item">
      <label>Target Laps</label>
      <input type="number" id="targetLapsInput" value="10" min="1" step="1">
      <div class="fuel-calc-presets" data-has-laps="${fullLaps ? "1" : "0"}">
        <button type="button" class="fuel-preset-btn" data-pct="25" data-laps="${pct25}">25 %</button>
        <button type="button" class="fuel-preset-btn" data-pct="50" data-laps="${pct50}">50 %</button>
        <button type="button" class="fuel-preset-btn fuel-preset-full" data-pct="100" data-laps="${fullLaps ?? ""}">Full</button>
      </div>
      <div class="fuel-preset-info">${presetInfo}</div>
    </div>
    <div class="fuel-calc-item">
      <label>Fuel Needed</label>
      <div id="totalFuelNeeded" class="fuel-calc-result">0.00 kg</div>
    </div>
    <div style="font-size: 0.75rem; color: #888; max-width: 220px; line-height: 1.4;">
      Fuel use is the difference between consecutive lap readings. The first lap and laps with missing or increased fuel are not counted.
    </div>
  `;
  const input = container.querySelector("#targetLapsInput");
  input.oninput = () => updateFuelCalculator();
  container.querySelectorAll(".fuel-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const laps = parseInt(btn.dataset.laps, 10);
      if (Number.isFinite(laps) && laps > 0) {
        input.value = String(laps);
        updateFuelCalculator();
      }
    });
  });
}

function updateFuelCalculator() {
  const avgEl = document.getElementById("avgFuelResult");
  const totalEl = document.getElementById("totalFuelNeeded");
  const targetInput = document.getElementById("targetLapsInput");
  if (!avgEl || !totalEl || !targetInput) return;

  if (selectedPracticeLaps.size === 0) {
    avgEl.textContent = "0.000 kg/lp";
    totalEl.textContent = "0.00 kg";
    return;
  }

  const readings = Array.from(selectedPracticeLaps)
    .map((lap) => practiceFuelMap.get(lap))
    .filter((fuel) => typeof fuel === "number" && Number.isFinite(fuel));
  if (readings.length === 0) {
    avgEl.textContent = "— kg/lp";
    totalEl.textContent = "— kg";
    return;
  }

  const avg = readings.reduce((sum, fuel) => sum + fuel, 0) / readings.length;
  const target = parseFloat(targetInput.value) || 0;
  const needed = avg * target;

  const measured =
    readings.length < selectedPracticeLaps.size
      ? ` (${readings.length}/${selectedPracticeLaps.size} measured)`
      : "";
  avgEl.textContent = `${avg.toFixed(3)} kg/lp${measured}`;
  totalEl.textContent = `${needed.toFixed(2)} kg`;
}

function renderQualiResults() {
  const section = document.getElementById("section-quali-results");
  const bodyContainer = document.getElementById("quali-results-container");
  if (!section || !bodyContainer) return;

  const targetCat =
    currentData.category === "Race" || currentData.category === "Qualifying"
      ? "Qualifying"
      : currentData.category === "Sprint" ||
          currentData.category === "Sprint Shootout"
        ? "Sprint Shootout"
        : null;

  const currentNormalized = normalizeTrackName(currentData.track_name);

  // Find ALL matching segments for this track and season
  const qualiSessions = allSessions.filter(
    (s) =>
      normalizeTrackName(s.track_name) === currentNormalized &&
      s.season === currentData.season &&
      s.category === targetCat,
  );

  if (qualiSessions.length === 0) {
    section.style.display = "none";
    return;
  }

  section.style.display = "block";
  bodyContainer.innerHTML = ""; // Clear old content

  // Inline toolbar (the outer section header is hidden in embedded views)
  const toolbar = document.createElement("div");
  toolbar.className = "quali-inline-toolbar";
  const gapBtn = document.createElement("button");
  gapBtn.type = "button";
  gapBtn.className = "btn-secondary quali-inline-btn";
  gapBtn.textContent =
    qualiGapMode === "leader" ? "Switch to Gap to Next" : "Switch to Gap to Leader";
  gapBtn.addEventListener("click", () => {
    qualiGapMode = qualiGapMode === "leader" ? "next" : "leader";
    updateQualiGapButton();
    renderQualiResults();
  });
  const secBtn = document.createElement("button");
  secBtn.type = "button";
  secBtn.className = "btn-secondary quali-inline-btn";
  secBtn.textContent = qualiTimeMode === "sectors" ? "Show Best Lap" : "Show Sectors";
  secBtn.addEventListener("click", () => {
    qualiTimeMode = qualiTimeMode === "lap" ? "sectors" : "lap";
    updateQualiSectorButton();
    renderQualiResults();
  });
  toolbar.appendChild(gapBtn);
  toolbar.appendChild(secBtn);
  bodyContainer.appendChild(toolbar);

  const segmentsGridContainer = document.createElement("div");
  segmentsGridContainer.className = "quali-segments-grid";
  bodyContainer.appendChild(segmentsGridContainer);

  const teamsAssigned = getTeamsForSeason(currentData.season);

  // Sort segments logically (usually by their session_type name)
  qualiSessions.sort((a, b) =>
    (a.session_type || "").localeCompare(b.session_type || ""),
  );

  qualiSessions.forEach((session) => {
    const segmentTitle = session.session_type || session.category || "Results";
    const tableDiv = document.createElement("div");
    tableDiv.className = "table-container";

    const weatherIcon = determineWeatherIcon(session);
    const sectorMode = qualiTimeMode === "sectors";
    let tableHtml = `
      <h3 style="margin-bottom: 12px; color: var(--accent-red); font-size: 0.9rem; text-transform: uppercase; display:flex; align-items:center; gap:8px;">
        <span>⏱️ ${segmentTitle}</span>
        <span style="font-size:1.1rem;">${weatherIcon}</span>
      </h3>
      <table class="quali-table${sectorMode ? " is-sectors" : ""}">
        <thead>
          <tr>
            <th class="text-center col-pos">P</th>
            <th class="col-drv">Driver</th>
            ${
              sectorMode
                ? `<th class="text-center col-sec">S1</th>
                   <th class="text-center col-sec">S2</th>
                   <th class="text-center col-sec">S3</th>`
                : `<th class="text-center col-time">Best Lap</th>`
            }
            <th class="text-center col-gap">Gap</th>
          </tr>
        </thead>
        <tbody>`;

    const sortedResults = [...session.results].sort(
      (a, b) => (parseInt(a.position) || 99) - (parseInt(b.position) || 99),
    );

    const lapTimes = sortedResults.map((res) =>
      timeStringToSeconds(res.best_lap || res.q1 || res.q2 || res.q3 || ""),
    );

    // Sector value in seconds ("28.412" or "1:02.118" both supported)
    const secSeconds = (v) => {
      if (v == null || v === "") return null;
      const str = String(v);
      const n = str.includes(":") ? timeStringToSeconds(str) : parseFloat(str);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    // Best (purple) sector times across the segment
    const secBest = ["s1", "s2", "s3"].map((k) => {
      const vals = sortedResults
        .map((r) => secSeconds(r[k]))
        .filter((v) => v != null);
      return vals.length ? Math.min(...vals) : null;
    });
    const hasSectors = secBest.some((v) => v != null);


    sortedResults.forEach((res, idx) => {
      const isPlayer = res.name === currentData.driver_name;
      const pos = parseInt(res.position);
      const lowerTitle = segmentTitle.toLowerCase();
      let isEliminated = false;

      // Thresholds: Q1/S1 (17-22 eliminated), Q2/S2 (11-16 eliminated)
      if (lowerTitle.includes("1") && pos > 16) isEliminated = true;
      else if (lowerTitle.includes("2") && pos > 10) isEliminated = true;

      const team =
        teamForDriver(teamsAssigned, res.name, session.season, res.team) ||
        "Unassigned";
      const teamColor = teamColorFor(team);

      let rowStyle = "";
      if (isPlayer) {
        rowStyle =
          "background: rgba(225, 6, 0, 0.15); border-left: 3px solid var(--accent-red);";
      } else if (isEliminated) {
        rowStyle = "background: rgba(255, 75, 75, 0.08); color: #ff6b6b;";
      }

      const currentTime = lapTimes[idx];
      const leaderTime = lapTimes[0];
      const previousTime = idx > 0 ? lapTimes[idx - 1] : null;
      let gapLabel = "-";
      if (typeof currentTime === "number" && currentTime > 0) {
        let gapTo = null;
        if (qualiGapMode === "leader") {
          gapTo = leaderTime;
        } else if (idx > 0) {
          gapTo = previousTime;
        }
        if (gapTo && gapTo > 0 && currentTime > gapTo) {
          const d = currentTime - gapTo;
          gapLabel =
            d < 60
              ? "+" + d.toFixed(3)
              : "+" + secondsToTimeString(d);
        } else if (gapTo && gapTo > 0 && currentTime <= gapTo) {
          gapLabel = "-";
        }
      }

      let timeCells;
      if (sectorMode) {
        timeCells = ["s1", "s2", "s3"]
          .map((k, i) => {
            const raw = res[k];
            const val = secSeconds(raw);
            if (val == null) return `<td class="text-center col-sec">-</td>`;
            const isBest = secBest[i] != null && Math.abs(val - secBest[i]) < 0.0005;
            return `<td class="text-center col-sec${isBest ? " sector-best" : ""}">${raw}</td>`;
          })
          .join("");
      } else {
        timeCells = `<td class="text-center col-time">${res.best_lap || res.q1 || "-"}</td>`;
      }

      tableHtml += `
        <tr style="${rowStyle}">
          <td class="text-center col-pos"><strong>${res.position || "-"}</strong></td>
          <td class="col-drv" style="border-left: 4px solid ${teamColor} !important; padding-left: 10px;">
            <strong>${res.name}</strong><br>
            <span class="team-name-sub">${team}</span>
          </td>
          ${timeCells}
          <td class="text-center col-gap">${gapLabel}</td>
        </tr>`;
    });

    tableHtml += `</tbody></table>`;
    tableDiv.innerHTML = tableHtml;
    segmentsGridContainer.appendChild(tableDiv);
  });
  enableTableRowReorder("#quali-results-container table");
}

function updateQualiGapButton() {
  const btn = document.getElementById("qualiGapToggleBtn");
  if (!btn) return;
  if (qualiGapMode === "leader") {
    btn.textContent = "Switch to Gap to Next";
  } else {
    btn.textContent = "Switch to Gap to Leader";
  }
}

function updateQualiSectorButton() {
  const btn = document.getElementById("qualiSectorToggleBtn");
  if (!btn) return;
  btn.textContent = qualiTimeMode === "sectors" ? "Show Best Lap" : "Show Sectors";
}

function renderSessionInfo() {
  const info = currentData;
  const laps = info.lap_history;
  const fuelReadings = laps
    .map((lap, index) =>
      fuelConsumedBetween(index > 0 ? laps[index - 1].fuel_kg : null, lap.fuel_kg),
    )
    .filter((fuel) => fuel != null);
  const avgFuelPerLap =
    fuelReadings.length > 0
      ? fuelReadings.reduce((sum, fuel) => sum + fuel, 0) / fuelReadings.length
      : null;

  // Consistency uses robust, stint-separated lap-time variation so a single
  // unusually slow lap cannot dominate the session score.
  const pitLapNumbers = new Set(
    laps
      .filter((l) => Number(l.pit_status || 0) === 1)
      .map((l) => Number(l.lap)),
  );
  const isCleanForConsistency = (l) => {
    if (!l) return false;
    const lapNum = Number(l.lap);
    if (lapNum === 1) return false;
    if (Number(l.pit_status || 0) === 1) return false;
    if (Number(l.sc_status || 0) > 0) return false; // SC, VSC, Red
    if (pitLapNumbers.has(lapNum - 1)) return false; // out-lap
    return true;
  };

  // Build stint lap groups. Prefer explicit stint boundaries when available,
  // otherwise segment on pit laps / compound changes.
  const stintGroups = [];
  if (Array.isArray(currentData.stints) && currentData.stints.length > 0) {
    currentData.stints.forEach((s) => {
      const sl = Number(s["start-lap"]);
      const el = Number(s["end-lap"]);
      const g = laps.filter((l) => {
        const n = Number(l.lap);
        return n >= sl && n <= el;
      });
      if (g.length) stintGroups.push(g);
    });
  } else if (laps.length) {
    let cur = [];
    let curCompound = laps[0].current_tyre_compound;
    laps.forEach((l) => {
      const comp = l.current_tyre_compound;
      if (cur.length && comp !== curCompound) {
        stintGroups.push(cur);
        cur = [];
        curCompound = comp;
      }
      cur.push(l);
      if (Number(l.pit_status || 0) === 1) {
        stintGroups.push(cur);
        cur = [];
        curCompound = null;
      }
    });
    if (cur.length) stintGroups.push(cur);
  }

  const medianOf = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  // Cap extreme deviations symmetrically, then combine stint CVs by lap.
  const stintStats = [];
  let totalCleanLaps = 0;
  stintGroups.forEach((group) => {
    const times = group
      .filter(isCleanForConsistency)
      .map((l) => timeStringToSeconds(l.lap_time))
      .filter((t) => typeof t === "number" && t > 0);
    if (times.length < 3) return;
    const median = medianOf(times);
    const mad = medianOf(times.map((t) => Math.abs(t - median)));
    const deviationLimit = Math.max(mad * 3, median * 0.005);
    const sample = times.map((t) =>
      median + Math.max(-deviationLimit, Math.min(deviationLimit, t - median)),
    );
    const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
    const variance =
      sample.reduce((a, b) => a + (b - mean) * (b - mean), 0) / sample.length;
    const stddev = Math.sqrt(variance);
    const cv = median > 0 ? stddev / median : 0;
    stintStats.push({ cv, cleanLaps: times.length });
    totalCleanLaps += times.length;
  });

  let consistencyHtml = "—";
  let consistencyTitle =
    "Needs ≥3 clean racing laps in at least one stint (excludes lap 1, in/out laps, SC/VSC/Red)";
  if (totalCleanLaps >= 3 && stintStats.length > 0) {
    const totalCV = stintStats.reduce(
      (acc, s) => acc + s.cv * (s.cleanLaps / totalCleanLaps),
      0,
    );
    const rating = Math.max(0, Math.min(100, 100 - totalCV * 1200));
    const tier =
      rating >= 92 ? "elite" : rating >= 82 ? "good" : rating >= 68 ? "mid" : "low";
    consistencyHtml = `<span class="consistency-pill consistency-${tier}">${rating.toFixed(1)}<span class="consistency-unit">/100</span></span>`;
    const perStint = stintStats
      .map((s, i) => `S${i + 1}: robust CV ${(s.cv * 100).toFixed(2)}% (${s.cleanLaps} laps)`)
      .join(" · ");
    consistencyTitle =
      `Weighted robust CV ${(totalCV * 100).toFixed(3)}% across ${stintStats.length} stint${stintStats.length > 1 ? "s" : ""} · ${totalCleanLaps} clean laps · Score = 100 − CV × 1200 · ${perStint}`;
  }

  const statusCounts = laps.reduce(
    (counts, lap) => {
      if (Number(lap.sc_status) === 1) counts.sc += 1;
      if (Number(lap.sc_status) === 2) counts.vsc += 1;
      if (Number(lap.sc_status) === 3) counts.red += 1;
      if (Number(lap.pit_status) === 1) counts.pits += 1;
      return counts;
    },
    { sc: 0, vsc: 0, red: 0, pits: 0 },
  );

  const html = `
        <div class="info-item">
            <div class="info-label">Season</div>
            <div class="info-value">Season ${info.season || 1}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Category</div>
            <div class="info-value">${info.category || "Race"}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Driver</div>
            <div class="info-value">${String(info.driver_name).toUpperCase()}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Track</div>
            <div class="info-value">${info.track_name}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Session Date</div>
            <div class="info-value">${new Date(info.created_at).toLocaleDateString()}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Starting Position</div>
            <div class="info-value">${info.starting_position || "N/A"}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Finishing Position</div>
            <div class="info-value">${info.finishing_position || "N/A"}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Total Laps</div>
            <div class="info-value">${laps.length}</div>
        </div>
        <div class="info-item">
            <div class="info-label">SC Laps</div>
            <div class="info-value">
              ${statusCounts.sc} 
              ${statusCounts.sc > 0 ? `<button class="clear-status-btn" data-status="1" title="Clear SC" style="background:transparent; border:none; cursor:pointer; font-size:0.8em; margin-left:8px; vertical-align:middle;">🗑️</button>` : ""}
            </div>
        </div>
        <div class="info-item">
            <div class="info-label">VSC Laps</div>
            <div class="info-value">
              ${statusCounts.vsc} 
              ${statusCounts.vsc > 0 ? `<button class="clear-status-btn" data-status="2" title="Clear VSC" style="background:transparent; border:none; cursor:pointer; font-size:0.8em; margin-left:8px; vertical-align:middle;">🗑️</button>` : ""}
            </div>
        </div>
        <div class="info-item">
            <div class="info-label">Red Flag Laps</div>
            <div class="info-value">${statusCounts.red}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Pit Stops</div>
            <div class="info-value">${statusCounts.pits}</div>
        </div>
        <div class="info-item">
            <div class="info-label">Avg Fuel / Lap</div>
            <div class="info-value">${avgFuelPerLap == null ? "—" : `${avgFuelPerLap.toFixed(3)} kg`}</div>
        </div>
        <div class="info-item" title="${consistencyTitle.replace(/"/g, "&quot;")}">
            <div class="info-label" style="display:flex;align-items:center;gap:6px;">Consistency Rating<span class="hint-icon" data-tooltip="Stint-separated robust pace variation. Excludes lap 1, pit/in-out laps, and SC/VSC/Red laps. Extreme deviations are symmetrically capped at 3×MAD or 0.5% of median lap time. Stint CVs are weighted by clean laps; score = clamp(100 − weighted CV × 1200, 0, 100).">?</span></div>
            <div class="info-value">${consistencyHtml}</div>
        </div>
    `;
  document.getElementById("sessionInfo").innerHTML = html;

  document.querySelectorAll(".clear-status-btn").forEach((btn) => {
    btn.onclick = () => {
      const statusType = parseInt(btn.getAttribute("data-status"));
      clearSessionStatus(statusType);
    };
  });
}

// Exclude pit laps, the starting lap, and red-flag laps from "clean" race-pace metrics
function isCleanRaceLap(lap) {
  if (!lap) return false;
  if (Number(lap.lap) === 1) return false;
  if (Number(lap.pit_status || 0) === 1) return false;
  if (Number(lap.sc_status || 0) === 3) return false;
  return true;
}

// Group contiguous SC/VSC/Red-Flag laps into single periods.
// Returns [{ status, firstLap, lastLap, startOffset, endOffset, label }]
// where startOffset/endOffset ∈ [-0.5, 0.5] are added to the lap index to
// describe a half-lap shading boundary. We infer mid-lap start/end by
// comparing the first/last flagged lap time to the median clean lap time:
// a "normal" lap means the SC was only active for part of it.
function computeSafetyCarPeriods(laps) {
  if (!Array.isArray(laps) || laps.length === 0) return [];

  const cleanTimes = laps
    .filter(
      (l) =>
        Number(l.sc_status || 0) === 0 &&
        Number(l.pit_status || 0) === 0 &&
        Number(l.lap) > 1,
    )
    .map((l) => timeStringToSeconds(l.lap_time))
    .filter((t) => typeof t === "number" && t > 0);

  let median = null;
  if (cleanTimes.length) {
    const sorted = cleanTimes.slice().sort((a, b) => a - b);
    median = sorted[Math.floor(sorted.length / 2)];
  }
  // SC laps usually cost 15-30s; treat <8s over median as "barely affected"
  const PARTIAL_THRESHOLD = 8;

  const labelFor = (st) => (st === 3 ? "RED" : st === 2 ? "VSC" : "SC");

  const periods = [];
  let i = 0;
  while (i < laps.length) {
    const st = Number(laps[i].sc_status || 0);
    if (st === 0) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < laps.length && Number(laps[j + 1].sc_status || 0) === st) {
      j++;
    }
    let startOffset = -0.5;
    let endOffset = 0.5;
    if (median !== null) {
      const firstT = timeStringToSeconds(laps[i].lap_time);
      const lastT = timeStringToSeconds(laps[j].lap_time);
      if (
        typeof firstT === "number" &&
        firstT > 0 &&
        firstT - median < PARTIAL_THRESHOLD
      ) {
        // first SC lap is near normal pace → SC engaged near the end of it
        startOffset = 0;
      }
      if (
        typeof lastT === "number" &&
        lastT > 0 &&
        lastT - median < PARTIAL_THRESHOLD &&
        j !== i // don't collapse a single-lap period to zero width
      ) {
        // last SC lap is near normal pace → SC released near the start of it
        endOffset = 0;
      }
    }
    periods.push({
      status: st,
      firstLap: Number(laps[i].lap),
      lastLap: Number(laps[j].lap),
      startOffset,
      endOffset,
      label: labelFor(st),
    });
    i = j + 1;
  }
  return periods;
}

// Returns lap numbers where the player pitted, used to draw vertical lines on race charts
function getPlayerPitLaps() {
  const stints = currentData?.stints || [];
  if (stints.length > 1) {
    return stints
      .slice(0, -1)
      .map((s) => Number(s["end-lap"]))
      .filter((n) => Number.isFinite(n) && n > 0);
  }
  const laps = currentData?.lap_history || [];
  return laps
    .filter((l) => Number(l.pit_status) === 1)
    .map((l) => Number(l.lap))
    .filter((n) => Number.isFinite(n) && n > 0);
}

// Chart.js plugin: draws dashed vertical "PIT" markers at given lap numbers.
// Usage: register in `plugins: [pitLinesPlugin]` and pass options via
// `options.plugins.pitLines = { laps: [...], color: '#ffc233' }`.
const pitLinesPlugin = {
  id: "pitLines",
  afterDatasetsDraw(chart, _args, opts) {
    const laps = (opts && opts.laps) || [];
    if (!laps.length) return;
    const { ctx, chartArea, scales } = chart;
    const x = scales.x;
    if (!x) return;
    const color = (opts && opts.color) || "rgba(255, 194, 51, 0.75)";
    const showLabelsOnPlot =
      !window.matchMedia("(max-width: 640px)").matches ||
      !document.querySelector("#section-graphs.active");
    ctx.save();
    ctx.strokeStyle = color;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.4;
    ctx.fillStyle = color;
    ctx.font = "10px 'JetBrains Mono', monospace";
    // Resolve a lap number to a pixel using the chart's actual label array.
    // Chart.js category scales treat the first arg to getPixelForValue() as
    // an index, so passing the lap number directly draws the line offset by
    // (labels[0] - 0) ticks — usually 1, sometimes 2 if the telemetry skips a
    // lap. Look up the label's real index to stay aligned with the data.
    const labels = (chart.data && chart.data.labels) || [];
    const resolveX = (lap) => {
      if (labels.length) {
        const idx = labels.findIndex((v) => Number(v) === Number(lap));
        if (idx >= 0) return x.getPixelForValue(idx);
      }
      return x.getPixelForValue(lap);
    };
    laps.forEach((lap) => {
      const xPos = resolveX(lap);
      if (xPos < chartArea.left || xPos > chartArea.right) return;
      ctx.beginPath();
      ctx.moveTo(xPos, chartArea.top);
      ctx.lineTo(xPos, chartArea.bottom);
      ctx.stroke();
      if (showLabelsOnPlot) ctx.fillText("PIT L" + lap, xPos + 3, chartArea.top + 11);
    });
    ctx.restore();
  },
};

function calculateStints() {
  const laps = currentData.lap_history;
  if (!laps || laps.length === 0) return [];

  // If we have explicit stints from get_data.py (tyre-stint-history-v2)
  if (currentData.stints && currentData.stints.length > 0) {
    return currentData.stints
      .map((stint) => {
        const startLap = stint["start-lap"];
        const endLap = stint["end-lap"];
        const stintLaps = laps.filter(
          (l) => l.lap >= startLap && l.lap <= endLap,
        );

        if (stintLaps.length === 0) return null;

        // Exclude red flag and pit laps from lap count
        const countableLaps = stintLaps.filter(
          (l) =>
            Number(l.sc_status || 0) !== 3 && Number(l.pit_status || 0) === 0,
        );
        const lapCount = countableLaps.length;
        const lastLap = stintLaps[lapCount - 1];

        // Check if the tyre change to this stint happened under a Red Flag
        const transitionLap = laps.filter((l) => l.lap < startLap).pop();
        const wasRedFlagPit = transitionLap && transitionLap.sc_status === 3;

        // Calculate fuel: difference between the start of the first lap and end of the last
        const fuelReadings = countableLaps
          .map((lap) => {
            const lapIndex = laps.indexOf(lap);
            return fuelConsumedBetween(
              lapIndex > 0 ? laps[lapIndex - 1].fuel_kg : null,
              lap.fuel_kg,
            );
          })
          .filter((fuel) => fuel != null);
        const avgFuel =
          fuelReadings.length > 0
            ? fuelReadings.reduce((sum, fuel) => sum + fuel, 0) /
              fuelReadings.length
            : null;

        let status = "Normal";
        if (wasRedFlagPit) status = "Red Flag Pit";
        else if (stintLaps.some((l) => l.sc_status === 3)) status = "Red Flag";
        else if (stintLaps.some((l) => l.sc_status === 1))
          status = "Safety Car";
        else if (stintLaps.some((l) => l.sc_status === 2)) status = "VSC";

        // Average lap time for the stint (seconds)
        const stintLapTimes = stintLaps
          .filter(isCleanRaceLap)
          .map((l) => timeStringToSeconds(l.lap_time))
          .filter((v) => typeof v === "number" && v > 0);
        const avgLapSeconds =
          stintLapTimes.length > 0
            ? stintLapTimes.reduce((a, b) => a + b, 0) / stintLapTimes.length
            : null;

        return {
          compound:
            stint["tyre-set-data"]?.["visual-tyre-compound"] || "Unknown",
          lapCount: lapCount,
          avgLapSeconds: avgLapSeconds,
          avgFuel,
          status: status,
          avgWear: {
            FL: lastLap.tyre_wear.FL / lapCount,
            FR: lastLap.tyre_wear.FR / lapCount,
            RL: lastLap.tyre_wear.RL / lapCount,
            RR: lastLap.tyre_wear.RR / lapCount,
          },
        };
      })
      .filter((s) => s !== null);
  }

  const stints = [];

  let currentStint = {
    compound: laps[0].current_tyre_compound,
    laps: [],
    stintStatus: "Normal",
  };

  laps.forEach((lap, index) => {
    const prevLap = index > 0 ? laps[index - 1] : null;

    // Detect stint change via compound switch OR exiting the pits
    let isNewStint = false;
    if (prevLap) {
      if (lap.current_tyre_compound !== prevLap.current_tyre_compound) {
        isNewStint = true;
      } else if (
        Number(prevLap.pit_status || 0) > 0 &&
        Number(lap.pit_status || 0) === 0
      ) {
        // Just came out of pits onto track
        isNewStint = true;
      }
    }

    // Note if session status changed during this stint
    const sc = Number(lap.sc_status || 0);
    if (sc === 3) currentStint.stintStatus = "Red Flag";
    else if (sc === 1 && currentStint.stintStatus !== "Red Flag")
      currentStint.stintStatus = "Safety Car";
    else if (sc === 2 && currentStint.stintStatus === "Normal")
      currentStint.stintStatus = "VSC";

    // Special check for Red Flag Pit in fallback logic
    if (isNewStint && prevLap && prevLap.sc_status === 3) {
      currentStint.wasRedFlagPit = true;
    }

    if (isNewStint) {
      stints.push(currentStint);

      currentStint = {
        compound: lap.current_tyre_compound,
        laps: [],
        stintStatus:
          sc === 3
            ? "Red Flag"
            : sc === 1
              ? "Safety Car"
              : sc === 2
                ? "VSC"
                : "Normal",
      };
    }
    currentStint.laps.push(lap);
  });

  stints.push(currentStint);

  return stints
    .map((s) => {
      // Exclude red flag and pit laps from lap count
      const countableLaps = s.laps.filter(
        (l) =>
          Number(l.sc_status || 0) !== 3 && Number(l.pit_status || 0) === 0,
      );
      const lapCount = countableLaps.length;
      if (lapCount === 0) return null;

      const fuelReadings = countableLaps
        .map((lap) => {
          const lapIndex = s.laps.indexOf(lap);
          return fuelConsumedBetween(
            lapIndex > 0 ? s.laps[lapIndex - 1].fuel_kg : null,
            lap.fuel_kg,
          );
        })
        .filter((fuel) => fuel != null);
      const avgFuel =
        fuelReadings.length > 0
          ? fuelReadings.reduce((sum, fuel) => sum + fuel, 0) /
            fuelReadings.length
          : null;
      const lastLap = s.laps[s.laps.length - 1];

      // compute avg lap time for this generated stint
      const stintLapTimes = s.laps
        .filter(isCleanRaceLap)
        .map((l) => timeStringToSeconds(l.lap_time))
        .filter((v) => typeof v === "number" && v > 0);
      const avgLapSeconds =
        stintLapTimes.length > 0
          ? stintLapTimes.reduce((a, b) => a + b, 0) / stintLapTimes.length
          : null;

      return {
        compound: s.compound,
        lapCount: lapCount,
        avgLapSeconds: avgLapSeconds,
        avgFuel,
        status: s.wasRedFlagPit ? "Red Flag Pit" : s.stintStatus,
        avgWear: {
          FL: lastLap.tyre_wear.FL / lapCount,
          FR: lastLap.tyre_wear.FR / lapCount,
          RL: lastLap.tyre_wear.RL / lapCount,
          RR: lastLap.tyre_wear.RR / lapCount,
        },
      };
    })
    .filter((s) => s !== null);
}

function renderStints() {
  const stintSection = document.getElementById("stintSection");
  const stintTableBody = document.getElementById("stintTableBody");
  const stints = calculateStints();

  if (stints.length === 0) {
    stintSection.style.display = "none";
    return;
  }

  stintSection.style.display = "block";
  stintTableBody.innerHTML = "";

  stints.forEach((stint, index) => {
    const compKey = String(stint.compound).toUpperCase();
    const dotColor = COMPOUND_COLORS[compKey] || "#888";
    const rgba = (hex, a) => {
      const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
      return `rgba(${r},${g},${b},${a})`;
    };
    const wearCls = (v) => v < 1.0 ? "wear-low" : v < 2.0 ? "wear-med" : "wear-high";
    const compoundBadge = `<span class="compound-badge" style="background:${rgba(dotColor, 0.12)};border-color:${rgba(dotColor, 0.45)};color:${dotColor}"><span class="compound-dot" style="background-color:${dotColor}"></span>${stint.compound}</span>`;
    const row = document.createElement("tr");
    row.innerHTML = `
        <td class="text-center"><strong>Stint ${index + 1}</strong></td>
        <td class="text-center">${compoundBadge}</td>
        <td class="text-center">${stint.lapCount}</td>
        <td class="text-center">${stint.avgLapSeconds ? secondsToTimeString(stint.avgLapSeconds) : "N/A"}</td>
        <td class="text-center">${stint.avgFuel == null ? "—" : stint.avgFuel.toFixed(3)}</td>
        <td class="text-center">${stint.status}</td>
        <td class="text-center group-start ${wearCls(stint.avgWear.FL)}">${stint.avgWear.FL.toFixed(2)}</td>
        <td class="text-center ${wearCls(stint.avgWear.FR)}">${stint.avgWear.FR.toFixed(2)}</td>
        <td class="text-center ${wearCls(stint.avgWear.RL)}">${stint.avgWear.RL.toFixed(2)}</td>
        <td class="text-center group-end ${wearCls(stint.avgWear.RR)}">${stint.avgWear.RR.toFixed(2)}</td>
      `;
    stintTableBody.appendChild(row);
  });
}

const DRIVER_COMPARISON_PALETTE = [
  { name: "Sky blue", color: "#38bdf8" },
  { name: "Amber", color: "#f59e0b" },
  { name: "Violet", color: "#a78bfa" },
  { name: "Rose", color: "#fb7185" },
  { name: "Emerald", color: "#34d399" },
  { name: "Orange", color: "#f97316" },
  { name: "Fuchsia", color: "#e879f9" },
  { name: "Lime", color: "#a3e635" },
  { name: "Yellow", color: "#facc15" },
];
const DRIVER_COMPARISON_COLORS = DRIVER_COMPARISON_PALETTE.map(
  ({ color }) => color,
);
const MAX_COMPARED_DRIVERS = 3;
const COMPARISON_COLOR_STORAGE_KEY = "f1.comparisonDriverColors.v1";
let selectedComparisonDrivers = new Set();
let comparisonSessionKey = null;

function comparisonDriverColorKey(driver) {
  return String(driver?.name || "").trim().toUpperCase();
}

function loadComparisonDriverColorOverrides() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(COMPARISON_COLOR_STORAGE_KEY) || "{}",
    );
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(saved).filter(([, color]) =>
        DRIVER_COMPARISON_COLORS.includes(color),
      ),
    );
  } catch (error) {
    console.warn("Unable to load saved driver comparison colors.", error);
    return {};
  }
}

let comparisonDriverColorOverrides = loadComparisonDriverColorOverrides();

function getComparisonDriverColor(driver) {
  const key = comparisonDriverColorKey(driver);
  const savedColor = comparisonDriverColorOverrides[key];
  if (DRIVER_COMPARISON_COLORS.includes(savedColor)) return savedColor;

  const driverIndex = getAvailableComparisonDrivers().findIndex(
    (availableDriver) =>
      comparisonDriverColorKey(availableDriver) === key,
  );
  return DRIVER_COMPARISON_COLORS[
    Math.max(0, driverIndex) % DRIVER_COMPARISON_COLORS.length
  ];
}

function setComparisonDriverColor(driver, color) {
  if (!DRIVER_COMPARISON_COLORS.includes(color)) return;
  const key = comparisonDriverColorKey(driver);
  if (!key) return;

  comparisonDriverColorOverrides[key] = color;
  try {
    localStorage.setItem(
      COMPARISON_COLOR_STORAGE_KEY,
      JSON.stringify(comparisonDriverColorOverrides),
    );
  } catch (error) {
    console.warn("Unable to save driver comparison colors.", error);
  }
}

function getAvailableComparisonDrivers() {
  return (currentData?.other_driver_lap_histories || []).filter(
    (driver) =>
      driver &&
      driver.name &&
      Array.isArray(driver.lap_history) &&
      driver.lap_history.length > 0,
  );
}

function getSelectedComparisonDrivers() {
  return getAvailableComparisonDrivers().filter((driver) =>
    selectedComparisonDrivers.has(driver.name),
  );
}

function renderDriverComparisonControls() {
  const sessionKey = currentData?.id || currentData?.created_at || null;
  if (sessionKey !== comparisonSessionKey) {
    comparisonSessionKey = sessionKey;
    selectedComparisonDrivers = new Set();
  }

  const availableDrivers = getAvailableComparisonDrivers();
  const selectedDrivers = getSelectedComparisonDrivers();
  document.querySelectorAll("#lapsDriverComparison").forEach((container) => {
      container.replaceChildren();
      const heading = document.createElement("span");
      heading.className = "driver-comparison-label";
      heading.textContent = "Compare drivers";
      container.appendChild(heading);

      if (!availableDrivers.length) {
        const message = document.createElement("span");
        message.className = "driver-comparison-empty";
        message.textContent =
          "Detailed opponent telemetry is not saved for this session. Re-upload its original file to enable comparisons.";
        container.appendChild(message);
        return;
      }

      const choices = document.createElement("div");
      choices.className = "driver-comparison-choices";
      availableDrivers.forEach((driver) => {
        const button = document.createElement("button");
        const selected = selectedComparisonDrivers.has(driver.name);
        const atLimit =
          !selected &&
          selectedComparisonDrivers.size >= MAX_COMPARED_DRIVERS;
        const position = Number(driver.position);
        button.type = "button";
        button.className = `driver-comparison-button${selected ? " is-selected" : ""}`;
        button.textContent = `${Number.isFinite(position) && position > 0 ? `P${position} · ` : ""}${driver.name}`;
        button.setAttribute("aria-pressed", String(selected));
        button.disabled = atLimit;
        if (selected) {
          button.style.setProperty(
            "--driver-comparison-color",
            getComparisonDriverColor(driver),
          );
        }
        if (driver.team) button.title = driver.team;
        button.addEventListener("click", () => {
          if (selectedComparisonDrivers.has(driver.name)) {
            selectedComparisonDrivers.delete(driver.name);
          } else if (
            selectedComparisonDrivers.size < MAX_COMPARED_DRIVERS
          ) {
            selectedComparisonDrivers.add(driver.name);
          }
          renderContent();
        });
        choices.appendChild(button);
      });
      container.appendChild(choices);

      const hint = document.createElement("span");
      hint.className = "driver-comparison-hint";
      hint.textContent = `Choose up to ${MAX_COMPARED_DRIVERS} opponents · Δ = opponent − player · + slower / − faster`;
      container.appendChild(hint);
    });
}

function renderCharts() {
  renderDriverComparisonControls();
  const laps = currentData.lap_history;
  const annotationFooter = document.getElementById("chartAnnotationFooter");

  if (!laps || laps.length === 0) {
    // Clear existing charts if viewing a placeholder session
    Object.values(charts).forEach((chart) => chart.destroy());
    if (annotationFooter) annotationFooter.innerHTML = "";
    return;
  }

  if (annotationFooter) {
    annotationFooter.innerHTML = getPlayerPitLaps()
      .map((lap) => `<span class="chart-event-label" role="listitem">PIT L${lap}</span>`)
      .join("");
  }

  const lapNumbers = laps.map((l) => l.lap);

  // Lap Times Chart - compute average-based Y-axis to avoid huge 0..2:00 ranges
  const lapTimes = laps.map((l) => timeStringToSeconds(l.lap_time));

  // Filter for valid times and non-red flag laps for fastest lap calculation
  const validIndices = lapTimes.reduce((acc, v, i) => {
    if (typeof v === "number" && v > 0 && Number(laps[i].sc_status) !== 3) {
      acc.push(i);
    }
    return acc;
  }, []);

  let fastestLapSeconds = null;
  let fastestLapLap = null;

  if (validIndices.length > 0) {
    const validTimes = validIndices.map((i) => lapTimes[i]);
    fastestLapSeconds = Math.min(...validTimes);
    const bestIdx = validIndices.find((i) => lapTimes[i] === fastestLapSeconds);
    fastestLapLap = lapNumbers[bestIdx];
  }

  const validLapTimes = lapTimes.filter(
    (value) => typeof value === "number" && value > 0,
  );

  // Compute average and stddev to derive a sensible min/max around the mean
  let avgLapSeconds = null;
  if (validLapTimes.length > 0) {
    const sum = validLapTimes.reduce((a, b) => a + b, 0);
    avgLapSeconds = sum / validLapTimes.length;
  }

  let yMinForAvg = null;
  let yMaxForAvg = null;
  if (avgLapSeconds !== null) {
    const mean = avgLapSeconds;
    const variance =
      validLapTimes.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) /
      validLapTimes.length;
    const stddev = Math.sqrt(variance);
    const padding = Math.max(0.5, stddev * 1.5); // tighter focus around typical pace
    yMinForAvg = Math.max(0, mean - padding);
    yMaxForAvg = mean + padding;
  }

  // Round bounds to nicer steps (quarters of a second)
  if (yMinForAvg !== null && yMaxForAvg !== null) {
    yMinForAvg = roundDownTo(yMinForAvg, 0.25);
    yMaxForAvg = roundUpTo(yMaxForAvg, 0.25);
  }

  createChart(
    "lapTimesChart",
    "line",
    {
      labels: lapNumbers,
      datasets: [
        {
          label: "Lap Time",
          data: maskPitLapValues(lapTimes, laps, lapNumbers),
          borderColor: "#667eea",
          backgroundColor: "rgba(102, 126, 234, 0.1)",
          tension: 0.4,
          fill: true,
          spanGaps: false,
        },
      ],
    },
    true,
    {
      fastestLapSeconds,
      fastestLapLap,
      // Use average-based trimming rather than global data trimming
      trimYAxisToData: false,
      ignorePitLaps: true,
      yAxis: Object.assign(
        {
          ticks: {
            maxTicksLimit: 6,
            stepSize: 0.1,
          },
        },
        yMinForAvg !== null && yMaxForAvg !== null
          ? { min: yMinForAvg, max: yMaxForAvg }
          : {},
      ),
    },
  );

  renderPaceDeltaChart();


  // Fuel Chart
  // compute avg-based bounds for fuel (kg)
  let fuelMin = null;
  let fuelMax = null;
  const fuelValues = laps
    .map((l) => l.fuel_kg)
    .filter((v) => typeof v === "number" && !isNaN(v));
  if (fuelValues.length > 0) {
    const sumFuel = fuelValues.reduce((a, b) => a + b, 0);
    const avgFuel = sumFuel / fuelValues.length;
    const varianceFuel =
      fuelValues.reduce((acc, v) => acc + Math.pow(v - avgFuel, 2), 0) /
      fuelValues.length;
    const stdFuel = Math.sqrt(varianceFuel);
    const paddingFuel = Math.max(1, stdFuel * 1.5, 2);
    fuelMin = Math.max(0, avgFuel - paddingFuel);
    fuelMax = avgFuel + paddingFuel;
    fuelMin = roundDownTo(fuelMin, 0.5);
    fuelMax = roundUpTo(fuelMax, 0.5);
  }
  createChart(
    "fuelChart",
    "line",
    {
      labels: lapNumbers,
      datasets: [
        {
          label: "Fuel Level",
          data: laps.map((l) => l.fuel_kg),
          borderColor: "#ff6b6b",
          backgroundColor: "rgba(255, 107, 107, 0.1)",
          tension: 0.4,
          fill: true,
        },
      ],
    },
    false,
    {
      fastestLapSeconds,
      fastestLapLap,
      yAxis: Object.assign(
        {
          ticks: {
            maxTicksLimit: 6,
            stepSize: 0.5,
          },
        },
        fuelMin !== null && fuelMax !== null
          ? { min: fuelMin, max: fuelMax }
          : {},
      ),
    },
  );

  // Fuel Consumption Chart - Calculate fuel consumed per lap
  const fuelConsumption = laps.map((lap, index) =>
    fuelConsumedBetween(index > 0 ? laps[index - 1].fuel_kg : null, lap.fuel_kg),
  );
  createChart(
    "fuelConsumptionChart",
    "line",
    {
      labels: lapNumbers,
      datasets: [
        {
          label: "Fuel Consumed (kg)",
          data: fuelConsumption,
          borderColor: "#ffd93d",
          backgroundColor: "rgba(255, 217, 61, 0.1)",
          tension: 0.4,
          fill: true,
        },
      ],
    },
    false,
    (() => {
      // compute average-based bounds for fuel per lap
      const valid = fuelConsumption.filter(
        (v) => typeof v === "number" && !isNaN(v) && v > 0,
      );
      let minF = null;
      let maxF = null;
      if (valid.length > 0) {
        const sum = valid.reduce((a, b) => a + b, 0);
        const avg = sum / valid.length;
        const variance =
          valid.reduce((acc, v) => acc + Math.pow(v - avg, 2), 0) /
          valid.length;
        const std = Math.sqrt(variance);
        const padding = Math.max(0.2, std * 1.5, 0.5);
        minF = roundDownTo(Math.max(0, avg - padding), 0.25);
        maxF = roundUpTo(avg + padding, 0.25);
      }
      return {
        fastestLapSeconds,
        fastestLapLap,
        averageCentering: true,
        yAxis: Object.assign(
          {
            ticks: {
              maxTicksLimit: 5,
              stepSize: 0.25,
            },
          },
          minF !== null && maxF !== null ? { min: minF, max: maxF } : {},
        ),
      };
    })(),
  );

  // Tire wear by wheel, plus the average across all four wheels.
  const averageWear = laps.map((lap) => {
    const values = [lap.tyre_wear.FL, lap.tyre_wear.FR, lap.tyre_wear.RL, lap.tyre_wear.RR]
      .map(Number)
      .filter(Number.isFinite);
    return values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
  });
  const wearColor = (value, baseColor) =>
    Number(value) >= 80 ? "#ff4545" : Number(value) >= 60 ? "#ff9f43" : baseColor;

  // Tire Wear Charts - Combined
  createChart(
    "tireWearChart",
    "line",
    {
      labels: lapNumbers,
      datasets: [
        {
          label: "FL",
          data: laps.map((l) => l.tyre_wear.FL),
          borderColor: "#51cf66",
          backgroundColor: "rgba(81, 207, 102, 0.1)",
          tension: 0.4,
          fill: false,
          borderWidth: 2,
          segment: { borderColor: (context) => wearColor(context.p1.parsed.y, "#51cf66") },
          pointBackgroundColor: (context) => wearColor(context.parsed.y, "#51cf66"),
        },
        {
          label: "FR",
          data: laps.map((l) => l.tyre_wear.FR),
          borderColor: "#ffd43b",
          backgroundColor: "rgba(255, 212, 59, 0.1)",
          tension: 0.4,
          fill: false,
          borderWidth: 2,
          segment: { borderColor: (context) => wearColor(context.p1.parsed.y, "#ffd43b") },
          pointBackgroundColor: (context) => wearColor(context.parsed.y, "#ffd43b"),
        },
        {
          label: "RL",
          data: laps.map((l) => l.tyre_wear.RL),
          borderColor: "#a78bfa",
          backgroundColor: "rgba(167, 139, 250, 0.1)",
          tension: 0.4,
          fill: false,
          borderWidth: 2,
          segment: { borderColor: (context) => wearColor(context.p1.parsed.y, "#a78bfa") },
          pointBackgroundColor: (context) => wearColor(context.parsed.y, "#a78bfa"),
        },
        {
          label: "RR",
          data: laps.map((l) => l.tyre_wear.RR),
          borderColor: "#ff922b",
          backgroundColor: "rgba(255, 146, 43, 0.1)",
          tension: 0.4,
          fill: false,
          borderWidth: 2,
          segment: { borderColor: (context) => wearColor(context.p1.parsed.y, "#ff922b") },
          pointBackgroundColor: (context) => wearColor(context.parsed.y, "#ff922b"),
        },
        {
          label: "Average",
          data: averageWear,
          borderColor: "#f4f4f5",
          backgroundColor: "rgba(244, 244, 245, 0.1)",
          tension: 0.4,
          fill: false,
          borderWidth: 2,
          borderDash: [6, 4],
          segment: { borderColor: (context) => wearColor(context.p1.parsed.y, "#f4f4f5") },
          pointBackgroundColor: (context) => wearColor(context.parsed.y, "#f4f4f5"),
        },
      ],
    },
    false,
    {
      fastestLapSeconds,
      fastestLapLap,
      xAxisTitle: "Lap",
      yAxis: {
        min: 0,
        ticks: { stepSize: 20 },
        title: { display: true, text: "Wear %" },
      },
    },
  );

  // Sector Times Chart - compute avg across sectors and set rounded bounds
  const s1 = laps.map((l) => timeStringToSeconds(l.s1));
  const s2 = laps.map((l) => timeStringToSeconds(l.s2));
  const s3 = laps.map((l) => timeStringToSeconds(l.s3));
  const sectorValues = []
    .concat(s1, s2, s3)
    .filter((v) => typeof v === "number" && v > 0);
  let sectorMin = null;
  let sectorMax = null;
  if (sectorValues.length > 0) {
    const sumS = sectorValues.reduce((a, b) => a + b, 0);
    const avgS = sumS / sectorValues.length;
    const varianceS =
      sectorValues.reduce((acc, v) => acc + Math.pow(v - avgS, 2), 0) /
      sectorValues.length;
    const stdS = Math.sqrt(varianceS);
    const paddingS = Math.max(0.5, stdS * 1.5, 1);
    sectorMin = Math.max(0, avgS - paddingS);
    sectorMax = avgS + paddingS;
    sectorMin = roundDownTo(sectorMin, 0.25);
    sectorMax = roundUpTo(sectorMax, 0.25);
  }

  createChart(
    "sectorChart",
    "line",
    {
      labels: lapNumbers,
      datasets: [
        {
          label: "S1",
          data: maskPitLapValues(
            laps.map((l) => timeStringToSeconds(l.s1)),
            laps,
            lapNumbers,
          ),
          borderColor: "rgba(102, 126, 234, 0.8)",
          backgroundColor: "rgba(102, 126, 234, 0.1)",
          tension: 0.4,
          fill: false,
          spanGaps: false,
          borderWidth: 2,
        },
        {
          label: "S2",
          data: maskPitLapValues(
            laps.map((l) => timeStringToSeconds(l.s2)),
            laps,
            lapNumbers,
          ),
          borderColor: "rgba(255, 107, 107, 0.8)",
          backgroundColor: "rgba(255, 107, 107, 0.1)",
          tension: 0.4,
          fill: false,
          spanGaps: false,
          borderWidth: 2,
        },
        {
          label: "S3",
          data: maskPitLapValues(
            laps.map((l) => timeStringToSeconds(l.s3)),
            laps,
            lapNumbers,
          ),
          borderColor: "rgba(81, 207, 102, 0.8)",
          backgroundColor: "rgba(81, 207, 102, 0.1)",
          tension: 0.4,
          fill: false,
          spanGaps: false,
          borderWidth: 2,
        },
      ],
    },
    true,
    {
      fastestLapSeconds,
      fastestLapLap,
      // center around average sector times
      trimYAxisToData: false,
      ignorePitLaps: true,
      averageCentering: true,
      yAxis: Object.assign(
        {
          ticks: {
            maxTicksLimit: 4,
            stepSize: 0.25,
          },
        },
        sectorMin !== null && sectorMax !== null
          ? { min: sectorMin, max: sectorMax }
          : {},
      ),
    },
  );

  // ERS Chart
  createChart(
    "ersChart",
    "bar",
    {
      labels: lapNumbers,
      datasets: [
        {
          label: "Deployed",
          data: laps.map((l) => l.ers_deployed_j / 1000000),
          borderColor: "#667eea",
          backgroundColor: "rgba(102, 126, 234, 0.75)",
          borderWidth: 1,
        },
        {
          label: "Remaining",
          data: laps.map((l) => l.ers_remaining_j / 1000000),
          borderColor: "#ff6b6b",
          backgroundColor: "rgba(255, 107, 107, 0.75)",
          borderWidth: 1,
        },
      ],
    },
    false,
    {
      fastestLapSeconds,
      fastestLapLap,
    },
  );
}

function isMobileDevice() {
  return window.innerWidth <= 768;
}

function maskPitLapValues(values, lapHistory, labels = []) {
  return values;
}

function computeScaleBounds(
  config,
  formatAsTime = false,
  trimToData = false,
  ignorePitLaps = false,
  lapHistory = [],
) {
  const values = [];
  const lapHistoryArray = Array.isArray(lapHistory) ? lapHistory : [];

  if (config && Array.isArray(config.datasets)) {
    config.datasets.forEach((dataset) => {
      if (Array.isArray(dataset.data)) {
        dataset.data.forEach((value, index) => {
          if (ignorePitLaps && lapHistoryArray.length > 0) {
            let lapEntry = null;
            if (
              Array.isArray(config.labels) &&
              config.labels.length > index &&
              Number(config.labels[index]) ===
                Number(lapHistoryArray[index]?.lap)
            ) {
              lapEntry = lapHistoryArray[index];
            } else if (Array.isArray(config.labels)) {
              const label = config.labels[index];
              const lapNumber = Number(label);
              lapEntry = lapHistoryArray.find(
                (lap) => Number(lap.lap) === lapNumber,
              );
            } else {
              lapEntry = lapHistoryArray[index];
            }

            if (
              lapEntry &&
              (Number(lapEntry.pit_status) === 1 ||
                Number(lapEntry.sc_status) === 3)
            ) {
              return;
            }
          }

          if (
            typeof value === "number" &&
            !isNaN(value) &&
            (!formatAsTime || value > 0)
          ) {
            values.push(value);
          }
        });
      }
    });
  }

  if (values.length === 0) {
    return {};
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min;
  const padding = range > 0 ? range * 0.08 : Math.max(1, Math.abs(min) * 0.05);
  const suggestedMin = trimToData ? min - padding : Math.max(0, min - padding);
  const suggestedMax = max + padding;

  return {
    suggestedMin,
    suggestedMax,
  };
}

// Rounding helpers for nicer axis bounds
function roundDownTo(value, step) {
  if (typeof value !== "number" || typeof step !== "number" || step <= 0)
    return value;
  return Math.floor(value / step) * step;
}

function roundUpTo(value, step) {
  if (typeof value !== "number" || typeof step !== "number" || step <= 0)
    return value;
  return Math.ceil(value / step) * step;
}

function createChart(
  canvasId,
  type,
  config,
  formatAsTime = false,
  extraOptions = {},
) {
  const ctx = document.getElementById(canvasId).getContext("2d");
  const isMobile = isMobileDevice();
  const bounds = computeScaleBounds(
    config,
    formatAsTime,
    extraOptions.trimYAxisToData,
    extraOptions.ignorePitLaps,
    currentData?.lap_history || [],
  );
  const yAxisOverride = extraOptions.yAxis || {};
  const shouldTrimYAxis = Boolean(extraOptions.trimYAxisToData);

  const yAxis = {
    beginAtZero: !formatAsTime,
    suggestedMin: bounds.suggestedMin,
    suggestedMax: bounds.suggestedMax,
    ...(shouldTrimYAxis
      ? {
          min: bounds.suggestedMin,
          max: bounds.suggestedMax,
        }
      : {}),
    ticks: formatAsTime
      ? {
          callback: function (value) {
            return secondsToTimeString(value);
          },
          font: {
            size: isMobile ? 9 : 11,
          },
          maxTicksLimit: isMobile ? 5 : 8,
          ...(yAxisOverride.ticks && typeof yAxisOverride.ticks === "object"
            ? yAxisOverride.ticks
            : {}),
        }
      : {
          font: {
            size: isMobile ? 9 : 11,
          },
          maxTicksLimit: isMobile ? 5 : 8,
          ...(yAxisOverride.ticks && typeof yAxisOverride.ticks === "object"
            ? yAxisOverride.ticks
            : {}),
        },
    grid: {
      color: "rgba(255, 255, 255, 0.065)",
      ...(yAxisOverride.grid && typeof yAxisOverride.grid === "object"
        ? yAxisOverride.grid
        : {}),
    },
    ...Object.fromEntries(
      Object.entries(yAxisOverride).filter(
        ([key]) => key !== "ticks" && key !== "grid",
      ),
    ),
  };

  const updateVisibleBounds = (chart) => {
    if (!extraOptions.trimYAxisToData && !extraOptions.averageCentering) return;
    const visibleDatasets = chart.data.datasets.filter((dataset, idx) => {
      const meta = chart.getDatasetMeta(idx);
      return !meta.hidden;
    });
    // If averageCentering is requested, compute mean/stddev across visible values
    if (extraOptions.averageCentering) {
      const labels = chart.data.labels || [];
      const lapHistory = currentData?.lap_history || [];
      const vals = [];
      visibleDatasets.forEach((ds) => {
        if (!Array.isArray(ds.data)) return;
        ds.data.forEach((value, idx) => {
          if (value === null || value === undefined) return;
          const num = Number(value);
          if (isNaN(num)) return;
          if (formatAsTime && num <= 0) return;

          if (extraOptions.ignorePitLaps && lapHistory.length > 0) {
            let lapEntry = null;
            if (
              Array.isArray(labels) &&
              labels.length > idx &&
              Number(labels[idx]) === Number(lapHistory[idx]?.lap)
            ) {
              lapEntry = lapHistory[idx];
            } else if (Array.isArray(labels)) {
              const label = labels[idx];
              const lapNumber = Number(label);
              lapEntry = lapHistory.find(
                (lap) => Number(lap.lap) === lapNumber,
              );
            } else {
              lapEntry = lapHistory[idx];
            }
            if (lapEntry && Number(lapEntry.pit_status) === 1) return;
          }

          vals.push(num);
        });
      });

      if (vals.length > 0) {
        const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
        const variance =
          vals.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / vals.length;
        const stddev = Math.sqrt(variance);
        const padding = formatAsTime
          ? Math.max(0.5, stddev * 1.5, 1)
          : Math.max(0.5, stddev * 1.5, 1);

        const step = formatAsTime
          ? 0.25
          : extraOptions.yAxis &&
              extraOptions.yAxis.ticks &&
              extraOptions.yAxis.ticks.stepSize
            ? extraOptions.yAxis.ticks.stepSize
            : 0.5;
        const vmin = roundDownTo(Math.max(0, mean - padding), step);
        const vmax = roundUpTo(mean + padding, step);
        chart.options.scales.y.suggestedMin = vmin;
        chart.options.scales.y.suggestedMax = vmax;
        chart.options.scales.y.min = vmin;
        chart.options.scales.y.max = vmax;
      }
      return;
    }

    const visibleBounds = computeScaleBounds(
      {
        labels: chart.data.labels,
        datasets: visibleDatasets,
      },
      formatAsTime,
      true,
      extraOptions.ignorePitLaps,
      currentData?.lap_history || [],
    );
    if (
      typeof visibleBounds.suggestedMin === "number" &&
      typeof visibleBounds.suggestedMax === "number"
    ) {
      chart.options.scales.y.suggestedMin = visibleBounds.suggestedMin;
      chart.options.scales.y.suggestedMax = visibleBounds.suggestedMax;
      chart.options.scales.y.min = visibleBounds.suggestedMin;
      chart.options.scales.y.max = visibleBounds.suggestedMax;
    }
  };

  // Destroy existing chart if it exists
  if (charts[canvasId]) {
    charts[canvasId].destroy();
  }

  // Custom plugin to draw backgrounds for SC/Red Flag and lines for Pits
  const statusPlugin = {
    id: "statusPlugin",
    beforeDraw: (chart) => {
      const {
        ctx,
        chartArea,
        scales: { x },
      } = chart;
      if (!currentData || !currentData.lap_history) return;

      const laps = currentData.lap_history;
      const barWidth = x.width / laps.length;

      // Chart.js category scales treat the first arg to getPixelForValue() as
      // an index, so passing the actual lap number draws everything offset by
      // (labels[0]) ticks. Convert lap → label index instead.
      const chartLabels = (chart.data && chart.data.labels) || [];
      const pixelForLap = (lapNum) => {
        const idx = chartLabels.findIndex((v) => Number(v) === Number(lapNum));
        return x.getPixelForValue(idx >= 0 ? idx : lapNum);
      };

      ctx.save();
      // 1. Background overlays for SC / VSC / Red Flag — grouped per period
      // with half-lap precision at the start/end boundaries.
      const COLORS = {
        1: "rgba(173, 216, 230, 0.22)", // SC – light blue
        2: "rgba(255, 215, 0, 0.18)",   // VSC – amber
        3: "rgba(255, 60, 60, 0.22)",   // Red Flag – red
      };
      const BORDERS = {
        1: "rgba(120, 180, 230, 0.55)",
        2: "rgba(255, 200, 0, 0.55)",
        3: "rgba(255, 80, 80, 0.7)",
      };
      const periods = computeSafetyCarPeriods(laps);
      periods.forEach((p) => {
        const xFirst = pixelForLap(p.firstLap);
        const xLast = pixelForLap(p.lastLap);
        const xLeft = xFirst + p.startOffset * barWidth;
        const xRight = xLast + p.endOffset * barWidth;
        const w = Math.max(2, xRight - xLeft);
        ctx.fillStyle = COLORS[p.status];
        ctx.fillRect(xLeft, chartArea.top, w, chartArea.bottom - chartArea.top);
        // soft borders so the boundary feels intentional, not noisy
        ctx.strokeStyle = BORDERS[p.status];
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(xLeft + 0.5, chartArea.top);
        ctx.lineTo(xLeft + 0.5, chartArea.bottom);
        ctx.moveTo(xLeft + w - 0.5, chartArea.top);
        ctx.lineTo(xLeft + w - 0.5, chartArea.bottom);
        ctx.stroke();
        ctx.setLineDash([]);
        // single centered label with lap range
        ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
        ctx.font = `${isMobile ? 9 : 10}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        const rangeTxt =
          p.firstLap === p.lastLap
            ? `${p.label} L${p.firstLap}`
            : `${p.label} L${p.firstLap}–${p.lastLap}`;
        if (!isMobile) ctx.fillText(rangeTxt, (xLeft + xRight) / 2, chartArea.top + 4);
      });

      // 2. Vertical lines for pit stops (kept per-lap)
      laps.forEach((lap) => {
        const xPos = pixelForLap(lap.lap);
        if (Number(lap.pit_status) === 1) {
          ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.moveTo(xPos, chartArea.top);
          ctx.lineTo(xPos, chartArea.bottom);
          ctx.stroke();
          ctx.setLineDash([]); // Reset for other drawings
        }
      });

      // 3. Fault overlays (ERS / DRS / engine / gearbox / aero)
      const FAULT_STYLES = {
        ers:     { color: "#ffb020", label: "ERS" },
        drs:     { color: "#5ad1ff", label: "DRS" },
        engine:  { color: "#ff5252", label: "ENG" },
        gearbox: { color: "#c084fc", label: "GBX" },
        aero:    { color: "#9aff9a", label: "AERO" },
      };
      let prevDmg = null;
      laps.forEach((lap) => {
        if (!lap || !lap.damage) return;
        const d = lap.damage;
        const faults = [];
        if (d.ers_fault) faults.push("ers");
        if (d.drs_fault) faults.push("drs");
        if (prevDmg) {
          if ((d.engine || 0) - (prevDmg.engine || 0) >= 5) faults.push("engine");
          if ((d.gearbox || 0) - (prevDmg.gearbox || 0) >= 5) faults.push("gearbox");
          const aeroNow  = (d.fl_wing||0)+(d.fr_wing||0)+(d.rear_wing||0)+(d.floor||0)+(d.diffuser||0)+(d.sidepod||0);
          const aeroPrev = (prevDmg.fl_wing||0)+(prevDmg.fr_wing||0)+(prevDmg.rear_wing||0)+(prevDmg.floor||0)+(prevDmg.diffuser||0)+(prevDmg.sidepod||0);
          if (aeroNow - aeroPrev >= 10) faults.push("aero");
        }
        prevDmg = d;
        if (!faults.length) return;
        const xPos = pixelForLap(lap.lap);
        faults.forEach((f, i) => {
          const style = FAULT_STYLES[f];
          ctx.strokeStyle = style.color;
          ctx.lineWidth = 2;
          ctx.setLineDash([2, 4]);
          ctx.beginPath();
          ctx.moveTo(xPos + i * 2, chartArea.top);
          ctx.lineTo(xPos + i * 2, chartArea.bottom);
          ctx.stroke();
          ctx.setLineDash([]);
          if (!isMobile) {
            ctx.fillStyle = style.color;
            ctx.font = "bold 9px sans-serif";
            ctx.textAlign = "center";
            ctx.fillText(style.label, xPos, chartArea.top + 14 + i * 11);
          }
        });
      });
      ctx.restore();
    },
  };

  charts[canvasId] = new Chart(ctx, {
    type: type,
    data: config,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
        axis: "x",
      },
      layout: {
        padding: isMobile
          ? {
              top: 5,
              bottom: 5,
              left: 0,
              right: 0,
            }
          : {
              top: 10,
              bottom: 10,
              left: 0,
              right: 0,
            },
      },
      plugins: {
        legend: {
          position: isMobile ? "bottom" : "top",
          font: {
            size: isMobile ? 10 : 12,
          },
          labels: {
            boxWidth: isMobile ? 12 : 15,
            padding: isMobile ? 8 : 15,
          },
          onClick: (e, legendItem, legend) => {
            const index = legendItem.datasetIndex;
            const chart = legend.chart;
            const meta = chart.getDatasetMeta(index);
            meta.hidden = !meta.hidden;
            updateVisibleBounds(chart);
            chart.update();
          },
        },
        tooltip: formatAsTime
          ? {
              mode: "index",
              intersect: false,
              callbacks: {
                label: function (context) {
                  const value = context.parsed.y;
                  return (
                    context.dataset.label + ": " + secondsToTimeString(value)
                  );
                },
              },
              titleFont: {
                size: isMobile ? 10 : 12,
              },
              bodyFont: {
                size: isMobile ? 9 : 11,
              },
            }
          : {
              mode: "index",
              intersect: false,
              titleFont: {
                size: isMobile ? 10 : 12,
              },
              bodyFont: {
                size: isMobile ? 9 : 11,
              },
            },
      },
      scales: {
        x: {
          title: extraOptions.xAxisTitle
            ? { display: true, text: extraOptions.xAxisTitle }
            : undefined,
          ticks: {
            font: {
              size: isMobile ? 9 : 11,
            },
            maxRotation: isMobile ? 45 : 0,
            autoSkip: true,
            maxTicksLimit: isMobile ? 8 : 12,
          },
          grid: {
            display: !isMobile,
          },
        },
        y: yAxis,
      },
    },
    plugins: [statusPlugin].concat(
      extraOptions.fastestLapLap && extraOptions.fastestLapSeconds
        ? [
            {
              id: "fastestLapLine",
              afterDatasetsDraw: (chart) => {
                const fastestLapLap = extraOptions.fastestLapLap;
                const fastestLapSeconds = extraOptions.fastestLapSeconds;
                if (
                  typeof fastestLapLap !== "number" ||
                  isNaN(fastestLapLap) ||
                  typeof fastestLapSeconds !== "number" ||
                  isNaN(fastestLapSeconds)
                )
                  return;

                const {
                  ctx,
                  chartArea,
                  scales: { x },
                } = chart;

                const chartLabels = (chart.data && chart.data.labels) || [];
                const flIdx = chartLabels.findIndex(
                  (v) => Number(v) === Number(fastestLapLap),
                );
                const xPos = x.getPixelForValue(flIdx >= 0 ? flIdx : fastestLapLap);
                ctx.save();
                ctx.strokeStyle = "rgba(170, 88, 255, 0.95)";
                ctx.fillStyle = "rgba(170, 88, 255, 0.95)";
                ctx.lineWidth = 2;
                ctx.setLineDash([6, 4]);
                ctx.beginPath();
                ctx.moveTo(xPos, chartArea.top);
                ctx.lineTo(xPos, chartArea.bottom);
                ctx.stroke();
                ctx.setLineDash([]);

                const label = `Fastest lap ${fastestLapLap}: ${secondsToTimeString(fastestLapSeconds)}`;
                ctx.font = `${isMobile ? 10 : 12}px sans-serif`;
                ctx.textBaseline = "top";
                ctx.textAlign = "center";
                const yText = chartArea.top + (isMobile ? 8 : 10);
                ctx.fillText(label, xPos, yText);
                ctx.restore();
              },
            },
          ]
        : [],
    ),
  });
}

function renderTable() {
  renderDriverComparisonControls();
  const tbody = document.getElementById("lapTableBody");
  const table = tbody.closest("table");
  tbody.innerHTML = "";

  const selectedDrivers = getSelectedComparisonDrivers();
  const showDriverColumns = selectedDrivers.length > 0;
  if (table) {
    table.classList.add("table-sm");
    table.classList.toggle("has-driver-comparisons", showDriverColumns);
    table.style.fontSize = showDriverColumns ? "0.9rem" : "0.85rem";
  }
  table
    ?.querySelectorAll(".comparison-column")
    .forEach((column) => (column.hidden = !showDriverColumns));

  const histories = [
    {
      name: currentData.driver_name || "Player",
      starting_fuel: currentData.starting_fuel,
      lap_history: currentData.lap_history || [],
      isPlayer: true,
    },
    ...selectedDrivers,
  ];
  const playerLapTimes = new Map(
    (currentData.lap_history || []).map((lap) => [
      Number(lap.lap),
      timeStringToSeconds(lap.lap_time),
    ]),
  );
  const rows = [];
  histories.forEach((driver, driverOrder) => {
    const history = driver.lap_history || [];
    const validTimes = history
      .filter((lap) => Number(lap.sc_status) !== 3)
      .map((lap) => timeStringToSeconds(lap.lap_time))
      .filter((value) => Number.isFinite(value) && value > 0);
    const fastestLapSeconds = validTimes.length ? Math.min(...validTimes) : null;
    const fastestLap = history.find(
      (lap) =>
        Number(lap.sc_status) !== 3 &&
        timeStringToSeconds(lap.lap_time) === fastestLapSeconds,
    )?.lap;
    let lastCompound = null;

    history.forEach((lap, index) => {
      const fuel = normalizeFuelKg(lap.fuel_kg);
      const previousFuel =
        index > 0 ? normalizeFuelKg(history[index - 1].fuel_kg) : null;
      const currentCompound = String(lap.current_tyre_compound || "").toUpperCase();
      const stintBoundary =
        index > 0 &&
        (currentCompound !== lastCompound ||
          Number(history[index - 1].pit_status) === 1);
      const opponentLapTime = timeStringToSeconds(lap.lap_time);
      const playerLapTime = playerLapTimes.get(Number(lap.lap));
      const delta =
        !driver.isPlayer &&
        Number.isFinite(opponentLapTime) &&
        opponentLapTime > 0 &&
        Number.isFinite(playerLapTime) &&
        playerLapTime > 0
          ? opponentLapTime - playerLapTime
          : null;

      rows.push({
        lap,
        driver,
        driverOrder,
        index,
        fuelConsumed: fuelConsumedBetween(previousFuel, fuel),
        isFastest: lap.lap === fastestLap,
        stintBoundary,
        delta,
      });
      lastCompound = currentCompound;
    });
  });
  rows.sort(
    (a, b) =>
      Number(a.lap.lap) - Number(b.lap.lap) ||
      a.driverOrder - b.driverOrder,
  );

  rows.forEach(({ lap, driver, driverOrder, fuelConsumed, isFastest, stintBoundary, delta }) => {
    const pitStatus = Number(lap.pit_status || 0);
    const scStatus = Number(lap.sc_status || 0);
    let statusLabel = "";
    if (scStatus === 3 && pitStatus === 1) statusLabel = "Red Flag Pit";
    else if (scStatus === 3) statusLabel = "Red Flag";
    else if (pitStatus === 1) statusLabel = "Pitting";
    else if (pitStatus === 2) statusLabel = "In Pits";
    else if (scStatus === 1) statusLabel = "Safety Car";
    else if (scStatus === 2) statusLabel = "VSC";

    const getWearClass = (val) =>
      val >= 80 ? "wear-critical" : val >= 60 ? "wear-warning" : "";

    const row = document.createElement("tr");
    const driverColor = driver.isPlayer
      ? "#e10600"
      : getComparisonDriverColor(driver);
    if (showDriverColumns) {
      row.classList.add(
        driver.isPlayer ? "comparison-row-player" : "comparison-row-opponent",
      );
      row.style.setProperty("--driver-comparison-color", driverColor);
    }
    if (isFastest) row.classList.add("fastest-lap-row");
    if (stintBoundary) row.classList.add("stint-boundary");

    const compound = lap.current_tyre_compound || "Unknown";
    const rtCompKey = String(compound).toUpperCase();
    const rtDotColor = COMPOUND_COLORS[rtCompKey] || "#888";
    const rtRgba = (hex, a) => {
      const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
      return `rgba(${r},${g},${b},${a})`;
    };
    const rtCompoundBadge = `<span class="compound-badge" style="background:${rtRgba(rtDotColor, 0.12)};border-color:${rtRgba(rtDotColor, 0.45)};color:${rtDotColor}"><span class="compound-dot" style="background-color:${rtDotColor}"></span>${escapeHtml(compound)}</span>`;
    const driverCells = showDriverColumns
      ? `<td class="text-center comparison-column"><span class="comparison-driver-badge ${driver.isPlayer ? "is-player" : ""}" style="--driver-comparison-color:${driverColor}">${escapeHtml(driver.name)}</span></td><td class="text-center comparison-column ${delta === null ? "" : delta > 0 ? "comparison-delta-slower" : delta < 0 ? "comparison-delta-faster" : "comparison-delta-even"}">${delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(3)}s`}</td>`
      : "";

    row.innerHTML = `
            ${driverCells}
            <td class="text-center" style="padding: 8px 4px;">${lap.lap}</td>
            <td class="text-center" style="padding: 8px 4px;">${statusLabel}</td>
            <td class="text-center" style="padding: 8px 4px;">${lap.lap_time}</td>
            <td class="text-center group-start" style="padding: 8px 4px;">${lap.s1}</td>
            <td class="text-center" style="padding: 8px 4px;">${lap.s2}</td>
            <td class="text-center group-end" style="padding: 8px 4px;">${lap.s3}</td>
            <td class="text-center" style="padding: 8px 4px;">${rtCompoundBadge}</td>
            <td class="text-center" style="padding: 8px 4px;">${lap.fuel_kg == null ? "—" : lap.fuel_kg.toFixed(2)}</td>
            <td class="text-center" style="padding: 8px 4px;">${fuelConsumed == null ? "—" : fuelConsumed.toFixed(3)}</td>
            <td class="text-center group-start ${getWearClass(Number(lap.tyre_wear?.FL || 0))}" style="padding: 8px 4px;">${Number(lap.tyre_wear?.FL || 0).toFixed(2)}</td>
            <td class="text-center ${getWearClass(Number(lap.tyre_wear?.FR || 0))}" style="padding: 8px 4px;">${Number(lap.tyre_wear?.FR || 0).toFixed(2)}</td>
            <td class="text-center ${getWearClass(Number(lap.tyre_wear?.RL || 0))}" style="padding: 8px 4px;">${Number(lap.tyre_wear?.RL || 0).toFixed(2)}</td>
            <td class="text-center group-end ${getWearClass(Number(lap.tyre_wear?.RR || 0))}" style="padding: 8px 4px;">${Number(lap.tyre_wear?.RR || 0).toFixed(2)}</td>
            <td class="text-center" style="padding: 8px 4px;">${(Number(lap.ers_deployed_j || 0) / 1000000).toFixed(2)}</td>
            <td class="text-center" style="padding: 8px 4px;">${(Number(lap.ers_remaining_j || 0) / 1000000).toFixed(2)}</td>
        `;
    tbody.appendChild(row);
  });
}

function getFlagHtml(session, roundNum) {
  const trackKey = normalizeTrackName(session.track_name || "");
  const flag = trackToFlag[trackKey] || `RD${roundNum}`;
  if (trackToFlag[trackKey]) {
    return `<span class="flag-icon" title="${session.track_name}">${flag}</span>`;
  }
  return flag;
}

function renderStandingsTable() {
  renderSeasonStatsTable();
  const container = document.getElementById("standings-container");
  if (!container || allSessions.length === 0) return;

  const driversMap = {};
  allSessions
    .filter((s) => s.season === currentSeason)
    .forEach((session) => {
      const player = standingsDriverName(session.driver_name);
      if (player && !driversMap[player]) {
        driversMap[player] = { points: 0, positions: {} };
      }
      if (session.results) {
        session.results.forEach((res) => {
          const name = standingsDriverName(res.name);
          if (!driversMap[name]) {
            driversMap[name] = { points: 0, positions: {} };
          }
        });
      }
    });

  const scoringSessions = allSessions
    .filter(
      (s) =>
        s.season === currentSeason &&
        ((s.category || "").toLowerCase() === "race" ||
          (s.category || "").toLowerCase() === "sprint"),
    )
    .sort(sortSessionsByCalendar);

  // Build per-session DNF sets from race_story.classification
  const sessionDnfSets = {};
  scoringSessions.forEach((s) => {
    const key = s.id || s.created_at;
    const set = new Set();
    (s.race_story?.classification || []).forEach((e) => {
      const isDNF = e.is_dnf || (e.status && !/FINISHED/i.test(e.status));
      if (isDNF && e.name) set.add(standingsDriverName(e.name));
    });
    sessionDnfSets[key] = set;
  });

  scoringSessions.forEach((session) => {
    if (!session.results) return;
    const sKey = session.id || session.created_at;
    const dnfSet = sessionDnfSets[sKey] || new Set();
    session.results.forEach((res) => {
      const driverName = standingsDriverName(res.name);
      const isDNF = dnfSet.has(String(driverName || "").toUpperCase());
      driversMap[driverName].positions[sKey] = isDNF ? "DNF" : res.position;

      let pts = 0;
      const cat = (session.category || "").toLowerCase();
      const pos = parseInt(res.position);
      if (isDNF) pts = 0;
      else if (cat === "race")
        pts = [0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1][pos] || 0;
      else if (cat === "sprint") pts = [0, 8, 7, 6, 5, 4, 3, 2, 1][pos] || 0;
      driversMap[driverName].points += pts;
    });
  });

  const driverNames = Object.keys(driversMap).sort(
    (a, b) => driversMap[b].points - driversMap[a].points,
  );

  const teamsAssigned = getDriverTeams(); // This is used for constructor standings

  let html = `<p class="standings-scroll-hint">Swipe across to view results by round.</p><div class="table-responsive standings-wrap"><table class="standings-table standings-v2"><thead><tr><th class="col-rank">#</th><th class="col-driver">Driver</th>`;

  scoringSessions.forEach((s, i) => {
    const flag = getFlagHtml(s, i + 1);
    const typeLabel = (s.category || "").toLowerCase() === "sprint" ? "S" : "R";
    const code = (s.track_code || s.track_name || "").toString().slice(0, 3).toUpperCase();
    html += `<th title="${s.track_name} - ${s.category}" class="col-race"><div class="race-head"><span class="race-flag">${flag}</span><span class="race-code">${code}</span><span class="race-type race-type-${typeLabel.toLowerCase()}">${typeLabel}</span></div></th>`;
  });

  html += `<th class="col-pts">Pts</th><th class="col-gap">Gap to Next</th><th class="col-gap">Gap to Leader</th></tr></thead><tbody>`;

  driverNames.forEach((name, idx) => {
    const d = driversMap[name];
    const team = teamForDriver(teamsAssigned, name) || "Unassigned";
    const teamColor = teamColorFor(team);
    const leaderClass = idx === 0 ? " is-leader" : "";
    html += `<tr class="standings-row${leaderClass}"><td class="col-rank rank-cell"><span class="rank-num">${idx + 1}</span></td><td class="col-driver driver-cell" style="--team-color:${teamColor};"><span class="driver-name">${name.toUpperCase()}</span><span class="driver-team">${team}</span></td>`;

    // Ensure the driver exists in the row even if they missed a race
    scoringSessions.forEach((s) => {
      const pos = d.positions[s.id || s.created_at];
      const posNum = parseInt(pos);
      let pillClass = "";
      let label = pos;
      if (pos === "DNF") {
        pillClass = " is-dnf";
        label = "DNF";
      } else if (posNum >= 1 && posNum <= 3) {
        pillClass = ` pos-${posNum}`;
      } else if (!pos) {
        pillClass = " is-dnf";
        label = "DNF";
      }
      html += `<td class="pos-cell"><span class="pos-pill${pillClass}" title="${label === "DNF" ? "Did Not Finish / no data" : ""}">${label}</span></td>`;
    });

    // Calculate gap to the driver ahead
    const gap =
      idx === 0
        ? "—"
        : `−${Math.abs(driversMap[driverNames[idx - 1]].points - d.points)}`;
    const leaderGap =
      idx === 0
        ? "—"
        : `−${Math.abs(driversMap[driverNames[0]].points - d.points)}`;

    html += `<td class="col-pts pts-cell">${d.points}</td>`;
    html += `<td class="col-gap gap-cell">${gap}</td><td class="col-gap gap-cell">${leaderGap}</td></tr>`;
  });


  html += `</tbody></table></div>`;
  // Build constructor standings based on assigned teams
  try {
    const teamAgg = {};
    driverNames.forEach((name) => {
      const team = teamForDriver(teamsAssigned, name) || "Unassigned";
      if (!teamAgg[team]) teamAgg[team] = { points: 0, drivers: [] };
      teamAgg[team].points += driversMap[name].points || 0;
      teamAgg[team].drivers.push(name);
    });

    const teamNames = Object.keys(teamAgg).sort(
      (a, b) => teamAgg[b].points - teamAgg[a].points,
    ); // Sort teams by points

    let constructorsHtml = `<div class="mt-5"><h3 class="mb-3" style="font-size: 1.1rem; color: #ddd; text-transform: uppercase; letter-spacing: 1px;">Constructor Standings</h3><div class="table-responsive constructor-table-container"><table class="table table-sm table-dark table-striped standings-table" style="font-size:0.75rem;"><thead><tr><th style="padding:12px 8px; width: 40px;" class="text-center">#</th><th style="padding:12px 8px; width: 160px;" class="text-start">Team</th><th style="padding:12px 8px;" class="text-start">Drivers</th><th style="padding:12px 8px; width: 70px;" class="text-end">Pts</th><th style="padding:12px 8px; width: 80px;" class="text-end">Gap to Next</th><th style="padding:12px 8px; width: 90px;" class="text-end">Gap to Leader</th></tr></thead><tbody>`;

    teamNames.forEach((t, idx) => {
      const info = teamAgg[t];
      const teamColor = teamColorFor(t);
      const gap =
        idx === 0
          ? "-"
          : `-${Math.abs(teamAgg[teamNames[idx - 1]].points - info.points)}`;
      const leaderGap =
        idx === 0 ? "-" : `-${Math.abs(teamAgg[teamNames[0]].points - info.points)}`;
      constructorsHtml += `<tr class="standings-row"><td class="text-center" style="padding:10px 4px;">${idx + 1}</td><td class="text-start team-accent-cell" style="padding:10px 4px; white-space:nowrap; border-left: 4px solid ${teamColor} !important;"><strong>${t}</strong></td><td class="text-start" style="padding:10px 4px;">${info.drivers.map((d) => d.toUpperCase()).join(", ")}</td><td class="text-end" style="padding:10px 4px;"><strong>${info.points}</strong></td><td class="text-end" style="padding:10px 4px; color:#aaa;">${gap}</td><td class="text-end" style="padding:10px 4px; color:#aaa;">${leaderGap}</td></tr>`;
    });

    constructorsHtml += `</tbody></table></div>`;
    html += constructorsHtml;
  } catch (err) {
    console.warn("Failed to build constructor standings:", err);
  }

  container.innerHTML = html;
  enableTableRowReorder("#standings-container .standings-table");
  // Keep correction controls until native teammate inference is verified too.
  try {
    renderRecordsTable();
  } catch (err) {
    console.error("Failed to render records", err);
  }
  try {
    renderSeasonProgress();
  } catch (err) {
    console.error("Failed to render season progress", err);
  }
}

// ------- All-time Records / Stats -------
function getTeamsForSeason(season) {
  try {
    const raw = sanitizeDeep(JSON.parse(localStorage.getItem("driverTeamsBySeason") || "{}"));
    return raw[String(season)] || {};
  } catch (_) {
    return {};
  }
}

function sessionFingerprint(s) {
  const sig = (s.results || [])
    .map((r) => `${(r.name || "").toUpperCase()}:${r.position}`)
    .sort()
    .join("|");
  return `${s.season}|${(s.track || "").toLowerCase()}|${(s.category || "").toLowerCase()}|${sig}`;
}

function computeSeasonStandings(season) {
  const drivers = {};
  const ensureDriver = (name) => {
    name = standingsDriverName(name, season);
    if (!drivers[name]) {
      drivers[name] = {
        points: 0, wins: 0, race_wins: 0, sprint_wins: 0, podiums: 0,
        races: 0, fastest_laps: 0, dnfs: 0, gp_poles: 0, sprint_poles: 0,
      };
    }
    return drivers[name];
  };
  const sessions = allSessions
    .filter(
      (s) =>
        s.season === season &&
        ((s.category || "").toLowerCase() === "race" ||
          (s.category || "").toLowerCase() === "sprint"),
    );
  // Drop exact duplicate sessions (same event re-uploaded with identical results)
  const seenSessions = new Set();
  const uniqueSessions = sessions.filter((s) => {
    if (!s.results || s.results.length === 0) return true;
    const fp = sessionFingerprint(s);
    if (seenSessions.has(fp)) return false;
    seenSessions.add(fp);
    return true;
  });
  sessions.length = 0;
  sessions.push(...uniqueSessions);
  sessions.forEach((session) => {
    const seen = new Set();
    const rsClass = session.race_story?.classification || [];
    const dnfNames = new Set(
      rsClass
        .filter((e) => e.is_dnf || (e.status && !/FINISHED/i.test(e.status)))
        .map((e) => standingsDriverName(e.name, season))
        .filter(Boolean),
    );
    (session.results || []).forEach((res) => {
      const name = standingsDriverName(res.name, season);
      if (!name) return;
      const driver = ensureDriver(name);
      const pos = parseInt(res.position);
      const cat = (session.category || "").toLowerCase();
      const didNotFinish = dnfNames.has(String(name).toUpperCase()) || !pos || pos <= 0;
      let pts = 0;
      if (cat === "race") pts = [0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1][pos] || 0;
      else if (cat === "sprint") pts = [0, 8, 7, 6, 5, 4, 3, 2, 1][pos] || 0;
      if (!didNotFinish) driver.points += pts;
      if (!seen.has(name)) {
        driver.races += 1;
        seen.add(name);
        if (cat === "race" || cat === "sprint") {
          if (didNotFinish) driver.dnfs += 1;
          if (!didNotFinish && pos === 1) {
            driver.wins += 1;
            if (cat === "sprint") driver.sprint_wins += 1;
            else driver.race_wins += 1;
          }
          if (!didNotFinish && pos >= 1 && pos <= 3) driver.podiums += 1;
        }
      }
    });
    // Fallback: include drivers from race_story classification not already
    // counted from session.results — this makes DNFs (and any other missing
    // driver) count towards the GP (races) total.
    rsClass.forEach((e) => {
      const name = standingsDriverName(e.name, season);
      if (!name || seen.has(name)) return;
      const isDNF = e.is_dnf || (e.status && !/FINISHED/i.test(e.status));
      const driver = ensureDriver(name);
      driver.races += 1;
      if (isDNF) driver.dnfs += 1;
      seen.add(name);
    });

    const category = (session.category || "").toLowerCase();
    if (category === "race" || category === "sprint") {
      const startingGrid = Array.isArray(session.race_story?.starting_grid)
        ? session.race_story.starting_grid
        : [];
      const pole = startingGrid.find((entry) => parseInt(entry.position) === 1)
        || (session.results || []).find((entry) => parseInt(entry.starting_position) === 1)
        || (Number(session.starting_position) === 1
          ? { name: session.race_story?.player_name || session.driver_name }
          : null);
      if (pole?.name) {
        const driver = ensureDriver(String(pole.name).toUpperCase());
        if (category === "sprint") driver.sprint_poles += 1;
        else driver.gp_poles += 1;
      }
    }
    // Fastest lap credit (race only)
    const flName = (
      session.race_story?.fastest_lap?.name ||
      (session.race_story?.player_fastest_lap
        ? session.race_story?.player_name || session.driver_name
        : "")
    ).toUpperCase();
    if (flName && (session.category || "").toLowerCase() === "race") {
      ensureDriver(flName).fastest_laps += 1;
    }
  });
  return drivers;
}

function driverProfileStats(name, season) {
  const driverName = String(name || "").toUpperCase();
  const sessions = allSessions.filter(
    (session) => season === "all" || Number(session.season) === Number(season),
  );
  const scoringSessions = sessions.filter((session) =>
    ["race", "sprint"].includes(String(session.category || "").toLowerCase()),
  );
  const seenSessions = new Set();
  let totalPoints = 0;
  let gpStarts = 0;
  let sprintStarts = 0;
  let wins = 0;
  let sprintWins = 0;
  let podiums = 0;
  let pointsFinishes = 0;
  let poles = 0;
  let sprintPoles = 0;
  let fastestLaps = 0;
  let dnfs = 0;
  let positionsGained = 0;
  let lapsCompleted = 0;
  const finishes = [];
  const grids = [];

  scoringSessions.forEach((session) => {
    const results = Array.isArray(session.results) ? session.results : [];
    const fingerprint = results.length ? sessionFingerprint(session) : String(session.id || "");
    if (fingerprint && seenSessions.has(fingerprint)) return;
    if (fingerprint) seenSessions.add(fingerprint);

    const classification = Array.isArray(session.race_story?.classification)
      ? session.race_story.classification
      : [];
    const result = results.find((entry) => String(entry.name || "").toUpperCase() === driverName);
    const storyResult = classification.find((entry) => String(entry.name || "").toUpperCase() === driverName);
    if (!result && !storyResult) return;

    const category = String(session.category || "").toLowerCase();
    const isSprint = category === "sprint";
    if (isSprint) sprintStarts += 1;
    else gpStarts += 1;

    const position = parseInt(result?.position ?? storyResult?.position, 10) || 0;
    const status = String(storyResult?.status || "").toUpperCase();
    const dnf = Boolean(
      storyResult?.is_dnf ||
      (status && !/FINISHED|ACTIVE/.test(status)) ||
      position <= 0,
    );
    const gridEntry = Array.isArray(session.race_story?.starting_grid)
      ? session.race_story.starting_grid.find((entry) => String(entry.name || "").toUpperCase() === driverName)
      : null;
    const grid = parseInt(
      gridEntry?.position ??
      result?.starting_position ??
      result?.grid_position ??
      result?.grid ??
      (String(session.race_story?.player_name || session.driver_name || "").toUpperCase() === driverName
        ? session.starting_position
        : null),
      10,
    ) || 0;
    if (!isSprint && grid > 0) grids.push(grid);
    if (grid === 1) isSprint ? sprintPoles++ : poles++;

    if (!dnf && position > 0) {
      const points = isSprint
        ? [0, 8, 7, 6, 5, 4, 3, 2, 1][position] || 0
        : [0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1][position] || 0;
      totalPoints += points;
      if (position === 1) isSprint ? sprintWins++ : wins++;
      if (position <= 3) podiums++;
      if (position <= (isSprint ? 8 : 10)) pointsFinishes++;
      finishes.push(position);
      if (grid > 0) positionsGained += grid - position;
    } else {
      dnfs++;
    }

    lapsCompleted += parseInt(result?.laps ?? storyResult?.laps, 10) || 0;
    const fastestLapName = String(
      session.race_story?.fastest_lap?.name ||
      (session.race_story?.player_fastest_lap
        ? session.race_story?.player_name || session.driver_name
        : ""),
    ).toUpperCase();
    if (!isSprint && fastestLapName === driverName) fastestLaps++;
  });

  const qualiByWeekend = new Map();
  sessions.forEach((session) => {
    const category = String(session.category || "").toLowerCase();
    if (!/quali/.test(category) || /sprint|shootout/.test(category)) return;
    const results = Array.isArray(session.results) ? session.results : [];
    const classification = Array.isArray(session.race_story?.classification)
      ? session.race_story.classification
      : [];
    const result = results.find((entry) => String(entry.name || "").toUpperCase() === driverName);
    const storyResult = classification.find((entry) => String(entry.name || "").toUpperCase() === driverName);
    if (!result && !storyResult) return;
    const position = parseInt(result?.position ?? storyResult?.position, 10) || 0;
    const type = String(session.session_type || "").toLowerCase().replace(/\s+/g, "");
    const stageMatch = type.match(/^(?:q|qualifying)([123])$/);
    const stage = stageMatch ? Number(stageMatch[1]) : 4;
    const weekendKey = `${session.season}|${normalizeTrackName(session.track_name || session.track || "")}`;
    const weekend = qualiByWeekend.get(weekendKey) || {};
    weekend[stage] = position;
    qualiByWeekend.set(weekendKey, weekend);
  });

  let q1Apps = 0;
  let q2Apps = 0;
  let q3Apps = 0;
  const qualiPositions = [];
  qualiByWeekend.forEach((weekend) => {
    const final = weekend[3] || weekend[2] || weekend[1] || weekend[4] || 0;
    if (final > 0) qualiPositions.push(final);
    const reachedQ3 = weekend[3] > 0 || (weekend[2] > 0 && weekend[2] <= 10) ||
      (weekend[4] > 0 && weekend[4] <= 10);
    const reachedQ2 = reachedQ3 || weekend[2] > 0 ||
      (weekend[1] > 0 && weekend[1] <= 16) || (weekend[4] > 0 && weekend[4] <= 16);
    q1Apps++;
    if (reachedQ2) q2Apps++;
    if (reachedQ3) q3Apps++;
  });

  const starts = gpStarts + sprintStarts;
  return {
    totalPoints,
    avgPoints: starts ? totalPoints / starts : null,
    starts,
    gpStarts,
    sprintStarts,
    wins,
    sprintWins,
    podiums,
    pointsFinishes,
    poles,
    sprintPoles,
    fastestLaps,
    dnfs,
    finishRate: starts ? ((starts - dnfs) / starts) * 100 : null,
    avgFinish: finishes.length ? finishes.reduce((sum, value) => sum + value, 0) / finishes.length : null,
    avgGrid: grids.length ? grids.reduce((sum, value) => sum + value, 0) / grids.length : null,
    bestFinish: finishes.length ? Math.min(...finishes) : null,
    positionsGained,
    lapsCompleted,
    q1Apps,
    q2Apps,
    q3Apps,
    avgQuali: qualiPositions.length
      ? qualiPositions.reduce((sum, value) => sum + value, 0) / qualiPositions.length
      : null,
  };
}

function showDriverProfile(button) {
  const name = button.dataset.driver || "";
  const season = button.dataset.season || "all";
  const stats = driverProfileStats(name, season);
  const team = button.dataset.team || "";
  const title = Number(button.dataset.titles || 0);
  const activeSeasons = Number(button.dataset.seasons || 0);
  const position = Number(button.dataset.rank || 0);
  const context = season === "all" ? "All-Time Stats" : `Season ${season} Stats`;
  const dialog = document.getElementById("driver-stats-profile") || document.createElement("dialog");
  dialog.id = "driver-stats-profile";
  dialog.style.cssText = "width:min(900px,calc(100vw - 28px));max-height:90vh;overflow:auto;padding:20px;border:1px solid #444;border-radius:16px;background:#111;color:#f5f5f5;";
  const value = (number, digits = 1) => number == null ? "—" : Number(number).toFixed(digits);
  const metric = (label, text) =>
    `<article style="min-width:0;padding:10px 12px;border:1px solid #333;border-radius:10px;background:#191919;">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#999;">${label}</div>
      <strong style="display:block;margin-top:5px;font-size:14px;">${text}</strong>
    </article>`;
  const rankText = position ? `P${position}` : "—";
  const qualiAvailable = stats.q1Apps > 0;
  const titleLabel = title ? ` · ${title} title${title === 1 ? "" : "s"}` : "";
  const seasonLabel = activeSeasons ? ` · ${activeSeasons} seasons` : "";

  dialog.innerHTML = `
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
      <div>
        <h2 style="margin:0;font-size:22px;font-weight:800;">${escapeHtml(name)}</h2>
        <p style="margin:5px 0 0;color:#aaa;">${escapeHtml(team)}${team ? " · " : ""}${context}${seasonLabel}${titleLabel}</p>
      </div>
      <button type="button" data-analyzer-click="this.closest('dialog').close()" aria-label="Close driver profile"
        style="border:1px solid #444;border-radius:8px;background:#222;color:#fff;padding:6px 10px;cursor:pointer;">Close</button>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:16px 0;">
      ${metric("Championship", rankText)}
      ${metric("Total points", `${stats.totalPoints} · ${value(stats.avgPoints)} per start`)}
      ${metric("Average finish / grid", `${value(stats.avgFinish)} / ${value(stats.avgGrid)}`)}
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;">
      ${metric("Wins", `${stats.wins} GP · ${stats.sprintWins} sprint`)}
      ${metric("Podiums", stats.podiums)}
      ${metric("Poles", `${stats.poles} GP · ${stats.sprintPoles} sprint`)}
      ${metric("Fastest laps", stats.fastestLaps)}
      ${metric("Points finishes", stats.pointsFinishes)}
      ${metric("Best finish", stats.bestFinish == null ? "—" : `P${stats.bestFinish}`)}
      ${metric("Net positions gained", stats.positionsGained)}
      ${metric("DNFs", stats.dnfs)}
      ${metric("Finish rate", stats.finishRate == null ? "—" : `${value(stats.finishRate)}%`)}
      ${metric("Q3 appearances", qualiAvailable ? `${stats.q3Apps} / ${stats.q1Apps}` : "—")}
      ${metric("Q2 appearances", qualiAvailable ? `${stats.q2Apps} / ${stats.q1Apps}` : "—")}
      ${metric("Q1 exits", qualiAvailable ? Math.max(0, stats.q1Apps - stats.q2Apps) : "—")}
      ${metric("Average qualifying", value(stats.avgQuali))}
      ${metric("Podium rate", stats.starts ? `${value(stats.podiums / stats.starts * 100)}%` : "—")}
      ${metric("Starts", `${stats.gpStarts} GP · ${stats.sprintStarts} sprint`)}
      ${metric("Laps completed", stats.lapsCompleted)}
    </div>
    <p style="margin:12px 0 0;font-size:10px;color:#999;">Qualifying metrics use the qualifying results available in uploaded sessions.</p>
  `;
  if (!dialog.isConnected) document.body.appendChild(dialog);
  if (!dialog.open) dialog.showModal();
}

function renderDriverProfileTile(name, team, season, rank, titles = 0, seasonsActive = 0, stats = {}) {
  const color = teamColorFor(team);
  const initials = String(name)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const points = Number(stats.points) || 0;
  const wins = Number(stats.wins) || 0;
  const podiums = Number(stats.podiums) || 0;
  const teamName = normalizeTeamName(team) || "Unassigned";
  return `<button type="button" data-driver="${escapeHtml(name)}" data-name="${escapeHtml(name.toLowerCase())}" data-team="${escapeHtml(normalizeTeamName(team).toLowerCase())}"
    data-season="${season}" data-rank="${rank}" data-titles="${titles}" data-seasons="${seasonsActive}"
    data-points="${points}" data-wins="${wins}"
    data-podiums="${podiums}"
    data-poles="${(Number(stats.gp_poles) || 0) + (Number(stats.sprint_poles) || 0)}"
    data-analyzer-click="showDriverProfile(this)"
    aria-label="${escapeHtml(`${name}, ${teamName}, P${rank}, ${points} points, ${wins} wins, ${podiums} podiums`)}"
    class="driver-profile-tile" style="--team-color:${color};">
    <span class="driver-profile-tile__top">
      <span class="driver-profile-tile__rank">P${rank}</span>
      <span class="driver-profile-tile__initials" aria-hidden="true">${escapeHtml(initials || "—")}</span>
    </span>
    <strong class="driver-profile-tile__name">${escapeHtml(name.toUpperCase())}</strong>
    <span class="driver-profile-tile__team">${escapeHtml(teamName)}</span>
    <span class="driver-profile-tile__stats">
      <span><b>${points}</b><small>PTS</small></span>
      <span><b>${wins}</b><small>WINS</small></span>
      <span><b>${podiums}</b><small>POD</small></span>
    </span>
  </button>`;
}

function renderDriverProfileSort(isCareer = false) {
  return `<label style="display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:10px;font-weight:bold;letter-spacing:.12em;text-transform:uppercase;color:#999;">
    Sort
    <select aria-label="Sort driver profiles" data-analyzer-change="sortDriverProfileTiles(this)"
      style="border:1px solid #444;border-radius:6px;background:#151515;padding:5px 8px;color:#f5f5f5;font-size:12px;letter-spacing:normal;text-transform:none;">
      <option value="points">Points</option><option value="team">Team</option><option value="name">Name</option>
      <option value="wins">Wins</option><option value="podiums">Podiums</option><option value="poles">Poles</option>
      ${isCareer ? '<option value="titles">Titles</option><option value="seasons">Seasons active</option>' : ""}
    </select>
  </label>`;
}

function sortDriverProfileTiles(select) {
  const grid = select.closest(".driver-profile-section")?.querySelector(".driver-profile-grid");
  if (!grid) return;
  const key = select.value;
  const tiles = Array.from(grid.querySelectorAll("button[data-driver]"));
  tiles.sort((a, b) => {
    const aValue = a.dataset[key] || "";
    const bValue = b.dataset[key] || "";
    if (key === "team" || key === "name") {
      return aValue.localeCompare(bValue) || a.dataset.name.localeCompare(b.dataset.name);
    }
    return Number(bValue) - Number(aValue) || a.dataset.name.localeCompare(b.dataset.name);
  });
  tiles.forEach((tile) => grid.appendChild(tile));
}

function renderSeasonStatsTable() {
  const container = document.getElementById("season-stats-container");
  if (!container) return;
  if (!allSessions || allSessions.length === 0) {
    container.innerHTML = `<p class="rec-empty">No season stats yet.</p>`;
    return;
  }

  const season = Number(currentSeason);
  const standings = computeSeasonStandings(season);
  const teams = getTeamsForSeason(season);
  const drivers = Object.entries(standings).sort((a, b) => b[1].points - a[1].points);
  const tiles = drivers
    .map(([name, stats], index) =>
      renderDriverProfileTile(
        name,
        teamForDriver(teams, name, season) || "Unassigned",
        season,
        index + 1,
        0,
        0,
        stats,
      ),
    )
    .join("");
  container.innerHTML = `
    <p class="records-legend">Season ${season} · Select a driver to view their full season profile.</p>
    <div class="driver-profile-section">
      ${renderDriverProfileSort()}
    <div class="driver-profile-grid">
        ${tiles || `<p class="rec-empty">No driver stats for this season yet.</p>`}
      </div>
    </div>`;
}

function loadTitleTrackSet(key, fallback = []) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return new Set(fallback.map(normalizeTrackName));
    const values = JSON.parse(raw);
    return new Set(Array.isArray(values) ? values.map(normalizeTrackName) : []);
  } catch (_) {
    return new Set(fallback.map(normalizeTrackName));
  }
}

function isSeasonTitleClinched(season, standings, gpMaxPoints = 25, sprintMaxPoints = 8) {
  const ranked = Object.entries(standings).sort((a, b) => b[1].points - a[1].points);
  const leader = ranked[0];
  if (!leader || leader[1].points <= 0) return false;

  const excludedKey = `f1_excluded_tracks_s${season}`;
  const excluded = loadTitleTrackSet(excludedKey, [...loadTitleTrackSet("f1_excluded_tracks")]);
  const sprintWeekends = loadTitleTrackSet(`f1_sprint_weekends_s${season}`, [
    "shanghai", "miami", "montreal", "silverstone", "zandvoort", "singapore",
  ]);
  const extraTracks = loadTitleTrackSet(`f1_extra_tracks_s${season}`);
  const seasonSessions = allSessions.filter((session) => Number(session.season) === Number(season));
  const calendar = new Set(F1_2026_CALENDAR.map(normalizeTrackName));
  extraTracks.forEach((slug) => calendar.add(slug));
  seasonSessions.forEach((session) => {
    const slug = normalizeTrackName(session.track_name);
    if (slug) calendar.add(slug);
  });

  const raced = new Set();
  const sprinted = new Set();
  seasonSessions.forEach((session) => {
    const slug = normalizeTrackName(session.track_name);
    const category = String(session.category || "").toLowerCase();
    if (category === "race") raced.add(slug);
    if (category === "sprint") sprinted.add(slug);
  });

  const remaining = [...calendar].filter((slug) => !raced.has(slug) && !excluded.has(slug));
  const sprintsLeft = [...calendar].filter(
    (slug) =>
      sprintWeekends.has(slug) &&
      !sprinted.has(slug) &&
      !raced.has(slug) &&
      !excluded.has(slug),
  ).length;
  const maxPointsLeft = remaining.length * gpMaxPoints + sprintsLeft * sprintMaxPoints;
  return leader[1].points > (ranked[1]?.[1].points || 0) + maxPointsLeft;
}


function renderRecordsTable() {
  const container = document.getElementById("records-container");
  if (!container) return;
  if (!allSessions || allSessions.length === 0) {
    container.innerHTML = `<div class="empty-hint" style="padding:18px;color:#888;">No saved sessions yet — upload some races to build all-time records.</div>`;
    return;
  }

  const seasons = Array.from(
    new Set(allSessions.map((s) => s.season).filter((x) => x != null)),
  ).sort((a, b) => a - b);
  const currentMaxSeason = seasons[seasons.length - 1];

  // Driver aggregates across all seasons
  const driverAgg = {};
  const teamAgg = {};
  const driverChampions = {};
  const constructorChampions = {};

  seasons.forEach((season) => {
    const standings = computeSeasonStandings(season);
    const teams = getTeamsForSeason(season);

    Object.entries(standings).forEach(([name, s]) => {
      if (!driverAgg[name]) {
        driverAgg[name] = { points: 0, wins: 0, race_wins: 0, sprint_wins: 0, podiums: 0, races: 0, fastest_laps: 0, dnfs: 0, gp_poles: 0, sprint_poles: 0, titles: 0, seasons: new Set(), lastTeam: null };
      }
      driverAgg[name].points += s.points;
      driverAgg[name].wins += s.wins;
      driverAgg[name].race_wins += s.race_wins || 0;
      driverAgg[name].sprint_wins += s.sprint_wins || 0;
      driverAgg[name].podiums += s.podiums;
      driverAgg[name].races += s.races;
      driverAgg[name].fastest_laps += s.fastest_laps || 0;
      driverAgg[name].dnfs += s.dnfs || 0;
      driverAgg[name].gp_poles += s.gp_poles || 0;
      driverAgg[name].sprint_poles += s.sprint_poles || 0;
      driverAgg[name].seasons.add(season);
      { const _t = teamForDriver(teams, name, season); if (_t) driverAgg[name].lastTeam = _t; }
    });


    // Driver champion of season
    const driverRanked = Object.entries(standings).sort((a, b) => b[1].points - a[1].points);
    if (
      driverRanked.length &&
      driverRanked[0][1].points > 0 &&
      (season !== currentMaxSeason || isSeasonTitleClinched(season, standings))
    ) {
      const champ = driverRanked[0][0];
      driverAgg[champ].titles += 1;
      driverChampions[season] = champ;
    }

    // Constructor aggregates for this season
    const teamSeason = {};
    Object.entries(standings).forEach(([name, s]) => {
      const team = teamForDriver(teams, name, season) || "Unassigned";
      if (!teamSeason[team]) teamSeason[team] = { points: 0, wins: 0, podiums: 0 };
      teamSeason[team].points += s.points;
      teamSeason[team].wins += s.wins;
      teamSeason[team].podiums += s.podiums;
    });
    Object.entries(teamSeason).forEach(([team, s]) => {
      if (team === "Unassigned") return;
      if (!teamAgg[team]) {
        teamAgg[team] = { points: 0, wins: 0, podiums: 0, one_twos: 0, front_row_lockouts: 0, titles: 0, seasons: new Set() };
      }
      teamAgg[team].points += s.points;
      teamAgg[team].wins += s.wins;
      teamAgg[team].podiums += s.podiums;
      teamAgg[team].seasons.add(season);
    });

    // Front-row lockouts (Qualifying / Sprint Shootout) and 1-2 finishes (Race / Sprint)
    // Group sessions by track+category; for each, find P1 and P2 drivers and check same team.
    const seasonSessions = allSessions.filter((sn) => sn.season === season);
    const byEvent = {};
    seasonSessions.forEach((sn) => {
      const key = `${sn.track_name}||${sn.category}`;
      if (!byEvent[key]) byEvent[key] = [];
      byEvent[key].push(sn);
    });
    Object.entries(byEvent).forEach(([key, group]) => {
      const cat = (group[0].category || "").toLowerCase();
      const isQuali = cat === "qualifying" || cat === "sprint shootout";
      const isRace = cat === "race" || cat === "sprint";
      if (!isQuali && !isRace) return;
      // Prefer a session with a results array covering the full grid
      const src = group.find((g) => (g.results || []).length >= 2) || group[0];
      const results = src.results || [];
      const posFor = (p) => results.find((r) => parseInt(r.position) === p);
      const p1 = posFor(1);
      const p2 = posFor(2);
      if (!p1 || !p2) return;
      const t1 = teamForDriver(teams, p1.name, season, p1.team) || null;
      const t2 = teamForDriver(teams, p2.name, season, p2.team) || null;
      if (!t1 || !t2 || t1 !== t2 || t1 === "Unassigned") return;
      if (!teamAgg[t1]) {
        teamAgg[t1] = { points: 0, wins: 0, podiums: 0, one_twos: 0, front_row_lockouts: 0, titles: 0, seasons: new Set() };
      }
      if (isQuali) teamAgg[t1].front_row_lockouts = (teamAgg[t1].front_row_lockouts || 0) + 1;
      else teamAgg[t1].one_twos = (teamAgg[t1].one_twos || 0) + 1;
    });
    const teamRanked = Object.entries(teamSeason)
      .filter(([t]) => t !== "Unassigned")
      .sort((a, b) => b[1].points - a[1].points);
    const teamStandings = Object.fromEntries(teamRanked);
    if (
      teamRanked.length &&
      teamRanked[0][1].points > 0 &&
      (season !== currentMaxSeason || isSeasonTitleClinched(season, teamStandings, 43, 15))
    ) {
      const champTeam = teamRanked[0][0];
      teamAgg[champTeam].titles += 1;
      constructorChampions[season] = champTeam;
    }
  });

  const isSeasonComplete = (() => {
    // Heuristic: mark current/most-recent season as "in progress" if it equals max season
    // Champions list shows finalized seasons only — we'll show all with a "*" for current.
    return null;
  })();
  const driverTiles = Object.entries(driverAgg)
    .sort((a, b) => b[1].points - a[1].points)
    .map(([name, driver], index) =>
      renderDriverProfileTile(
        name,
        driver.lastTeam || "Unassigned",
        "all",
        index + 1,
        driver.titles,
        driver.seasons.size,
        driver,
      ),
    )
    .join("");
  const teamRows = Object.entries(teamAgg)
    .sort((a, b) => b[1].points - a[1].points)
    .map(([team, t], idx) => {
      const color = teamColorFor(team);
      const titleBadge = t.titles > 0
        ? `<span class="rec-title-badge" title="${t.titles} constructor title${t.titles > 1 ? "s" : ""}">★ ${t.titles}</span>`
        : "";
      return `<tr class="standings-row${idx === 0 ? " is-leader" : ""}">
        <td class="col-rank rank-cell"><span class="rank-num">${idx + 1}</span></td>
        <td class="driver-cell" style="--team-color:${color};">
          <span class="driver-name">${team.toUpperCase()} ${titleBadge}</span>
          <span class="driver-team">${t.seasons.size} season${t.seasons.size > 1 ? "s" : ""}</span>
        </td>
        <td class="pts-cell">${t.points}</td>
        <td class="rec-num">${t.wins}</td>
        <td class="rec-num">${t.podiums}</td>
        <td class="rec-num">${t.one_twos || 0}</td>
        <td class="rec-num">${t.front_row_lockouts || 0}</td>
      </tr>`;
    })
    .join("");

  const champRows = seasons
    .slice()
    .reverse()
    .map((season) => {
      const dChamp = driverChampions[season] || "—";
      const cChamp = constructorChampions[season] || "—";
      const isCurrent = season === currentMaxSeason;
      const dColor = teamColorFor(getTeamsForSeason(season)[dChamp] || "");
      const cColor = teamColorFor(cChamp);
      return `<tr>
        <td class="rec-season">S${season}${isCurrent ? '<span class="rec-current">live</span>' : ""}</td>
        <td><span class="rec-champ-dot" style="background:${dColor};"></span>${dChamp.toUpperCase()}</td>
        <td><span class="rec-champ-dot" style="background:${cColor};"></span>${cChamp}</td>
      </tr>`;
    })
    .join("");

  container.innerHTML = `
    <div class="records-wrap">
      <div class="records-legend">
        <span><b>Pts</b> Total points</span>
        <span><b>W</b> Grand Prix wins</span>
        <span><b>SW</b> Sprint wins</span>
        <span><b>Pod</b> Podiums (P1–P3)</span>
        <span><b>GP</b> Grand Prix poles</span>
        <span><b>SP</b> Sprint poles</span>
        <span><b>FL</b> Fastest laps</span>
        <span><b>Starts</b> Race and sprint starts</span>
        <span><b>DNF</b> Did-not-finish count</span>
        <span><b>Sn</b> Seasons active</span>
        <span><b>1-2</b> Constructor 1-2 finishes</span>
        <span><b>FRL</b> Front-row lockouts (Qualifying)</span>
        <span><b>★</b> Championship titles</span>
      </div>
      <div class="records-block">
        <h3 class="records-title">All-Time Stats</h3>
        <p class="records-legend">Select a driver tile to open their complete career profile.</p>
        <div class="driver-profile-section">
          ${renderDriverProfileSort(true)}
        <div class="driver-profile-grid">
            ${driverTiles || `<p class="rec-empty">No race results yet.</p>`}
          </div>
        </div>
      </div>

      <div class="records-block">
        <h3 class="records-title">Constructor Records — All Seasons</h3>
        <div class="table-responsive standings-wrap">
          <table class="standings-table standings-v2 records-table">
            <thead>
              <tr>
                <th class="col-rank">#</th>
                <th class="col-driver">Team</th>
                <th class="col-pts" title="Total points">Pts</th>
                <th class="rec-num" title="Race wins">Wins</th>
                <th class="rec-num" title="Podiums (P1–P3)">Pod</th>
                <th class="rec-num" title="1-2 finishes (both cars P1 &amp; P2 in the race)">1-2</th>
                <th class="rec-num" title="Front-row lockouts (both cars P1 &amp; P2 in qualifying)">FRL</th>
              </tr>
            </thead>
            <tbody>${teamRows || `<tr><td colspan="7" class="rec-empty">Assign drivers to teams to build constructor records.</td></tr>`}</tbody>
          </table>
        </div>
      </div>

      <div class="records-block">
        <h3 class="records-title">Champions by Season</h3>
        <div class="table-responsive standings-wrap">
          <table class="standings-table standings-v2 records-table records-champs">
            <thead>
              <tr>
                <th>Season</th>
                <th>Drivers' Champion</th>
                <th>Constructors' Champion</th>
              </tr>
            </thead>
            <tbody>${champRows || `<tr><td colspan="3" class="rec-empty">No completed seasons yet.</td></tr>`}</tbody>
          </table>
        </div>
        <div class="rec-footnote">The latest season is marked "live"; its champion appears only after the title is mathematically secured.</div>
      </div>
    </div>
  `;
}


// Driver team assignment helpers
function getDriverTeams() {
  try {
    const raw = sanitizeDeep(JSON.parse(localStorage.getItem("driverTeamsBySeason") || "{}"));
    return raw[String(currentSeason)] || {};
  } catch (err) {
    return {};
  }
}

function saveDriverTeams(obj) {
  try {
    const key = "driverTeamsBySeason";
    const store = JSON.parse(localStorage.getItem(key) || "{}");
    store[String(currentSeason)] = obj || {};
    localStorage.setItem(key, JSON.stringify(store));
  } catch (err) {
    console.error("Failed to save driver teams", err);
  }
}

async function autoLoadDriverTeams() {
  try {
    const key = "driverTeamsBySeason";
    const store = JSON.parse(localStorage.getItem(key) || "{}");
    if (
      store &&
      store[String(currentSeason)] &&
      Object.keys(store[String(currentSeason)]).length > 0
    ) {
      // already have local teams for this season
      return;
    }

    // Try loading from DB and persist locally if present
    const dbTeams = await loadDriverTeamsFromDB(currentSeason);
    if (dbTeams && Object.keys(dbTeams).length > 0) {
      saveDriverTeams(dbTeams);
    }
  } catch (err) {
    console.warn("Auto-load driver teams failed:", err.message || err);
  }
}

async function loadDriverTeamsFromDB(season) {
  const db = getSupabaseClient({ silent: true });
  if (!db) return {};

  const { data, error } = await db
    .from("driver_teams")
    .select("driver_name,team")
    .eq("season", season);
  if (error) throw error;
  const map = {};
  (data || []).forEach((r) => (map[sanitizeText(r.driver_name)] = sanitizeText(r.team)));
  return map;
}

function timeStringToSeconds(timeStr) {
  // Convert "01:23.456" or "23.456" to seconds
  if (!timeStr || timeStr === "0.000" || timeStr === "00:00.000") return null;

  const parts = timeStr.split(":");
  if (parts.length === 2) {
    // Format: MM:SS.mmm
    const minutes = parseInt(parts[0]);
    const seconds = parseFloat(parts[1]);
    return minutes * 60 + seconds;
  } else if (parts.length === 1) {
    // Format: SS.mmm
    return parseFloat(parts[0]);
  }
  return 0;
}

function secondsToTimeString(seconds) {
  // Convert seconds to "M:SS.mmm" format
  if (!seconds || seconds < 0) return "0:00.000";

  const totalMinutes = Math.floor(seconds / 60);
  const secs = seconds % 60;

  // Pad seconds to SS.mmm (e.g., 04.123 or 42.394)
  const secondsFormatted = secs.toFixed(3);
  const secondsInt = Math.floor(secs);
  const secondsPadded =
    String(secondsInt).padStart(2, "0") +
    secondsFormatted.substring(secondsFormatted.indexOf("."));

  return `${totalMinutes}:${secondsPadded}`;
}

// Collapsible sections helpers
// ---------- Track Notes ----------
const trackNotesCache = {}; // key -> notes text
let trackNotesLoaded = false;
const notesSaveTimers = {};

async function loadTrackNotes() {
  const client = getSupabaseClient({ silent: true });
  if (!client) return;
  try {
    const { data, error } = await client.from("track_notes").select("track_key, notes");
    if (error) {
      console.warn("track_notes load failed", error);
      return;
    }
    (data || []).forEach((row) => {
      trackNotesCache[row.track_key] = row.notes || "";
    });
    trackNotesLoaded = true;
    // If notes section is already rendered, refresh values
    document.querySelectorAll("textarea.note-textarea[data-track]").forEach((ta) => {
      const k = ta.dataset.track;
      if (trackNotesCache[k] != null && !ta.dataset.dirty) {
        ta.value = trackNotesCache[k];
      }
    });
  } catch (err) {
    console.warn("track_notes load error", err);
  }
}

function setNotesStatus(msg, isError) {
  const el = document.getElementById("notesStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.style.color = isError ? "#ff6666" : "";
}

async function saveTrackNote(trackKey, notes) {
  const client = getSupabaseClient();
  if (!client) {
    setNotesStatus("Notes need Supabase connection", true);
    return;
  }
  setNotesStatus("Saving…");
  try {
    const { data: userData } = await client.auth.getUser();
    const uid = userData?.user?.id;
    if (!uid) { setNotesStatus("Sign in to save notes", true); return; }
    // Do NOT upsert on track_key: that conflict target is global, so with RLS
    // a row belonging to another user (or a missing unique index) makes the
    // write silently fail. Look the row up per user, then update or insert.
    const { data: existing, error: findErr } = await client
      .from("track_notes")
      .select("id")
      .eq("track_key", trackKey)
      .eq("user_id", uid)
      .maybeSingle();
    if (findErr) {
      console.error("track_notes lookup failed", findErr);
      setNotesStatus("Save failed: " + (findErr.message || "unknown"), true);
      return;
    }
    const payload = { track_key: trackKey, notes, updated_at: new Date().toISOString(), user_id: uid };
    const { error } = existing?.id
      ? await client.from("track_notes").update(payload).eq("id", existing.id)
      : await client.from("track_notes").insert(payload);
    if (error) {
      console.error("track_notes save failed", error);
      setNotesStatus("Save failed: " + (error.message || "unknown"), true);
      return;
    }

    trackNotesCache[trackKey] = notes;
    setNotesStatus("Saved ✓");
    setTimeout(() => setNotesStatus(""), 1500);
  } catch (err) {
    console.error(err);
    setNotesStatus("Save error", true);
  }
}

function renderNotesGrid() {
  const grid = document.getElementById("notesGrid");
  if (!grid) return;
  if (grid.dataset.rendered === "1") return;
  grid.dataset.rendered = "1";
  grid.innerHTML = NOTES_TRACKS.map((t, i) => `
    <div class="note-card">
      <div class="note-head">
        <span class="note-round">R${String(i + 1).padStart(2, "0")}</span>
        <span class="note-flag">${t.flag}</span>
        <span class="note-track">${t.label}</span>
      </div>
      <textarea
        class="note-textarea"
        data-track="${t.key}"
        placeholder="Setup notes, braking points, tyre strategy, reminders…"
      >${(trackNotesCache[t.key] || "").replace(/</g, "&lt;")}</textarea>
    </div>
  `).join("");

  grid.querySelectorAll("textarea.note-textarea").forEach((ta) => {
    ta.addEventListener("input", () => {
      ta.dataset.dirty = "1";
      const k = ta.dataset.track;
      clearTimeout(notesSaveTimers[k]);
      setNotesStatus("Editing…");
      notesSaveTimers[k] = setTimeout(() => {
        delete ta.dataset.dirty;
        saveTrackNote(k, ta.value);
      }, 700);
    });
    ta.addEventListener("blur", () => {
      const k = ta.dataset.track;
      if (ta.dataset.dirty) {
        clearTimeout(notesSaveTimers[k]);
        delete ta.dataset.dirty;
        saveTrackNote(k, ta.value);
      }
    });
  });

  if (!trackNotesLoaded) loadTrackNotes();
}

const CHART_COLLAPSED_KEY = "f1.chartCollapsed.v1";

function initChartCollapseControls() {
  let collapsedIds = new Set();
  try {
    const stored = JSON.parse(localStorage.getItem(CHART_COLLAPSED_KEY) || "[]");
    if (Array.isArray(stored)) collapsedIds = new Set(stored.map(String));
  } catch {}

  document.querySelectorAll(".chart-container").forEach((container) => {
    const canvas = container.querySelector("canvas[id]");
    const title = container.querySelector(".chart-title");
    if (!canvas || !title || title.matches("button")) return;

    const toggle = document.createElement("button");
    const icon = document.createElement("span");
    const collapsed = collapsedIds.has(canvas.id);
    toggle.type = "button";
    toggle.className = "chart-title chart-collapse-toggle";
    toggle.setAttribute("aria-controls", canvas.id);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.textContent = title.textContent.trim();
    icon.className = "chart-collapse-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = collapsed ? "▸" : "▾";
    toggle.appendChild(icon);
    title.replaceWith(toggle);
    container.classList.toggle("chart-collapsed", collapsed);

    toggle.addEventListener("click", () => {
      const nextCollapsed = !container.classList.contains("chart-collapsed");
      container.classList.toggle("chart-collapsed", nextCollapsed);
      toggle.setAttribute("aria-expanded", String(!nextCollapsed));
      icon.textContent = nextCollapsed ? "▸" : "▾";
      try {
        const stored = JSON.parse(localStorage.getItem(CHART_COLLAPSED_KEY) || "[]");
        const saved = new Set(Array.isArray(stored) ? stored.map(String) : []);
        if (nextCollapsed) saved.add(canvas.id);
        else saved.delete(canvas.id);
        localStorage.setItem(CHART_COLLAPSED_KEY, JSON.stringify([...saved]));
      } catch {}
      if (!nextCollapsed && charts[canvas.id]) charts[canvas.id].resize();
    });
  });
}

function initMobileChartNavigation() {
  const nav = document.querySelector(".chart-jump-nav");
  const grid = document.querySelector("#section-graphs .charts-grid");
  if (!nav || !grid) return;

  const links = Array.from(nav.querySelectorAll('a[href^="#chart-"]'));
  const activate = (activeLink) => {
    links.forEach((link) => {
      const active = link === activeLink;
      link.classList.toggle("is-active", active);
      if (active) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
      const target = grid.querySelector(link.getAttribute("href"));
      if (!target) return;
      target.classList.toggle("mobile-chart-active", active);
      if (active && target.classList.contains("chart-collapsed")) {
        target.querySelector(".chart-collapse-toggle")?.click();
      }
      const canvas = target.querySelector("canvas[id]");
      if (active && canvas && charts[canvas.id]) {
        requestAnimationFrame(() => charts[canvas.id].resize());
      }
    });
  };

  links.forEach((link) => {
    link.addEventListener("click", (event) => {
      if (!window.matchMedia("(max-width: 640px)").matches) return;
      event.preventDefault();
      activate(link);
    });
  });

  activate(links.find((link) => link.classList.contains("is-active")) || links[0]);
}

function initCollapsibleSections() {


  try {
    const tabContainer = document.querySelector(".collapsible-tabs");
    const tabs = Array.from(
      document.querySelectorAll(".section-tab[data-target]"),
    );
    const sections = Array.from(
      document.querySelectorAll(".collapsible-section"),
    );
    const activeKey = "active_collapsible_section";
    const orderKey = "collapsible_tab_order_v1";
    const storedActive = localStorage.getItem(activeKey);

    // Restore saved tab order
    try {
      const savedOrder = JSON.parse(localStorage.getItem(orderKey) || "null");
      if (Array.isArray(savedOrder) && tabContainer) {
        savedOrder.forEach((target) => {
          const tab = tabs.find((t) => t.dataset.target === target);
          if (tab) tabContainer.appendChild(tab);
        });
      }
    } catch (_) {}

    function activateSection(targetId) {
      sections.forEach((section) => {
        section.classList.toggle("active", section.id === targetId);
      });
      tabs.forEach((tab) => {
        tab.classList.toggle("active", tab.dataset.target === targetId);
      });
      localStorage.setItem(activeKey, targetId);
      if (targetId === "section-notes") renderNotesGrid();
      if (
        currentData &&
        (TELEMETRY_FIELDS_BY_SECTION[targetId] ||
          SEASON_ANALYSIS_SECTIONS.has(targetId) ||
          WEEKEND_ANALYSIS_SECTIONS.has(targetId))
      ) {
        activateSession(currentData, targetId).catch((err) => {
          console.error("Could not activate telemetry section", err);
        });
      }
    }


    tabs.forEach((tab) => {
      const targetId = tab.dataset.target;
      tab.addEventListener("click", (e) => {
        // Ignore clicks that immediately follow a drag
        if (tab.dataset.justDragged === "1") {
          delete tab.dataset.justDragged;
          return;
        }
        activateSection(targetId);
      });
    });

    if (tabContainer) {
      enableDragReorder(tabContainer, ".section-tab[data-target]", {
        onReorder: () => {
          const order = Array.from(
            tabContainer.querySelectorAll(".section-tab[data-target]"),
          ).map((t) => t.dataset.target);
          localStorage.setItem(orderKey, JSON.stringify(order));
        },
      });
    }

    const embeddedSection = EMBED_VIEW ? `section-${EMBED_VIEW}` : null;
    const defaultSection = embeddedSection && document.getElementById(embeddedSection)
      ? embeddedSection
      : storedActive && document.getElementById(storedActive)
        ? storedActive
        : "section-standings";
    activateSection(defaultSection);
  } catch (err) {
    console.warn("initCollapsibleSections failed", err);
  }
}

// Generic native HTML5 drag-and-drop reorder helper.
// Marks all matching children as draggable, swaps DOM order on drop,
// and calls opts.onReorder() afterwards. Safe to call repeatedly on the
// same container (re-binds listeners cleanly via dataset flag).
function enableDragReorder(container, itemSelector, opts = {}) {
  if (!container) return;
  const items = Array.from(container.querySelectorAll(itemSelector));
  let dragging = null;
  items.forEach((item) => {
    if (item.dataset.dragBound === "1") return;
    item.dataset.dragBound = "1";
    item.setAttribute("draggable", "true");
    item.addEventListener("dragstart", (e) => {
      dragging = item;
      item.classList.add("dragging");
      try {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", "");
      } catch (_) {}
    });
    item.addEventListener("dragend", () => {
      if (dragging) dragging.dataset.justDragged = "1";
      item.classList.remove("dragging");
      dragging = null;
      if (typeof opts.onReorder === "function") opts.onReorder();
    });
    item.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (!dragging || dragging === item) return;
      const rect = item.getBoundingClientRect();
      // Decide horizontal vs vertical by the longer axis of the item
      const horizontal = rect.width >= rect.height;
      const before = horizontal
        ? e.clientX < rect.left + rect.width / 2
        : e.clientY < rect.top + rect.height / 2;
      if (before) item.parentNode.insertBefore(dragging, item);
      else item.parentNode.insertBefore(dragging, item.nextSibling);
    });
  });
}

// Drag-to-reorder for table rows is intentionally disabled — kept as a no-op
// so existing call sites don't need to change.
function enableTableRowReorder(_tableSelector) {
  /* no-op */
}



// ============================================================
//  Race Story (player-focused) — position, overtakes, stints, speed traps
// ============================================================

const COMPOUND_FILL = {
  Soft: "#ef3340",
  Medium: "#f4d03f",
  Hard: "#e8e8e8",
  Intermediate: "#27ae60",
  Wet: "#2e86de",
};

function normalizeTeamName(t) {
  if (!t) return "";
  let s = String(t).replace(/['’]?\d{2,4}$/, "").trim();
  s = s.replace(/_/g, " ").toLowerCase();
  if (s === "my team" || s === "myteam") return "My Team";
  // capitalize words
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

// Alias table keyed by a squashed lowercase form so odd casings
// ("MCLAREN", "mclaren_2026", "Red_Bull") all resolve to the right colour.
const TEAM_COLOR_ALIASES = {
  mclaren: "#f58020",
  mercedes: "#27f4d2",
  ferrari: "#f91536",
  scuderiaferrari: "#f91536",
  redbull: "#3671c6",
  redbullracing: "#3671c6",
  oracleredbullracing: "#3671c6",
  astonmartin: "#229971",
  alpine: "#0093cc",
  bwtalpine: "#0093cc",
  renault: "#0093cc",
  williams: "#64c4ff",
  racingbulls: "#6692ff",
  visacashapprb: "#6692ff",
  rb: "#6692ff",
  alphatauri: "#6692ff",
  tororosso: "#6692ff",
  haas: "#b6babd",
  haasf1team: "#b6babd",
  audi: "#f04646",
  sauber: "#f04646",
  kicksauber: "#f04646",
  alfaromeo: "#f04646",
  cadillac: "#7c7c7c",
  myteam: "#b81d89",
};

function teamColorKey(team) {
  return String(team || "")
    .replace(/['’]?\d{2,4}$/, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

function teamColorFor(team) {
  const norm = normalizeTeamName(team);
  return (
    TEAM_COLORS[norm] || TEAM_COLOR_ALIASES[teamColorKey(team)] || "#9aa0a6"
  );
}

function renderRaceStory() {
  const empty = document.getElementById("raceStoryEmpty");
  const wrap = document.getElementById("raceStoryContent");
  if (!empty || !wrap) return;

  const rs = currentData && currentData.race_story;
  if (!rs || !rs.position_history || rs.position_history.length === 0) {
    empty.style.display = "block";
    wrap.style.display = "none";
    return;
  }

  empty.style.display = "none";
  wrap.style.display = "block";

  // Backfill lap 0 (grid position) for sessions saved before lap-0 support.
  const startPos =
    currentData.starting_position ?? currentData.starting_pos ?? null;
  if (
    startPos &&
    rs.position_history.length &&
    rs.position_history[0].lap !== 0
  ) {
    rs.position_history.unshift({ lap: 0, position: Number(startPos) });
  }
  (rs.podium || []).forEach((p) => {
    if (p.history?.length && p.history[0].lap !== 0 && p.history[0].lap === 1) {
      // Keep podium aligned visually; reuse lap-1 position as lap-0 fallback.
      p.history.unshift({ lap: 0, position: p.history[0].position });
    }
  });

  // Headline
  const start = rs.position_history[0]?.position;
  const end = rs.position_history[rs.position_history.length - 1]?.position;
  const gained = (start ?? 0) - (end ?? 0);
  const headline = document.getElementById("raceStoryHeadline");
  const badges = getSessionBadges(currentData);
  const fl = rs.fastest_lap;
  const fmtFl = (ms) => {
    if (!ms) return "";
    const m = Math.floor(ms / 60000);
    const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
    return `${m}:${s}`;
  };
  if (headline) {
    headline.innerHTML = `
      <span class="rs-pill"><b>${rs.player_name}</b></span>
      <span class="rs-pill">Start P${start ?? "?"}</span>
      <span class="rs-pill">Finish P${end ?? "?"}</span>
      <span class="rs-pill ${gained > 0 ? "rs-pos" : gained < 0 ? "rs-neg" : ""}">
        ${gained > 0 ? "▲ +" + gained : gained < 0 ? "▼ " + gained : "—"} positions
      </span>
      <span class="rs-pill">Overtakes made ${(rs.overtakes_made || []).length}</span>
      <span class="rs-pill">Lost ${(rs.overtakes_suffered || []).length}</span>
      ${badges && badges.grandSlam ? `<span class="rs-pill rs-grand-slam">👑 GRAND SLAM</span>` : ""}
    `;
  }

  // Render each panel independently so one bad panel (e.g. red-flag gaps
  // in lap data) can't blank the whole Race Story.
  rs.overtakes_made = rs.overtakes_made || [];
  rs.overtakes_suffered = rs.overtakes_suffered || [];
  const safe = (name, fn) => {
    try { localStorage.setItem("f1.lastRenderStep", `rs-${name}@${Date.now()}`); } catch {}
    try { fn(); } catch (err) { console.error(`[race-story] ${name} failed`, err); }
  };
  safe("position", () => renderPositionChart(rs));
  safe("overtakes", () => renderOvertakesChart(rs));
  safe("stints", () => renderStintStrip());
  safe("damage", () => renderDamageSection());
  safe("topspeed", () => renderTopSpeedList(rs));
  safe("classification", () => renderFinalClassification(rs));
  safe("compare", () => renderCompareTab());
}


function renderFinalClassification(rs) {
  const el = document.getElementById("finalClassification");
  if (!el) return;
  const rawList = rs.classification || [];
  if (!rawList.length) {
    el.innerHTML = `<div class="race-story-empty">No classification data.</div>`;
    return;
  }
  // Sort: finishers first (by position asc), then DNFs at the bottom (by laps desc)
  const isDnfEntry = (e) => e.is_dnf || (e.status && !/FINISHED/i.test(e.status));
  const finishers = rawList
    .filter((e) => !isDnfEntry(e))
    .sort((a, b) => (parseInt(a.position) || 999) - (parseInt(b.position) || 999));
  const dnfs = rawList
    .filter(isDnfEntry)
    .sort((a, b) => (b.laps || 0) - (a.laps || 0));
  const list = [...finishers, ...dnfs];
  const fl = rs.fastest_lap;
  const flName = fl ? (fl.name || "").toUpperCase() : "";
  const leader = list[0];
  const fmtGap = (sec) => {
    if (!isFinite(sec) || sec <= 0) return "—";
    if (sec < 60) return `+${sec.toFixed(3)}`;
    const m = Math.floor(sec / 60);
    const s = (sec - m * 60).toFixed(3).padStart(6, "0");
    return `+${m}:${s}`;
  };

  const rows = list
    .map((e, i) => {
      const isLeader = i === 0;
      const isPlayer = e.name === (rs.player_name || "").toUpperCase();
      const isFL = flName && e.name === flName;
      const dnf = e.is_dnf || (e.status && !/FINISHED/i.test(e.status));
      let gapLeader = "—";
      let gapNext = "—";
      if (isLeader) {
        gapLeader = "LEADER";
        gapNext = "—";
      } else if (dnf) {
        gapLeader = e.status || "DNF";
        gapNext = "—";
      } else if (e.laps < leader.laps) {
        const lapDiff = leader.laps - e.laps;
        gapLeader = `+${lapDiff} lap${lapDiff > 1 ? "s" : ""}`;
        const prev = list[i - 1];
        if (prev && prev.laps > e.laps) {
          const d = prev.laps - e.laps;
          gapNext = `+${d} lap${d > 1 ? "s" : ""}`;
        } else if (prev) {
          gapNext = fmtGap(e.time_s - prev.time_s);
        }
      } else {
        gapLeader = fmtGap(e.time_s - leader.time_s);
        const prev = list[i - 1];
        gapNext = prev ? fmtGap(e.time_s - prev.time_s) : "—";
      }
      const color = teamColorFor(e.team) || "#444";
      const pos = e.position;
      const posClass =
        dnf ? "dnf" : pos === 1 ? "p1" : pos === 2 ? "p2" : pos === 3 ? "p3" : "";
      const posLabel = dnf ? "DNF" : pos;
      return `<tr class="fc-row${isPlayer ? " is-player" : ""}${isFL ? " is-fl" : ""}${dnf ? " is-dnf" : ""}" style="--team-color:${color};">
        <td class="fc-pos"><span class="fc-pos-pill ${posClass}">${posLabel}</span></td>
        <td class="fc-driver">
          <span class="fc-name">${e.name}${isFL ? ' <span class="fc-fl-badge" title="Fastest Lap">FL</span>' : ""}</span>
          <span class="fc-team">${e.team}</span>
        </td>
        <td class="fc-laps">${e.laps}</td>
        <td class="fc-time">${e.time_str || (dnf ? (e.status || "—") : "—")}</td>
        <td class="fc-gap">${gapLeader}</td>
        <td class="fc-gap">${gapNext}</td>
        <td class="fc-best">${e.best_lap_str || "—"}</td>
        <td class="fc-pits">${e.pits}</td>
        <td class="fc-pts">${e.points}</td>
      </tr>`;
    })
    .join("");

  const flBanner = fl
    ? `<div class="fc-fl-banner">
        <span class="fc-fl-chip">⚡ FASTEST LAP</span>
        <span class="fc-fl-driver">${(fl.name || "").toUpperCase()}</span>
        ${fl.lap_time_str ? `<span class="fc-fl-time">${fl.lap_time_str}</span>` : ""}
        ${fl.lap ? `<span class="fc-fl-meta">Lap ${fl.lap}</span>` : ""}
      </div>`

    : "";

  el.innerHTML = `
    ${flBanner}
    <table class="fc-table">
      <thead>
        <tr>
          <th>Pos</th>
          <th>Driver</th>
          <th>Laps</th>
          <th>Time</th>
          <th>Gap (Leader)</th>
          <th>Interval</th>
          <th>Best Lap</th>
          <th>Pits</th>
          <th>Pts</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function renderPositionChart(rs) {
  const ctx = document.getElementById("positionChart");
  if (!ctx) return;
  if (charts.positionChart) charts.positionChart.destroy();

  const labels = rs.position_history.map((p) => p.lap);
  const datasets = [
    {
      label: rs.player_name,
      data: rs.position_history.map((p) => p.position),
      borderColor: "#e10600",
      backgroundColor: "rgba(225, 6, 0, 0.12)",
      borderWidth: 3,
      tension: 0.25,
      pointRadius: 0,
      pointHoverRadius: 5,
      fill: false,
      order: 0,
    },
  ];

  rs.podium.forEach((p) => {
    const color = teamColorFor(p.team);
    datasets.push({
      label: `${p.name} (P${p.final})`,
      data: p.history.map((h) => h.position),
      borderColor: color,
      backgroundColor: color + "22",
      borderWidth: 1.5,
      borderDash: [4, 4],
      tension: 0.2,
      pointRadius: 0,
      pointHoverRadius: 4,
      fill: false,
      order: 1,
    });
  });

  const maxPos = Math.max(
    ...rs.position_history.map((p) => p.position),
    ...rs.podium.flatMap((p) => p.history.map((h) => h.position)),
    5,
  );

  charts.positionChart = new Chart(ctx.getContext("2d"), {
    type: "line",
    data: { labels, datasets },
    plugins: [pitLinesPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } },
        pitLines: { laps: getPlayerPitLaps() },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: P${ctx.parsed.y}`,
          },
        },
      },
      scales: {
        x: { title: { display: true, text: "Lap" }, min: 0, ticks: { stepSize: 1, precision: 0 } },
        y: {
          reverse: true,
          min: 1,
          max: maxPos,
          ticks: { stepSize: 1, precision: 0 },
          title: { display: true, text: "Position" },
        },
      },
    },
  });
}

function renderOvertakesChart(rs) {
  const ctx = document.getElementById("overtakesChart");
  if (!ctx) return;
  if (charts.overtakesChart) charts.overtakesChart.destroy();

  const lapMax = Math.max(
    ...rs.position_history.map((p) => p.lap),
    ...rs.overtakes_made.map((o) => o.lap),
    ...rs.overtakes_suffered.map((o) => o.lap),
    1,
  );
  const labels = Array.from({ length: lapMax }, (_, i) => i + 1);
  const made = labels.map(
    (l) => rs.overtakes_made.filter((o) => o.lap === l).length,
  );
  const suffered = labels.map(
    (l) => -rs.overtakes_suffered.filter((o) => o.lap === l).length,
  );

  charts.overtakesChart = new Chart(ctx.getContext("2d"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Overtakes Made",
          data: made,
          backgroundColor: "rgba(46, 204, 113, 0.85)",
          borderColor: "rgba(46, 204, 113, 1)",
          borderWidth: 1,
        },
        {
          label: "Positions Lost",
          data: suffered,
          backgroundColor: "rgba(225, 6, 0, 0.85)",
          borderColor: "rgba(225, 6, 0, 1)",
          borderWidth: 1,
        },
      ],
    },
    plugins: [pitLinesPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "bottom" },
        pitLines: { laps: getPlayerPitLaps() },
        tooltip: {
          callbacks: {
            label: (c) => {
              const lap = c.label;
              const list =
                c.datasetIndex === 0
                  ? rs.overtakes_made.filter((o) => String(o.lap) === String(lap))
                  : rs.overtakes_suffered.filter((o) => String(o.lap) === String(lap));
              const verb = c.datasetIndex === 0 ? "Passed" : "Lost to";
              return [
                `${c.dataset.label}: ${Math.abs(c.parsed.y)}`,
                ...list.map((o) => `  ${verb} ${o.opponent}`),
              ];
            },
          },
        },
      },
      scales: {
        x: { stacked: true, title: { display: true, text: "Lap" } },
        y: {
          stacked: true,
          ticks: {
            stepSize: 1,
            precision: 0,
            callback: (v) => Math.abs(v),
          },
          title: { display: true, text: "Count" },
        },
      },
    },
  });

  // Notable battles list
  const summaryEl = document.getElementById("overtakesSummary");
  if (summaryEl) {
    const counts = {};
    [...rs.overtakes_made, ...rs.overtakes_suffered].forEach((o) => {
      counts[o.opponent] = (counts[o.opponent] || 0) + 1;
    });
    const top = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    summaryEl.innerHTML =
      `<div class="rs-list-title">Most battled drivers</div>` +
      top
        .map(
          ([name, n]) =>
            `<div class="rs-list-row"><span>${name}</span><span class="rs-mono">${n}× exchange${n > 1 ? "s" : ""}</span></div>`,
        )
        .join("");
  }
}

const STRAT_SLUG_ALIASES = {
  las_vegas: "vegas",
  lasvegas: "vegas",
  yas_marina: "abu_dhabi",
  abu: "abu_dhabi",
  mexico_city: "mexico",
  interlagos: "brazil",
  sao_paulo: "brazil",
  qatar: "losail",
  austin: "texas",
};
function strategyTrackKey(name) {
  const base = (name || "").toLowerCase().trim().replace(/\s+/g, "_");
  return STRAT_SLUG_ALIASES[base] || base;
}
const STRAT_SHORT = { Soft: "S", Medium: "M", Hard: "H", Intermediate: "I", Wet: "W" };
let sharedStrategyMigration = null;

async function migrateOwnedStrategiesToShared(db) {
  if (sharedStrategyMigration) return sharedStrategyMigration;
  sharedStrategyMigration = (async () => {
    const { data } = await db.auth.getUser();
    const uid = data?.user?.id;
    if (!uid) return;
    const { error } = await db
      .from("tyre_strategies")
      .update({ career_slot: null })
      .eq("user_id", uid)
      .not("career_slot", "is", null);
    if (error) throw error;
  })().catch((error) => {
    sharedStrategyMigration = null;
    throw error;
  });
  return sharedStrategyMigration;
}

function currentStintsAsStrategy() {
  return (currentData?.stints || []).map((s) => ({
    compound: s["tyre-set-data"]?.["visual-tyre-compound"] || "Medium",
    start_lap: Number(s["start-lap"]) || 1,
    end_lap: Number(s["end-lap"]) || 1,
  }));
}

async function loadTrackStrategies() {
  const db = getSupabaseClient({ silent: true });
  if (!db || !currentData) return [];
  try {
    await migrateOwnedStrategiesToShared(db);
  } catch (error) {
    console.warn("Could not share older tyre strategies", error?.message || error);
  }
  const { data, error } = await db
    .from("tyre_strategies")
    .select("*")
    .eq("track_key", strategyTrackKey(currentData.track_name))
    .order("created_at", { ascending: true });
  if (error) {
    console.warn("Could not load tyre strategies", error.message);
    return [];
  }
  return data || [];
}

async function saveCurrentStintsAsStrategy() {
  const db = getSupabaseClient();
  if (!db) return alert("Database connection is still loading.");
  const stints = currentStintsAsStrategy();
  if (!stints.length) return;
  const seq = stints.map((s) => STRAT_SHORT[s.compound] || "?").join("-");
  const suggested = `${seq} (${currentData.category || "Race"})`;
  const name = prompt("Name this tyre strategy:", suggested);
  if (name === null) return;
  let uid = null;
  try {
    const { data } = await db.auth.getUser();
    uid = data?.user?.id || null;
  } catch (e) { /* ignore */ }
  if (!uid) return alert("Sign in to save strategies.");
  const { error } = await db.from("tyre_strategies").insert({
    user_id: uid,
    career_slot: null,
    track_key: strategyTrackKey(currentData.track_name),
    season: null,
    name: (name || "").trim() || suggested,
    notes: "",
    source: "race",
    stints,
  });
  if (error) return alert("Could not save strategy: " + error.message);
  renderStintStrip();
}

async function deleteTrackStrategy(id) {
  const db = getSupabaseClient();
  if (!db) return;
  if (!confirm("Delete this strategy?")) return;
  const { error } = await db.from("tyre_strategies").delete().eq("id", id);
  if (error) return alert("Could not delete: " + error.message);
  renderStintStrip();
}

async function renameTrackStrategy(id, current) {
  const db = getSupabaseClient();
  if (!db) return;
  const name = prompt("Rename strategy:", current || "");
  if (!name) return;
  const { error } = await db
    .from("tyre_strategies")
    .update({ name: name.trim(), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return alert("Could not rename: " + error.message);
  renderStintStrip();
}

function ensureStintStrategyToolbar(el) {
  let toolbar = el.nextElementSibling;
  if (!toolbar?.classList.contains("strategy-toolbar")) {
    toolbar = document.createElement("div");
    toolbar.id = "stintStrategyToolbar";
    toolbar.className = "strategy-toolbar";
    toolbar.innerHTML = `
      <div class="strategy-actions">
        <button type="button" class="strategy-add-btn" data-analyzer-click="saveCurrentStintsAsStrategy()">
          <span aria-hidden="true">+</span> Add as tyre strategy
        </button>
      </div>
      <div class="strategy-list" id="strategyList"></div>`;
    el.insertAdjacentElement("afterend", toolbar);
  }
  return toolbar;
}

function renderStintStrip() {
  const el = document.getElementById("stintStrip");
  if (!el) return;
  const toolbar = ensureStintStrategyToolbar(el);
  const addButton = toolbar.querySelector(".strategy-add-btn");
  const list = toolbar.querySelector("#strategyList");
  const stints = currentData?.stints || [];
  if (!stints.length) {
    el.innerHTML = `<div class="race-story-empty">No stint data available.</div>`;
    if (addButton) addButton.disabled = true;
  } else {
    if (addButton) addButton.disabled = false;
    const totalLaps = stints[stints.length - 1]["end-lap"] || 1;
    el.innerHTML = stints
      .map((s, i) => {
        const compound =
          s["tyre-set-data"]?.["visual-tyre-compound"] || "Medium";
        const len = (s["end-lap"] - s["start-lap"] + 1) / totalLaps * 100;
        const color = COMPOUND_FILL[compound] || "#888";
        return `<div class="stint-block" style="flex-basis:${len}%;background:${color};color:${compound === "Hard" || compound === "Medium" ? "#111" : "#fff"}" title="Stint ${i + 1}: ${compound} (L${s["start-lap"]}–L${s["end-lap"]})">
          <span class="stint-compound">${compound}</span>
          <span class="stint-laps">L${s["start-lap"]}–L${s["end-lap"]}</span>
        </div>`;
      })
      .join("");
  }

  loadTrackStrategies().then((rows) => {
    if (!list) return;
    if (!rows.length) {
      list.innerHTML = "";
      return;
    }
    list.innerHTML = rows
      .map((r) => {
        const parts = (r.stints || [])
          .map(
            (s) =>
              `<span class="strategy-seg" style="background:${COMPOUND_FILL[s.compound] || "#888"};color:${s.compound === "Hard" || s.compound === "Medium" ? "#111" : "#fff"}">${STRAT_SHORT[s.compound] || "?"} ${s.start_lap}–${s.end_lap}</span>`,
          )
          .join("");
        return `<div class="strategy-row">
          <div class="strategy-segs">${parts}</div>
          <span class="strategy-name">${r.name || ""}</span>
          <button type="button" class="strategy-mini" title="Rename" data-analyzer-click="renameTrackStrategy('${r.id}', ${JSON.stringify(r.name || "").replace(/"/g, "&quot;")})">✏️</button>
          <button type="button" class="strategy-mini" title="Delete" data-analyzer-click="deleteTrackStrategy('${r.id}')">×</button>
        </div>`;
      })
      .join("");
  });
}

function renderTopSpeedList(rs) {
  const el = document.getElementById("topSpeedList");
  if (!el) return;
  const top = rs.speed_traps || [];
  if (!top.length) {
    el.innerHTML = `<div class="race-story-empty">No speed-trap data.</div>`;
    return;
  }
  const leader = top[0].kmph;
  const header = `<div class="speed-row speed-row-head">
      <span class="speed-rank">#</span>
      <span class="speed-name">Driver</span>
      <span class="speed-team">Team</span>
      <span class="speed-val">Top Speed</span>
      <span class="speed-bar-cell">Relative</span>
      <span class="speed-delta">Δ Leader</span>
    </div>`;
  const rows = top
    .map((s, i) => {
      const isPlayer = s.name === rs.player_name;
      const delta = s.kmph - leader;
      const pct = Math.max(20, Math.round((s.kmph / leader) * 100));
      const barColor = isPlayer ? "#e10600" : teamColorFor(s.team);
      return `<div class="speed-row${isPlayer ? " is-player" : ""}">
        <span class="speed-rank">${i + 1}</span>
        <span class="speed-name">${s.name}</span>
        <span class="speed-team" style="color:${teamColorFor(s.team)}">${normalizeTeamName(s.team)}</span>
        <span class="speed-val">${s.kmph} km/h</span>
        <span class="speed-bar-cell"><span class="speed-bar" style="width:${pct}%;background:${barColor}"></span></span>
        <span class="speed-delta">${delta === 0 ? "—" : delta + " km/h"}</span>
      </div>`;
    })
    .join("");
  el.innerHTML = header + rows;
}

function renderDamageSection() {
  const el = document.getElementById("damageSection");
  if (!el) return;
  const laps = (currentData?.lap_history || []).filter((l) => l && l.damage);
  if (!laps.length) {
    el.innerHTML = `<div class="race-story-empty">No per-lap damage data available. Re-upload the race JSON to view damage progression.</div>`;
    return;
  }
  const components = [
    ["fl_wing", "FL Wing", "#e10600"],
    ["fr_wing", "FR Wing", "#ff6b35"],
    ["rear_wing", "Rear Wing", "#f4d03f"],
    ["floor", "Floor", "#9b59b6"],
    ["diffuser", "Diffuser", "#3498db"],
    ["sidepod", "Sidepod", "#2ecc71"],
    ["gearbox", "Gearbox", "#e67e22"],
    ["engine", "Engine", "#c0392b"],
  ];
  // Only show components that had non-zero damage at some point
  const active = components.filter(([k]) => laps.some((l) => (l.damage[k] || 0) > 0));
  const finalLap = laps[laps.length - 1];
  const finals = components.map(([k, label, c]) => ({
    key: k, label, color: c, value: finalLap.damage[k] || 0,
  }));
  const pills = finals
    .map((f) => `<span class="damage-pill" style="border-color:${f.color};color:${f.value > 0 ? f.color : "var(--secondary-text)"}">
      <b>${f.label}</b> ${f.value}%
    </span>`)
    .join("");
  let chartWrap = "";
  if (active.length) {
    chartWrap = `<div class="rs-canvas-wrap" style="margin-top:12px"><canvas id="damageChart"></canvas></div>`;
  } else {
    chartWrap = `<div class="race-story-empty" style="margin-top:12px">No damage taken this race — clean drive!</div>`;
  }
  // System faults (DRS stuck closed, ERS fault) — telemetry only records these
  // when the game actually flags a fault; older uploads will simply show none.
  const drsLaps = laps.filter((l) => l.damage.drs_fault).map((l) => l.lap);
  const ersLaps = laps.filter((l) => l.damage.ers_fault).map((l) => l.lap);
  const faultPills = [];
  if (drsLaps.length) {
    faultPills.push(`<span class="damage-pill" style="border-color:#e10600;color:#e10600" title="Active Aero fault (wing did not open/close) on laps: ${drsLaps.join(", ")}"><b>⚠ Active Aero Fault</b> laps ${drsLaps[0]}${drsLaps.length > 1 ? "–" + drsLaps[drsLaps.length - 1] : ""}</span>`);
  }
  if (ersLaps.length) {
    faultPills.push(`<span class="damage-pill" style="border-color:#f4d03f;color:#f4d03f" title="ERS fault on laps: ${ersLaps.join(", ")}"><b>⚠ ERS Fault</b> laps ${ersLaps[0]}${ersLaps.length > 1 ? "–" + ersLaps[ersLaps.length - 1] : ""}</span>`);
  }
  const faultsHtml = faultPills.length ? `<div class="damage-pills" style="margin-bottom:8px">${faultPills.join("")}</div>` : "";
  el.innerHTML = `${faultsHtml}<div class="damage-pills">${pills}</div>${chartWrap}`;
  if (active.length) {
    const ctx = document.getElementById("damageChart");
    if (ctx) {
      if (charts.damageChart) charts.damageChart.destroy();
      charts.damageChart = new Chart(ctx.getContext("2d"), {
        type: "line",
        data: {
          labels: laps.map((l) => l.lap),
          datasets: active.map(([k, label, color]) => ({
            label,
            data: laps.map((l) => l.damage[k] || 0),
            borderColor: color,
            backgroundColor: color + "33",
            tension: 0.25,
            pointRadius: 0,
            borderWidth: 2,
          })),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
          scales: {
            y: { beginAtZero: true, max: 100, title: { display: true, text: "Damage %" } },
            x: { title: { display: true, text: "Lap" } },
          },
          plugins: { legend: { position: "bottom" } },
        },
      });
    }
  }
}

// ==================== COMPARE TAB ====================

function fmtLapMs(ms) {
  if (!ms || ms <= 0) return "—";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}


function renderCompareTab() {
  const empty = document.getElementById("compareEmpty");
  const wrap = document.getElementById("compareContent");
  if (!empty || !wrap) return;
  const rs = currentData?.race_story;
  const dlt = Array.isArray(rs?.driver_lap_times)
    ? rs.driver_lap_times.filter((d) => d && typeof d === "object")
    : [];
  const playerName = (rs?.player_name || currentData?.driver_name || "").toUpperCase();
  const playerEntry = dlt.find((d) => d.name === playerName);
  const playerLaps = Array.isArray(playerEntry?.laps) ? playerEntry.laps : [];
  const others = dlt.filter(
    (d) =>
      d.name !== playerName &&
      Array.isArray(d.laps) &&
      d.laps.some((lap) => lap?.ms > 0),
  );
  if (!playerEntry || !playerLaps.length || !others.length) {
    empty.style.display = "block";
    wrap.style.display = "none";
    return;
  }
  empty.style.display = "none";
  wrap.style.display = "block";

  const select = document.getElementById("compareDriverSelect");
  if (!select) return;
  // Save previous selection
  const prev = select.value;
  select.innerHTML = others
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => `<option value="${d.name}">${d.name} — ${normalizeTeamName(d.team)}</option>`)
    .join("");
  if (prev && others.some((d) => d.name === prev)) select.value = prev;
  if (!select.dataset.bound) {
    select.dataset.bound = "1";
    select.addEventListener("change", () => renderCompareCharts(playerEntry, select.value));
  }
  renderCompareCharts(playerEntry, select.value);
}

function renderCompareCharts(playerEntry, opponentName) {
  const rs = currentData?.race_story;
  const dlt = Array.isArray(rs?.driver_lap_times)
    ? rs.driver_lap_times.filter((d) => d && typeof d === "object")
    : [];
  const opp = dlt.find((d) => d.name === opponentName);
  if (!opp) return;

  const playerLaps = Array.isArray(playerEntry?.laps) ? playerEntry.laps : [];
  const opponentLaps = Array.isArray(opp.laps) ? opp.laps : [];
  const maxLaps = Math.max(playerLaps.length, opponentLaps.length);
  const labels = [];
  const youMs = [];
  const oppMs = [];
  const deltas = [];
  for (let i = 0; i < maxLaps; i++) {
    labels.push(i + 1);
    const yl = playerLaps[i];
    const ol = opponentLaps[i];
    const y = yl && yl.ms > 0 ? yl.ms : null;
    const o = ol && ol.ms > 0 ? ol.ms : null;
    youMs.push(y);
    oppMs.push(o);
    deltas.push(y !== null && o !== null ? +((y - o) / 1000).toFixed(3) : null);
  }

  const validDeltas = deltas.filter((d) => d !== null);
  const avgDelta = validDeltas.length
    ? validDeltas.reduce((a, b) => a + b, 0) / validDeltas.length
    : 0;
  // Only count laps where BOTH drivers have a valid time, so the totals are
  // directly comparable and consistent with the average delta.
  let totalYou = 0;
  let totalOpp = 0;
  let commonLaps = 0;
  for (let i = 0; i < maxLaps; i++) {
    if (youMs[i] && oppMs[i]) {
      totalYou += youMs[i];
      totalOpp += oppMs[i];
      commonLaps++;
    }
  }
  const summary = document.getElementById("compareSummary");
  if (summary) {
    const diff = (totalYou - totalOpp) / 1000;
    const avgDeltaClass =
      avgDelta < 0
        ? "compare-result-faster"
        : avgDelta > 0
          ? "compare-result-slower"
          : "compare-result-even";
    const totalDeltaClass =
      diff < 0
        ? "compare-result-faster"
        : diff > 0
          ? "compare-result-slower"
          : "compare-result-even";
    summary.innerHTML = `Avg Δ (You − Opp.): <b class="${avgDeltaClass}">${avgDelta > 0 ? "+" : ""}${avgDelta.toFixed(3)}s</b> · Total over ${commonLaps} common lap${commonLaps === 1 ? "" : "s"}: <b>${fmtLapMs(totalYou)}</b> vs <b>${fmtLapMs(totalOpp)}</b> (<b class="${totalDeltaClass}">${diff > 0 ? "+" : ""}${diff.toFixed(3)}s</b>)`;
  }

  const playerColor = "#ff5b56";
  const oppColor = getComparisonDriverColor(opp);
  const thYou = document.getElementById("compareThYou");
  const thOpp = document.getElementById("compareThOpp");
  if (thYou) {
    thYou.textContent = `You (${playerEntry.name})`;
    thYou.style.color = playerColor;
    thYou.style.borderBottomColor = playerColor;
  }
  if (thOpp) {
    thOpp.textContent = opp.name;
    thOpp.style.color = oppColor;
    thOpp.style.borderBottomColor = oppColor;
  }
  const opponentLegend = document.querySelector(".compare-opponent-key");
  if (opponentLegend) opponentLegend.style.color = oppColor;

  // Delta bar chart
  const deltaCtx = document.getElementById("compareDeltaChart");
  if (deltaCtx) {
    if (charts.compareDeltaChart) charts.compareDeltaChart.destroy();
    charts.compareDeltaChart = new Chart(deltaCtx.getContext("2d"), {
      type: "bar",
      data: {
        labels,
        datasets: [{
          label: "Delta (s) — negative = you were faster",
          data: deltas,
          backgroundColor: deltas.map((d) =>
            d === null
              ? "rgba(120,120,120,0.4)"
              : d < 0
                ? "rgba(74,222,128,0.95)"
                : d > 0
                  ? "rgba(255,87,87,0.95)"
                  : "rgba(226,232,240,0.8)",
          ),
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { title: { display: true, text: "Δ seconds" } },
          x: { title: { display: true, text: "Lap" } },
        },
        plugins: { legend: { display: false } },
      },
    });
  }

  // Overlay line chart
  const overlayCtx = document.getElementById("compareOverlayChart");
  if (overlayCtx) {
    if (charts.compareOverlayChart) charts.compareOverlayChart.destroy();
    // Keep the player fixed in red and use the opponent's saved palette color.
    charts.compareOverlayChart = new Chart(overlayCtx.getContext("2d"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: `You (${playerEntry.name})`,
            data: youMs.map((v) => (v ? +(v / 1000).toFixed(3) : null)),
            borderColor: playerColor,
            backgroundColor: playerColor + "33",
            tension: 0.2,
            spanGaps: true,
            borderWidth: 3,
            pointRadius: 2,
            pointHoverRadius: 5,
            pointBackgroundColor: playerColor,
          },
          {
            label: opp.name,
            data: oppMs.map((v) => (v ? +(v / 1000).toFixed(3) : null)),
            borderColor: oppColor,
            backgroundColor: oppColor + "33",
            tension: 0.2,
            spanGaps: true,
            borderWidth: 3,
            pointRadius: 2,
            pointHoverRadius: 5,
            pointBackgroundColor: oppColor,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        scales: {
          y: {
            title: { display: true, text: "Lap time (m:ss.mmm)" },
            ticks: { callback: (v) => fmtLapMs(Number(v) * 1000) },
          },
          x: { title: { display: true, text: "Lap" } },
        },
        plugins: {
          legend: { position: "bottom" },
          tooltip: {
            callbacks: {
              label: (c) => `${c.dataset.label}: ${fmtLapMs(Number(c.parsed.y) * 1000)}`,
            },
          },
        },
      },
    });
  }

  // Table
  const tbody = document.getElementById("compareTableBody");
  if (tbody) {
    tbody.innerHTML = labels
      .map((lap, i) => {
        const d = deltas[i];
        const cls =
          d === null
            ? ""
            : d < 0
              ? "delta-pos"
              : d > 0
                ? "delta-neg"
                : "delta-even";
        return `<tr>
          <td class="text-center">${lap}</td>
          <td class="text-center" style="color:${playerColor}">${fmtLapMs(youMs[i])}</td>
          <td class="text-center" style="color:${oppColor}">${fmtLapMs(oppMs[i])}</td>
          <td class="text-center ${cls}">${d === null ? "—" : (d > 0 ? "+" : "") + d.toFixed(3)}</td>
        </tr>`;
      })
      .join("");
  }
}

function renderPaceDeltaChart() {
  const ctx = document.getElementById("paceDeltaChart");
  if (!ctx) return;
  if (charts.paceDeltaChart) charts.paceDeltaChart.destroy();

  const rs = currentData?.race_story;
  if (!rs || !rs.pace_delta || rs.pace_delta.length === 0) {
    const c = ctx.getContext("2d");
    c.clearRect(0, 0, ctx.width, ctx.height);
    c.fillStyle = "#888";
    c.font = "13px sans-serif";
    c.textAlign = "center";
    c.fillText(
      "Pace-vs-field requires a freshly uploaded race JSON.",
      ctx.width / 2,
      ctx.height / 2,
    );
    return;
  }

  const labels = rs.pace_delta.map((p) => p.lap);
  const data = rs.pace_delta.map((p) => +(p.delta_ms / 1000).toFixed(3));
  const colors = data.map((v) =>
    v < 0 ? "rgba(46, 204, 113, 0.85)" : "rgba(225, 6, 0, 0.85)",
  );

  charts.paceDeltaChart = new Chart(ctx.getContext("2d"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Δ vs field median (s)",
          data,
          backgroundColor: colors,
          borderWidth: 0,
        },
      ],
    },
    plugins: [pitLinesPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        pitLines: { laps: getPlayerPitLaps() },
        tooltip: {
          callbacks: {
            label: (c) =>
              `${c.parsed.y > 0 ? "+" : ""}${c.parsed.y.toFixed(3)} s vs median`,
          },
        },
      },
      scales: {
        x: { title: { display: true, text: "Lap" } },
        y: {
          title: { display: true, text: "Δ seconds (− = faster)" },
          grid: {
            color: (ctx) =>
              ctx.tick.value === 0
                ? "rgba(255,255,255,0.5)"
                : "rgba(255,255,255,0.16)",
          },
        },
      },
    },
  });
}

// Global floating tooltip for .hint-icon elements (escapes overflow:hidden parents)
(function initHintTooltip() {
  let tipEl = null;
  function ensureEl() {
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.id = "global-hint-tooltip";
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  function position(target) {
    const el = ensureEl();
    const r = target.getBoundingClientRect();
    el.style.left = "0px";
    el.style.top = "0px";
    const tw = el.offsetWidth;
    const th = el.offsetHeight;
    let left = r.left + r.width / 2 - tw / 2;
    let top = r.top - th - 8;
    if (top < 8) top = r.bottom + 8;
    left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
    el.style.left = left + "px";
    el.style.top = top + "px";
  }
  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest(".hint-icon");
    if (!t) return;
    const el = ensureEl();
    el.textContent = t.getAttribute("data-tooltip") || "";
    el.classList.add("show");
    position(t);
  });
  document.addEventListener("mouseout", (e) => {
    const t = e.target.closest(".hint-icon");
    if (!t) return;
    if (tipEl) tipEl.classList.remove("show");
  });
  window.addEventListener("scroll", () => { if (tipEl) tipEl.classList.remove("show"); }, true);
})();

// Sidebar collapse toggle + mobile drawer behavior
(function () {
  const MOBILE_BP = 880;
  const isMobile = () => window.matchMedia(`(max-width: ${MOBILE_BP}px)`).matches;

  const apply = (collapsed) => {
    document.getElementById("appShell")?.classList.toggle("sidebar-collapsed", collapsed);
    // On mobile, "collapsed" also means the drawer is closed
    if (isMobile()) {
      document.body.classList.toggle("sidebar-drawer-open", !collapsed);
    } else {
      document.body.classList.remove("sidebar-drawer-open");
    }
    try { localStorage.setItem("sidebarCollapsed", collapsed ? "1" : "0"); } catch (e) {}
  };

  const closeDrawer = () => apply(true);

  document.addEventListener("DOMContentLoaded", () => {
    // On mobile, always start with the drawer closed regardless of prior state
    const stored = (() => { try { return localStorage.getItem("sidebarCollapsed") === "1"; } catch (e) { return false; }})();
    const initial = isMobile() ? true : stored;
    apply(initial);

    document.getElementById("sidebarToggle")?.addEventListener("click", () => {
      const collapsed = !document.getElementById("appShell")?.classList.contains("sidebar-collapsed");
      apply(collapsed);
    });
    document.getElementById("sidebarExpand")?.addEventListener("click", () => apply(false));
    document.getElementById("sidebarBackdrop")?.addEventListener("click", closeDrawer);

    // Close drawer on Escape
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.body.classList.contains("sidebar-drawer-open")) closeDrawer();
    });

    // On mobile: tapping a session row or season box should close the drawer
    document.addEventListener("click", (e) => {
      if (!isMobile()) return;
      if (!document.body.classList.contains("sidebar-drawer-open")) return;
      const t = e.target.closest(".session-row, .season-box, .session-card");
      if (t && !e.target.closest(".delete-btn")) {
        // small delay so the click handler runs first
        setTimeout(closeDrawer, 60);
      }
    });

    // Auto-scroll the active section tab into view on mobile
    const scrollActiveTab = () => {
      const bar = document.querySelector(".collapsible-tabs.sticky-tabs");
      const active = bar?.querySelector(".section-tab.active");
      if (!bar || !active) return;
      const offset = active.offsetLeft - bar.clientWidth / 2 + active.clientWidth / 2;
      bar.scrollTo({ left: Math.max(0, offset), behavior: "smooth" });
    };
    document.querySelectorAll(".section-tab").forEach((t) => {
      t.addEventListener("click", () => setTimeout(scrollActiveTab, 30));
    });
    setTimeout(scrollActiveTab, 300);

    // React to viewport changes (rotation, resize)
    let wasMobile = isMobile();
    window.addEventListener("resize", () => {
      const nowMobile = isMobile();
      if (nowMobile !== wasMobile) {
        wasMobile = nowMobile;
        // Reset drawer state on breakpoint crossing
        if (nowMobile) apply(true);
        else {
          document.body.classList.remove("sidebar-drawer-open");
          apply(stored);
        }
      }
    });
  });
})();


/* ---------------------------------------------------------------
   Starting Grid
   Builds the weekend's grid from (a) stored grid positions when the
   telemetry carried them, or (b) the qualifying segments for the
   weekend (Q3 → P1-10, Q2 → P11-16, Q1 → the rest).
---------------------------------------------------------------- */
function hasGridPenalty(entry, entries, qualiPos) {
  const qualifiedPosition = qualiPos.get(entry.name);
  return !!(
    qualifiedPosition &&
    entry.position > qualifiedPosition &&
    entries.some((other) => {
      const otherQualifyingPosition = qualiPos.get(other.name);
      return (
        otherQualifyingPosition &&
        otherQualifyingPosition > qualifiedPosition &&
        other.position < entry.position
      );
    })
  );
}

function buildStartingGridData() {
  if (!currentData) return [];
  const teams = getTeamsForSeason(currentData.season);
  const currentTrack = normalizeTrackName(currentData.track_name);

  // Prefer the race (or sprint) file of the same weekend — its lap-0 order is
  // the real starting grid, penalties included.
  const weekendRace = (allSessions || []).find(
    (s) =>
      normalizeTrackName(s.track_name) === currentTrack &&
      s.season === currentData.season &&
      (s.category === "Race" || s.category === "Sprint") &&
      s.race_story &&
      Array.isArray(s.race_story.starting_grid) &&
      s.race_story.starting_grid.length,
  );

  const rs =
    (currentData.race_story &&
    Array.isArray(currentData.race_story.starting_grid) &&
    currentData.race_story.starting_grid.length
      ? currentData.race_story
      : null) || weekendRace?.race_story;

  if (rs && Array.isArray(rs.starting_grid) && rs.starting_grid.length) {
    // Compare against the weekend's qualifying order. A driver is only marked
    // as penalised when someone who qualified BEHIND them starts AHEAD of them
    // — drivers who simply moved up because others dropped are not flagged.
    const qualiPos = new Map();
    gridFromQualiFor(weekendRace || currentData, teams).forEach((q) =>
      qualiPos.set(q.name, q.position),
    );

    const entries = [...rs.starting_grid]
      .filter((e) => e && e.position > 0 && e.name)
      .sort((a, b) => a.position - b.position)
      .map((e) => ({
        position: Number(e.position),
        name: String(e.name).toUpperCase(),
        team: teamForDriver(teams, e.name, currentData.season, e.team) || "Unassigned",
        time: e.lap_time_str || "",
        source: "Race start (lap 0)",
      }));

    entries.forEach((entry) => {
      entry.penalty = hasGridPenalty(entry, entries, qualiPos);
    });

    return entries;
  }


  // Fallback: rebuild from qualifying segments of the same weekend
  return gridFromQualiFor(currentData, teams);
}

// Rebuild a grid for `session` from the qualifying (or sprint shootout)
// telemetry saved for the same weekend.
function gridFromQualiFor(session, teamsMap) {
  if (!session) return [];
  const teams =
    teamsMap ||
    getTeamsForSeason(session.season);
  const isSprintish =
    session.category === "Sprint" || session.category === "Sprint Shootout";
  const targetCat = isSprintish ? "Sprint Shootout" : "Qualifying";
  const currentNormalized = normalizeTrackName(session.track_name);
  const qualiSessions = (allSessions || []).filter(
    (s) =>
      normalizeTrackName(s.track_name) === currentNormalized &&
      s.season === session.season &&
      s.category === targetCat &&
      Array.isArray(s.results) &&
      s.results.length,
  );
  if (!qualiSessions.length) return [];

  const rank = (s) => {
    const t = String(s.session_type || "").toLowerCase();
    if (/3/.test(t)) return 3;
    if (/2/.test(t)) return 2;
    return 1;
  };
  // Highest segment first so it wins the top slots
  const ordered = [...qualiSessions].sort((a, b) => rank(b) - rank(a));

  const byPos = new Map();
  const taken = new Set();
  ordered.forEach((qs) => {
    const label = qs.session_type || qs.category || "Qualifying";
    [...qs.results]
      .map((r) => ({ ...r, pos: parseInt(r.position) }))
      .filter((r) => r.pos > 0 && r.name)
      .sort((a, b) => a.pos - b.pos)
      .forEach((r) => {
        const name = String(r.name).toUpperCase();
        if (taken.has(name)) return;
        if (byPos.has(r.pos)) return;
        taken.add(name);
        byPos.set(r.pos, {
          position: r.pos,
          name,
          team: teamForDriver(teams, r.name, qs.season, r.team) || "Unassigned",
          time: r.best_lap && r.best_lap !== "N/A" ? r.best_lap : "",
          source: label,
        });
      });
  });

  return Array.from(byPos.values()).sort((a, b) => a.position - b.position);
}

// One-shot backfill: older saved races were stored before starting grids were
// captured. Rebuild those from the weekend's qualifying data and persist them
// so every Grand Prix has a Starting Grid.
let _gridBackfillDone = false;
async function backfillStartingGrids() {
  if (_gridBackfillDone) return;
  _gridBackfillDone = true;
  const db = typeof getSupabaseClient === "function" ? getSupabaseClient() : null;
  let changed = 0;

  for (const s of allSessions || []) {
    if (s.category !== "Race" && s.category !== "Sprint") continue;
    const rs = s.race_story;
    if (!rs) continue;
    if (Array.isArray(rs.starting_grid) && rs.starting_grid.length) continue;

    const grid = gridFromQualiFor(s)
      .filter((e) => e.position > 0 && e.name)
      .map((e) => ({ position: e.position, name: e.name, team: e.team }));
    if (grid.length < 3) continue;

    rs.starting_grid = grid;
    changed++;
    if (db && s.id) {
      try {
        await db
          .from("telemetry_sessions")
          .update({ race_story: rs })
          .eq("id", s.id);
      } catch (err) {
        console.warn("grid backfill save failed", err);
      }
    }
  }

  if (changed) {
    try {
      renderStartingGrid();
    } catch (_) {}
  }
}

function renderStartingGrid() {
  const section = document.getElementById("section-grid");
  const container = document.getElementById("startingGridContainer");
  if (!section || !container) return;

  const rows = buildStartingGridData();
  const playerName = String(currentData?.driver_name || "").toUpperCase();

  if (!rows.length) {
    container.innerHTML = `<div class="race-story-empty">No grid available for this weekend yet — upload the qualifying (or sprint shootout) telemetry to build it.</div>`;
    return;
  }

  const sourceLabel = rows[0].source || "";
  const tiles = rows
    .map((r) => {
      const color = teamColorFor(r.team) || "#444";
      const isPlayer = playerName && r.name === playerName;
      const side = r.position % 2 === 1 ? "left" : "right";
      return `<div class="sg-slot sg-${side}${isPlayer ? " is-player" : ""}" style="--team-color:${color}">
        <div class="sg-pos">P${r.position}</div>
        <div class="sg-info">
          <div class="sg-name">${r.name}${r.penalty ? `<span class="sg-pen" title="Grid penalty applied">PEN</span>` : ""}</div>
          <div class="sg-team">${r.team}</div>
        </div>
        <div class="sg-time">${r.time || "—"}</div>
      </div>`;
    })
    .join("");

  container.innerHTML = `
    <div class="sg-meta">
      <span class="sg-chip">🚦 ${rows.length} cars</span>
      ${sourceLabel ? `<span class="sg-chip">Source: ${sourceLabel}</span>` : ""}
    </div>
    <div class="sg-track">
      <div class="sg-grid">${tiles}</div>
      <div class="sg-startline">START / FINISH</div>
    </div>`;
}

// ---------------------------------------------------------------
// Season Progress: points + championship position across rounds
// ---------------------------------------------------------------
let progressScope = "drivers";
const progressHidden = { drivers: new Set(), teams: new Set() };
const progressBulkTouched = { drivers: false, teams: false };

function progressBuildSeries() {
  const scoring = allSessions
    .filter(
      (s) =>
        s.season === currentSeason &&
        ["race", "sprint"].includes((s.category || "").toLowerCase()),
    )
    .sort(sortSessionsByCalendar);
  if (!scoring.length) return null;

  const teams = getDriverTeams() || {};
  const labels = [];
  const driverPoints = {}; // name -> cumulative array
  const driverTotals = {};

  scoring.forEach((session, idx) => {
    const code = (session.track_code || session.track_name || "")
      .toString()
      .slice(0, 3)
      .toUpperCase();
    const kind = (session.category || "").toLowerCase() === "sprint" ? "S" : "R";
    labels.push(`R${idx + 1} ${code}${kind === "S" ? " (S)" : ""}`);

    const dnfSet = new Set();
    (session.race_story?.classification || []).forEach((e) => {
      const isDNF = e.is_dnf || (e.status && !/FINISHED/i.test(e.status));
      if (isDNF && e.name) dnfSet.add(String(e.name).toUpperCase());
    });

    (session.results || []).forEach((res) => {
      const name = res.name;
      if (!name) return;
      if (!driverTotals[name]) {
        driverTotals[name] = 0;
        driverPoints[name] = new Array(idx).fill(0);
      }
      const pos = parseInt(res.position);
      let pts = 0;
      if (!dnfSet.has(String(name).toUpperCase())) {
        pts =
          kind === "S"
            ? [0, 8, 7, 6, 5, 4, 3, 2, 1][pos] || 0
            : [0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1][pos] || 0;
      }
      driverTotals[name] += pts;
    });

    Object.keys(driverTotals).forEach((name) => {
      driverPoints[name] = driverPoints[name] || new Array(idx).fill(0);
      while (driverPoints[name].length < idx) driverPoints[name].push(0);
      driverPoints[name][idx] = driverTotals[name];
    });
  });

  const rounds = labels.length;
  Object.keys(driverPoints).forEach((n) => {
    while (driverPoints[n].length < rounds)
      driverPoints[n].push(driverPoints[n][driverPoints[n].length - 1] || 0);
  });

  // Team cumulative points
  const teamPoints = {};
  Object.keys(driverPoints).forEach((name) => {
    const team = teamForDriver(teams, name) || "Unassigned";
    if (!teamPoints[team]) teamPoints[team] = new Array(rounds).fill(0);
    for (let i = 0; i < rounds; i++) teamPoints[team][i] += driverPoints[name][i];
  });

  const toPositions = (map) => {
    const keys = Object.keys(map);
    const out = {};
    keys.forEach((k) => (out[k] = []));
    for (let i = 0; i < rounds; i++) {
      const ranked = keys
        .slice()
        .sort((a, b) => map[b][i] - map[a][i] || a.localeCompare(b));
      ranked.forEach((k, idx) => out[k].push(idx + 1));
    }
    return out;
  };

  // Driver styling: team colour, second driver of the team dashed
  const seenPerTeam = {};
  const driverStyle = {};
  Object.keys(driverPoints)
    .sort((a, b) => driverPoints[b][rounds - 1] - driverPoints[a][rounds - 1])
    .forEach((name) => {
      const team = teamForDriver(teams, name) || "Unassigned";
      seenPerTeam[team] = (seenPerTeam[team] || 0) + 1;
      driverStyle[name] = {
        color: teamColorFor(team),
        dash: seenPerTeam[team] > 1 ? [6, 5] : [],
      };
    });

  return {
    labels,
    drivers: {
      points: driverPoints,
      positions: toPositions(driverPoints),
      style: driverStyle,
    },
    teams: {
      points: teamPoints,
      positions: toPositions(teamPoints),
      style: Object.keys(teamPoints).reduce((acc, t) => {
        acc[t] = { color: teamColorFor(t), dash: [] };
        return acc;
      }, {}),
    },
  };
}

function progressDatasets(scope, series, kind) {
  const src = series[scope];
  const map = kind === "points" ? src.points : src.positions;
  const hidden = progressHidden[scope];
  return Object.keys(map)
    .sort((a, b) => src.points[b][series.labels.length - 1] - src.points[a][series.labels.length - 1])
    .map((key) => ({
      label: key,
      data: map[key],
      borderColor: src.style[key].color,
      backgroundColor: src.style[key].color,
      borderDash: src.style[key].dash,
      borderWidth: 2,
      pointRadius: 2,
      pointHoverRadius: 4,
      tension: 0.15,
      hidden: hidden.has(key),
    }));
}

function renderSeasonProgress() {
  const section = document.getElementById("section-progress");
  if (!section) return;
  const empty = document.getElementById("progressEmpty");
  const content = document.getElementById("progressContent");
  const series = progressBuildSeries();
  if (!series) {
    if (empty) empty.style.display = "block";
    if (content) content.style.display = "none";
    return;
  }
  if (empty) empty.style.display = "none";
  if (content) content.style.display = "block";

  section.querySelectorAll(".progress-scope").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.scope === progressScope);
    btn.onclick = () => {
      progressScope = btn.dataset.scope;
      renderSeasonProgress();
    };
  });

  const scope = progressScope;
  const src = series[scope];
  const keys = Object.keys(src.points).sort(
    (a, b) => src.points[b][series.labels.length - 1] - src.points[a][series.labels.length - 1],
  );

  // Default: all lines hidden until you explicitly choose who to display.
  if (!progressBulkTouched[scope] && progressHidden[scope].size === 0 && keys.length > 0) {
    keys.forEach((k) => progressHidden[scope].add(k));
  }


  const toggles = document.getElementById("progressToggles");
  if (toggles) {
    const bulk =
      `<button type="button" class="progress-chip progress-chip-bulk" data-bulk="show">Show all</button>` +
      `<button type="button" class="progress-chip progress-chip-bulk" data-bulk="hide">Hide all</button>`;
    toggles.innerHTML = bulk + keys
      .map((k) => {
        const st = src.style[k];
        const off = progressHidden[scope].has(k) ? " is-off" : "";
        return `<button type="button" class="progress-chip${off}" data-key="${escapeHtml(k)}" style="--chip-color:${st.color}"><span class="progress-swatch" style="${st.dash.length ? "background:repeating-linear-gradient(90deg," + st.color + " 0 4px,transparent 4px 8px)" : "background:" + st.color}"></span>${escapeHtml(k)}</button>`;
      })
      .join("");
    toggles.querySelectorAll(".progress-chip-bulk").forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.bulk === "show") progressHidden[scope].clear();
        else keys.forEach((k) => progressHidden[scope].add(k));
        progressBulkTouched[scope] = true;
        renderSeasonProgress();
      };
    });
    toggles.querySelectorAll(".progress-chip[data-key]").forEach((chip) => {
      chip.onclick = () => {
        const key = chip.getAttribute("data-key");
        const target = keys.find((k) => escapeHtml(k) === key) || key;
        if (progressHidden[scope].has(target)) progressHidden[scope].delete(target);
        else progressHidden[scope].add(target);
        renderSeasonProgress();
      };
    });
  }

  const baseOpts = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "nearest", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: {} },
    },
    scales: {
      x: {
        title: { display: true, text: "Round" },
        ticks: { color: "#bbb", maxRotation: 60, minRotation: 0 },
        grid: { color: "rgba(255,255,255,0.14)" },
      },
    },
  };

  const mk = (canvasId, kind) => {
    const el = document.getElementById(canvasId);
    if (!el) return;
    if (charts[canvasId]) charts[canvasId].destroy();
    const yScale =
      kind === "points"
        ? {
            title: { display: true, text: "Points" },
            beginAtZero: true,
            ticks: { color: "#bbb" },
            grid: { color: "rgba(255,255,255,0.14)" },
          }
        : {
            title: { display: true, text: "Position" },
            reverse: true,
            min: 1,
            ticks: { color: "#bbb", stepSize: 1, precision: 0 },
            grid: { color: "rgba(255,255,255,0.14)" },
          };
    charts[canvasId] = new Chart(el.getContext("2d"), {
      type: "line",
      data: { labels: series.labels, datasets: progressDatasets(scope, series, kind) },
      options: { ...baseOpts, scales: { ...baseOpts.scales, y: yScale } },
    });
  };

  mk("progressPointsChart", "points");
  mk("progressPositionChart", "position");
}

// Inline handlers do not resolve through a shadow root; delegate only known commands, without eval.
document.addEventListener("click", (event) => {
  const el = event.target.closest?.("[data-analyzer-click]");
  if (!el) return;
  const command = el.getAttribute("data-analyzer-click");
  if (command === "showDriverProfile(this)") showDriverProfile(el);
  else if (command === "this.closest('dialog').close()") el.closest("dialog")?.close();
  else if (command === "saveCurrentStintsAsStrategy()") saveCurrentStintsAsStrategy();
  else {
    const rename = command?.match(/^renameTrackStrategy\('([^']*)', (.*)\)$/);
    const remove = command?.match(/^deleteTrackStrategy\('([^']*)'\)$/);
    if (rename) { try { renameTrackStrategy(rename[1], JSON.parse(rename[2])); } catch (error) { console.warn(error); } }
    if (remove) deleteTrackStrategy(remove[1]);
  }
});
document.addEventListener("change", (event) => {
  const el = event.target.closest?.("[data-analyzer-change]");
  if (el?.getAttribute("data-analyzer-change") === "sortDriverProfileTiles(this)") sortDriverProfileTiles(el);
});
return () => { sessionLoadToken++; Object.values(charts).forEach((chart) => chart?.destroy()); };
}
