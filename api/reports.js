// GET (список; житель видит только свои), POST (создать), PATCH ?id= (диспетчер), DELETE ?id= или ?all=1 (диспетчер)
const { db, auth, body } = require("./_lib");
const CATS = ["roads", "utilities", "lighting", "waste", "improvement", "transport", "heating", "ecology"];
const STS = ["Новое", "В работе", "Передано бригаде", "Решено", "Отклонено"];
const CRS = ["low", "medium", "high", "critical"];
const clampU = (v) => Math.min(5, Math.max(1, Math.round(+v) || 3));
const str = (v, n) => String(v ?? "").slice(0, n);

module.exports = async (req, res) => {
  const u = auth(req);
  if (!u) return res.status(401).json({ error: "Требуется вход" });
  const d = u.role === "dispatcher", b = body(req), id = req.query && req.query.id;
  try {
    if (req.method === "GET") {
      let l = await db.all();
      // ?map=1 — анонимные точки (без ИИН, текста и фото) для подсчёта плотности обращений на карте
      if (req.query && req.query.map) {
        const points = l.map(({ id, lat, lng, cat, status, ts }) => ({ id, lat, lng, cat, status, ts }));
        return res.status(200).json({ points, persistent: db.persistent });
      }
      if (!d) l = l.filter((r) => r.iin === u.iin);
      return res.status(200).json({ reports: l.sort((a, b) => b.ts - a.ts), persistent: db.persistent });
    }
    if (req.method === "POST") {
      if (b.photo_matches_text === false) return res.status(422).json({ error: "Фото не соответствует описанию" });
      const lat = +b.lat, lng = +b.lng, text = str(b.text, 2000).trim();
      if (!text || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
        return res.status(400).json({ error: "Нужны текст и координаты" });
      const cat = CATS.includes(b.cat) ? b.cat : "improvement";
      const r = {
        id: "R" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase(),
        ts: Date.now(), iin: u.iin, author: u.name, text, lat, lng, cat,
        urg: clampU(b.urg), crit: CRS.includes(b.crit) ? b.crit : "medium",
        dep: str(b.dep, 120), photo_description: b.photo_description ? str(b.photo_description, 300) : null,
        status: "Новое", comment: ""
      };
      await db.set(r);
      return res.status(201).json({ report: r });
    }
    if (!d) return res.status(403).json({ error: "Только для диспетчера" });
    if (req.method === "PATCH") {
      const r = id && (await db.get(id));
      if (!r) return res.status(404).json({ error: "Заявка не найдена" });
      if (STS.includes(b.status)) r.status = b.status;
      if (b.urg !== undefined) r.urg = clampU(b.urg);
      if (CRS.includes(b.crit)) r.crit = b.crit;
      if (b.dep !== undefined) r.dep = str(b.dep, 120);
      if (b.comment !== undefined) r.comment = str(b.comment, 1000);
      r.updated = Date.now();
      await db.set(r);
      return res.status(200).json({ report: r });
    }
    if (req.method === "DELETE") {
      if (req.query.all) await db.clear();
      else if (id) await db.del(id);
      else return res.status(400).json({ error: "Нужен id" });
      return res.status(200).json({ ok: true });
    }
    res.status(405).json({ error: "Метод не поддерживается" });
  } catch (e) {
    res.status(500).json({ error: "Ошибка хранилища: " + e.message });
  }
};
