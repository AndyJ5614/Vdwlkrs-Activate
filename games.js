// Vdwlkrs Activate: Games page (stats + levels beaten per game, from Sync from Activate)
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const PALETTE = ["#ff4fd8", "#4d8dff", "#3dff8f", "#ff9a3c", "#22e6ff", "#b26bff", "#ffe14d", "#ff4d5e", "#ffffff"];
const STORE = "vdwlkrs-activate-v1";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => (typeof n === "number" ? n.toLocaleString() : "–");

let user = null;
let mine = null;            // my synced snapshot { username, summary, locations, synced_at }
let crew = [];              // [{ id, name, avatar, color, activate }]
const ui = { loc: null, show: "all", compare: false, open: new Set() };

let toastTimer;
function toast(msg) {
  const el = $("toast"); el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 3500);
}
function avatarHTML(m, cls = "") {
  const initial = esc((m.name || "?").trim().charAt(0).toUpperCase());
  return `<span class="av ${cls}" style="--ring:${esc(m.color)}">${m.avatar ? `<img src="${esc(m.avatar)}" alt="">` : `<span class="av-initial">${initial}</span>`}</span>`;
}
function ago(iso) {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

// ---------- data ----------
async function load() {
  const cacheKey = `${STORE}:activate:${user.id}`;
  try { mine = JSON.parse(localStorage.getItem(cacheKey) || "null"); } catch {}
  try {
    const { data, error } = await sb.from("activate_stats").select("*").eq("user_id", user.id).maybeSingle();
    if (!error && data && (!mine || Date.parse(data.synced_at) >= Date.parse(mine.synced_at || 0))) {
      mine = data;
      try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch {}
    }
  } catch { /* offline: use the saved copy */ }

  // crewmates' synced stats, from every crew you're in
  try {
    const { data: crews } = await sb.rpc("my_crews");
    const seen = new Map();
    for (const c of crews || []) {
      const { data } = await sb.rpc("crew_stats", { p_crew: c.id });
      (data?.members || []).forEach((m, i) => { if (!seen.has(m.id)) seen.set(m.id, { ...m, color: m.color || PALETTE[i % PALETTE.length] }); });
    }
    crew = [...seen.values()];
    try { localStorage.setItem(`${STORE}:crewgames:${user.id}`, JSON.stringify(crew)); } catch {}
  } catch {
    try { crew = JSON.parse(localStorage.getItem(`${STORE}:crewgames:${user.id}`) || "[]"); } catch {}
  }
  render();
}

function myLocations() {
  return (mine?.locations || []).filter((l) => (l.games || []).length);
}
function currentLoc() {
  const locs = myLocations();
  if (!locs.length) return null;
  if (!locs.some((l) => l.id === ui.loc)) ui.loc = [...locs].sort((a, b) => (b.beaten?.length || 0) - (a.beaten?.length || 0))[0].id;
  return locs.find((l) => l.id === ui.loc);
}
// set of "gameId:level" beaten by a snapshot at a location, plus best scores
function beatenAt(snapshot, locId) {
  const loc = (snapshot?.locations || []).find((l) => l.id === locId);
  const set = new Map();
  for (const [g, lv, score] of loc?.beaten || []) set.set(`${g}:${lv}`, score);
  return set;
}

// you first, then everyone else
function peopleOrMe(others) {
  const me = crew.find((m) => m.id === user.id) || { id: user.id, name: "You", color: PALETTE[0] };
  return [me, ...others];
}

// ---------- render ----------
function render() {
  const root = $("gamesRoot");
  if (!sb) { root.innerHTML = `<p class="muted">Can't connect right now. Try refreshing.</p>`; return; }
  if (!user) {
    root.innerHTML = `<div class="party-card idle" style="margin-top:16px"><div class="party-title">Games</div>
      <p class="muted">Log in on the <a href="./">checklist page</a> first.</p></div>`;
    return;
  }
  const loc = currentLoc();
  if (!loc) {
    root.innerHTML = `<div class="party-card idle" style="margin-top:16px"><div class="party-title">Games</div>
      <p class="muted">No Activate data yet. On the <a href="./">checklist</a>, tap your name, then <b>⟳ Sync from Activate</b>.
      Your stats and levels beaten will show up here.</p></div>`;
    return;
  }

  const sum = mine.summary || {};
  const myBeat = beatenAt(mine, loc.id);
  const games = loc.games.map(([id, name, room, levels, comp]) => ({ id, name, room, levels, comp: !!comp }));
  const totalLevels = games.reduce((a, g) => a + g.levels, 0);
  const beatCount = games.reduce((a, g) => a + [...Array(g.levels).keys()].filter((i) => myBeat.has(`${g.id}:${i}`)).length, 0);
  const half = Math.ceil(totalLevels / 2);
  const others = crew.filter((m) => m.id !== user.id && m.activate);
  const people = ui.compare ? [{ id: user.id, ...(crew.find((m) => m.id === user.id) || { name: "You", color: PALETTE[0] }), snap: mine }, ...others.map((m) => ({ ...m, snap: m.activate }))] : [];
  const peopleBeat = people.map((p) => ({ ...p, set: beatenAt(p.snap, loc.id) }));

  const rooms = {};
  for (const g of games) (rooms[g.room] ||= []).push(g);
  const roomNames = Object.keys(rooms).sort();

  const gameDone = (g, set) => [...Array(g.levels).keys()].filter((i) => set.has(`${g.id}:${i}`)).length;

  root.innerHTML = `
    <section class="crew-head">
      <div>
        <div class="party-label">${esc(mine.username || "")}</div>
        <h1 class="crew-name">${esc(loc.name || "My Activate")}</h1>
        <div class="muted small">Synced ${ago(mine.synced_at)} · sync again from the menu on the <a href="./">checklist</a></div>
      </div>
      ${myLocations().length > 1 ? `<select id="locSel" aria-label="Location">${myLocations().map((l) => `<option value="${l.id}" ${l.id === loc.id ? "selected" : ""}>${esc(l.name || "Location " + l.id)}</option>`).join("")}</select>` : ""}
    </section>

    <section class="stat-grid">
      ${[
        ["Coins", "🪙 " + fmt(sum.coins)],
        ["Rank here", fmt(loc.playerRank)],
        ["Total score", fmt(loc.totalScore)],
        ["Position", loc.standing ? "#" + fmt(loc.standing) : "–"],
        ["This year", loc.yearlyRank ? "#" + fmt(loc.yearlyRank) : "–"],
        ["Stars", "★ " + fmt(sum.stars)],
      ].map(([k, v]) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`).join("")}
    </section>

    <section class="progress">
      <div class="progress-head">
        <div class="count">${beatCount} <span>/ ${totalLevels} levels beaten</span></div>
        <div class="next">${beatCount >= totalLevels ? `<span class="trophy t-gold">Activated!</span>` : beatCount >= half ? `${totalLevels - beatCount} more to <span class="trophy t-gold">Activated</span>` : `${half - beatCount} more to <span class="trophy t-silver">Halfway Mark</span>`}</div>
      </div>
      <div class="bar"><div class="bar-fill" style="width:${totalLevels ? (beatCount / totalLevels) * 100 : 0}%"></div>
        <div class="tick t-silver ${beatCount >= half ? "hit" : ""}" style="left:50%">½</div>
        <div class="tick t-gold ${beatCount >= totalLevels ? "hit" : ""}" style="left:100%">★</div>
      </div>
    </section>

    <section class="filters">
      <div class="seg" id="showSeg">
        ${[["all", "All games"], ["left", "Not finished"], ["done", "Finished"]].map(([k, v]) => `<button data-show="${k}" class="${ui.show === k ? "on" : ""}">${v}</button>`).join("")}
      </div>
      ${others.length ? `
        <div class="party-filter" style="border-top:0;padding:4px 0">
          <label class="switch"><input type="checkbox" id="compareToggle" ${ui.compare ? "checked" : ""}><span></span></label>
          <span>Compare with crew</span>
          <span class="compare-avs">${peopleOrMe(others).slice(0, 7).map((m) => avatarHTML(m, "xs")).join("")}</span>
        </div>` : ""}
    </section>

    ${roomNames.map((room) => {
      const list = rooms[room]
        .filter((g) => g.levels > 0)
        .sort((a, b) => a.comp - b.comp || a.name.localeCompare(b.name))
        .filter((g) => { const d = gameDone(g, myBeat); return ui.show === "all" || (ui.show === "done" ? d === g.levels : d < g.levels); });
      if (!list.length) return "";
      const roomTotal = rooms[room].reduce((a, g) => a + g.levels, 0);
      const roomDone = rooms[room].reduce((a, g) => a + gameDone(g, myBeat), 0);
      return `
        <details class="room-block" open>
          <summary><span class="room-title">${esc(room)}</span><span class="room-count">${roomDone}/${roomTotal}</span></summary>
          ${list.map((g) => {
            const d = gameDone(g, myBeat);
            const key = `${g.id}`;
            const open = ui.open.has(key);
            return `
              <div class="game ${d === g.levels ? "done" : ""}">
                <button class="game-row" data-game="${key}">
                  <span class="game-name">${esc(g.name)}${g.comp ? ` <span class="tag">Competitive</span>` : ""}</span>
                  <span class="pips">${[...Array(g.levels).keys()].map((i) => `<i class="${myBeat.has(`${g.id}:${i}`) ? "on" : ""}"></i>`).join("")}</span>
                  <span class="game-count">${d}/${g.levels}</span>
                </button>
                ${ui.compare ? `<div class="game-crew">${peopleBeat.map((p, i) => `
                  <span class="mini ${i === 0 ? "me" : ""}" style="--ring:${esc(p.color)}">
                    <span class="mini-av">${avatarHTML(p, "xs")}<small>${i === 0 ? "You" : esc((p.name || "").slice(0, 8))}</small></span>
                    <b>${gameDone(g, p.set)}</b>
                  </span>`).join("")}</div>` : ""}
                ${open ? `
                  <div class="levels">
                    ${[...Array(g.levels).keys()].map((i) => {
                      const score = myBeat.get(`${g.id}:${i}`);
                      const who = peopleBeat.slice(1).filter((p) => p.set.has(`${g.id}:${i}`));   // you're shown by the score on the left
                      return `<div class="level ${score != null ? "on" : ""}">
                        <span class="lv">${g.comp ? "Match" : "Level " + (i + 1)}</span>
                        <span class="lv-score">${score != null ? "Best " + fmt(score) : "Not beaten"}</span>
                        <span class="lv-who">${who.map((p) => avatarHTML(p, "xs")).join("")}</span>
                      </div>`;
                    }).join("")}
                  </div>` : ""}
              </div>`;
          }).join("")}
        </details>`;
    }).join("")}`;
}

// ---------- events ----------
document.addEventListener("click", (e) => {
  const s = e.target.closest("[data-show]");
  if (s) { ui.show = s.dataset.show; render(); return; }
  const g = e.target.closest("[data-game]");
  if (g) { const k = g.dataset.game; ui.open.has(k) ? ui.open.delete(k) : ui.open.add(k); render(); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "compareToggle") { ui.compare = e.target.checked; render(); }
  if (e.target.id === "locSel") { ui.loc = Number(e.target.value); render(); }
});
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && user) load(); });

// ---------- start ----------
if (!sb) render();
else sb.auth.getSession().then(({ data }) => {
  user = data.session?.user || null;
  if (user) load(); else render();
});
