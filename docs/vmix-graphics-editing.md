# Editing the vMix graphics (and making it live)

Three ways to change how an overlay looks. All three end up on every vMix machine.

## A. Visual editor in a browser — instant

1. Open the overlay with `dev=1`, e.g.
   `https://traccar-overlay.vercel.app/vmix-kri.html?dev=1&g=l&regatta=nzmm2026&race=1+(A)`
   (the hub's "layout editor" links do this).
2. Click an outlined element, drag it or use the fields (left/top, width, font size, colour, fade timing).
3. First time only: **Set token** and paste the `VMIX_LAYOUT_TOKEN` value. It stays in that browser.
4. **Publish live**. Every vMix browser input polls `/api/vmix-layout` every 20 s and applies the change without a reload.
   **Clear live** removes the published overrides for that graphic (CSS defaults return).

"Save region / Save all" only affect the browser you are in (local storage) and sit on top of what is published.
Publishing clears those local saves so the editor shows exactly what vMix shows.

## B. Ask Claude — visual loop

Open the repo in Claude Code and describe the change, or paste a screenshot or mockup. Claude will:

1. Render the graphic to a PNG (`npm run vmix:preview -- --theme kri --g l --race "1 (A)" --regatta nzmm2026 --clip auto`)
   and show it to you.
2. Make the change: position/size/colour/spacing as a live layout override (`npm run vmix:layout -- set …`, no deploy),
   or a code change in `public/vmix-graphics.js` / `.css` for anything structural.
3. Show the after picture.
4. Make it live: live overrides are immediate; code goes to `main` and Vercel deploys in 1–2 minutes, then reload the vMix input once.

Tell Claude once per session "you can push to main" to skip the branch → PR → merge steps for code changes.
The repo skill `.claude/skills/vmix-graphics/SKILL.md` carries these instructions, so every session knows the loop.

For instant publishes from a Claude cloud session, the session's environment needs network access to
`traccar-overlay.vercel.app` and `VMIX_LAYOUT_TOKEN` available to it. Without those, Claude commits overrides into
`public/data/vmix-layout.json` instead (deploy path, still automatic once merged).

## C. Committed baseline

`public/data/vmix-layout.json` ships with the site. Put overrides there when they should survive a "Clear live".
Format: `{"layout": {"kri": {"lower": {"lower-event": {"fontSize": "30px"}}}}}`.

## One-time Vercel setup

1. **Storage → create / link a KV (Upstash Redis) store** to the `traccar-overlay` project so
   `KV_REST_API_URL` and `KV_REST_API_TOKEN` exist. Without KV, publishes are kept in memory only and vanish on the next cold start.
2. **Settings → Environment Variables → `VMIX_LAYOUT_TOKEN`**: a long random string. Anyone with it can publish layouts.
3. Redeploy once so the API sees the variables.

## Where things live

| what | where |
| --- | --- |
| live layout API | `api/vmix-layout.js` (`GET` public; `POST {merge|clear}`, `PUT {layout}` need the token) |
| overlay runtime | `public/vmix-layout.js` loads `data/vmix-layout.json` + `/api/vmix-layout`, polls, fires `altitudehd:layout` |
| visual editor | `public/vmix-layout-editor.js` (`?dev=1`), region ids in `LAYOUT_IDS` |
| rendering / styling | `public/vmix-graphics.js`, `public/vmix-graphics.css` |
| scripts | `scripts/vmix-preview.mjs`, `scripts/vmix-layout-publish.mjs` |

Precedence, lowest to highest: CSS → `DEFAULT_LAYOUTS` (vmix-layout.js) → `data/vmix-layout.json` → live API → local saves in that browser.
