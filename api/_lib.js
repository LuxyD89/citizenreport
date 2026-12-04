// Общие утилиты: подпись токенов, хранилище (Upstash Redis / Vercel KV, иначе память), разбор тела.
const crypto = require("crypto");
const SECRET = process.env.AUTH_SECRET || "demo-secret-change-me";
const USERS = {
  "040512500123": { pw: "resident123", role: "resident", name: "Житель (демо)" },
  "880915300456": { pw: "dispatch123", role: "dispatcher", name: "Диспетчер (демо)" }
};
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const mem = globalThis.__mem || (globalThis.__mem = {}); // запасной вариант без БД (не постоянный!)

async function kv(cmd) {
  const r = await fetch(URL_, { method: "POST", headers: { Authorization: "Bearer " + TOK }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const db = {
  persistent: !!URL_,
  async all() {
    if (!URL_) return Object.values(mem);
    const h = (await kv(["HGETALL", "reports"])) || [];
    const o = [];
    for (let i = 1; i < h.length; i += 2) o.push(JSON.parse(h[i]));
    return o;
  },
  async get(id) {
    if (!URL_) return mem[id] || null;
    const v = await kv(["HGET", "reports", id]);
    return v ? JSON.parse(v) : null;
  },
  async set(r) {
    if (!URL_) mem[r.id] = r;
    else await kv(["HSET", "reports", r.id, JSON.stringify(r)]);
  },
  async del(id) {
    if (!URL_) delete mem[id];
    else await kv(["HDEL", "reports", id]);
  },
  async clear() {
    if (!URL_) for (const k in mem) delete mem[k];
    else await kv(["DEL", "reports"]);
  }
};

const b64 = (s) => Buffer.from(s).toString("base64url");
const mac = (s) => crypto.createHmac("sha256", SECRET).update(s).digest("base64url");
function sign(p) {
  const s = b64(JSON.stringify({ ...p, exp: Date.now() + 7 * 864e5 }));
  return s + "." + mac(s);
}
function auth(req) {
  const [s, m] = String(req.headers.authorization || "").replace(/^Bearer /, "").split(".");
  if (!s || !m) return null;
  const a = Buffer.from(m), b = Buffer.from(mac(s));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(s, "base64url").toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}
function body(req) {
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  return b || {};
}
module.exports = { USERS, db, sign, auth, body };
