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
const ALLOWED = /^https:\/\/(kronborg1980|kronborgnielsen|muhre93)\.github\.io$|^http:\/\/localhost(:\d+)?$|^https:\/\/[a-z0-9.-]+\.(claudeusercontent\.com|claude\.ai)$/i;

const RULES =
  "Svar KUN med gyldig JSON i præcis dette format, uden forklaring:\n" +
  '{"meal":"kort dansk navn på måltidet","items":[{"name":"dansk navn","emoji":"🍞","grams":120,"kcal":250,"protein":8,"carbs":40,"fat":6,"drink":false}]}\n' +
  "Regler: én post pr. fødevare/drikkevare. grams = anslået spiselig vægt (ml for drikke). " +
  "kcal, protein, carbs og fat gælder for HELE den anslåede mængde (ikke pr. 100 g). " +
  "Brug realistiske danske portioner og typiske næringsværdier. Sæt drink:true for drikkevarer. " +
  "Hvis du ikke ser mad, returnér {\"meal\":\"\",\"items\":[]}.";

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
