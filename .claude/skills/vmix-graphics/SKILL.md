---
name: vmix-graphics
description: Edit, preview and publish the vMix broadcast overlay graphics (KRI, Karapiro and Milford themes — title, lower third, draw, results, leader, schedule). Use whenever the user wants a vMix graphic to look different, shares a screenshot or mockup of one, pastes a traccar-overlay.vercel.app/vmix-*.html URL, or asks to make a graphic change live.
---

# vMix graphics: preview → change → publish

The overlay pages in `public/vmix-*.html` are what vMix loads as browser inputs.
Production is `https://traccar-overlay.vercel.app`, deployed from `main`.
Always show the user a rendered picture of the graphic before and after a change.

## 1. Work out what you are looking at

URL `vmix-kri.html?g=l&race=1+(A)&regatta=nzmm2026`:

| part | meaning |
| --- | --- |
| page | theme: `vmix-kri.html` = kri, `vmix-karapiro.html` = karapiro, `vmix-rnz-milford.html` = rnz-milford |
| `g` | graphic: `t` title, `l` lower third, `d` draw, `r` results, `w` leader, `s` schedule, `g` tracker (aliases in `vgResolveGraphicAlias`, `public/vmix-graphics.js`) |
| `race` | daysheet race label; `regatta` = archive code under `public/data/archives/<code>/` |
| `play=1` | autoplay the intro (vMix normally triggers via keyboard/URL action) · `dev=1` opens the visual layout editor |

Rendering code: `vgRender<Graphic>` functions in `public/vmix-graphics.js`; styling in `public/vmix-graphics.css`
(theme blocks are `[data-vmix-theme='kri']` etc.). Event names come from `vgFormatEventNameFull` (lower third)
and `vgExpandEventName` (everything else).

## 2. Preview (always, before and after)

```bash
node scripts/vmix-preview.mjs --theme kri --g l --race "1 (A)" --regatta nzmm2026 --clip auto --out preview/before.png
```

Then `Read` the PNG and send it with `SendUserFile` so the user sees exactly what you see.
`--clip auto` crops to the rendered elements; `--clip lower` is the bottom-left strip; omit for the full 1920×1080.
`--dev` renders the hold frame with the editor; `--base https://traccar-overlay.vercel.app` renders the live site.
The script starts `server.js` on a free port, so `/api/*` and layout overrides behave as in production.
Cloud sessions cannot reach rowit.nz or CDNs; archived regattas still render from `public/data/archives/`.

## 3. Pick the path

**Layout-only change** (move, resize, font size, colour, spacing, fade timing of an element that already exists):
publish a live layout override. No deploy, every vMix machine updates within ~20 s.

**Anything else** (new element, different text/format, animation, sponsor logic, new theme): change the code and deploy.

### Live layout path

Region ids are the `data-vg-layout` names set in `vgRender*` (list per graphic: `LAYOUT_IDS` in
`public/vmix-layout-editor.js`). Lower third: `lower-meta` (Race N), `lower-race`, `lower-race-time`, `lower-event`,
`kri-lower-wrap`, `kri-lower-body`, `kri-lower-progression`, `kri-lower-sponsor`, `kri-lower-logo-box`.
Props: `color left top width height gap columnGap rowGap fontSize transform scale fadeInDelay fadeInDuration fadeOutDuration`.

```bash
VMIX_LAYOUT_TOKEN=… node scripts/vmix-layout-publish.mjs set --theme kri --graphic lower --region lower-event fontSize=30px color=#ffffff
node scripts/vmix-layout-publish.mjs pull                       # what is live now
node scripts/vmix-layout-publish.mjs clear --theme kri --graphic lower [--region lower-event]
```

Defaults to `https://traccar-overlay.vercel.app`; `--base http://localhost:3000` targets `npm start` (set `VMIX_LAYOUT_TOKEN` there too).
Rehearse locally first, preview, then publish to production, then preview with `--base` against production.
If the session has no network access to the production host or no token, commit the override into
`public/data/vmix-layout.json` (`{"layout": {theme: {graphic: {region: props}}}}`) and use the deploy path instead.

Precedence, lowest to highest: CSS → `DEFAULT_LAYOUTS` in `vmix-layout.js` → `data/vmix-layout.json` → live API (KV) →
that browser's local saves (dev editor only). Do not add `DEFAULT_LAYOUTS` for regions that have no element on screen.

### Code path

1. Edit `public/vmix-graphics.js` / `.css` (or the graphic's own `vmix-kri-*.js`).
2. Bump the cache-busting `?v=` of every file you touched in all three pages (`vmix-kri.html`, `vmix-karapiro.html`,
   `vmix-rnz-milford.html`) — vMix caches aggressively.
3. Preview, `node --check` the JS, commit with a plain-English message.
4. Deploy = push to `main`. If the user has told you to push to main, do that; otherwise push the working branch,
   open a PR when asked, and merge when the user says so. Vercel builds in 1–2 minutes; the user reloads the vMix input once.

## 4. Verify and report

Preview again (local for code, `--base` production for live layout). Report what changed, where it is live, and
anything the user must do in vMix (reload the input after a code deploy; nothing after a live layout publish).
