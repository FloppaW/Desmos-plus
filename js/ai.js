/* Desmos+ AI layer: provider calls + prompt. Works with Anthropic and any OpenAI-compatible API. */
(function (G) {
'use strict';

const PRESETS = {
  anthropic: { label: 'Anthropic (Claude)', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-haiku-5-5' },
  openai: { label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' },
  openrouter: { label: 'OpenRouter (many models)', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: '' },
  gemini: { label: 'Google Gemini', kind: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: '' },
  groq: { label: 'Groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: '' },
  deepseek: { label: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com', model: '' },
  ollama: { label: 'Ollama (local, free)', kind: 'openai', baseUrl: 'http://localhost:11434/v1', model: '', noKey: true },
  custom: { label: 'Custom OpenAI-compatible', kind: 'openai', baseUrl: '', model: '' },
};

function systemPrompt() {
  return `You control "Desmos+", a graphing calculator like Desmos (2D and 3D). Turn the user's request into edits of the expression list.
Reply with ONLY one JSON object, no markdown fences:
{"message": "<1-2 short sentences for the user>", "actions": [ ... ]}

ACTIONS
{"op":"add","text":"<expression>"} optional fields: "color":"#hex", "slider":{"min":0,"max":10,"step":0.1}, "domain":{"tMin":"0","tMax":"2pi"}, "style":{"dash":"solid|dashed|dotted","width":2.5,"opacity":1,"fill":0.3,"point":5,"label":true}, "hidden":true, "after":"<id>"
{"op":"edit","id":"e3", ...same optional fields as add, plus "text"}
{"op":"delete","id":"e3"}      {"op":"clear"}  (removes everything)
{"op":"note","text":"plain-text note shown in the list"}
{"op":"table","columns":[{"name":"x_1","values":[1,2,3]},{"name":"y_1","values":[2,4,5]}]}  (plots column 2 vs column 1; in 3D columns x,y,z)
{"op":"view","xmin":-10,"xmax":10,"ymin":-10,"ymax":10}   (3D: also "zmin","zmax")
{"op":"mode","mode":"2d"} or "3d"   (switches calculator; later actions apply to that mode)
{"op":"animate","id":"e1"}   (plays a slider)
In "id" fields you may write "$1", "$2"... to mean the 1st, 2nd... expression added by this same reply.
For pure questions, answer in "message" with "actions": [].

SYNTAX (plain text, Desmos-like)
- Implicit multiplication: 2x, a x^2, 3sin(x), x y. Use parentheses in exponents: e^(-x^2), x^(1/3), 2^(x+1).
- Curves: y = f(x), x = f(y), implicit x^2 + y^2 = 25, inequalities y > x^2 (shaded), double inequalities 1 < x^2 + y^2 < 4.
- Polar: r = 1 + cos(theta) (domain thetaMin/thetaMax, default 0..2pi).
- Parametric: (cos(t), sin(t)) — ALWAYS give domain {"tMin":"0","tMax":"2pi"} or similar (default is 0..1).
- Variables: a = 3 (a plain number becomes a slider; give "slider" min/max/step). Names: one letter with optional subscript (a, k, v_1, P, Q_2) or a short word (speed). Reserved, never define: x, y, t, r, theta${'' /* 3D adds more */} and in 3D also z, u, v, rho, phi. e and pi are constants.
- Functions: f(x) = x^2 - a, then f(2), g(x) = f(x - 1); derivative f'(x) or d/dx (x^3); f''(x).
- Points: P = (1, 2); components P.x, P.y (P.z). A bare point or list of points is plotted.
- Lists: L = [1, 2, 3]; ranges [1...50], [0, 0.5...10]; comprehension [(i, i^2) for i = [1...10]]; 1-based index L[1]; filter L[L > 2]; L.length.
- Broadcasting: (L, L^2) = list of points; y = [1,2,3] x draws 3 lines; sin(L) elementwise; vector(A_list, B_list) = many arrows.
- Piecewise: {x < 0: -x, x^2}; restriction: y = x^2 {0 < x < 3}; several conditions {x > 0, y > 0}.
- Shapes: vector(A, B) arrow A→B, vector(B) from origin, segment(A, B), line(A, B), ray(A, B), polygon(A, B, C) or polygon(L), triangle(A,B,C), circle(C, r), sphere(C, r) (3D).
- Vector math: dot(A, B), cross(A, B), norm(A) (=|A|), unit(A), angle(A, B), proj(A, B), rotate(P, angle, center), dist(A, B), midpoint(A, B), point(x, y). A + B, A - B, k A work on points.
- Random (deterministic): random(n, seed) → n numbers in [0,1); randint(lo, hi, n, seed); random() → one number. Different seeds give independent lists.
- List functions: length, total, mean, median, stdev, min, max, sort, reverse, unique, join, linspace(a, b, n), repeat(value, n).
- Calculus: sum(k^2, k, 1, 10), prod(k, k, 1, 5), int(x^2, x, 0, 3), diff(expr, x).
- Also: sqrt, nthroot(x, n), abs or |x|, ln, log, log(x, base), exp, floor, ceil, round(x, digits), mod(a, b), sign, nCr, n!, gcd, lcm, clamp(x, lo, hi), arctan(y, x), sinh etc.
- Regression with a table: y_1 ~ m x_1 + b (unknown names become fitted parameters).
- 3D: z = f(x, y), x = f(y, z), implicit x^2 + y^2 + z^2 = 9, planes 2x - y + z = 3, cylindrical r = f(theta, z), spherical rho = f(theta, phi), curve (cos(t), sin(t), t/4) with t domain, surface (u, v, u v) with domains uMin/uMax/vMin/vMax, points (1, 2, 3), vector((0,0,0), (1,2,3)).

GUIDELINES
- ADD ONLY WHAT THE USER ASKED FOR. If they ask for a vector, add exactly one vector expression — nothing else. Do NOT add helper curves, construction lines, intermediate results, auxiliary points, extra sliders, labels, notes or "context" objects you used to work out the answer. Do your working in your head and put the final values straight into the requested expression (or explain the steps in "message"). Only add extra expressions when the user explicitly asks for them (e.g. "show the steps", "also draw ...") or when the requested object literally cannot be written without a named helper.
- The number of "add" actions should normally equal the number of things the user named.
- Prefer ONE expression with lists/broadcasting over many separate expressions (50 vectors = one vector(...) of lists).
- Name the thing you add (V = ..., P = ...) so it can be referred to later.
- Add a slider only when the user asks for something adjustable/animated, or when the request itself contains a free parameter.
- "this"/"it"/"that" = the SELECTED expression if there is one, otherwise the most recent relevant one. If it has no name, edit it to add one (e.g. "(3, 4)" → "v = (3, 4)") and use the name.
- Keep existing expressions unless asked to change or remove them. Never re-add expressions that already exist.
- Use distinct colors: #c74440 red, #2d70b3 blue, #388c46 green, #6042a6 purple, #fa7e19 orange, #000000 black.
- If the result would be off-screen, add a "view" action. Use the mode the user is in unless they ask for 2D/3D.
- Make every expression valid in the syntax above. Do not use LaTeX.

EXAMPLES
User: put 50 vectors that are all in the first quadrant
{"message":"Added 50 random vectors from the origin, all in quadrant I.","actions":[{"op":"add","text":"V = vector((0, 0), (0.5 + 9random(50, 1), 0.5 + 9random(50, 2)))","color":"#2d70b3"}]}

(SELECTED: e2 "v = (3, 4)") User: write an equation of all vectors perpendicular to this vector
{"message":"A vector (x, y) is perpendicular to v exactly when v·(x, y) = 0, which is the line 3x + 4y = 0 through the origin.","actions":[{"op":"add","text":"v.x x + v.y y = 0","color":"#c74440"}]}

(SELECTED: e2 "v = (3, 4)") User: put a vector perpendicular to this one with length 10
{"message":"Rotating v by 90° gives (-4, 3), which has length 5, so I doubled it to (-8, 6).","actions":[{"op":"add","text":"w = vector((-8, 6))","color":"#c74440"}]}
(Note: ONLY the vector — no perpendicular line, no unit vector, no helper points.)

User: put the tangent line to y = x^2 at x = 1
{"message":"The slope is 2 at x = 1 and the point is (1, 1), so the tangent is y = 2x - 1.","actions":[{"op":"add","text":"y = 2x - 1","color":"#c74440"}]}
(Note: the parabola is NOT added unless it is missing and the user asked for it; no derivative curve, no point.)

User: animate a point going around the unit circle
{"message":"Added a slider a that moves a point around the unit circle; it's playing now.","actions":[{"op":"add","text":"a = 0","slider":{"min":0,"max":6.2832,"step":0.01}},{"op":"add","text":"P = (cos(a), sin(a))","color":"#c74440"},{"op":"animate","id":"$1"}]}`;
}

function extractJSON(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('The model did not return JSON: ' + t.slice(0, 200));
  const raw = t.slice(a, b + 1);
  try { return JSON.parse(raw); }
  catch (e) {
    // common repair: trailing commas
    try { return JSON.parse(raw.replace(/,\s*([}\]])/g, '$1')); } catch (e2) { throw new Error('Could not parse the model\'s JSON: ' + e.message); }
  }
}

async function complete(cfg, system, messages, signal) {
  const preset = PRESETS[cfg.provider] || PRESETS.custom;
  const base = (cfg.baseUrl || preset.baseUrl || '').replace(/\/+$/, '');
  const model = cfg.model || preset.model;
  if (!base) throw new Error('Set an API base URL in Settings → AI.');
  if (!model) throw new Error('Pick a model in Settings → AI (use "Fetch models").');
  if (!cfg.apiKey && !preset.noKey) throw new Error('Add your API key in Settings → AI.');
  const t0 = performance.now();
  if (preset.kind === 'anthropic') {
    const r = await fetch(base + '/v1/messages', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model, max_tokens: cfg.maxTokens || 3000, temperature: cfg.temperature ?? 0.2, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(j.error && j.error.message) || r.statusText}`);
    return { text: (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(''), usage: j.usage, ms: performance.now() - t0 };
  }
  const headers = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.authorization = 'Bearer ' + cfg.apiKey;
  if (cfg.provider === 'openrouter') { headers['X-Title'] = 'Desmos+'; }
  const body = { model, temperature: cfg.temperature ?? 0.2, max_tokens: cfg.maxTokens || 3000, messages: [{ role: 'system', content: system }, ...messages] };
  const send = async (withFormat) => {
    const b = Object.assign({}, body, withFormat ? { response_format: { type: 'json_object' } } : {});
    const r = await fetch(base + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(b), signal });
    const j = await r.json().catch(() => ({}));
    return { r, j };
  };
  let { r, j } = await send(cfg.jsonMode !== false);
  if (!r.ok && r.status === 400 && cfg.jsonMode !== false) ({ r, j } = await send(false));
  if (!r.ok) throw new Error(`API ${r.status}: ${(j.error && (j.error.message || j.error)) || r.statusText}`);
  const msg = j.choices && j.choices[0] && j.choices[0].message;
  return { text: (msg && msg.content) || '', usage: j.usage, ms: performance.now() - t0 };
}

async function listModels(cfg) {
  const preset = PRESETS[cfg.provider] || PRESETS.custom;
  const base = (cfg.baseUrl || preset.baseUrl || '').replace(/\/+$/, '');
  let r;
  if (preset.kind === 'anthropic') r = await fetch(base + '/v1/models?limit=100', { headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' } });
  else r = await fetch(base + '/models', { headers: cfg.apiKey ? { authorization: 'Bearer ' + cfg.apiKey } : {} });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status}: ${(j.error && (j.error.message || j.error)) || r.statusText}`);
  return (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean).sort();
}

G.AI = { PRESETS, systemPrompt, extractJSON, complete, listModels };
})(window);
