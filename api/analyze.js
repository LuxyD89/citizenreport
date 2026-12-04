// Serverless-функция Vercel: вызывает Gemini (ГОТОВАЯ МОДЕЛЬ). Ключ берётся из env.
const CATS=["roads","utilities","lighting","waste","improvement","transport","heating","ecology"];
const DEP={roads:"Управление автодорог",utilities:"Коммунальное управление",lighting:"Городское освещение",waste:"Санитарная служба",improvement:"Управление благоустройства",transport:"Отдел транспорта",heating:"Тепловые сети",ecology:"Экология"};
function fallback(text){ // запасной режим, если API недоступен
 const t=(text||"").toLowerCase();
 const m=[["roads",/яма|асфальт|дорог|шұңқыр|жол/],["lighting",/фонар|свет|шам|жарық/],["waste",/мусор|контейнер|қоқыс/],["utilities",/вод|труб|люк|су /],["heating",/батаре|отопл|жылу/],["transport",/автобус|остановк/],["ecology",/дым|запах|түтін/]];
 const f=m.find(x=>x[1].test(t));const c=f?f[0]:"improvement";
 return{category:c,urgency:3,criticality:"medium",photo_description:null,photo_matches_text:null,duplicate_of:null,duplicate_reason:null,department:DEP[c],reply:"Ваше обращение принято и передано в профильную службу.",language:"ru",fallback:true};}
module.exports=async(req,res)=>{
 const {text,photo,nearby=[]}=req.body||{};
 try{
  const parts=[{text:`Ты система триажа обращений жителей Кызылорды. Текст может быть на русском, казахском или смешанный.
Обращение: """${text}"""
Похожие обращения рядом (до 200 м): ${JSON.stringify(nearby)}
Верни JSON: category (одно из ${CATS.join(",")}), urgency (1-5), criticality (low|medium|high|critical),
photo_description (1 фраза по-русски что на фото или null), photo_matches_text (true|false|null),
duplicate_of (id из списка, если это та же проблема, иначе null), duplicate_reason (кратко),
department (ведомство по-русски), reply (вежливый ответ жителю 2 предложения на языке обращения), language (ru|kk|mixed).`}];
  if(photo){const m=photo.match(/^data:(.+?);base64,(.+)$/);if(m)parts.push({inline_data:{mime_type:m[1],data:m[2]}});}
  const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",{method:"POST",
   headers:{"Content-Type":"application/json","x-goog-api-key":process.env.GEMINI_API_KEY},
   body:JSON.stringify({contents:[{parts}],generationConfig:{responseMimeType:"application/json",temperature:.2}})});
  if(!r.ok)throw new Error(r.status);
  const j=await r.json();const o=JSON.parse(j.candidates[0].content.parts[0].text);
  if(!CATS.includes(o.category))o.category="improvement";
  res.status(200).json(o);
 }catch(e){res.status(200).json(fallback(text));}
};
