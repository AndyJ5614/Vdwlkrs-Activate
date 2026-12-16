// Vdwlkrs Activate: crew leaderboard page
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const PALETTE = ["#ff4fd8", "#4d8dff", "#3dff8f", "#ff9a3c", "#22e6ff", "#b26bff", "#ffe14d", "#ff4d5e", "#ffffff"];
const TROPHIES = [
  { name: "Platinum", cls: "t-platinum", test: (n, total) => n >= total },
  { name: "Gold", cls: "t-gold", test: (n) => n >= 75 },
  { name: "Silver", cls: "t-silver", test: (n) => n >= 50 },
  { name: "Bronze", cls: "t-bronze", test: (n) => n >= 25 },
];
const DIFFS = ["Easy", "Medium", "Hard", "Very Hard"];
const CACHE_KEY = "vdwlkrs-activate-v1:crew";
const PENDING_KEY = "vdwlkrs-pending-crew";

const diffRank = (d) => { const i = DIFFS.indexOf(d); return i === -1 ? 9 : i; };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let user = null;
let badges = [];
let crews = [];
let current = null;   // crew id
let stats = null;     // { crew, members, earned }
let view = "nobody";  // which badge list is showing

// ---------- small helpers ----------
let toastTimer;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3500);
}
let modalResolve = null;
function openModal(html) {
  $("modalBody").innerHTML = html;
  $("modal").hidden = false;
  return new Promise((res) => { modalResolve = res; });
}
function closeModal(value) {
  $("modal").hidden = true;
  $("modalBody").innerHTML = "";
  if (modalResolve) { modalResolve(value); modalResolve = null; }
}
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) { toast(error.message || "Something went wrong."); throw error; }
  return data;
}
function avatarHTML(m, cls = "") {
  const initial = esc((m.name || "?").trim().charAt(0).toUpperCase());
  return `<span class="av ${cls}" style="--ring:${esc(m.color)}">${m.avatar ? `<img src="${esc(m.avatar)}" alt="">` : `<span class="av-initial">${initial}</span>`}</span>`;
}

// ---------- data ----------
async function loadCrews() {
  const { data, error } = await sb.rpc("my_crews");
  if (error) throw error;
  crews = data || [];
  if (!crews.some((c) => c.id === current)) current = crews[0]?.id || null;
}

async function loadStats() {
  if (!current) { stats = null; return; }
  const { data, error } = await sb.rpc("crew_stats", { p_crew: current });
  if (error) throw error;
  stats = data;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ crews, current, stats })); } catch {}
}

async function refresh() {
  try {
    await loadCrews();
    await loadStats();
  } catch {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (cached) { ({ crews, current, stats } = cached); toast("No signal. Showing the last saved leaderboard."); }
    } catch {}
  }
  render();
  maybeJoinFromLink();
}

// ---------- render ----------
function render() {
  const root = $("crewRoot");
  if (!sb) { root.innerHTML = `<p class="muted">Can't connect right now. Try refreshing.</p>`; return; }
  if (!user) {
    root.innerHTML = `
      <div class="party-card idle" style="margin-top:16px">
        <div class="party-title">Crew</div>
        <p class="muted">Log in on the <a href="./">checklist page</a> to see your crew's leaderboard.</p>
      </div>`;
    return;
  }
  const joinCard = `
    <div class="party-card idle" style="margin-top:16px">
      <div class="party-title">${crews.length ? "Join or make another crew" : "Make or join a crew"}</div>
      <p class="muted small" style="margin:0 0 10px">A crew is your friend group. Everyone in it shows up on the leaderboard.</p>
      <div class="party-actions">
        <button class="btn primary" data-act="create">Make a crew</button>
        <form class="join" id="crewJoinForm" autocomplete="off">
          <input id="crewCode" maxlength="6" placeholder="CODE" aria-label="Crew code" autocapitalize="characters">
          <button class="btn" type="submit">Join</button>
        </form>
      </div>
    </div>`;
  if (!crews.length || !stats) { root.innerHTML = joinCard; return; }

  const total = badges.length;
  const members = stats.members.map((m, i) => ({ ...m, color: m.color || PALETTE[i % PALETTE.length] }));
  const known = new Set(badges.map((b) => b.id));
  const holders = {};
  const counts = Object.fromEntries(members.map((m) => [m.id, 0]));
  for (const e of stats.earned) {
    if (!known.has(e.b)) continue;
    (holders[e.b] ||= new Set()).add(e.u);
    counts[e.u] = (counts[e.u] || 0) + 1;
  }
  const ranked = [...members].sort((a, b) => counts[b.id] - counts[a.id] || (a.name || "").localeCompare(b.name || ""));
  let place = 0, last = -1;

  const lists = {
    nobody: { label: "Nobody has yet", test: (b) => !(holders[b.id]?.size) },
    one: { label: "Only 1 person needs", test: (b) => members.length > 1 && (holders[b.id]?.size || 0) === members.length - 1 },
    everyone: { label: "Everyone has", test: (b) => (holders[b.id]?.size || 0) === members.length },
  };
  const shown = badges
    .filter(lists[view].test)
    .sort((a, b) => diffRank(a.difficulty) - diffRank(b.difficulty) || a.name.localeCompare(b.name, undefined, { numeric: true }));

  const crew = stats.crew;
  root.innerHTML = `
    ${crews.length > 1 ? `
      <div class="seg crew-tabs" style="margin-top:16px">
        ${crews.map((c) => `<button data-crew="${c.id}" class="${c.id === current ? "on" : ""}">${esc(c.name)}</button>`).join("")}
      </div>` : ""}
    <section class="crew-head">
      <div>
        <div class="party-label">CREW</div>
        <h1 class="crew-name">${esc(crew.name)}</h1>
        <div class="muted small">${members.length} member${members.length === 1 ? "" : "s"} · code <b class="crew-code">${esc(crew.code)}</b></div>
      </div>
      <button class="btn sm" data-act="share">Invite</button>
    </section>

    <section class="board">
      ${ranked.map((m) => {
        const n = counts[m.id] || 0;
        if (n !== last) { place++; last = n; }
        const trophy = TROPHIES.find((t) => t.test(n, total));
        const medal = ["🥇", "🥈", "🥉"][place - 1] || `#${place}`;
        return `
          <div class="board-row ${m.id === user.id ? "me" : ""}" style="--ring:${esc(m.color)}">
            <span class="place">${medal}</span>
            ${avatarHTML(m)}
            <div class="board-main">
              <div class="board-top">
                <span class="board-name" style="color:${esc(m.color)}">${esc(m.name || "Player")}${m.id === crew.owner_id ? " 👑" : ""}</span>
                <span class="board-count"><b>${n}</b> / ${total}</span>
              </div>
              <div class="mini-bar"><div style="width:${total ? (n / total) * 100 : 0}%"></div></div>
              ${statsLine(m)}
              ${trophy ? `<div class="trophy ${trophy.cls} small">${trophy.name}${trophy.name === "Platinum" ? " 💎" : ""}</div>` : `<div class="muted small">${25 - n} more to <span class="trophy t-bronze">Bronze</span></div>`}
            </div>
          </div>`;
      }).join("")}
    </section>

    <section class="crew-lists">
      <div class="seg" id="crewView">
        ${Object.entries(lists).map(([k, v]) => `<button data-view="${k}" class="${k === view ? "on" : ""}">${v.label}</button>`).join("")}
      </div>
      <div class="result-count">${shown.length} badge${shown.length === 1 ? "" : "s"}</div>
      <div class="list">
        ${shown.map((b) => {
          const have = members.filter((m) => holders[b.id]?.has(m.id));
          return `
            <div class="badge ${b.difficulty ? "d-" + b.difficulty.toLowerCase().replace(/\s/g, "") : "d-none"}">
              <div class="badge-row">
                <div class="badge-main" style="cursor:default">
                  <div class="badge-name">${esc(b.name)}</div>
                  <div class="tags">
                    ${b.difficulty ? `<span class="tag diff">${esc(b.difficulty)}</span>` : `<span class="tag">Unrated</span>`}
                    ${b.rooms.map((r) => `<span class="tag">${esc(r)}</span>`).join("")}
                    ${b.players && b.players !== "N/A" ? `<span class="tag">👥 ${esc(b.players)}${/^\d+$/.test(b.players) ? "p" : ""}</span>` : ""}
                  </div>
                </div>
              </div>
              ${view !== "nobody" ? `<div class="rings">${members.map((m) => `<span class="ring ${have.includes(m) ? "has" : ""}" style="--ring:${esc(m.color)}">${avatarHTML(m, "xs")}</span>`).join("")}<span class="ring-count">${have.length}/${members.length}</span></div>` : ""}
            </div>`;
        }).join("") || `<div class="empty">Nothing here!</div>`}
      </div>
    </section>

    <div class="party-bottom" style="margin-top:18px">
      <button class="btn ghost sm" data-act="leave">Leave crew</button>
      <button class="btn ghost sm" data-act="more">Make or join another crew</button>
    </div>
    <div id="moreCrews" hidden>${joinCard}</div>`;
}

// Activate stats under each name (after they've synced)
function statsLine(m) {
  const a = m.activate;
  if (!a) return "";
  const loc = [...(a.locations || [])].sort((x, y) => (y.beaten?.length || 0) - (x.beaten?.length || 0))[0];
  const levels = (a.locations || []).reduce((n, l) => n + (l.beaten?.length || 0), 0);
  const bits = [
    a.summary?.coins != null ? `🪙 <b>${a.summary.coins.toLocaleString()}</b>` : "",
    loc?.playerRank != null ? `Rank <b>${loc.playerRank}</b>` : "",
    loc?.totalScore != null ? `<b>${loc.totalScore.toLocaleString()}</b> pts` : "",
    `<b>${levels}</b> levels`,
  ].filter(Boolean);
  return `<div class="board-stats">${bits.join(" · ")}</div>`;
}

// ---------- actions ----------
async function createCrew() {
  const res = await openModal(`
    <h3>Make a crew</h3>
    <p class="muted">Friends join with the code. Everyone shows up on the leaderboard.</p>
    <label class="field">Crew name
      <input id="crewName" class="text-in" maxlength="40" value="Vdwlkrs" autocomplete="off">
    </label>
    <div class="modal-buttons">
      <button class="btn ghost" data-modal="no">Cancel</button>
      <button class="btn primary" data-modal="yes">Make crew</button>
    </div>`);
  if (res?.answer !== "yes") return;
  try {
    const c = await rpc("create_crew", { p_name: res.name });
    current = c.id;
    await refresh();
    toast(`Crew made! Code: ${c.code}`);
  } catch {}
}

async function joinCrew(code) {
  code = String(code || "").trim().toUpperCase();
  if (code.length !== 6) return toast("Crew codes are 6 letters or numbers.");
  try {
    const c = await rpc("join_crew", { p_code: code });
    current = c.id;
    await refresh();
    toast(`Joined ${c.name}!`);
  } catch {}
}

async function shareCrew() {
  const crew = stats.crew;
  const url = `${location.origin}${location.pathname}?crew=${crew.code}`;
  const text = `Join our Activate crew "${crew.name}"! Code: ${crew.code}`;
  try { if (navigator.share) { await navigator.share({ title: crew.name, text, url }); return; } } catch { return; }
  try { await navigator.clipboard.writeText(url); toast("Link copied!"); } catch { toast(`Code: ${crew.code}`); }
}

async function leaveCrew() {
  const res = await openModal(`
    <h3>Leave ${esc(stats.crew.name)}?</h3>
    <p class="muted">You'll drop off this leaderboard. Your badges stay saved, and you can rejoin with the code.</p>
    <div class="modal-buttons">
      <button class="btn ghost" data-modal="no">Cancel</button>
      <button class="btn danger" data-modal="yes">Leave</button>
    </div>`);
  if (res?.answer !== "yes") return;
  try { await rpc("leave_crew", { p_crew: current }); current = null; await refresh(); } catch {}
}

(function readCrewLink() {
  const code = new URLSearchParams(location.search).get("crew");
  if (!code) return;
  try { localStorage.setItem(PENDING_KEY, code.toUpperCase().slice(0, 6)); } catch {}
  history.replaceState(null, "", location.pathname);
})();
async function maybeJoinFromLink() {
  if (!user) return;
  let code = null;
  try { code = localStorage.getItem(PENDING_KEY); } catch {}
  if (!code) return;
  try { localStorage.removeItem(PENDING_KEY); } catch {}
  if (crews.some((c) => c.code === code)) return;
  const res = await openModal(`
    <h3>Join crew?</h3>
    <p class="muted">Join the crew with code <b>${esc(code)}</b>?</p>
    <div class="modal-buttons">
      <button class="btn ghost" data-modal="no">Cancel</button>
      <button class="btn primary" data-modal="yes">Join</button>
    </div>`);
  if (res?.answer === "yes") joinCrew(code);
}

document.addEventListener("click", (e) => {
  const m = e.target.closest("[data-modal]");
  if (m) return closeModal({ answer: m.dataset.modal, name: $("crewName")?.value });
  if (e.target.id === "modal") return closeModal({ answer: "no" });
  const tab = e.target.closest("[data-crew]");
  if (tab) { current = tab.dataset.crew; loadStats().then(render).catch(() => toast("No signal right now.")); return; }
  const v = e.target.closest("[data-view]");
  if (v) { view = v.dataset.view; render(); return; }
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "create") createCrew();
  if (act === "share") shareCrew();
  if (act === "leave") leaveCrew();
  if (act === "more") { const el = $("moreCrews"); el.hidden = !el.hidden; }
});
document.addEventListener("submit", (e) => {
  if (e.target.id === "crewJoinForm") { e.preventDefault(); joinCrew($("crewCode").value); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("modal").hidden) closeModal({ answer: "no" }); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && user) refresh(); });

// ---------- start ----------
fetch("data/badges.json")
  .then((r) => r.json())
  .then((data) => { badges = data.badges.filter((b) => !b.retired); })
  .catch(() => {})
  .finally(() => {
    if (!sb) return render();
    sb.auth.getSession().then(({ data }) => {
      user = data.session?.user || null;
      if (user) refresh(); else render();
    });
  });
