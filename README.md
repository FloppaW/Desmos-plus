# Desmos+

A Desmos-style 2D/3D graphing calculator with an AI box that turns plain-language ideas into expressions.

## Run it
Double-click `index.html`. No install or build step, and it works offline (Three.js and KaTeX are in `vendor/`). Only the AI box needs internet.

If your browser blocks the AI requests from a `file://` page, serve the folder instead:
`python -m http.server 8000` in this folder, then open http://localhost:8000.

## Set up the AI (cheap and fast)
Click ⚙ → **AI model**, choose a provider, paste your API key, then click **Test connection**.

- **Anthropic**: the default is `claude-haiku-5-5`.
- **OpenAI / OpenRouter / Gemini / Groq / DeepSeek**: click **Fetch models** and pick a small or "flash" model.
- **Ollama (local, free)**: start Ollama with `OLLAMA_ORIGINS=*` so the browser is allowed to call it, then fetch models.

Your key is stored only in this browser's localStorage and sent only to the provider you choose.

How it works: the app sends the model your current expression list (ids, text, values, errors) plus your request. The model replies with JSON edit actions (add/edit/delete/view/mode/animate). The app checks every new expression. If one fails, it sends the errors back and asks for a fix (up to 2 retries) before applying anything. Each AI change is a single undo step.

Tip: click an expression first, and the AI will treat it as "this" (e.g. "all vectors perpendicular to this vector").

## What's supported
- **2D**: y=f(x), x=f(y), implicit equations, shaded inequalities (including double inequalities), polar, parametric, points (draggable), lists, ranges, list comprehensions, piecewise functions and domain restrictions, sliders with animation, functions and derivatives (`f'(x)`, `d/dx`), `sum`/`prod`/`int`, vectors, segments, lines, rays, polygons, circles, tables, regression (`y_1 ~ m x_1 + b`), points of interest (roots, extrema, intersections) on the selected curve, and trace on hover.
- **3D**: z=f(x,y) (and x=…, y=…), implicit surfaces, planes, cylindrical `r=f(θ,z)`, spherical `ρ=f(θ,φ)`, parametric curves and surfaces, points, vectors, spheres. Drag to orbit and scroll to zoom the box.
- Save/open `.json` files, PNG export, undo/redo, autosave, degrees mode, styles (color, dash, thickness, opacity, fill, point size, labels).

Full syntax: **Help** in the top bar.

## Files
- `js/engine.js`: parser, evaluator, classification (no DOM)
- `js/graph2d.js`: canvas renderer
- `js/graph3d.js`: Three.js renderer
- `js/ai.js`: providers and system prompt
- `js/app.js`: UI, state, undo, AI orchestration
