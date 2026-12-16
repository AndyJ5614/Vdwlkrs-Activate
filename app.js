// Vdwlkrs Activate Checklist: personal checklist (saved on this device for now)

const STORE_KEY = "vdwlkrs-activate-v1";
const DIFFS = ["Easy", "Medium", "Hard", "Very Hard"];
const TROPHIES = [
  { name: "Bronze", at: 25, cls: "t-bronze" },
  { name: "Silver", at: 50, cls: "t-silver" },
  { name: "Gold", at: 75, cls: "t-gold" },
];

let badges = [];
let state = loadState();
const ui = { search: "", room: "all", difficulty: "all", status: "remaining", sort: state.sort || "difficulty", open: new Set(), shown: new Set() };

// ---------- storage ----------
function loadState() {
  const empty = { earned: {}, pinned: {}, notes: {}, excludedRooms: [], sort: "difficulty" };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? { ...empty, ...JSON.parse(raw) } : empty;
  } catch {
    return empty;
  }
}
function saveState() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* storage blocked */ }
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
  const t = e.target.closest("[data-check],[data-pin],[data-toggle],[data-reveal],[data-room],#status button");
  if (!t) return;
  if (t.dataset.check) {
    const id = t.dataset.check;
    if (state.earned[id]) delete state.earned[id]; else state.earned[id] = Date.now();
    saveState(); render();
  } else if (t.dataset.pin) {
    const id = t.dataset.pin;
    if (state.pinned[id]) delete state.pinned[id]; else state.pinned[id] = true;
    saveState(); renderList();
  } else if (t.dataset.toggle) {
    const id = t.dataset.toggle;
    ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id);
    renderList();
  } else if (t.dataset.reveal) {
    ui.shown.add(t.dataset.reveal); renderList();
  } else if (t.dataset.room) {
    const r = t.dataset.room;
    state.excludedRooms = state.excludedRooms.includes(r) ? state.excludedRooms.filter((x) => x !== r) : [...state.excludedRooms, r];
    saveState(); renderRoomChips(); render();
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
    saveState();
  }
});

$("search").addEventListener("input", (e) => { ui.search = e.target.value; renderList(); });
$("room").addEventListener("change", (e) => { ui.room = e.target.value; renderList(); });
$("difficulty").addEventListener("change", (e) => { ui.difficulty = e.target.value; renderList(); });
$("sort").value = ui.sort;
$("sort").addEventListener("change", (e) => { ui.sort = state.sort = e.target.value; saveState(); renderList(); });

// ---------- start ----------
fetch("data/badges.json")
  .then((r) => r.json())
  .then((data) => { badges = data.badges; renderControls(); render(); })
  .catch(() => { $("list").innerHTML = `<div class="empty">Couldn't load badges. Try refreshing.</div>`; });
