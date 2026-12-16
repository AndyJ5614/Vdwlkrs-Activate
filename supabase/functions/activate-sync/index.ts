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
  if (!locationIds.length) return reply({ username, locations: [], earned: [] });

  // Badges are listed per location; earned ones are the same everywhere, so merge them.
  const earned = new Map<number, { id: number; name: string; description: string }>();
  for (const loc of locationIds) {
    const res = await getJson(`/player/${user}/badges/${loc}`);
    if (res.blocked) return reply({ error: "Activate's site blocked the lookup. Try again later." }, 502);
    if (!res.ok || !Array.isArray(res.data)) continue;
    for (const b of res.data as Array<Record<string, unknown>>) {
      if (b && b.status === true && typeof b.name === "string") {
        earned.set(Number(b.id), { id: Number(b.id), name: b.name, description: String(b.description || "") });
      }
    }
  }
  return reply({ username, locations: locationIds, earned: [...earned.values()] });
});
