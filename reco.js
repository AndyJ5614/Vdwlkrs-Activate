// Vdwlkrs Activate: "Recommended" picks for a party.
// Pure functions (no page code), so they're easy to test.

const DIFFS = ["Easy", "Medium", "Hard", "Very Hard"];
const diffRank = (d) => { const i = DIFFS.indexOf(d); return i === -1 ? 9 : i; };
const loose = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
// badge text uses some older game names
const ALIASES = { trivial: "trivia" };
const LEAD_WORDS = /^(?:(?:complete|win|beat|earn|solve|answer|keep|get|play|finish|end|each wave of|any level of|any level in)\s+)+/i;

// Find which game and level a badge is about, from its description.
// "Complete Barrage level 8 by..." -> Barrage, 8. "Win level 5 of Wormholes..." -> Wormholes, 5.
export function badgeTarget(b, gamesByName) {
  const d = String(b.desc || "");
  const tries = [];
  const m1 = d.match(/level (\d+) of ([A-Z0-9][\w'’-]*(?: [A-Z0-9][\w'’-]*)*)/);
  if (m1) tries.push([m1[2], Number(m1[1])]);
  const re = /((?:[A-Z0-9][\w'’-]*\s+)*?[A-Z0-9][\w'’-]*) level (\d+)/g;
  let m;
  while ((m = re.exec(d))) tries.push([m[1].replace(LEAD_WORDS, ""), Number(m[2])]);
  for (const [name, level] of tries) {
    // try the full name, then drop leading words one at a time ("Complete 15 Green" -> "15 Green")
    const words = name.split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      const k = loose(words.slice(i).join(" "));
      const g = gamesByName.get(k) || gamesByName.get(ALIASES[k]);
      if (g && level >= 1 && level <= g.levels) return { game: g, level };
    }
  }
  return null;
}

// Badges that work in any game at a level: "Win the same level 5 twice" (1 game), "5 for 5" (5 different games).
export function genericLevelNeed(b) {
  if (!/\b(any|same|different)\b/i.test(b.desc || "") && !/\bfor\b/i.test(b.name || "")) return null;
  const m = String(b.desc || "").match(/level (\d+)/);
  if (!m) return null;
  const n = /(\d+) for \1/i.exec(b.name || "");
  return { level: Number(m[1]), games: n ? Number(n[1]) : 1 };
}

// Highest level number a player has unlocked in a game (beat level N to unlock N+1).
function unlockedUpTo(beatSet, game) {
  let top = 0;
  for (let i = 0; i < game.levels; i++) if (beatSet.has(`${game.id}:${i}`)) top = i + 1;
  return Math.min(game.levels, top + 1);
}

// Pick the location most of the party has synced data for.
function pickLocation(snaps) {
  const count = new Map();
  for (const s of snaps) for (const l of s.locations || []) {
    if (!(l.games || []).length) continue;
    count.set(l.id, (count.get(l.id) || 0) + 1 + (l.beaten?.length || 0) / 10000);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * party: { members: [{id, name, color}], has: {badgeId: Set(userId)}, pins: {badgeId: userId} }
 * activate: [{ id, locations: [{ id, beaten: [[gameId, levelIdx, score]], games: [[id, name, room, levels, competitive]] }] }]
 * opts: { badges, size, excludedRooms, fitsSize, mode: "levels" | "badges", locationName }
 */
export function recommend(party, activate, opts) {
  const members = party.members;
  const snaps = (activate || []).filter((a) => a && Array.isArray(a.locations) && a.locations.length);
  // Use the location you're at (your "My Activate" pick) if anyone has synced data there.
  let locId = null, fallbackFrom = null;
  if (opts.locationName) {
    const want = loose(opts.locationName);
    for (const sn of snaps) for (const l of sn.locations) {
      if (l.name && loose(l.name) === want && (l.games || []).length) locId = l.id;
    }
    if (locId == null) fallbackFrom = opts.locationName;
  }
  if (locId == null) locId = pickLocation(snaps);
  const locOf = (s) => (s.locations || []).find((l) => l.id === locId);
  const gamesRaw = (snaps.map(locOf).find((l) => l && (l.games || []).length) || {}).games || [];
  const games = gamesRaw
    .map(([id, name, room, levels, comp]) => ({ id, name, room, levels, comp: !!comp }))
    .filter((g) => !g.comp && g.levels > 0 && !opts.excludedRooms.includes(g.room));
  const gamesByName = new Map(games.map((g) => [loose(g.name), g]));

  const locName = (snaps.map(locOf).find((l) => l && l.name) || {}).name || null;

  // who has synced, and what they've beaten here. Synced but never played here = starting from level 1.
  const beat = new Map();
  const newHere = [];
  for (const s of snaps) {
    const l = locOf(s);
    if (l) beat.set(s.id, new Set((l.beaten || []).map(([g, lv]) => `${g}:${lv}`)));
    else if (locId != null) { beat.set(s.id, new Set()); newHere.push(s.id); }
  }
  const synced = members.filter((m) => beat.has(m.id));
  const missingData = members.filter((m) => !beat.has(m.id));

  const unlockInfo = (game) => {
    if (!synced.length) return { groupMax: null, ahead: [] };
    const each = synced.map((m) => ({ id: m.id, upTo: unlockedUpTo(beat.get(m.id), game) }));
    const groupMax = Math.min(...each.map((e) => e.upTo));
    return { groupMax, ahead: each.filter((e) => e.upTo > groupMax) };
  };

  // ---- badges (used for pins and the Easy badges list)
  const badgeItem = (b) => {
    const have = party.has[b.id] || new Set();
    const need = members.filter((m) => !have.has(m.id)).map((m) => m.id);
    const t = badgeTarget(b, gamesByName);
    const gen = t ? null : genericLevelNeed(b);
    let locked = false, ahead = [], groupMax = null, where = null;
    if (t) {
      ({ groupMax, ahead } = unlockInfo(t.game));
      locked = groupMax != null && t.level > groupMax;
    } else if (gen && synced.length) {
      const ready = games.filter((g) => g.levels >= gen.level && unlockInfo(g).groupMax >= gen.level);
      locked = ready.length < gen.games;
      where = ready.length
        ? `Level ${gen.level} in ${gen.games > 1 ? gen.games + " different games" : "any game"}: ${ready.slice(0, 3).map((g) => g.name).join(", ")}${ready.length > 3 ? "…" : ""}`
        : `Level ${gen.level} in ${gen.games > 1 ? gen.games + " games" : "any game"}`;
    }
    return {
      kind: "badge", key: "b:" + b.id, badgeId: b.id, title: b.name, difficulty: b.difficulty,
      where: t ? `${t.game.name} · Level ${t.level}` : where || (b.rooms || []).join(", "),
      need, locked, ahead: t ? ahead.map((a) => ({ ...a, game: t.game.name })) : [],
      pinnedBy: party.pins[b.id] || null,
    };
  };

  const pinned = opts.badges
    .filter((b) => party.pins[b.id])
    .map(badgeItem)
    .filter((x) => x.need.length > 0);

  let list = [];
  if (opts.mode === "badges") {
    list = opts.badges
      .filter((b) => !b.retired && !party.pins[b.id])
      .filter((b) => !(b.rooms || []).length || (b.rooms || []).some((r) => !opts.excludedRooms.includes(r)))
      .filter((b) => (b.rooms || []).length || badgeTarget(b, gamesByName) || genericLevelNeed(b))   // things you play, not "visit" badges
      .filter((b) => opts.fitsSize(b, opts.size))
      .map((b) => ({ b, item: badgeItem(b) }))
      .filter(({ item }) => item.need.length > 0 && !item.locked)
      .sort((x, y) => diffRank(x.b.difficulty) - diffRank(y.b.difficulty)
        || y.item.need.length - x.item.need.length
        || x.b.name.localeCompare(y.b.name, undefined, { numeric: true }))
      .map(({ item }) => item);
  } else {
    for (const g of games) {
      const { groupMax, ahead } = unlockInfo(g);
      if (groupMax == null) continue;
      let best = null;
      for (let lv = 1; lv <= groupMax; lv++) {
        const need = synced.filter((m) => !beat.get(m.id).has(`${g.id}:${lv - 1}`)).map((m) => m.id);
        if (need.length && (!best || need.length > best.need.length)) best = { lv, need };
      }
      if (!best) continue;
      list.push({
        kind: "level", key: `l:${g.id}:${best.lv}`, gameId: g.id, title: g.name, level: best.lv, room: g.room,
        where: `${g.room} · Level ${best.lv}`, need: best.need,
        ahead: ahead.map((a) => ({ ...a, game: g.name })), groupMax,
      });
    }
    list.sort((x, y) => y.need.length - x.need.length || x.level - y.level || x.title.localeCompare(y.title));
  }

  return {
    locationId: locId, locationName: locName, fallbackFrom: fallbackFrom && locName ? fallbackFrom : null,
    newHere, pinned, list, missingData: missingData.map((m) => m.id), hasLevels: synced.length > 0,
  };
}
