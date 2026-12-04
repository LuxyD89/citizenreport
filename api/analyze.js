const CATS = [
  "roads",
  "utilities",
  "lighting",
  "waste",
  "improvement",
  "transport",
  "heating",
  "ecology",
];

const DEP = {
  roads: "Управление автодорог",
  utilities: "Коммунальное управление",
  lighting: "Городское освещение",
  waste: "Санитарная служба",
  improvement: "Управление благоустройства",
  transport: "Отдел транспорта",
  heating: "Тепловые сети",
  ecology: "Экология",
};

const MODELS = ["gemini-3.5-flash-lite", "gemini-2.0-flash", "gemini-flash-latest"];
const GROQ_VISION = ["meta-llama/llama-4-scout-17b-16e-instruct"];
const GROQ_TEXT = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fallback(text, error) {
  const t = (text || "").toLowerCase();
  const m = [
    ["roads", /яма|асфальт|дорог|шұңқыр|жол/],
    ["lighting", /фонар|свет|шам|жарық/],
    ["waste", /мусор|контейнер|қоқыс/],
    ["utilities", /вод|труб|люк|су /],
    ["heating", /батаре|отопл|жылу/],
    ["transport", /автобус|остановк/],
    ["ecology", /дым|запах|түтін/],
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
    error: String(error || ""),
  };
}

async function callGemini(model, parts) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      }),
    }
  );
  if (!r.ok) {
    const b = await r.text();
    const e = new Error(`${model} HTTP ${r.status}: ${b.slice(0, 200)}`);
    e.status = r.status;
    throw e;
  }
  const j = await r.json();
  let s = j?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!s) throw new Error(`${model}: пустой ответ ${JSON.stringify(j).slice(0, 150)}`);
  s = s.replace(/```json|```/g, "").trim();
  return JSON.parse(s);
}

async function callGroq(prompt, photo) {
  const list = photo ? GROQ_VISION.concat(GROQ_TEXT) : GROQ_TEXT;
  let err = "";
  for (const model of list) {
    const withImg = photo && GROQ_VISION.includes(model);
    const content = withImg
      ? [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: photo } },
        ]
      : prompt;
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + process.env.GROQ_API_KEY,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Отвечай только валидным JSON." },
            { role: "user", content },
          ],
        }),
      });
      if (!r.ok) {
        throw new Error(model + " HTTP " + r.status + ": " + (await r.text()).slice(0, 150));
      }
      const j = await r.json();
      const o = JSON.parse(
        j.choices[0].message.content.replace(/```json|```/g, "").trim()
      );
      o.provider = "groq:" + model;
      if (!withImg) o.photo_description = null;
      return o;
    } catch (e) {
      err += e.message + " | ";
    }
  }
  throw new Error(err);
}

module.exports = async (req, res) => {
  if (req.method === "GET") {
    const k = process.env.GEMINI_API_KEY;
    if (!k) {
      return res.status(200).json({
        key: "НЕ ЗАДАН (проверьте Environment: Production и Redeploy)",
      });
    }
    try {
      const o = await callGemini(MODELS[0], [{ text: 'Верни JSON {"ok":true}' }]);
      return res.status(200).json({ key: "задан, длина " + k.length, gemini: o });
    } catch (e) {
      return res.status(200).json({ key: "задан, длина " + k.length, error: e.message });
    }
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
  if (!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY) {
    return res.status(200).json(fallback(text, "API ключи не заданы"));
  }

  const prompt = `Ты система триажа обращений жителей Кызылорды. Текст может быть на русском, казахском или смешанный.
Обращение: """${text}"""
Похожие обращения рядом (до 200 м): ${JSON.stringify(nearby)}
Верни JSON: category (одно из ${CATS.join(",")}), urgency (число 1-5), criticality (low|medium|high|critical),
photo_description (1 фраза по-русски что на фото или null), photo_matches_text (true|false|null),
duplicate_of (id из списка, если это та же проблема, иначе null), duplicate_reason (кратко),
department (ведомство по-русски), reply (вежливый ответ жителю 2 предложения на языке обращения), language (ru|kk|mixed).`;

  const parts = [{ text: prompt }];
  if (photo) {
    const m = photo.match(/^data:(.+?);base64,(.+)$/);
    if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
  }

  let last = "";
  if (process.env.GEMINI_API_KEY) {
    for (const model of MODELS) {
      for (let a = 0; a < 2; a++) {
        try {
          const o = await callGemini(model, parts);
          if (!CATS.includes(o.category)) o.category = "improvement";
          o.urgency = Math.min(5, Math.max(1, Math.round(+o.urgency || 3)));
          return res.status(200).json(o);
        } catch (e) {
          last = e.message;
          if (e.status === 429 || e.status === 503) {
            await sleep(800);
            continue;
          }
          break;
        }
      }
    }
  }

  if (process.env.GROQ_API_KEY) {
    try {
      const o = await callGroq(prompt, photo);
      if (!CATS.includes(o.category)) o.category = "improvement";
      o.urgency = Math.min(5, Math.max(1, Math.round(+o.urgency || 3)));
      return res.status(200).json(o);
    } catch (e) {
      last += " | " + e.message;
    }
  }

  res.status(200).json(fallback(text, last));
};
