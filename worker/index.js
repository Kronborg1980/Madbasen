/* MadBasen AI — looks at a meal photo (or a text like "2 æg og en kaffe latte")
   and returns each food/drink with an estimated weight, calories and macros.
   Runs on Workers AI (binding "AI"); no keys or secrets needed. */

const MODELS = [
  { id: "@cf/meta/llama-4-scout-17b-16e-instruct", style: "parts" },
  { id: "@cf/meta/llama-3.2-11b-vision-instruct", style: "prompt" }
];
const TEXT_MODELS = [
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
];
/* GitHub Pages + local testing + Claude artifact preview */
const ALLOWED = /^https:\/\/(kronborg1980|kronborgnielsen)\.github\.io$|^http:\/\/localhost(:\d+)?$|^https:\/\/[a-z0-9.-]+\.(claudeusercontent\.com|claude\.ai)$/i;

const RULES =
  "Svar KUN med gyldig JSON i præcis dette format, uden forklaring:\n" +
  '{"meal":"kort dansk navn på måltidet","items":[{"name":"dansk navn","emoji":"🍞","grams":120,"kcal":250,"protein":8,"carbs":40,"fat":6,"drink":false}]}\n' +
  "Regler: én post pr. fødevare/drikkevare. grams = anslået spiselig vægt (ml for drikke). " +
  "kcal, protein, carbs og fat gælder for HELE den anslåede mængde (ikke pr. 100 g). " +
  "Brug realistiske danske portioner og typiske næringsværdier. Folk overvurderer ofte portioner på billeder: er du i tvivl, så vælg den MINDRE realistiske portion (en almindelig tallerken aftensmad er typisk 350-500 g i alt). Sæt drink:true for drikkevarer. " +
  "Hvis du ikke ser mad, returnér {\"meal\":\"\",\"items\":[]}.";

const FRIDGE_PROMPT = "Billedet viser et køleskab, en fryser, et køkkenskab eller madvarer på et bord. List alle madvarer og råvarer du tydeligt kan se. " +
  "Svar KUN med et JSON-array af korte danske navne uden mærkenavne, fx [\"mælk\",\"æg\",\"peberfrugt\",\"kyllingebryst\"]. Gæt ikke – udelad det du er i tvivl om.";

const PREFS = { quick:"højst 20 minutter", protein:"højt proteinindhold (mindst 30 g pr. portion)", veg:"vegetarisk", light:"kalorielet", kids:"børnevenlig", cheap:"billig" };
const RECIPE_PROMPT = (have, prefs, servings, kcal) =>
  "Du er en dansk kok og klinisk diætist. Foreslå 4 forskellige, lækre, sunde og realistiske hverdagsretter, der primært bruger disse råvarer: " + have.join(", ") + ". " +
  "Antag at basisvarer findes (salt, peber, olie, smør, mel, sukker, almindelige krydderier, bouillon). Du må tilføje højst 3 ekstra ingredienser pr. ret – markér dem med \"have\":false. " +
  (prefs.length ? "Ønsker: " + prefs.join(", ") + ". " : "") +
  "Opskrifterne er til " + servings + " personer. " + (kcal ? "Sigt efter ca. " + kcal + " kcal pr. portion. " : "") +
  "Svar KUN med gyldig JSON uden forklaring i præcis dette format:\n" +
  '{"recipes":[{"title":"dansk navn","emoji":"🍝","minutes":25,"servings":' + servings + ',"grams":450,"kcal":520,"protein":38,"carbs":45,"fat":18,' +
  '"why":"én kort sætning om hvorfor den er lækker og sund","ingredients":[{"name":"kyllingebryst","amount":"400 g","have":true}],' +
  '"steps":["kort trin 1","kort trin 2"],"video":"kort YouTube-søgning, fx \\"kylling wok opskrift\\""}]}\n' +
  "grams, kcal, protein, carbs og fat gælder for ÉN portion. 4-8 trin pr. ret. Brug danske mål (g, dl, spsk, tsk, stk).";

const PHOTO_PROMPT = "Du er en erfaren klinisk diætist. Se på billedet og find al mad og drikke. Anslå portionsstørrelsen ud fra tallerken, bestik og hænder. " + RULES;
const TEXT_PROMPT = (t) => "Du er en erfaren klinisk diætist. Brugeren beskriver hvad de har spist/drukket: \"" + t + "\". Del det op i fødevarer. " + RULES;

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const ok = ALLOWED.test(origin);
    const cors = {
      "Access-Control-Allow-Origin": ok ? origin : "null",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method === "GET") return json({ ok: true, app: "madbasen-ai" }, 200, cors);
    if (req.method !== "POST") return json({ error: "method" }, 405, cors);
    if (!ok) return json({ error: "forbidden" }, 403, cors);

    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400, cors); }
    if (body.mode === "fridge") return fridge(env, body, cors);
    if (body.mode === "recipes") return recipes(env, body, cors);
    if (body.mode === "coach") return coach(env, body, cors);
    if (body.mode === "label") return label(env, body, cors);
    const text = typeof body.text === "string" ? body.text.trim().slice(0, 500) : "";
    const image = typeof body.image === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(body.image) && body.image.length < 2_500_000 ? body.image : "";
    const hint = typeof body.hint === "string" ? body.hint.trim().slice(0, 200) : "";
    if (!text && !image) return json({ error: "no input" }, 400, cors);

    const errors = [];
    if (image) {
      const prompt = PHOTO_PROMPT + (hint ? " Brugerens note om billedet: \"" + hint + "\"." : "");
      for (const m of MODELS) {
        try {
          const out = await ask(env, m, prompt, image);
          const res = parse(out);
          if (res) return json({ ...res, model: m.id }, 200, cors);
          errors.push(m.id + ": unparsable");
        } catch (e) { errors.push(m.id.split("/").pop() + ": " + String(e && e.message || e).slice(0, 160)); }
      }
    } else {
      for (const id of TEXT_MODELS) {
        try {
          const out = await run(env, id, { messages: [{ role: "user", content: TEXT_PROMPT(text) }], max_tokens: 900, temperature: 0.1 });
          const res = parse(pick(out));
          if (res) return json({ ...res, model: id }, 200, cors);
          errors.push(id + ": unparsable");
        } catch (e) { errors.push(id.split("/").pop() + ": " + String(e && e.message || e).slice(0, 160)); }
      }
    }
    return json({ error: "ai", detail: errors.join(" | ").slice(0, 600) }, 502, cors);
  }
};

async function fridge(env, body, cors) {
  const image = typeof body.image === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(body.image) && body.image.length < 2_500_000 ? body.image : "";
  if (!image) return json({ error: "no image" }, 400, cors);
  const errors = [];
  for (const m of MODELS) {
    try {
      const out = await ask(env, m, FRIDGE_PROMPT, image);
      const mm = out.match(/\[[\s\S]*?\]/);
      let arr = null; if (mm) { try { arr = JSON.parse(mm[0]); } catch {} }
      if (!Array.isArray(arr)) arr = out.split(/[\n,;•]+/);
      const seen = [...new Set(arr.map((x) => String(x).replace(/["*\[\]\-]/g, "").trim().toLowerCase()).filter((x) => x.length > 1 && x.length < 40))].slice(0, 40);
      return json({ seen, model: m.id }, 200, cors);
    } catch (e) { errors.push(m.id.split("/").pop() + ": " + String(e && e.message || e).slice(0, 160)); }
  }
  return json({ error: "ai", detail: errors.join(" | ").slice(0, 600) }, 502, cors);
}

async function recipes(env, body, cors) {
  const clean = (a, n, len) => (Array.isArray(a) ? a : []).map((x) => String(x).replace(/["\\]/g, "").trim().slice(0, len)).filter(Boolean).slice(0, n);
  const have = clean(body.have, 40, 40);
  if (!have.length) return json({ error: "no ingredients" }, 400, cors);
  const prefs = clean(body.prefs, 6, 20).map((p) => PREFS[p]).filter(Boolean);
  const servings = Math.max(1, Math.min(8, Math.round(Number(body.servings) || 2)));
  const kcal = Math.max(0, Math.min(2000, Math.round(Number(body.kcal) || 0)));
  const prompt = RECIPE_PROMPT(have, prefs, servings, kcal);
  const errors = [];
  for (const id of ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-4-scout-17b-16e-instruct"]) {
    try {
      const out = pick(await run(env, id, { messages: [{ role: "user", content: prompt }], max_tokens: 3500, temperature: 0.6 }));
      const m = out.match(/\{[\s\S]*\}/);
      if (!m) { errors.push(id + ": no json"); continue; }
      let o; try { o = JSON.parse(m[0]); } catch { errors.push(id + ": bad json"); continue; }
      const list = (Array.isArray(o.recipes) ? o.recipes : []).slice(0, 6).map((r) => ({
        title: String(r.title || "Ret").slice(0, 70), emoji: String(r.emoji || "🍽️").slice(0, 4),
        minutes: num(r.minutes, 300) || 30, servings: num(r.servings, 12) || servings, grams: num(r.grams, 2000) || 400,
        kcal: num(r.kcal, 3000), protein: num(r.protein, 300), carbs: num(r.carbs, 400), fat: num(r.fat, 300),
        why: String(r.why || "").slice(0, 200),
        ingredients: (Array.isArray(r.ingredients) ? r.ingredients : []).slice(0, 20).map((i) => ({ name: String(i.name || i).slice(0, 50), amount: String(i.amount || "").slice(0, 30), have: i.have !== false })),
        steps: (Array.isArray(r.steps) ? r.steps : []).slice(0, 12).map((x) => String(x).slice(0, 300)),
        video: String(r.video || r.title || "").slice(0, 80)
      })).filter((r) => r.ingredients.length && r.steps.length);
      if (list.length) return json({ recipes: list, model: id }, 200, cors);
      errors.push(id + ": empty");
    } catch (e) { errors.push(id.split("/").pop() + ": " + String(e && e.message || e).slice(0, 160)); }
  }
  return json({ error: "ai", detail: errors.join(" | ").slice(0, 600) }, 502, cors);
}

const COACH_SYSTEM =
  "Du er MadBasen-coachen: en varm, kompetent og ærlig dansk kostvejleder og personlig træner. Svar altid på dansk, kort (højst 120 ord), konkret og opmuntrende. " +
  "Brug brugerens tal nedenfor når det er relevant. Giv konkrete madforslag med omtrentlige kalorier/protein. " +
  "Anbefal aldrig ekstreme kure, faste i mange dage, under 1200 kcal (kvinder) / 1500 kcal (mænd) om dagen, udrensning eller kosttilskud som mirakelkur. " +
  "Ved sygdom, medicin, graviditet, spiseforstyrrelser eller symptomer: vær støttende og henvis venligt til læge eller diætist. " +
  "Skæld aldrig ud – ét måltid eller én dag ændrer ingenting. Brug gerne 1-2 emojis. Ingen markdown-overskrifter.";

async function coach(env, body, cors) {
  const q = typeof body.question === "string" ? body.question.trim().slice(0, 600) : "";
  if (!q) return json({ error: "no question" }, 400, cors);
  const ctx = typeof body.context === "string" ? body.context.slice(0, 1500) : "";
  const hist = (Array.isArray(body.history) ? body.history : []).slice(-8)
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, 800) }));
  const messages = [{ role: "system", content: COACH_SYSTEM + (ctx ? "\n\nBrugerens data lige nu:\n" + ctx : "") }, ...hist, { role: "user", content: q }];
  const errors = [];
  for (const id of ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-4-scout-17b-16e-instruct"]) {
    try {
      const answer = pick(await run(env, id, { messages, max_tokens: 700, temperature: 0.5 })).trim().slice(0, 2500);
      return json({ answer, model: id }, 200, cors);
    } catch (e) { errors.push(id.split("/").pop() + ": " + String(e && e.message || e).slice(0, 160)); }
  }
  return json({ error: "ai", detail: errors.join(" | ").slice(0, 600) }, 502, cors);
}

const LABEL_PROMPT =
  "Billedet viser en næringsdeklaration (næringsindhold) på en fødevareemballage. Aflæs værdierne PR. 100 g (eller 100 ml). " +
  "Svar KUN med JSON: {\"name\":\"produktnavn hvis synligt ellers tom\",\"kcal\":0,\"protein\":0,\"carbs\":0,\"fat\":0,\"sugar\":0,\"fiber\":0,\"salt\":0,\"serving\":0,\"drink\":false} " +
  "hvor serving er portionsstørrelsen i gram hvis den står der (ellers 0). Står kun kJ, så omregn: kcal = kJ / 4,184. Gæt ikke – ukendte værdier er 0.";

async function label(env, body, cors) {
  const image = typeof body.image === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(body.image) && body.image.length < 2_500_000 ? body.image : "";
  if (!image) return json({ error: "no image" }, 400, cors);
  const errors = [];
  for (const m of MODELS) {
    try {
      const out = await ask(env, m, LABEL_PROMPT, image);
      const mm = out.match(/\{[\s\S]*\}/); if (!mm) { errors.push(m.id + ": no json"); continue; }
      let o; try { o = JSON.parse(mm[0]); } catch { errors.push(m.id + ": bad json"); continue; }
      const f = (v) => Math.max(0, Math.min(1000, Math.round((Number(String(v).replace(",", ".")) || 0) * 10) / 10));
      const res = { name: String(o.name || "").slice(0, 60), kcal: f(o.kcal), protein: f(o.protein), carbs: f(o.carbs), fat: f(o.fat), sugar: f(o.sugar), fiber: f(o.fiber), salt: f(o.salt), serving: f(o.serving), drink: !!o.drink };
      if (!res.kcal && !res.protein && !res.carbs && !res.fat) { errors.push(m.id + ": empty"); continue; }
      return json({ ...res, model: m.id }, 200, cors);
    } catch (e) { errors.push(m.id.split("/").pop() + ": " + String(e && e.message || e).slice(0, 160)); }
  }
  return json({ error: "ai", detail: errors.join(" | ").slice(0, 600) }, 502, cors);
}

async function ask(env, m, prompt, image) {
  const args = m.style === "parts"
    ? { messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: image } }] }], max_tokens: 900, temperature: 0.1 }
    : { prompt, image, max_tokens: 900, temperature: 0.1 };
  return pick(await run(env, m.id, args));
}

function pick(out) {
  let r = out && typeof out === "object" && "response" in out ? out.response
        : out && out.choices ? out.choices[0]?.message?.content : out;
  if (r && typeof r === "object") r = JSON.stringify(r); /* Workers AI may hand back parsed JSON */
  if (typeof r !== "string" || !r.trim()) throw new Error("empty answer");
  return r;
}

/* the first call on a new account has to accept Meta's licence once */
async function run(env, model, args) {
  try { return await env.AI.run(model, args); }
  catch (e) {
    if (/agree|licen[sc]e/i.test(String(e && e.message))) {
      await env.AI.run(model, { prompt: "agree" });
      return await env.AI.run(model, args);
    }
    throw e;
  }
}

const num = (v, max) => { const n = Math.round(Number(v) || 0); return Math.max(0, Math.min(max, n)); };

function parse(text) {
  if (typeof text !== "string") return null;
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let o; try { o = JSON.parse(m[0]); } catch { return null; }
  if (!o || !Array.isArray(o.items)) return null;
  const items = o.items.slice(0, 15).map((x) => ({
    name: String(x.name || "Ukendt").slice(0, 50),
    emoji: String(x.emoji || "🍽️").slice(0, 4),
    grams: num(x.grams, 3000) || 100,
    kcal: num(x.kcal, 5000),
    protein: num(x.protein, 400),
    carbs: num(x.carbs, 600),
    fat: num(x.fat, 400),
    drink: !!x.drink
  }));
  return { meal: String(o.meal || "").slice(0, 60), items };
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "Content-Type": "application/json" } });
}
