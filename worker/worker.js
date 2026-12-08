// Clayworks Studio API — Cloudflare Worker
// Login, per-person weekly spend caps, Claude proxy, and shelf sync.
//
// Bindings (Cloudflare dashboard → Worker → Settings):
//   KV namespace:  USAGE
//   Secrets:       ANTHROPIC_API_KEY, SESSION_SECRET, USERS
//                  RESEND_API_KEY, FEEDBACK_TO  (optional: email each idea via Resend's free plan)
//   Variables:     ALLOWED_ORIGIN  (comma list, e.g. https://rachelleethomas.github.io,capacitor://localhost)
//                  ADMIN_USERS     (comma list allowed to read the ideas inbox; default "rachel")
//
// USERS is JSON: {"rachel":{"hash":"<pbkdf2 hex>","salt":"<hex>","cap":null},
//                 "grace": {"hash":"...","salt":"...","cap":3}}
// cap = weekly dollar limit; null = no limit.

const MODELS = {
  recipe:   { id: "claude-sonnet-5-5", inPerM: 2.0,  outPerM: 10.0, maxTokens: 8000 },
  default:  { id: "claude-haiku-5-5",  inPerM: 0.10, outPerM: 0.50, maxTokens: 2000 },
};
const SESSION_DAYS = 60;
const MAX_STUDIO_BYTES = 10_000_000; // KV values go to 25 MB; a production potter's 2,500 pieces are ~1.2 MB
const MAX_IDEAS_PER_DAY = 30;

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGIN || "").split(",").map(s => s.trim()).filter(Boolean);
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : (allowed[0] || ""),
      "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Authorization",
      "Vary": "Origin",
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

    try {
      const url = new URL(req.url);
      const users = JSON.parse(env.USERS || "{}");

      if (url.pathname === "/login" && req.method === "POST") {
        const { user, password } = await req.json();
        const name = String(user || "").trim().toLowerCase();
        const u = users[name];
        // constant-ish work whether or not the user exists
        const hash = await pbkdf2(String(password || ""), u ? u.salt : "00");
        if (!u || !timingSafeEqual(hash, u.hash)) return json({ error: "Wrong username or password." }, 401);
        const token = await sign(env, { u: name, exp: Date.now() + SESSION_DAYS * 864e5 });
        return json({ token, ...(await usage(env, name, u)), admin: isAdmin(env, name) });
      }

      // everything below needs a session
      const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/, "");
      const session = await verify(env, auth);
      if (!session || !users[session.u]) return json({ error: "Please log in again." }, 401);
      const name = session.u, u = users[name];

      if (url.pathname === "/me" && req.method === "GET") return json({ ...(await usage(env, name, u)), admin: isAdmin(env, name) });

      // Pinterest board link → its pins, read from the board's public RSS feed (Pinterest lists the latest 25).
      // Fetched once, only when someone imports a board; images stay on Pinterest's CDN.
      if (url.pathname === "/pinterest" && req.method === "GET") {
        const m = (url.searchParams.get("board") || "").trim().match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?pinterest\.[a-z.]+\/([^/?#]+)\/([^/?#]+)/i);
        if (!m || /^(pin|search|ideas|today|_)$/i.test(m[1])) return json({ error: "Paste a board link, like pinterest.com/yourname/board-name." }, 400);
        const [user, slug] = [m[1], m[2].replace(/\.rss$/i, "")];
        const r = await fetch(`https://www.pinterest.com/${user}/${slug}.rss`, { headers: { "User-Agent": "Mozilla/5.0 (Clayworks Studio board import)" } });
        if (!r.ok) return json({ error: r.status === 404 ? "Couldn't find that board. Pinterest doesn't share secret boards by link, so use the bookmark below for those." : "Pinterest didn't answer. Try again in a minute." }, 502);
        const xml = await r.text();
        const un = s => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
        const tag = (s, t) => un((s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [, ""])[1]);
        const pins = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => ({
          href: tag(it, "link"),
          src: ((tag(it, "description").match(/<img src="([^"]+)"/) || [, ""])[1]).replace(/\/\d+x\//, "/474x/"),
          title: tag(it, "title").replace(/\s+/g, " ").slice(0, 140),
        })).filter(p => /^https:\/\/i\.pinimg\.com\//.test(p.src));
        return json({ board: tag(xml.split("<item>")[0], "title") || slug, url: `https://www.pinterest.com/${user}/${slug}/`, pins });
      }
      // a pin's image passed through, so the app can read its colors (pinimg.com only lets Pinterest read pixels)
      if (url.pathname === "/pinimg" && req.method === "GET") {
        const src = url.searchParams.get("u") || "";
        if (!/^https:\/\/i\.pinimg\.com\/[\w/.-]+\.(jpe?g|png|webp|gif)$/i.test(src)) return json({ error: "Not a Pinterest image." }, 400);
        const r = await fetch(src);
        if (!r.ok) return json({ error: "Couldn't load that image." }, 502);
        return new Response(r.body, { headers: { ...cors, "Content-Type": r.headers.get("Content-Type") || "image/jpeg", "Cache-Control": "private, max-age=86400" } });
      }

      // ideas from friends: stored in KV, emailed to Rachel when Resend is configured
      if (url.pathname === "/feedback" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const text = String(body.text || "").trim().slice(0, 4000);
        if (!text) return json({ error: "Write your idea first." }, 400);
        const dayKey = "ideas:" + name + ":" + new Date().toISOString().slice(0, 10);
        const n = +((await env.USAGE.get(dayKey)) || 0);
        if (n >= MAX_IDEAS_PER_DAY) return json({ error: "That's a lot of ideas for one day. Try again tomorrow." }, 429);
        await env.USAGE.put(dayKey, String(n + 1), { expirationTtl: 2 * 86400 });
        const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), user: name, text,
          page: String(body.page || "").slice(0, 80), at: new Date().toISOString(), done: false };
        const list = JSON.parse((await env.USAGE.get("feedback")) || "[]");
        list.unshift(item);
        await env.USAGE.put("feedback", JSON.stringify(list.slice(0, 500)));
        let emailed = false;
        if (env.RESEND_API_KEY && env.FEEDBACK_TO) {
          const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
            body: JSON.stringify({ from: "Clayworks Studio <onboarding@resend.dev>", to: [env.FEEDBACK_TO],
              subject: `Clayworks idea from ${name}`,
              text: `${text}\n\n— ${name}${item.page ? ", on " + item.page : ""} · ${item.at.slice(0, 16).replace("T", " ")} UTC` }),
          }).catch(() => null);
          emailed = !!(r && r.ok);
        }
        return json({ ok: true, emailed });
      }
      if (url.pathname === "/feedback" && (req.method === "GET" || req.method === "PUT")) {
        if (!isAdmin(env, name)) return json({ error: "Only Rachel can read ideas." }, 403);
        const list = JSON.parse((await env.USAGE.get("feedback")) || "[]");
        if (req.method === "PUT") {
          const { id, done } = await req.json().catch(() => ({}));
          const it = list.find(x => x.id === id);
          if (!it) return json({ error: "Not found." }, 404);
          it.done = !!done;
          await env.USAGE.put("feedback", JSON.stringify(list));
        }
        return json({ items: list });
      }

      if (url.pathname === "/studio" && req.method === "GET") {
        const data = await env.USAGE.get("studio:" + name);
        return json({ items: data ? JSON.parse(data) : [] });
      }
      if (url.pathname === "/studio" && req.method === "PUT") {
        const body = await req.text();
        if (body.length > MAX_STUDIO_BYTES) return json({ error: "Shelves are too large to sync." }, 413);
        const { items } = JSON.parse(body);
        if (!Array.isArray(items)) return json({ error: "Bad shelf data." }, 400);
        await env.USAGE.put("studio:" + name, JSON.stringify(items));
        return json({ ok: true });
      }

      // Shared kilns: an owner lists a kiln, other potters ask to join, members reserve firings and share one log.
      // All of them live in one KV key "skilns" = {id: kiln}; the numbers stay small (a studio has a few kilns).
      if (url.pathname === "/kilns" && req.method === "GET") {
        const all = JSON.parse((await env.USAGE.get("skilns")) || "{}"), q = (url.searchParams.get("q") || "").toLowerCase().trim();
        const mine = Object.values(all).filter(k => k.owner === name || k.members.includes(name)).map(k => k.owner === name ? k : { ...k, pending: [] });
        const found = q ? Object.values(all).filter(k => k.owner !== name && [k.studio, k.name, k.city, k.owner].join(" ").toLowerCase().includes(q))
          .slice(0, 20).map(k => ({ id: k.id, owner: k.owner, studio: k.studio, name: k.name, city: k.city, type: k.type, make: k.make, model: k.model,
            status: k.members.includes(name) ? "member" : k.pending.includes(name) ? "pending" : "" })) : [];
        return json({ mine, found });
      }
      if (url.pathname === "/kilns" && req.method === "POST") {
        const b = JSON.parse((await req.text()) || "{}"), all = JSON.parse((await env.USAGE.get("skilns")) || "{}");
        const str = (v, n = 80) => String(v ?? "").slice(0, n), k = all[b.id], own = k && k.owner === name, member = k && (own || k.members.includes(name));
        const save = async () => { await env.USAGE.put("skilns", JSON.stringify(all)); return json({ ok: true, kiln: all[b.id] || null }); };
        const info = { studio: str(b.studio), name: str(b.name), city: str(b.city), type: str(b.type, 30), make: str(b.make), model: str(b.model) };
        if (b.action === "create") {
          if (!info.studio || !info.name) return json({ error: "Name your studio and the kiln." }, 400);
          b.id = "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
          all[b.id] = { id: b.id, owner: name, ...info, members: [], pending: [], reservations: [], log: [], createdAt: Date.now() }; return save();
        }
        if (!k) return json({ error: "That kiln isn't shared any more." }, 404);
        if (b.action === "update" && own) { Object.assign(k, info); return save(); }
        if (b.action === "unshare" && own) { delete all[b.id]; return save(); }
        if (b.action === "join") { if (!own && !k.members.includes(name) && !k.pending.includes(name)) k.pending.push(name); return save(); }
        if (b.action === "leave") { k.members = k.members.filter(m => m !== name); k.pending = k.pending.filter(m => m !== name); return save(); }
        if (b.action === "approve" && own) { const who = str(b.user, 40); k.pending = k.pending.filter(m => m !== who); if (b.yes && !k.members.includes(who)) k.members.push(who); return save(); }
        if (b.action === "remove" && own) { k.members = k.members.filter(m => m !== b.user); return save(); }
        if (b.action === "reserve" && member) {
          const date = str(b.date, 10), part = ["day", "am", "pm"].includes(b.part) ? b.part : "day";
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "Pick a date." }, 400);
          const clash = k.reservations.find(r => r.date === date && (r.part === "day" || part === "day" || r.part === part));
          if (clash) return json({ error: `${clash.user} has the kiln then (${clash.part === "day" ? "all day" : clash.part}).` }, 409);
          k.reservations.push({ id: "r" + Date.now().toString(36), user: name, date, part, type: str(b.type, 20), cone: str(b.cone, 10), note: str(b.note, 200) });
          k.reservations = k.reservations.filter(r => r.date >= new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)).sort((x, y) => x.date.localeCompare(y.date)); return save();
        }
        if (b.action === "unreserve" && member) { k.reservations = k.reservations.filter(r => !(r.id === b.rid && (r.user === name || own))); return save(); }
        if (b.action === "log" && member) {
          k.log.unshift({ id: "f" + Date.now().toString(36), user: name, date: str(b.date, 10), type: str(b.type, 20), cone: str(b.cone, 10), hours: +b.hours || null, result: str(b.result, 200), pieces: +b.pieces || 0 });
          k.log = k.log.slice(0, 300); k.reservations = k.reservations.filter(r => !(r.user === name && r.date === str(b.date, 10))); return save();
        }
        return json({ error: "You can't do that on this kiln." }, 403);
      }
      if (url.pathname === "/spend" && req.method === "POST") {
        if (!isAdmin(env, name)) return json({ error: "Not allowed." }, 403);
        const { cost } = await req.json();
        if (!(cost >= 0 && cost < 100)) return json({ error: "Bad cost." }, 400);
        return json({ ok: await addSpend(env, name, cost) });
      }
      if (url.pathname === "/claude" && req.method === "POST") {
        const before = await usage(env, name, u);
        if (before.cap != null && before.spent >= before.cap)
          return json({ error: `You've used your $${before.cap} for this week. It resets ${before.resetLabel}.`, code: "cap_reached", ...before }, 429);

        const { prompt, images = [], task = "default", batch = false } = await req.json();
        if (typeof prompt !== "string" || !prompt || prompt.length > 60_000) return json({ error: "Bad request." }, 400);
        if (images.length > 2) return json({ error: "Send at most two images." }, 400);
        const model = MODELS[task] || MODELS.default;
        const content = [
          ...images.map(im => ({ type: "image", source: { type: "base64", media_type: im.type, data: im.data } })),
          { type: "text", text: prompt },
        ];
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({ model: model.id, max_tokens: model.maxTokens, messages: [{ role: "user", content }] }),
        });
        const out = await r.json();
        if (!r.ok) return json({ error: out?.error?.message || "Claude request failed.", code: "upstream" }, 502);
        const inTok = out.usage?.input_tokens || 0, outTok = out.usage?.output_tokens || 0;
        const cost = (inTok * model.inPerM + outTok * model.outPerM) / 1e6;
        // a batch run (admin only) adds its total once at the end through /spend, so it can't use up the day's KV writes
        if (!(batch && isAdmin(env, name))) await addSpend(env, name, cost);
        const text = (out.content || []).filter(b => b.type === "text").map(b => b.text).join("");
        return json({ text, truncated: out.stop_reason === "max_tokens", cost, ...(await usage(env, name, u)) });
      }

      return json({ error: "Not found." }, 404);
    } catch (e) {
      if (/limit/i.test(e?.message || "")) return json({ error: "Clayworks hit its daily limit for saving, which resets early evening Central time. Please try again then.", code: "save_limit" }, 503);
      return json({ error: "Server error: " + (e?.message || e) }, 500);
    }
  },
};

/* ---- weekly spend (resets Monday 00:00 America/Chicago) ---- */
function weekStart(now = new Date()) {
  // shift to Chicago wall clock (approximate DST: UTC-5 Mar–Oct, UTC-6 otherwise)
  const m = now.getUTCMonth();
  const offset = m >= 2 && m <= 9 ? 5 : 6;
  const local = new Date(now.getTime() - offset * 36e5);
  const day = (local.getUTCDay() + 6) % 7; // Monday = 0
  const start = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - day));
  return { key: start.toISOString().slice(0, 10), resetsAt: new Date(start.getTime() + 7 * 864e5 + offset * 36e5) };
}
function isAdmin(env, name) {
  return (env.ADMIN_USERS || "rachel").split(",").map(s => s.trim().toLowerCase()).includes(name);
}
async function usage(env, name, u) {
  const w = weekStart();
  const spent = parseFloat((await env.USAGE.get(`spend:${name}:${w.key}`)) || "0");
  const resetLabel = "Monday " + w.resetsAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });
  return { user: name, spent: Math.round(spent * 10000) / 10000, cap: u.cap ?? null, resetsAt: w.resetsAt.toISOString(), resetLabel };
}
async function addSpend(env, name, cost) {
  const w = weekStart(), k = `spend:${name}:${w.key}`;
  const cur = parseFloat((await env.USAGE.get(k)) || "0");
  // the call already happened and was paid for, so a full KV quota mustn't turn its answer into an error
  try { await env.USAGE.put(k, String(cur + cost), { expirationTtl: 60 * 864e2 }); return true; }
  catch (e) { console.error("spend not recorded", name, cost, e?.message); return false; }
}

/* ---- crypto ---- */
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const unhex = h => new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16)));
async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: 100000 }, key, 256));
}
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
async function hmac(env, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
async function sign(env, payload) {
  const body = btoa(JSON.stringify(payload));
  return body + "." + (await hmac(env, body));
}
async function verify(env, token) {
  const [body, sig] = String(token).split(".");
  if (!body || !sig || !timingSafeEqual(await hmac(env, body), sig)) return null;
  try { const p = JSON.parse(atob(body)); return p.exp > Date.now() ? p : null; } catch { return null; }
}
