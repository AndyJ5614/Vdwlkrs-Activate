// Vdwlkrs Activate: "Sync from Activate"
// Looks up which badges an Activate player has earned, using the same public data
// that their profile page on playactivate.com shows (playactivate.com/scores/<name>/<location>/badges).
// Only logged-in users of the checklist can call this, and only when they tap Sync.

const ACTIVATE = "https://playactivate.com/api";
const HEADERS = {
  "Accept": "application/json",
  "User-Agent": "VdwlkrsChecklist/1.0 (small friend-group badge checklist; syncs on request only)",
};
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : null);

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function getJson(path: string) {
  const res = await fetch(ACTIVATE + path, { headers: HEADERS });
  const text = await res.text();
  if (!res.ok) return { ok: false, status: res.status, data: null, blocked: /cloudflare|challenge|cf-/i.test(text) };
  try { return { ok: true, status: res.status, data: JSON.parse(text), blocked: false }; }
  catch { return { ok: false, status: res.status, data: null, blocked: /cloudflare|challenge|<html/i.test(text) }; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);

  let username = "";
  try { username = String((await req.json()).username || "").trim(); } catch { /* empty body */ }
  if (!/^[A-Za-z0-9_.\-]{1,40}$/.test(username)) {
    return reply({ error: "That doesn't look like an Activate username." }, 400);
  }
  const user = encodeURIComponent(username.toLowerCase());

  const locs = await getJson(`/player/${user}/locations`);
  if (locs.blocked) return reply({ error: "Activate's site blocked the lookup. Try again later." }, 502);
  if (!locs.ok || !Array.isArray(locs.data)) {
    return reply({ error: locs.status === 404 ? "No Activate player with that username." : `Activate didn't answer (code ${locs.status}).` }, locs.status === 404 ? 404 : 502);
  }
  const locationIds = (locs.data as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 10);
  if (!locationIds.length) return reply({ username, summary: null, locations: [], earned: [] });

  // Player-wide numbers (coins, rank, stars)
  const sum = await getJson(`/player/${user}`);
  const p = (sum.ok && sum.data && typeof sum.data === "object") ? sum.data as Record<string, unknown> : {};
  const summary = { coins: num(p.coins), rank: num(p.rank), stars: num(p.stars) };

  // Names of locations (one small list, cached by Activate)
  const all = await getJson(`/locations?localeCode=en-US`);
  const locName = (id: number) => {
    const list = Array.isArray(all.data) ? all.data as Array<Record<string, unknown>> : [];
    const hit = list.find((l) => Number(l.id ?? l.locationId) === id);
    return hit ? String(hit.name ?? hit.title ?? hit.displayName ?? "") || null : null;
  };

  // Badges are listed per location; earned ones are the same everywhere, so merge them.
  const earned = new Map<number, { id: number; name: string; description: string }>();
  const locations = [];
  for (const loc of locationIds) {
    const res = await getJson(`/player/${user}/badges/${loc}`);
    if (res.blocked) return reply({ error: "Activate's site blocked the lookup. Try again later." }, 502);
    if (res.ok && Array.isArray(res.data)) {
      for (const b of res.data as Array<Record<string, unknown>>) {
        if (b && b.status === true && typeof b.name === "string") {
          earned.set(Number(b.id), { id: Number(b.id), name: b.name, description: String(b.description || "") });
        }
      }
    }

    // Stats and levels beaten at this location, plus its game list (for names and level counts)
    const [st, games, rooms] = await Promise.all([
      getJson(`/player/${user}/location/${loc}`),
      getJson(`/location/${loc}/games`),
      getJson(`/location/${loc}/rooms`),
    ]);
    const s = (st.ok && st.data && typeof st.data === "object") ? st.data as Record<string, unknown> : {};
    const roomName = new Map<number, string>();
    if (Array.isArray(rooms.data)) for (const r of rooms.data as Array<Record<string, unknown>>) roomName.set(Number(r.id), String(r.name || ""));
    locations.push({
      id: loc,
      name: locName(loc),
      playerRank: num(s.playerRank),
      standing: num(s.standing),
      totalScore: num(s.totalScore),
      yearlyRank: num(s.yearlyRank),
      yearlyScore: num(s.yearlyScore),
      // [gameId, levelIndex, highScore] for every level beaten
      beaten: Array.isArray(s.scores)
        ? (s.scores as Array<Record<string, unknown>>).map((x) => [num(x.gameId), num(x.levelId), num(x.highScore)])
        : [],
      // [gameId, name, room, number of levels, competitive?]
      games: Array.isArray(games.data)
        ? (games.data as Array<Record<string, unknown>>).map((g) => [
            num(g.id), String(g.name || ""), roomName.get(Number(g.roomId)) || "Other",
            Array.isArray(g.levels) ? (g.levels as unknown[]).length : 0,
            g.type === 4 ? 1 : 0,
          ])
        : [],
    });
  }
  return reply({ username, summary, locations, earned: [...earned.values()] });
});
