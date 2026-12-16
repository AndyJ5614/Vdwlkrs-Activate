// Vdwlkrs Activate Checklist: personal checklist.
// Logged out: progress saves on this device. Logged in with Discord: progress saves to your account.
// vendor/supabase.js is a copy of @supabase/supabase-js (v2.120.1), loaded before this file.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { recommend } from "./reco.js";

const sb = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const STORE_KEY = "vdwlkrs-activate-v1";
const DIFFS = ["Easy", "Medium", "Hard", "Very Hard"];
const TROPHIES = [
  { name: "Bronze", at: 25, cls: "t-bronze" },
  { name: "Silver", at: 50, cls: "t-silver" },
  { name: "Gold", at: 75, cls: "t-gold" },
];

const emptyState = () => ({ earned: {}, pinned: {}, notes: {}, excludedRooms: [], sort: "difficulty", location: null, activateUsername: null, profile: null });

let badges = [];
let locations = [];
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

function badgeRow(id, clearParty = false) {
  return {
    ...(clearParty ? { earned_in_party: null } : {}),
    user_id: user.id,
    badge_id: id,
    earned_at: state.earned[id] ? new Date(state.earned[id]).toISOString() : null,
    pinned: !!state.pinned[id],
    note: state.notes[id] || null,
    updated_at: new Date().toISOString(),
  };
}

// ---------- bad signal mode: outbox ----------
// Every change goes into an outbox saved on the phone first, then gets sent.
// If there's no signal, it waits and sends when the connection comes back.
let outbox = [];
let flushing = false;
const outboxKey = () => `${STORE_KEY}:outbox:${user.id}`;
const partyCacheKey = () => `${STORE_KEY}:party:${user.id}`;

function loadOutbox() {
  try { outbox = user ? JSON.parse(localStorage.getItem(outboxKey()) || "[]") : []; } catch { outbox = []; }
}
function saveOutbox() {
  if (!user) return;
  try { localStorage.setItem(outboxKey(), JSON.stringify(outbox)); } catch {}
  renderSync();
}
function queue(op) {
  if (!user) return;
  // keep only the latest change for the same badge or settings
  if (op.k === "badge") {
    const old = outbox.find((o) => o.k === "badge" && o.id === op.id);
    if (old) { old.clearParty ||= op.clearParty; saveOutbox(); return; }
  }
  if (op.k === "settings" && outbox.some((o) => o.k === "settings")) { saveOutbox(); return; }
  outbox.push(op);
  saveOutbox();
}

const isNetworkError = (err) => !navigator.onLine || /fetch|network|load failed|timed? ?out/i.test(String(err?.message || err));

async function sendOp(op) {
  if (op.k === "badge") return sb.from("badge_progress").upsert(badgeRow(op.id, op.clearParty));
  if (op.k === "settings") {
    const row = {
      user_id: user.id, sort: state.sort, excluded_rooms: state.excludedRooms,
      location: state.location || null, activate_username: state.activateUsername || null,
      updated_at: new Date().toISOString(),
    };
    let res = await sb.from("user_settings").upsert(row);
    // if a newer SQL file (06/07) hasn't been run yet, save everything except that column
    for (const col of ["location", "activate_username"]) {
      if (res.error && new RegExp(col, "i").test(res.error.message || "")) { delete row[col]; res = await sb.from("user_settings").upsert(row); }
    }
    return res;
  }
  if (op.k === "mark") return sb.rpc("party_mark", { p_badge: op.badge, p_earned: op.earned, p_users: op.users });
  if (op.k === "pin") return sb.rpc("party_pin", { p_badge: op.badge, p_pinned: op.pinned });
  return { error: null };
}

async function flushOutbox() {
  if (!user || !sb || flushing) return;
  flushing = true;
  renderSync();
  try {
    while (outbox.length) {
      const op = outbox[0];
      let error;
      try { ({ error } = await sendOp(op)); } catch (e) { error = e; }
      if (error && isNetworkError(error)) break;           // no signal: try again later
      if (error) toast(error.message || "One change couldn't be saved.");  // real problem: drop it
      outbox.shift();
      saveOutbox();
    }
  } finally {
    flushing = false;
    renderSync();
  }
}

function renderSync() {
  const el = $("sync");
  if (!el) return;
  const n = outbox.length;
  const offline = !navigator.onLine;
  if (!user || (!n && !offline)) { el.hidden = true; return; }
  el.hidden = false;
  el.className = "sync " + (offline ? "off" : "busy");
  el.textContent = offline
    ? (n ? `Offline · ${n} to sync` : "Offline")
    : (flushing ? `Syncing ${n}…` : `${n} waiting to sync`);
}

async function syncBadge(id, clearParty = false) {
  if (!user) return;
  queue({ k: "badge", id, clearParty });
  flushOutbox();
}

function syncNoteSoon(id) {
  clearTimeout(noteTimers[id]);
  noteTimers[id] = setTimeout(() => syncBadge(id), 800);
}

async function syncSettings() {
  if (!user) return;
  queue({ k: "settings" });
  flushOutbox();
}

// Load your account's progress. The first time you log in, anything you checked
// while logged out on this phone gets added to your account.
async function loadAccount() {
  const [prog, sets, prof] = await Promise.all([
    sb.from("badge_progress").select("badge_id, earned_at, pinned, note"),
    sb.from("user_settings").select("*").maybeSingle(),
    sb.from("profiles").select("display_name, avatar_url, color").eq("id", user.id).maybeSingle(),
  ]);
  if (prog.error) {
    if (!isNetworkError(prog.error)) toast("Couldn't load your account. Showing what's saved on this phone.");
    profile = state.profile || null;
    return;
  }
  profile = prof.data;

  const next = emptyState();
  for (const r of prog.data) {
    if (r.earned_at) next.earned[r.badge_id] = Date.parse(r.earned_at);
    if (r.pinned) next.pinned[r.badge_id] = true;
    if (r.note) next.notes[r.badge_id] = r.note;
  }
  if (sets.data) { next.sort = sets.data.sort; next.excludedRooms = sets.data.excluded_rooms || []; next.location = sets.data.location || null; next.activateUsername = sets.data.activate_username || null; }

  const guest = loadState(STORE_KEY);
  const changed = new Set();
  for (const id of Object.keys(guest.earned)) if (!next.earned[id]) { next.earned[id] = guest.earned[id]; changed.add(id); }
  for (const id of Object.keys(guest.pinned)) if (!next.pinned[id]) { next.pinned[id] = true; changed.add(id); }
  for (const [id, n] of Object.entries(guest.notes)) if (!next.notes[id]) { next.notes[id] = n; changed.add(id); }
  const hadSettings = !!sets.data;
  if (!hadSettings) { next.sort = guest.sort || next.sort; next.excludedRooms = guest.excludedRooms || []; next.location = guest.location || null; next.activateUsername = guest.activateUsername || null; }

  // changes made with no signal that haven't been sent yet win over what the server has
  const local = state;
  for (const op of outbox) {
    if (op.k === "badge") {
      for (const f of ["earned", "pinned", "notes"]) {
        if (local[f][op.id]) next[f][op.id] = local[f][op.id]; else delete next[f][op.id];
      }
    }
    if (op.k === "settings") { next.sort = local.sort; next.excludedRooms = local.excludedRooms; next.location = local.location; next.activateUsername = local.activateUsername; }
  }
  next.profile = profile;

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
  loadOutbox();
  renderSync();
  if (user) {
    renderAccount("loading");
    await flushOutbox();
    await loadAccount();
  }
  ui.sort = state.sort || "difficulty";
  $("sort").value = ui.sort;
  renderAccount();
  party = null; invites = [];
  if (user) { startLive(); await refreshParty(); } else { stopLive(); renderParty(); }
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
    <button class="acct" id="acctBtn" aria-haspopup="true" style="--ring:${esc(profile?.color || "var(--cyan)")}">
      ${pic ? `<img src="${esc(pic)}" alt="">` : ""}<span class="acct-name">${esc(name)}</span>
    </button>
    <div class="acct-menu" id="acctMenu" hidden>
      <div class="menu-label">My party color</div>
      <div class="swatches">${PALETTE.map((c) => `<button class="swatch ${profile?.color === c ? "on" : ""}" data-color="${c}" style="--c:${c}" aria-label="Color ${c}"></button>`).join("")}</div>
      <button id="syncActivateBtn">⟳ Sync from Activate</button>
      ${state.activateUsername ? `<button id="changeActivateBtn" class="menu-sub">Activate name: <b>${esc(state.activateUsername)}</b> · change</button>` : ""}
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

// ---------- party mode ----------
const PALETTE = ["#ff4fd8", "#4d8dff", "#3dff8f", "#ff9a3c", "#22e6ff", "#b26bff", "#ffe14d", "#ff4d5e", "#ffffff"];
const PARTY_HOURS = [[1, "1 hour"], [2, "2 hours"], [3, "3 hours"], [4, "4 hours"], [6, "6 hours"], [8, "8 hours"], [12, "12 hours"], [24, "24 hours"], [0, "No auto end"]];
let party = null;     // { id, code, hostId, expiresAt, members, has: {badge: Set(userIds)}, partyMade: {badge: Set}, pins: {badge: userId} }
let invites = [];
const partyUI = { sizeFilter: true, size: null };
// "Recommended" in party mode
const reco = { mode: "levels", full: false, data: null, membersKey: "", loadedAt: 0 };
let liveChannel = null;
let refreshTimer = null;

const memberColor = (m, i) => m.color || PALETTE[i % PALETTE.length];
const partySize = () => Math.min(6, Math.max(1, partyUI.size || party?.members.length || 1));

async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) { toast(error.message || "Something went wrong."); throw error; }
  return data;
}

function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshParty, 250);
}

function applyMark(p, id, earned, users) {
  const set = (p.has[id] ||= new Set());
  const made = (p.partyMade[id] ||= new Set());
  for (const u of users || p.members.map((m) => m.id)) {
    if (earned) { if (!set.has(u)) { set.add(u); made.add(u); } }
    else if (made.has(u) || (users && u === user.id)) { set.delete(u); made.delete(u); }
  }
}
function applyPin(p, id, pinned) {
  if (pinned) p.pins[id] ||= user.id; else delete p.pins[id];
}

function buildParty(data) {
  const has = {}, partyMade = {};
  for (const r of data.progress) {
    (has[r.b] ||= new Set()).add(r.u);
    if (r.p) (partyMade[r.b] ||= new Set()).add(r.u);
  }
  const p = {
    id: data.party.id, code: data.party.code, hostId: data.party.host_id, expiresAt: data.party.expires_at,
    members: data.members.map((m, i) => ({ ...m, color: memberColor(m, i) })),
    has, partyMade,
    pins: Object.fromEntries((data.pins || []).map((x) => [x.b, x.by])),
  };
  // replay changes that haven't been sent yet
  for (const op of outbox) {
    if (op.party !== p.id) continue;
    if (op.k === "mark") applyMark(p, op.badge, op.earned, op.users);
    if (op.k === "pin") applyPin(p, op.badge, op.pinned);
  }
  return p;
}

function syncMineFromParty() {
  for (const b of badges) {
    const mine = party.has[b.id]?.has(user.id);
    if (mine && !state.earned[b.id]) state.earned[b.id] = Date.now();
    if (!mine && state.earned[b.id]) delete state.earned[b.id];
  }
  saveState();
}

function useCachedParty() {
  if (party) return;
  try {
    const cached = JSON.parse(localStorage.getItem(partyCacheKey()) || "null");
    if (cached) { party = buildParty(cached); renderParty(); render(); }
  } catch {}
}

async function refreshParty() {
  if (!user || !sb) { party = null; invites = []; renderParty(); return; }
  await flushOutbox();
  if (outbox.some((o) => o.k === "mark" || o.k === "pin")) { useCachedParty(); return; }  // still offline
  let data, error;
  try { ({ data, error } = await sb.rpc("party_state")); } catch (e) { error = e; }
  if (error) { if (isNetworkError(error)) useCachedParty(); return; }
  try {
    if (data) localStorage.setItem(partyCacheKey(), JSON.stringify(data));
    else localStorage.removeItem(partyCacheKey());
  } catch {}
  const wasIn = !!party;
  if (!data) {
    party = null;
    reco.full = false; reco.data = null; reco.membersKey = "";
    const inv = await sb.rpc("my_invites");
    invites = inv.data || [];
    if (wasIn) { await loadAccount(); toast("You're out of the party. Back to your own list."); }
    renderParty(); render();
    maybeJoinFromLink();
    return;
  }
  party = buildParty(data);
  // keep my own personal list in step with what the party checked for me
  syncMineFromParty();
  loadPartyLevels();
  invites = [];
  renderParty(); render();
}

// Everyone's synced levels (for Recommended). Only reloads when people join/leave, or every 5 minutes.
async function loadPartyLevels(force = false) {
  if (!party) return;
  const key = party.id + ":" + party.members.map((m) => m.id).sort().join(",");
  const cacheKey = `${STORE_KEY}:partylevels:${user.id}`;
  if (!reco.data) { try { const c = JSON.parse(localStorage.getItem(cacheKey) || "null"); if (c?.key === key) reco.data = c.data; } catch {} }
  if (!force && key === reco.membersKey && Date.now() - reco.loadedAt < 5 * 60 * 1000) return;
  reco.membersKey = key;
  reco.loadedAt = Date.now();
  const { data, error } = await sb.rpc("party_activate").then((r) => r, (e) => ({ error: e }));
  if (error) return;   // offline or 09 SQL not run yet: keep what we have
  reco.data = data || [];
  try { localStorage.setItem(cacheKey, JSON.stringify({ key, data: reco.data })); } catch {}
  renderParty(); renderList();
}

function partyRecs() {
  if (!party) return null;
  return recommend(party, reco.data || [], {
    badges, size: partySize(), excludedRooms: state.excludedRooms, fitsSize, mode: reco.mode,
    locationName: state.location,
  });
}

function recoItemHTML(x, compact) {
  const people = party.members;
  const needAv = x.need.map((id) => people.find((m) => m.id === id)).filter(Boolean);
  const name = (id) => esc(people.find((m) => m.id === id)?.name || "Someone");
  const pinner = x.pinnedBy ? people.find((m) => m.id === x.pinnedBy) : null;
  const notes = [
    x.locked ? `🔒 Not unlocked for everyone yet` : "",
    x.ahead?.length ? x.ahead.map((a) => `${name(a.id)} can play up to Lv ${a.upTo}`).join(" · ") : "",
  ].filter(Boolean).join(" · ");
  const diff = x.difficulty ? `<span class="tag diff ${diffClass(x.difficulty)}">${esc(x.difficulty)}</span>` : "";
  const b = x.kind === "badge" ? badges.find((y) => y.id === x.badgeId) : null;
  const open = !compact && b && ui.open.has(b.id);
  const tapAttr = b ? (compact ? `data-reco-go="${b.id}"` : `data-reco-open="${b.id}"`) : "";
  return `
    <div class="reco-item ${x.kind} ${x.locked ? "locked" : ""} ${open ? "open" : ""}" id="${b && !compact ? "reco-" + b.id : ""}">
      <div class="reco-main" ${tapAttr} ${b ? `role="button" tabindex="0"` : ""}>
        <div class="reco-title">${pinner ? `<span class="reco-pin" style="color:${esc(pinner.color)}">★</span> ` : ""}${esc(x.title)}${x.kind === "level" ? ` <span class="reco-lv">Lv ${x.level}</span>` : ""} ${compact ? "" : diff}</div>
        <div class="reco-where muted small">${esc(x.where || "")}${b && !compact ? ` · <span class="reco-more">${open ? "hide details ▴" : "how to get it ▾"}</span>` : ""}</div>
        ${notes && !compact ? `<div class="reco-note small">${notes}</div>` : ""}
      </div>
      <div class="reco-need" title="Still needs it">
        ${needAv.slice(0, compact ? 4 : 6).map((m) => avatarHTML(m, "xs")).join("")}
        <span class="ring-count">${x.need.length}/${people.length}</span>
      </div>
      ${open ? badgeDetailsHTML(b) : ""}
      ${x.kind === "badge" && !compact ? `
        <div class="reco-actions">
          <button class="pin ${x.pinnedBy ? "on" : ""}" data-pin="${x.badgeId}" aria-label="Pin for party">★</button>
          <button class="btn sm" data-check="${x.badgeId}">✓ Got it</button>
        </div>` : ""}
    </div>`;
}

// Which location the picks are for, and anything odd about it
function recoWhereHTML(r) {
  const nm = (id) => esc(party.members.find((m) => m.id === id)?.name || "Someone");
  const lines = [];
  if (r.locationName) lines.push(`📍 Picks for <b>${esc(r.locationName)}</b>${state.location ? "" : ` · <a href="#roomsBox" data-open-rooms="1">set your location</a>`}`);
  if (r.fallbackFrom) lines.push(`Nobody has synced at ${esc(r.fallbackFrom)} yet, so these use ${esc(r.locationName)}'s games. Sync from Activate after playing there.`);
  if (r.newHere?.length) lines.push(`${r.newHere.map(nm).join(", ")} ${r.newHere.length === 1 ? "hasn't" : "haven't"} played here yet, so they start at level 1.`);
  return lines.length ? `<div class="muted small reco-loc">${lines.join("<br>")}</div>` : "";
}

function recoCardHTML() {
  const r = partyRecs();
  if (!r) return "";
  const items = [...r.pinned, ...r.list];
  const noData = !r.hasLevels;
  return `
    <div class="reco-card" id="recoCard">
      <div class="reco-head">
        <div class="party-title" style="margin:0">⭐ Recommended</div>
        <div class="seg reco-seg">
          <button data-reco="levels" class="${reco.mode === "levels" ? "on" : ""}">New levels</button>
          <button data-reco="badges" class="${reco.mode === "badges" ? "on" : ""}">Easy badges</button>
        </div>
      </div>
      ${recoWhereHTML(r)}
      ${r.missingData.length ? `<div class="muted small reco-warn">${r.missingData.map((id) => esc(party.members.find((m) => m.id === id)?.name || "Someone")).join(", ")} ${r.missingData.length === 1 ? "hasn't" : "haven't"} synced from Activate yet, so their levels aren't counted.</div>` : ""}
      ${noData && reco.mode === "levels"
        ? `<div class="muted small">Level picks need Sync from Activate. Tap your name, then ⟳ Sync from Activate.</div>`
        : items.length
          ? items.slice(0, 3).map((x) => recoItemHTML(x, true)).join("")
          : `<div class="muted small">Nothing to suggest right now. Nice!</div>`}
      ${items.length > 3 || r.pinned.length ? `<button class="btn sm reco-all" data-reco-full="1">See all ${items.length}</button>` : ""}
    </div>`;
}

function recoFullHTML() {
  const r = partyRecs();
  const items = [...r.pinned, ...r.list];
  return `
    <div class="reco-full">
      <div class="reco-full-head">
        <button class="btn sm ghost" data-reco-full="0">← Back to badges</button>
        <div class="seg reco-seg">
          <button data-reco="levels" class="${reco.mode === "levels" ? "on" : ""}">New levels</button>
          <button data-reco="badges" class="${reco.mode === "badges" ? "on" : ""}">Easy badges</button>
        </div>
      </div>
      ${recoWhereHTML(r)}
      <p class="muted small">${reco.mode === "levels"
        ? "Levels the party can play now (up to what everyone has unlocked), with the most people who haven't beaten them first."
        : "Badges the party still needs that fit your party size and are unlocked for everyone, easiest first."}
        Party pins are always on top.</p>
      ${r.pinned.length ? `<div class="reco-group">Pinned for the party</div>${r.pinned.map((x) => recoItemHTML(x, false)).join("")}` : ""}
      ${r.pinned.length && r.list.length ? `<div class="reco-group">${reco.mode === "levels" ? "New levels" : "Easy badges"}</div>` : ""}
      ${r.list.slice(0, 40).map((x) => recoItemHTML(x, false)).join("") || `<div class="empty">${!r.hasLevels ? "Sync from Activate to get level picks." : "Nothing to suggest right now."}</div>`}
    </div>`;
}

function startLive() {
  if (!sb || liveChannel) return;
  liveChannel = sb.channel("vdwlkrs-live");
  for (const table of ["badge_progress", "party_members", "parties", "party_invites", "party_pins"]) {
    liveChannel.on("postgres_changes", { event: "*", schema: "public", table }, refreshSoon);
  }
  liveChannel.subscribe();
}
function stopLive() {
  if (liveChannel) { sb.removeChannel(liveChannel); liveChannel = null; }
}

// In a party the star is shared with everyone; otherwise it's your own pin.
const isPinned = (id) => (party ? !!party.pins[id] : !!state.pinned[id]);
function pinColor(id) {
  if (!party || !party.pins[id]) return null;
  return party.members.find((m) => m.id === party.pins[id])?.color || "var(--orange)";
}

async function partyPin(id) {
  const on = !party.pins[id];
  applyPin(party, id, on);
  renderList();
  queue({ k: "pin", party: party.id, badge: id, pinned: on });
  await refreshParty();
}

// how many party members still need this badge (complete badges sort last)
function stillNeed(id) {
  const have = party.has[id] ? party.members.filter((m) => party.has[id].has(m.id)).length : 0;
  const left = party.members.length - have;
  return left === 0 ? 99 : left;
}

const isComplete = (id) => !!party && party.members.length > 0 && (party.has[id]?.size || 0) >= party.members.length;
const isDone = (id) => (party ? isComplete(id) : !!state.earned[id]);

// Does this badge fit a party of n people? Uses "done before with" first, then the ideal count.
function fitsSize(b, n) {
  const done = String(b.completedAs || "").split(/[,\s]+/).map(Number).filter((x) => x > 0);
  const ideal = parseInt(b.players, 10);
  if (done.length) return done.includes(n) || ideal === n;
  if (!isNaN(ideal)) return ideal === n;
  return true;
}

async function partyMark(id, earned, users = null) {
  // show it right away, save it in the outbox, then send when there's signal
  applyMark(party, id, earned, users);
  syncMineFromParty();
  render();
  queue({ k: "mark", party: party.id, badge: id, earned, users });
  await refreshParty();
  if (!earned && !users && isComplete(id)) toast("Everyone already had this one before the party.");
}

function avatarHTML(m, cls = "") {
  const initial = esc((m.name || "?").trim().charAt(0).toUpperCase());
  return `<span class="av ${cls}" style="--ring:${esc(m.color)}">${m.avatar ? `<img src="${esc(m.avatar)}" alt="">` : `<span class="av-initial">${initial}</span>`}</span>`;
}

function timeText(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function renderSortOptions() {
  const sel = $("sort");
  const has = !!sel.querySelector('option[value="close"]');
  if (party && !has) sel.insertAdjacentHTML("beforeend", `<option value="close">Sort: Closest to done</option>`);
  if (!party && has) sel.querySelector('option[value="close"]').remove();
  sel.value = ui.sort === "close" && !party ? "difficulty" : ui.sort;
}

function renderParty() {
  renderSortOptions();
  const el = $("party");
  if (!user || !sb) {
    el.innerHTML = user === null && sb ? `<div class="party-card idle"><div class="party-title">Party mode</div><p class="muted small">Log in with Discord to party up with friends.</p></div>` : "";
    return;
  }
  if (!party) {
    el.innerHTML = `
      <div class="party-card idle">
        <div class="party-title">Party mode</div>
        <div class="party-actions">
          <button class="btn primary" data-act="start">Start party</button>
          <form class="join" id="joinForm" autocomplete="off">
            <input id="joinCode" maxlength="4" placeholder="CODE" aria-label="Party code" autocapitalize="characters">
            <button class="btn" type="submit">Join</button>
          </form>
        </div>
        ${invites.map((i) => `
          <div class="invite">
            ${avatarHTML({ name: i.inviter_name, avatar: i.inviter_avatar, color: i.inviter_color || PALETTE[1] }, "sm")}
            <span><b>${esc(i.inviter_name || "Someone")}</b> invited you to party <b>${esc(i.code)}</b></span>
            <button class="btn primary sm" data-act="accept" data-party="${i.party_id}">Join</button>
            <button class="btn ghost sm" data-act="decline" data-party="${i.party_id}">✕</button>
          </div>`).join("")}
      </div>`;
    return;
  }
  const amHost = party.hostId === user.id;
  const n = partySize();
  el.innerHTML = `
    <div class="party-card live">
      <div class="party-top">
        <div>
          <div class="party-label">PARTY</div>
          <div class="party-code">${esc(party.code)}</div>
        </div>
        <div class="party-top-right">
          <div class="muted small">${party.expiresAt ? "Auto-ends " + timeText(party.expiresAt) : "No auto end"}</div>
          <div class="party-buttons">
            <button class="btn sm" data-act="share">Share</button>
            <button class="btn sm" data-act="invite">Invite</button>
          </div>
        </div>
      </div>
      <div class="party-members">
        ${party.members.map((m) => `
          <div class="pm">
            ${avatarHTML(m)}
            <span class="pm-name" style="color:${esc(m.color)}">${m.id === party.hostId ? "👑 " : ""}${esc(m.name || "Player")}</span>
          </div>`).join("")}
      </div>
      <div class="party-filter">
        <label class="switch"><input type="checkbox" id="sizeToggle" ${partyUI.sizeFilter ? "checked" : ""}><span></span></label>
        <span>Only badges for</span>
        <select id="sizeSel" aria-label="Party size">${[1, 2, 3, 4, 5, 6].map((k) => `<option value="${k}" ${k === n ? "selected" : ""}>${k}</option>`).join("")}</select>
        <span>players</span>
      </div>
      ${recoCardHTML()}
      <div class="party-bottom">
        <button class="btn ghost sm" data-act="leave">Leave party</button>
        ${amHost ? `<button class="btn danger sm" data-act="end">End party</button>` : ""}
      </div>
    </div>`;
}

// ---------- pop-up boxes ----------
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
function confirmBox(title, text, yes, danger = false) {
  return openModal(`
    <h3>${title}</h3>
    <p class="muted">${text}</p>
    <div class="modal-buttons">
      <button class="btn ghost" data-modal="no">Cancel</button>
      <button class="btn ${danger ? "danger" : "primary"}" data-modal="yes">${yes}</button>
    </div>`);
}

async function startPartyFlow() {
  const res = await openModal(`
    <h3>Start a party</h3>
    <p class="muted">Friends join with your code. Everyone's checks show up live.</p>
    <label class="field">Auto-end after
      <select id="hoursSel">${PARTY_HOURS.map(([h, label]) => `<option value="${h}" ${h === 4 ? "selected" : ""}>${label}</option>`).join("")}</select>
    </label>
    <div class="modal-buttons">
      <button class="btn ghost" data-modal="no">Cancel</button>
      <button class="btn primary" data-modal="yes">Start</button>
    </div>`);
  if (res?.answer !== "yes") return;
  try {
    await rpc("create_party", { p_hours: Number(res.hours) });
    partyUI.size = null;
    await refreshParty();
  } catch { /* toast already shown */ }
}

async function joinParty(code) {
  code = String(code || "").trim().toUpperCase();
  if (code.length !== 4) return toast("Party codes are 4 letters or numbers.");
  try {
    await rpc("join_party", { p_code: code });
    partyUI.size = null;
    await refreshParty();
    toast(`Joined party ${code}!`);
  } catch { /* toast already shown */ }
}

async function invitePeopleFlow() {
  const { data } = await sb.rpc("past_partners");
  const inParty = new Set(party.members.map((m) => m.id));
  const people = (data || []).filter((p) => !inParty.has(p.id));
  const res = await openModal(`
    <h3>Invite to party ${esc(party.code)}</h3>
    ${people.length ? `<div class="people">${people.map((p, i) => `
      <div class="person">
        ${avatarHTML({ ...p, color: p.color || PALETTE[i % PALETTE.length] }, "sm")}
        <span>${esc(p.name || "Player")}</span>
        <button class="btn primary sm" data-invite="${p.id}">Invite</button>
      </div>`).join("")}</div>`
      : `<p class="muted">People you've partied with before show up here. For now, share the code or link.</p>`}
    <div class="modal-buttons">
      <button class="btn" data-modal="share">Share link</button>
      <button class="btn ghost" data-modal="no">Done</button>
    </div>`);
  if (res?.answer === "share") sharePartyLink();
}

async function sharePartyLink() {
  const url = `${location.origin}${location.pathname}?join=${party.code}`;
  const text = `Join my Activate party! Code: ${party.code}`;
  try {
    if (navigator.share) { await navigator.share({ title: "Vdwlkrs party", text, url }); return; }
  } catch { return; }
  try { await navigator.clipboard.writeText(url); toast("Link copied!"); }
  catch { toast(`Code: ${party.code}`); }
}

// ?join=CODE links
const PENDING_KEY = "vdwlkrs-pending-join";
(function readJoinLink() {
  const code = new URLSearchParams(location.search).get("join");
  if (!code) return;
  try { localStorage.setItem(PENDING_KEY, code.toUpperCase().slice(0, 4)); } catch {}
  history.replaceState(null, "", location.pathname);
})();
async function maybeJoinFromLink() {
  let code = null;
  try { code = localStorage.getItem(PENDING_KEY); } catch {}
  if (!code || party) return;
  try { localStorage.removeItem(PENDING_KEY); } catch {}
  const res = await confirmBox("Join party?", `Join party <b>${esc(code)}</b>?`, "Join");
  if (res?.answer === "yes") joinParty(code);
}

// ---------- sync from Activate ----------
// Activate's names are a little different (like "15s in 15s" or "Activ8"), so compare loosely.
const looseName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9.%?]/g, "");
function matchActivateBadge(a) {
  const n = looseName(a.name);
  const hits = badges.filter((b) => looseName(b.name) === n);
  if (hits.length <= 1) return hits[0] || null;
  // two badges share a name (Untouchable 5.0): pick the one whose game is in the description
  return hits.find((b) => (b.desc.match(/of ([A-Z][\w-]+)/) || [])[1] && a.description.includes(b.desc.match(/of ([A-Z][\w-]+)/)[1])) || null;
}

// Sync right away if your Activate name is saved; ask for it the first time or when changing it.
async function activateSyncFlow(askName = false) {
  if (!user) return toast("Log in first.");
  let name = state.activateUsername;
  if (askName || !name) {
  const res = await openModal(`
    <h3>Sync from Activate</h3>
    <p class="muted">Checks off the badges your Activate profile says you've earned. It only adds badges, never removes any.</p>
    <label class="field">Your Activate username
      <input id="activateName" class="text-in" maxlength="40" autocomplete="off" autocapitalize="none" spellcheck="false"
        value="${esc(state.activateUsername || "")}" placeholder="Same name as on the Activate scoreboard">
    </label>
    <p class="muted small">It's saved to your account, so next time Sync runs right away. You can change it from the menu.</p>
    <div class="modal-buttons">
      <button class="btn ghost" data-modal="no">Cancel</button>
      <button class="btn primary" data-modal="yes">Save and sync</button>
    </div>`);
  if (res?.answer !== "yes") return;
  name = String(res.activateName || "").trim();
  }
  if (!/^[A-Za-z0-9_.\-]{1,40}$/.test(name)) return toast("That doesn't look like an Activate username.");
  if (!navigator.onLine) return toast("You need signal to sync from Activate.");

  toast(`Syncing ${name} from Activate…`);
  let data, error;
  try { ({ data, error } = await sb.functions.invoke("activate-sync", { body: { username: name } })); }
  catch (e) { error = e; }
  if (error) {
    let msg = "Couldn't reach the sync helper. Is the activate-sync function set up in Supabase?";
    let notFound = false;
    try { const body = await error.context?.json?.(); if (body?.error) msg = body.error; notFound = error.context?.status === 404; } catch {}
    if (notFound && !askName) {
      const fix = await confirmBox("Player not found", `Activate doesn't have a player named <b>${esc(name)}</b>. Want to fix the name?`, "Change name");
      if (fix?.answer === "yes") return activateSyncFlow(true);
      return;
    }
    return toast(msg);
  }

  if (state.activateUsername !== name) { state.activateUsername = name; saveState(); syncSettings(); renderAccount(); }

  // save stats and levels beaten for the Games and Crew pages
  const snapshot = { user_id: user.id, username: data.username || name, summary: data.summary || null, locations: data.locations || [], synced_at: new Date().toISOString() };
  try { localStorage.setItem(`${STORE_KEY}:activate:${user.id}`, JSON.stringify(snapshot)); } catch {}
  sb.from("activate_stats").upsert(snapshot).then(({ error }) => {
    if (error && !isNetworkError(error)) console.warn("Stats not saved to account (run 08_activate_stats.sql):", error.message);
  });
  const added = [], unknown = [];
  for (const a of data.earned || []) {
    const b = matchActivateBadge(a);
    if (!b) { unknown.push(a.name); continue; }
    if (!state.earned[b.id]) { state.earned[b.id] = Date.now(); added.push(b.name); queue({ k: "badge", id: b.id, clearParty: true }); }
  }
  saveState();
  render();
  flushOutbox().then(() => { if (party) refreshParty(); });

  const total = (data.earned || []).length;
  await openModal(`
    <h3>${added.length ? `Added ${added.length} badge${added.length === 1 ? "" : "s"}!` : "You're all caught up"}</h3>
    <p class="muted">Activate says <b>${esc(name)}</b> has earned ${total} badge${total === 1 ? "" : "s"}${data.locations?.length ? "" : " (no locations played yet)"}.
      Your stats and levels beaten are updated on the <a href="games.html">Games</a> page.</p>
    ${added.length ? `<div class="sync-list">${added.map((n) => `<span class="tag">✓ ${esc(n)}</span>`).join("")}</div>` : ""}
    ${unknown.length ? `<p class="muted small">Not on our list yet: ${unknown.map(esc).join(", ")}</p>` : ""}
    <div class="modal-buttons"><button class="btn primary" data-modal="ok">Nice</button></div>`);
}

async function setMyColor(color) {
  const { error } = await sb.from("profiles").update({ color }).eq("id", user.id);
  if (error) return toast("Couldn't save your color.");
  profile = { ...(profile || {}), color };
  renderAccount();
  if (party) refreshParty();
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

// Which location matches the rooms you've hidden? (so we don't need to store it separately)
function missingRooms(loc) {
  return allRooms().filter((r) => !loc.rooms.includes(r));
}
function currentLocation() {
  const loc = locations.find((l) => l.name === state.location);
  if (!loc) return null;
  // if you've changed the rooms by hand since picking, it's "custom" now
  return missingRooms(loc).sort().join("|") === [...state.excludedRooms].sort().join("|") ? loc : null;
}
function renderLocations() {
  const sel = $("locationSel");
  if (!sel) return;
  const cur = currentLocation();
  const byCountry = {};
  for (const l of locations) (byCountry[l.country] ||= []).push(l);
  sel.innerHTML = `<option value="">${state.excludedRooms.length && !cur ? "Custom rooms" : "Not set (show all rooms)"}</option>` +
    Object.entries(byCountry).map(([c, ls]) => `<optgroup label="${esc(c)}">${ls.map((l) =>
      `<option value="${esc(l.name)}" ${cur?.name === l.name ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</optgroup>`).join("");
  $("roomsSummary").textContent = cur
    ? `My Activate: ${cur.name}`
    : state.excludedRooms.length ? `Hiding ${state.excludedRooms.length} room${state.excludedRooms.length === 1 ? "" : "s"}` : "My Activate location and rooms";
}

function renderRoomChips() {
  renderLocations();
  $("roomList").innerHTML = allRooms().map((r) =>
    `<button class="chip ${state.excludedRooms.includes(r) ? "off" : ""}" data-room="${esc(r)}">${esc(r)}</button>`
  ).join("");
}

function renderProgress() {
  const avail = badges.filter((b) => isAvailable(b) && !b.retired);
  const earned = avail.filter((b) => isDone(b.id)).length;
  const total = avail.length;
  $("count").innerHTML = `${earned} <span>/ ${total} badges${party ? " · whole party" : ""}</span>`;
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

// How to get a badge: description, notes, players, and hint/answer behind tap-to-reveal
function badgeDetailsHTML(b, extra = "") {
  const meta = [
    b.level ? `Game/level: ${esc(b.level)}` : "",
    b.rooms?.length ? `Room: ${b.rooms.map(esc).join(", ")}` : "",
    b.players && b.players !== "N/A" ? `Players: ${esc(b.players)}` : "",
    b.completedAs && b.completedAs !== "N/A" ? `Done before with: ${esc(b.completedAs)} players` : "",
  ].filter(Boolean).join(" · ");
  const spoil = (label, text, key) => text ? `
    <div class="spoiler ${ui.shown.has(key) ? "shown" : ""}">
      <button data-reveal="${key}">Tap to show ${label.toLowerCase()}</button>
      <div class="hidden-text"><div class="label">${label}</div>${linkify(text)}</div>
    </div>` : "";
  return `
    <div class="details">
      <p>${esc(b.desc)}</p>
      ${b.note ? `<p class="meta">Note: ${esc(b.note)}</p>` : ""}
      ${meta ? `<p class="meta">${meta}</p>` : ""}
      ${extra}
      ${spoil("Hint", b.hint, b.id + ":hint")}
      ${spoil("Answer", b.answer, b.id + ":answer")}
      <textarea class="note" data-note="${b.id}" rows="1" placeholder="Your notes…">${esc(state.notes[b.id] || "")}</textarea>
    </div>`;
}

function ringsHTML(b) {
  if (!party) return "";
  const have = party.has[b.id] || new Set();
  return `
    <div class="rings">
      ${party.members.map((m) => `
        <button class="ring ${have.has(m.id) ? "has" : ""}" data-member="${m.id}" data-badge="${b.id}" style="--ring:${esc(m.color)}"
          aria-label="${esc(m.name || "Player")} ${have.has(m.id) ? "has" : "doesn't have"} this">${avatarHTML(m, "xs")}</button>`).join("")}
      <span class="ring-count">${[...have].filter((u) => party.members.some((m) => m.id === u)).length}/${party.members.length}</span>
    </div>`;
}

function badgeHTML(b) {
  const earned = isDone(b.id);
  const pinned = isPinned(b.id);
  const pinBy = pinColor(b.id);
  const pinner = party && party.pins[b.id] ? party.members.find((m) => m.id === party.pins[b.id]) : null;
  const open = ui.open.has(b.id);
  const tags = [
    b.difficulty ? `<span class="tag diff">${esc(b.difficulty)}</span>` : `<span class="tag">Unrated</span>`,
    ...b.rooms.map((r) => `<span class="tag">${esc(r)}</span>`),
    b.players && b.players !== "N/A" ? `<span class="tag">👥 ${esc(b.players)}${/^\d+$/.test(b.players) ? "p" : ""}</span>` : "",
    b.spoiler ? `<span class="tag">🥚 Secret</span>` : "",
    b.retired ? `<span class="tag">Maybe retired</span>` : "",
  ].join("");

  const details = open ? badgeDetailsHTML(b) : "";

  return `
    <div class="badge ${diffClass(b.difficulty)} ${earned ? "earned" : ""} ${pinned ? "pinned" : ""} ${open ? "open" : ""}" data-id="${b.id}">
      <div class="badge-row">
        <button class="check" data-check="${b.id}" aria-label="${earned ? "Unmark" : "Mark"} ${esc(b.name)}">✓</button>
        <div class="badge-main" data-toggle="${b.id}">
          <div class="badge-name">${esc(b.name)}</div>
          <div class="tags">${tags}</div>
        </div>
        <button class="pin" data-pin="${b.id}" ${pinBy ? `style="--pin:${esc(pinBy)}"` : ""}
          title="${party ? (pinner ? `Pinned for the party by ${esc(pinner.name || "a player")}` : "Pin for the whole party") : "Pin to the top"}"
          aria-label="${pinned ? "Unpin" : "Pin"} ${esc(b.name)}">★</button>
      </div>
      ${ringsHTML(b)}
      ${details}
    </div>`;
}

function filtered() {
  const q = ui.search.trim().toLowerCase();
  let list = badges.filter((b) => {
    if (!isAvailable(b)) return false;
    if (ui.status === "earned" && !isDone(b.id)) return false;
    if (ui.status === "remaining" && isDone(b.id)) return false;
    if (party && partyUI.sizeFilter && !fitsSize(b, partySize())) return false;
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
    // party only: badges the fewest people still need come first (done ones last)
    close: (a, b) => stillNeed(a.id) - stillNeed(b.id) || by.difficulty(a, b),
  };
  const sortBy = by[ui.sort === "close" && !party ? "difficulty" : ui.sort] || by.difficulty;
  return list.sort((a, b) => (isPinned(b.id) ? 1 : 0) - (isPinned(a.id) ? 1 : 0) || sortBy(a, b));
}

function renderList() {
  if (party && reco.full) {
    $("resultCount").textContent = "";
    $("list").innerHTML = recoFullHTML();
    return;
  }
  const list = filtered();
  $("resultCount").textContent = `${list.length} badge${list.length === 1 ? "" : "s"}`;
  $("list").innerHTML = list.length ? list.map(badgeHTML).join("") : `<div class="empty">No badges here. Nice work, or try other filters.</div>`;
}

function render() {
  renderProgress(); renderList();
  const card = $("recoCard");
  if (card && party) card.outerHTML = recoCardHTML();
}

// ---------- events ----------
document.addEventListener("click", (e) => {
  if (e.target.closest("#loginBtn")) return login();
  if (e.target.closest("#logoutBtn")) return logout();
  if (e.target.closest("#syncActivateBtn")) { $("acctMenu").hidden = true; return activateSyncFlow(); }
  if (e.target.closest("#changeActivateBtn")) { $("acctMenu").hidden = true; return activateSyncFlow(true); }
  const menu = $("acctMenu");
  if (e.target.closest("#acctBtn")) { menu.hidden = !menu.hidden; return; }
  if (menu && !e.target.closest("#acctMenu")) menu.hidden = true;
  const sw = e.target.closest("[data-color]");
  if (sw) return setMyColor(sw.dataset.color);

  const m = e.target.closest("[data-modal]");
  if (m) {
    const hours = $("hoursSel")?.value;
    const activateName = $("activateName")?.value;
    return closeModal({ answer: m.dataset.modal, hours, activateName });
  }
  if (e.target.id === "modal") return closeModal({ answer: "no" });
  const inv = e.target.closest("[data-invite]");
  if (inv) {
    inv.disabled = true;
    rpc("invite_to_party", { p_user: inv.dataset.invite }).then(() => { inv.textContent = "Sent"; }).catch(() => { inv.disabled = false; });
    return;
  }

  if (e.target.closest("[data-open-rooms]")) { e.preventDefault(); $("roomsBox").open = true; $("roomsBox").scrollIntoView({ behavior: "smooth" }); return; }
  const ro = e.target.closest("[data-reco-open]");
  if (ro) { const id = ro.dataset.recoOpen; ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id); renderList(); return; }
  const rg = e.target.closest("[data-reco-go]");
  if (rg) {
    const id = rg.dataset.recoGo;
    reco.full = true; ui.open.add(id); renderList();
    document.getElementById("reco-" + id)?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const rm = e.target.closest("[data-reco]");
  if (rm) { reco.mode = rm.dataset.reco; renderParty(); renderList(); return; }
  const rf = e.target.closest("[data-reco-full]");
  if (rf) {
    reco.full = rf.dataset.recoFull === "1";
    renderList();
    if (reco.full) $("list").scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  const act = e.target.closest("[data-act]");
  if (act) return partyAction(act.dataset.act, act.dataset.party);

  const ring = e.target.closest("[data-member]");
  if (ring && party) {
    const has = party.has[ring.dataset.badge]?.has(ring.dataset.member);
    return partyMark(ring.dataset.badge, !has, [ring.dataset.member]);
  }

  const t = e.target.closest("[data-check],[data-pin],[data-toggle],[data-reveal],[data-room],#status button");
  if (!t) return;
  if (t.dataset.check) {
    const id = t.dataset.check;
    if (party) return partyMark(id, !isComplete(id));
    if (state.earned[id]) delete state.earned[id]; else state.earned[id] = Date.now();
    saveState(); render(); syncBadge(id, true);
  } else if (t.dataset.pin) {
    const id = t.dataset.pin;
    if (party) return partyPin(id);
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

async function partyAction(act, partyId) {
  if (act === "start") return startPartyFlow();
  if (act === "share") return sharePartyLink();
  if (act === "invite") return invitePeopleFlow();
  if (act === "accept") {
    try { await rpc("accept_invite", { p_party: partyId }); partyUI.size = null; await refreshParty(); } catch {}
    return;
  }
  if (act === "decline") {
    try { await rpc("decline_invite", { p_party: partyId }); await refreshParty(); } catch {}
    return;
  }
  if (act === "leave") {
    const res = await confirmBox("Leave the party?", "Your badges stay saved. You can rejoin with the code while the party is still going.", "Leave", true);
    if (res?.answer !== "yes") return;
    try { await rpc("leave_party"); await refreshParty(); } catch {}
    return;
  }
  if (act === "end") {
    const res = await confirmBox("End the party for everyone?", "Everyone goes back to their own list. All badges stay saved.", "End party", true);
    if (res?.answer !== "yes") return;
    try { await rpc("end_party"); await refreshParty(); } catch {}
  }
}

document.addEventListener("submit", (e) => {
  if (e.target.id === "joinForm") { e.preventDefault(); joinParty($("joinCode").value); }
});

document.addEventListener("change", (e) => {
  if (e.target.id === "sizeToggle") { partyUI.sizeFilter = e.target.checked; render(); }
  if (e.target.id === "sizeSel") { partyUI.size = Number(e.target.value); render(); }
});

document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("modal").hidden) closeModal({ answer: "no" }); });

window.addEventListener("online", () => { renderSync(); if (user) refreshParty(); else flushOutbox(); });
window.addEventListener("offline", renderSync);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && user) refreshParty(); });
setInterval(() => { if (user && document.visibilityState === "visible") refreshParty(); }, 20000);

document.addEventListener("input", (e) => {
  if (e.target.dataset.note) {
    const id = e.target.dataset.note;
    const v = e.target.value;
    if (v.trim()) state.notes[id] = v; else delete state.notes[id];
    saveState(); syncNoteSoon(id);
  }
});

$("locationSel").addEventListener("change", (e) => {
  const loc = locations.find((l) => l.name === e.target.value);
  state.excludedRooms = loc ? missingRooms(loc) : [];
  state.location = loc ? loc.name : null;
  saveState(); renderRoomChips(); render(); syncSettings();
  if (party) renderParty();
  if (loc) toast(`Showing badges for ${loc.name}.`);
});

$("search").addEventListener("input", (e) => { ui.search = e.target.value; renderList(); });
$("room").addEventListener("change", (e) => { ui.room = e.target.value; renderList(); });
$("difficulty").addEventListener("change", (e) => { ui.difficulty = e.target.value; renderList(); });
$("sort").value = ui.sort;
$("sort").addEventListener("change", (e) => { ui.sort = state.sort = e.target.value; saveState(); renderList(); syncSettings(); });

// ---------- start ----------
renderAccount();
if (sb) sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => onAuth(session), 0); });

fetch("data/locations.json").then((r) => r.json()).then((d) => { locations = d.locations; if (badges.length) renderLocations(); }).catch(() => {});

fetch("data/badges.json")
  .then((r) => r.json())
  .then((data) => { badges = data.badges; renderControls(); render(); })
  .catch(() => { $("list").innerHTML = `<div class="empty">Couldn't load badges. Try refreshing.</div>`; });
