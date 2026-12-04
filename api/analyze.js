// api/analyze.js — цепочка: Groq -> Gemini -> эвристика. Ключи только из env.
const CATS = ["roads", "utilities", "lighting", "waste", "improvement", "transport", "heating", "ecology"];
const DEP = {
  roads: "Управление автодорог",
  utilities: "Коммунальное управление",
  lighting: "Городское освещение",
  waste: "Санитарная служба",
  improvement: "Управление благоустройства",
  transport: "Отдел транспорта",
  heating: "Тепловые сети",
  ecology: "Экология"
};
const GEMINI = ["gemini-3.5-flash-lite", "gemini-2.0-flash", "gemini-flash-latest"];
const GROQ_VISION = ["meta-llama/llama-4-scout-17b-16e-instruct"];
const GROQ_TEXT = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s) => JSON.parse(String(s).replace(/```json|```/g, "").trim());

function fallback(text, error) {
  const t = (text || "").toLowerCase();
  const m = [
    ["roads", /яма|асфальт|дорог|шұңқыр|жол/],
    ["lighting", /фонар|свет|шам|жарық/],
    ["waste", /мусор|контейнер|қоқыс/],
    ["utilities", /вод|труб|люк|су /],
    ["heating", /батаре|отопл|жылу/],
    ["transport", /автобус|остановк/],
    ["ecology", /дым|запах|түтін/]
  ];
  const f = m.find((x) => x[1].test(t));
  const c = f ? f[0] : "improvement";
  return {
    category: c,
    urgency: 3,
    criticality: "medium",
    photo_description: null,
    photo_matches_text: null,
    duplicate_of: null,
    duplicate_reason: null,
    department: DEP[c],
    reply: "Ваше обращение принято и передано в профильную службу.",
    language: "ru",
    fallback: true,
    error: String(error || "")
  };
}

// Согласуем срочность и критичность кодом, а не только промптом
function normalize(o, hasPhoto) {
  if (!CATS.includes(o.category)) o.category = "improvement";
  const R = { low: [1, 2], medium: [3, 3], high: [4, 4], critical: [5, 5] };
  if (!R[o.criticality]) o.criticality = "medium";
  let u = Math.round(+o.urgency || 3);
  const [a, b] = R[o.criticality];
  o.urgency = Math.min(b, Math.max(a, u));
  if (!hasPhoto) {
    o.photo_description = null;
    o.photo_matches_text = null;
  }
  if (o.photo_matches_text !== false && o.photo_matches_text !== true) o.photo_matches_text = null;
  if (!o.department) o.department = DEP[o.category];
  return o;
}

function buildPrompt(text, nearby, hasPhoto) {
  return `Ты система триажа обращений жителей Кызылорды. Текст может быть на русском, казахском или смешанный.
Обращение: """${text}"""
Похожие обращения рядом (до 200 м): ${JSON.stringify(nearby)}
${hasPhoto ? "К обращению приложено фото." : "Фото не приложено."}
Верни JSON: category (одно из ${CATS.join(",")}), urgency (число 1-5), criticality (low|medium|high|critical),
photo_description (1 фраза по-русски что на фото или null), photo_matches_text (true|false|null),
duplicate_of (id из списка, если это та же проблема, иначе null), duplicate_reason (кратко),
department (ведомство по-русски), reply (вежливый ответ жителю 2 предложения на языке обращения), language (ru|kk|mixed).
urgency и criticality должны быть согласованы: low=1-2, medium=3, high=4, critical=5. Отсутствие отопления зимой всегда high или critical.
photo_matches_text=false ставь только если фото явно не относится к проблеме из текста, при сомнении ставь null.`;
}

async function callGemini(model, parts) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": process.env.GEMINI_API_KEY
    },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
    })
  });
  if (!r.ok) {
    const e = new Error(`${model} HTTP ${r.status}: ${(await r.text()).slice(0, 150)}`);
    e.status = r.status;
    throw e;
  }
  const j = await r.json();
  const s = j?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!s) throw new Error(model + ": пустой ответ");
  return clean(s);
}

async function viaGemini(prompt, photo) {
  const parts = [{ text: prompt }];
  if (photo) {
    const m = photo.match(/^data:(.+?);base64,(.+)$/);
    if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
  }
  let err = "";
  for (const model of GEMINI) {
    for (let a = 0; a < 2; a++) {
      try {
        const o = await callGemini(model, parts);
        o.provider = "gemini:" + model;
        return o;
      } catch (e) {
        err += e.message + " | ";
        if (e.status === 429 || e.status === 503) {
          await sleep(700);
          continue;
        }
        break;
      }
    }
  }
  throw new Error(err);
}

async function viaGroq(prompt, photo) {
  const list = photo ? GROQ_VISION.concat(GROQ_TEXT) : GROQ_TEXT;
  let err = "";
  for (const model of list) {
    const withImg = photo && GROQ_VISION.includes(model);
    const content = withImg
      ? [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: photo } }]
      : prompt;
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + process.env.GROQ_API_KEY
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Отвечай только валидным JSON." },
            { role: "user", content }
          ]
        })
      });
      if (!r.ok) throw new Error(`${model} HTTP ${r.status}: ${(await r.text()).slice(0, 150)}`);
      const o = clean((await r.json()).choices[0].message.content);
      o.provider = "groq:" + model;
      o._img = !!withImg;
      return o;
    } catch (e) {
      err += e.message + " | ";
    }
  }
  throw new Error(err);
}

module.exports = async (req, res) => {
  if (req.method === "GET") {
    return res.status(200).json({
      GROQ_API_KEY: !!process.env.GROQ_API_KEY,
      GEMINI_API_KEY: !!process.env.GEMINI_API_KEY
    });
  }
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  const { text, photo, nearby = [] } = body || {};
  if (!text) return res.status(200).json(fallback("", "пустой текст"));
  const prompt = buildPrompt(text, nearby, !!photo);
  let last = "";
  const chain = [];
  if (process.env.GROQ_API_KEY) chain.push(() => viaGroq(prompt, photo));
  if (process.env.GEMINI_API_KEY) chain.push(() => viaGemini(prompt, photo));
  for (const f of chain) {
    try {
      const o = await f();
      // если фото не смогла прочитать текстовая модель, не судим о фото
      const seen = o.provider.startsWith("gemini") || o._img;
      delete o._img;
      return res.status(200).json(normalize(o, !!photo && seen));
    } catch (e) {
      last += e.message + " || ";
    }
  }
  console.error("ANALYZE_FALLBACK:", last);
  res.status(200).json(fallback(text, last || "ключи не заданы"));
};
