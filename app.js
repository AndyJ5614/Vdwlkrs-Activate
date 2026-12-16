// Vdwlkrs Activate Checklist: personal checklist.
// Logged out: progress saves on this device. Logged in with Discord: progress saves to your account.
// vendor/supabase.js is a copy of @supabase/supabase-js (v2.120.1), loaded before this file.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const sb = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const STORE_KEY = "vdwlkrs-activate-v1";
const DIFFS = ["Easy", "Medium", "Hard", "Very Hard"];
const TROPHIES = [
  { name: "Bronze", at: 25, cls: "t-bronze" },
  { name: "Silver", at: 50, cls: "t-silver" },
  { name: "Gold", at: 75, cls: "t-gold" },
];

const emptyState = () => ({ earned: {}, pinned: {}, notes: {}, excludedRooms: [], sort: "difficulty" });

let badges = [];
let user = null;      // Supabase user when logged in
let profile = null;   // { display_name, avatar_url }
let state = loadState(STORE_KEY);
const ui = { search: "", room: "all", difficulty: "all", status: "remaining", sort: state.sort || "difficulty", open: new Set(), shown: new Set() };

// ---------- storage ----------
const storeKey = () => (user ? `${STORE_KEY}:${user.id}` : STORE_KEY);

function loadState(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...emptyState(), ...JSON.parse(raw) } : emptyState();
  } catch {
    return emptyState();
  }
}
function saveState() {
  try { localStorage.setItem(storeKey(), JSON.stringify(state)); } catch { /* storage blocked */ }
}

// ---------- account sync ----------
const noteTimers = {};

function badgeRow(id) {
  return {
    user_id: user.id,
    badge_id: id,
    earned_at: state.earned[id] ? new Date(state.earned[id]).toISOString() : null,
    pinned: !!state.pinned[id],
    note: state.notes[id] || null,
    updated_at: new Date().toISOString(),
  };
}

async function syncBadge(id) {
  if (!user) return;
  const { error } = await sb.from("badge_progress").upsert(badgeRow(id));
  if (error) toast("Couldn't save to your account. Check your connection.");
}

function syncNoteSoon(id) {
  clearTimeout(noteTimers[id]);
  noteTimers[id] = setTimeout(() => syncBadge(id), 800);
}

async function syncSettings() {
  if (!user) return;
  const { error } = await sb.from("user_settings").upsert({
    user_id: user.id, sort: state.sort, excluded_rooms: state.excludedRooms, updated_at: new Date().toISOString(),
  });
  if (error) toast("Couldn't save your settings.");
}

// Load your account's progress. The first time you log in, anything you checked
// while logged out on this phone gets added to your account.
async function loadAccount() {
  const [prog, sets, prof] = await Promise.all([
    sb.from("badge_progress").select("badge_id, earned_at, pinned, note"),
    sb.from("user_settings").select("sort, excluded_rooms").maybeSingle(),
    sb.from("profiles").select("display_name, avatar_url").eq("id", user.id).maybeSingle(),
  ]);
  if (prog.error) { toast("Couldn't load your account. Showing what's saved on this phone."); return; }
  profile = prof.data;

  const next = emptyState();
  for (const r of prog.data) {
    if (r.earned_at) next.earned[r.badge_id] = Date.parse(r.earned_at);
    if (r.pinned) next.pinned[r.badge_id] = true;
    if (r.note) next.notes[r.badge_id] = r.note;
  }
  if (sets.data) { next.sort = sets.data.sort; next.excludedRooms = sets.data.excluded_rooms || []; }

  const guest = loadState(STORE_KEY);
  const changed = new Set();
  for (const id of Object.keys(guest.earned)) if (!next.earned[id]) { next.earned[id] = guest.earned[id]; changed.add(id); }
  for (const id of Object.keys(guest.pinned)) if (!next.pinned[id]) { next.pinned[id] = true; changed.add(id); }
  for (const [id, n] of Object.entries(guest.notes)) if (!next.notes[id]) { next.notes[id] = n; changed.add(id); }
  const hadSettings = !!sets.data;
  if (!hadSettings) { next.sort = guest.sort || next.sort; next.excludedRooms = guest.excludedRooms || []; }

  state = next;
  if (changed.size) {
    const { error } = await sb.from("badge_progress").upsert([...changed].map(badgeRow));
    if (!error) {
      try { localStorage.removeItem(STORE_KEY); } catch {}
      toast(`Added ${changed.size} badge${changed.size === 1 ? "" : "s"} from this phone to your account.`);
    }
  }
  if (!hadSettings) syncSettings();
  saveState();
}

function login() {
  if (!sb) return toast("Login isn't available right now. Try refreshing.");
  sb.auth.signInWithOAuth({
    provider: "discord",
    options: { redirectTo: location.origin + location.pathname },
  });
}

async function logout() {
  if (sb) await sb.auth.signOut();
}

async function onAuth(session) {
  const newUser = session?.user || null;
  if (newUser?.id === user?.id) return;
  user = newUser;
  profile = null;
  state = loadState(storeKey());
  if (user) {
    renderAccount("loading");
    await loadAccount();
  }
  ui.sort = state.sort || "difficulty";
  $("sort").value = ui.sort;
  renderAccount();
  if (badges.length) { renderRoomChips(); render(); }
}

function renderAccount(mode) {
  const el = $("account");
  if (mode === "loading") { el.innerHTML = `<span class="acct-name">Loading…</span>`; return; }
  if (!user) {
    el.innerHTML = `<button class="discord-btn" id="loginBtn" title="Log in with Discord">Log in</button>`;
    return;
  }
  const name = profile?.display_name || user.user_metadata?.full_name || "You";
  const pic = profile?.avatar_url || user.user_metadata?.avatar_url;
  el.innerHTML = `
    <button class="acct" id="acctBtn" aria-haspopup="true">
      ${pic ? `<img src="${esc(pic)}" alt="">` : ""}<span class="acct-name">${esc(name)}</span>
    </button>
    <div class="acct-menu" id="acctMenu" hidden>
      <button id="logoutBtn">Log out</button>
    </div>`;
}

let toastTimer;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3500);
}

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const diffClass = (d) => d ? "d-" + d.toLowerCase().replace(/\s/g, "") : "d-none";
const diffRank = (d) => { const i = DIFFS.indexOf(d); return i === -1 ? 9 : i; };
const playerRank = (p) => { const n = parseInt(p, 10); return isNaN(n) ? (p === "N/A" ? 0 : 9) : n; };
const linkify = (s) => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

function allRooms() {
  return [...new Set(badges.flatMap((b) => b.rooms))].sort();
}
function isAvailable(b) {
  return !b.rooms.length || b.rooms.some((r) => !state.excludedRooms.includes(r));
}

// ---------- render ----------
function renderControls() {
  const rooms = allRooms();
  $("room").innerHTML = `<option value="all">All rooms</option><option value="none">No room needed</option>` +
    rooms.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join("");
  $("difficulty").innerHTML = `<option value="all">All difficulties</option>` +
    DIFFS.map((d) => `<option value="${d}">${d}</option>`).join("") + `<option value="unrated">Unrated</option>`;
  renderRoomChips();
}

function renderRoomChips() {
  $("roomList").innerHTML = allRooms().map((r) =>
    `<button class="chip ${state.excludedRooms.includes(r) ? "off" : ""}" data-room="${esc(r)}">${esc(r)}</button>`
  ).join("");
}

function renderProgress() {
  const avail = badges.filter(isAvailable);
  const earned = avail.filter((b) => state.earned[b.id]).length;
  const total = avail.length;
  $("count").innerHTML = `${earned} <span>/ ${total} badges</span>`;
  $("barFill").style.width = total ? (earned / total) * 100 + "%" : "0";

  const marks = [...TROPHIES.filter((t) => t.at < total), { name: "Platinum", at: total, cls: "t-platinum" }];
  $("bar").querySelectorAll(".tick").forEach((t) => t.remove());
  marks.forEach((m) => {
    const el = document.createElement("div");
    el.className = "tick " + m.cls + (earned >= m.at ? " hit" : "");
    el.style.left = Math.min(100, (m.at / total) * 100) + "%";
    el.textContent = m.name === "Platinum" ? "💎" : m.at;
    el.title = `${m.name} trophy`;
    $("bar").appendChild(el);
  });

  const next = marks.find((m) => earned < m.at);
  $("next").innerHTML = next
    ? `${next.at - earned} more to <span class="trophy ${next.cls}">${next.name}</span>`
    : `<span class="trophy t-platinum">Platinum!</span> 💎`;
}

function badgeHTML(b) {
  const earned = !!state.earned[b.id];
  const pinned = !!state.pinned[b.id];
  const open = ui.open.has(b.id);
  const tags = [
    b.difficulty ? `<span class="tag diff">${esc(b.difficulty)}</span>` : `<span class="tag">Unrated</span>`,
    ...b.rooms.map((r) => `<span class="tag">${esc(r)}</span>`),
    b.players && b.players !== "N/A" ? `<span class="tag">👥 ${esc(b.players)}${/^\d+$/.test(b.players) ? "p" : ""}</span>` : "",
    b.spoiler ? `<span class="tag">🥚 Secret</span>` : "",
  ].join("");

  let details = "";
  if (open) {
    const meta = [
      b.level ? `Game/level: ${esc(b.level)}` : "",
      b.completedAs && b.completedAs !== "N/A" ? `Done before with: ${esc(b.completedAs)} players` : "",
    ].filter(Boolean).join(" · ");
    const spoil = (label, text, key) => text ? `
      <div class="spoiler ${ui.shown.has(key) ? "shown" : ""}">
        <button data-reveal="${key}">Tap to show ${label.toLowerCase()}</button>
        <div class="hidden-text"><div class="label">${label}</div>${linkify(text)}</div>
      </div>` : "";
    details = `
      <div class="details">
        <p>${esc(b.desc)}</p>
        ${b.note ? `<p class="meta">Note: ${esc(b.note)}</p>` : ""}
        ${meta ? `<p class="meta">${meta}</p>` : ""}
        ${spoil("Hint", b.hint, b.id + ":hint")}
        ${spoil("Answer", b.answer, b.id + ":answer")}
        <textarea class="note" data-note="${b.id}" rows="1" placeholder="Your notes…">${esc(state.notes[b.id] || "")}</textarea>
      </div>`;
  }

  return `
    <div class="badge ${diffClass(b.difficulty)} ${earned ? "earned" : ""} ${pinned ? "pinned" : ""} ${open ? "open" : ""}" data-id="${b.id}">
      <div class="badge-row">
        <button class="check" data-check="${b.id}" aria-label="${earned ? "Unmark" : "Mark"} ${esc(b.name)}">✓</button>
        <div class="badge-main" data-toggle="${b.id}">
          <div class="badge-name">${esc(b.name)}</div>
          <div class="tags">${tags}</div>
        </div>
        <button class="pin" data-pin="${b.id}" aria-label="Pin ${esc(b.name)}">★</button>
      </div>
      ${details}
    </div>`;
}

function filtered() {
  const q = ui.search.trim().toLowerCase();
  let list = badges.filter((b) => {
    if (!isAvailable(b)) return false;
    if (ui.status === "earned" && !state.earned[b.id]) return false;
    if (ui.status === "remaining" && state.earned[b.id]) return false;
    if (ui.room === "none" && b.rooms.length) return false;
    if (ui.room !== "all" && ui.room !== "none" && !b.rooms.includes(ui.room)) return false;
    if (ui.difficulty === "unrated" && b.difficulty) return false;
    if (ui.difficulty !== "all" && ui.difficulty !== "unrated" && b.difficulty !== ui.difficulty) return false;
    if (q && !(b.name + " " + b.desc + " " + b.rooms.join(" ") + " " + (b.level || "")).toLowerCase().includes(q)) return false;
    return true;
  });
  const by = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
    difficulty: (a, b) => diffRank(a.difficulty) - diffRank(b.difficulty) || by.name(a, b),
    players: (a, b) => playerRank(a.players) - playerRank(b.players) || by.name(a, b),
  };
  return list.sort((a, b) => (state.pinned[b.id] ? 1 : 0) - (state.pinned[a.id] ? 1 : 0) || by[ui.sort](a, b));
}

function renderList() {
  const list = filtered();
  $("resultCount").textContent = `${list.length} badge${list.length === 1 ? "" : "s"}`;
  $("list").innerHTML = list.length ? list.map(badgeHTML).join("") : `<div class="empty">No badges here. Nice work, or try other filters.</div>`;
}

function render() { renderProgress(); renderList(); }

// ---------- events ----------
document.addEventListener("click", (e) => {
  if (e.target.closest("#loginBtn")) return login();
  if (e.target.closest("#logoutBtn")) return logout();
  const menu = $("acctMenu");
  if (e.target.closest("#acctBtn")) { menu.hidden = !menu.hidden; return; }
  if (menu && !e.target.closest("#acctMenu")) menu.hidden = true;
  const t = e.target.closest("[data-check],[data-pin],[data-toggle],[data-reveal],[data-room],#status button");
  if (!t) return;
  if (t.dataset.check) {
    const id = t.dataset.check;
    if (state.earned[id]) delete state.earned[id]; else state.earned[id] = Date.now();
    saveState(); render(); syncBadge(id);
  } else if (t.dataset.pin) {
    const id = t.dataset.pin;
    if (state.pinned[id]) delete state.pinned[id]; else state.pinned[id] = true;
    saveState(); renderList(); syncBadge(id);
  } else if (t.dataset.toggle) {
    const id = t.dataset.toggle;
    ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id);
    renderList();
  } else if (t.dataset.reveal) {
    ui.shown.add(t.dataset.reveal); renderList();
  } else if (t.dataset.room) {
    const r = t.dataset.room;
    state.excludedRooms = state.excludedRooms.includes(r) ? state.excludedRooms.filter((x) => x !== r) : [...state.excludedRooms, r];
    saveState(); renderRoomChips(); render(); syncSettings();
  } else if (t.parentElement.id === "status") {
    ui.status = t.dataset.v;
    document.querySelectorAll("#status button").forEach((b) => b.classList.toggle("on", b === t));
    renderList();
  }
});

document.addEventListener("input", (e) => {
  if (e.target.dataset.note) {
    const id = e.target.dataset.note;
    const v = e.target.value;
    if (v.trim()) state.notes[id] = v; else delete state.notes[id];
    saveState(); syncNoteSoon(id);
  }
});

$("search").addEventListener("input", (e) => { ui.search = e.target.value; renderList(); });
$("room").addEventListener("change", (e) => { ui.room = e.target.value; renderList(); });
$("difficulty").addEventListener("change", (e) => { ui.difficulty = e.target.value; renderList(); });
$("sort").value = ui.sort;
$("sort").addEventListener("change", (e) => { ui.sort = state.sort = e.target.value; saveState(); renderList(); syncSettings(); });

// ---------- start ----------
renderAccount();
if (sb) sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => onAuth(session), 0); });

fetch("data/badges.json")
  .then((r) => r.json())
  .then((data) => { badges = data.badges; renderControls(); render(); })
  .catch(() => { $("list").innerHTML = `<div class="empty">Couldn't load badges. Try refreshing.</div>`; });
