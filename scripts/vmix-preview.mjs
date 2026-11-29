#!/usr/bin/env node
/**
 * Render a vMix overlay graphic to PNG so it can be checked visually (no vMix needed).
 *
 *   node scripts/vmix-preview.mjs --theme kri --g l --race "1 (A)" --regatta nzmm2026
 *   node scripts/vmix-preview.mjs --g d --clip auto --out preview/draw.png
 *   node scripts/vmix-preview.mjs --g l --base https://traccar-overlay.vercel.app   # live site
 *
 * Options
 *   --theme    kri | karapiro | milford | beachsprints   (default kri)
 *   --page     explicit page instead of --theme, e.g. vmix-kri-weather.html
 *   --g        graphic code as in the vMix URL (t, l, d, r, w, s …)   (default l)
 *   --race     race label from the daysheet, e.g. "1 (A)"            (default 1 (A))
 *   --regatta  regatta code                                           (default nzmm2026)
 *   --param    extra k=v query param (repeatable)
 *   --clip     full | lower | auto | x,y,w,h                          (default full)
 *   --wait     ms to let the intro finish before the screenshot       (default 7000)
 *   --scale    device scale factor, 2 for a crisp image to share      (default 1)
 *   --dev      open with ?dev=1 (layout editor, hold frame, no autoplay)
 *   --base     use an already-running origin instead of starting server.js
 *   VMIX_CHROMIUM=/path/to/chrome   env: browser binary if Playwright has none installed
 *   --out      PNG path (default preview/<theme>-<g>-<race>.png)
 *
 * Starts server.js on a free port (static files + /api), so committed and
 * in-memory layout overrides show up exactly as they would in vMix.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PAGES = {
    kri: 'vmix-kri.html',
    karapiro: 'vmix-karapiro.html',
    milford: 'vmix-rnz-milford.html',
    'rnz-milford': 'vmix-rnz-milford.html',
    beachsprints: 'vmix-beachsprints-milford.html',
};

const CLIPS = {
    lower: { x: 0, y: 860, width: 960, height: 220 },
};

function parseArgs(argv) {
    const out = { param: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith('--')) continue;
        const key = a.slice(2);
        if (key === 'dev') {
            out.dev = true;
            continue;
        }
        const val = argv[i + 1];
        if (val == null || val.startsWith('--')) {
            out[key] = true;
            continue;
        }
        if (key === 'param') out.param.push(val);
        else out[key] = val;
        i++;
    }
    return out;
}

function freePort() {
    return new Promise((res, rej) => {
        const srv = createServer();
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address();
            srv.close(() => res(port));
        });
        srv.on('error', rej);
    });
}

async function waitFor(url, ms = 15000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try {
            const r = await fetch(url);
            if (r.ok) return;
        } catch {
            /* not up yet */
        }
        await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`server did not answer at ${url}`);
}

async function startServer() {
    const port = await freePort();
    const child = spawn(process.execPath, [join(ROOT, 'server.js')], {
        cwd: ROOT,
        env: { ...process.env, PORT: String(port) },
        stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
        stderr += String(d);
    });
    try {
        await waitFor(`http://127.0.0.1:${port}/health`);
    } catch (err) {
        child.kill();
        throw new Error(`${err.message}\n${stderr}`);
    }
    return { base: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

function slug(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const theme = args.theme || 'kri';
    const page = args.page || PAGES[theme];
    if (!page) throw new Error(`Unknown theme "${theme}". Use --page <file.html> or one of: ${Object.keys(PAGES).join(', ')}`);
    const g = args.g || 'l';
    const race = args.race || '1 (A)';
    const regatta = args.regatta || 'nzmm2026';
    const wait = Number(args.wait || 7000);
    const scale = Number(args.scale || 1);
    const out = resolve(ROOT, args.out || `preview/${slug(theme)}-${slug(g)}-${slug(race)}.png`);

    let playwright;
    try {
        playwright = await import('playwright');
    } catch {
        throw new Error('playwright is not installed: npm install, then npx playwright install chromium');
    }

    const server = args.base ? { base: String(args.base).replace(/\/$/, ''), stop() {} } : await startServer();
    const url = new URL(`${server.base}/${page}`);
    url.searchParams.set('g', g);
    url.searchParams.set('race', race);
    url.searchParams.set('regatta', regatta);
    if (args.dev) url.searchParams.set('dev', '1');
    else url.searchParams.set('play', '1');
    for (const kv of args.param) {
        const i = kv.indexOf('=');
        if (i > 0) url.searchParams.set(kv.slice(0, i), kv.slice(i + 1));
    }

    /* A project-pinned Playwright may not have its own browser; allow pointing at one. */
    const executablePath =
        process.env.VMIX_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
    const browser = await playwright.chromium.launch(executablePath ? { executablePath } : {});
    const errors = [];
    try {
        const pg = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
        pg.on('pageerror', (e) => errors.push(e.message));
        await pg.goto(url.href, { waitUntil: 'load', timeout: 60000 });
        await pg.waitForTimeout(wait);

        let clip;
        if (args.clip && args.clip !== 'full') {
            if (CLIPS[args.clip]) clip = CLIPS[args.clip];
            else if (args.clip === 'auto') {
                clip = await pg.evaluate(() => {
                    const els = [...document.querySelectorAll('#vgLayer *')].filter((el) => {
                        const r = el.getBoundingClientRect();
                        return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden';
                    });
                    if (!els.length) return null;
                    let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
                    for (const el of els) {
                        const r = el.getBoundingClientRect();
                        x1 = Math.min(x1, r.left); y1 = Math.min(y1, r.top);
                        x2 = Math.max(x2, r.right); y2 = Math.max(y2, r.bottom);
                    }
                    const pad = 24;
                    const x = Math.max(0, Math.floor(x1 - pad));
                    const y = Math.max(0, Math.floor(y1 - pad));
                    return { x, y, width: Math.min(1920 - x, Math.ceil(x2 - x1 + pad * 2)), height: Math.min(1080 - y, Math.ceil(y2 - y1 + pad * 2)) };
                });
            } else {
                const [x, y, width, height] = String(args.clip).split(',').map(Number);
                if ([x, y, width, height].every(Number.isFinite)) clip = { x, y, width, height };
            }
        }

        const info = await pg.evaluate(() => ({
            text: (document.getElementById('vgLayer')?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 240),
            error: document.getElementById('vgError')?.hidden === false ? document.getElementById('vgError').textContent : '',
            state: window.VmixGraphics?.getState?.() || '',
            live: window.VmixLayout?.getRemoteMeta?.() || null,
        }));

        await mkdir(dirname(out), { recursive: true });
        await pg.screenshot({ path: out, ...(clip ? { clip } : {}) });
        console.log(`preview: ${out}`);
        console.log(`url: ${url.href}`);
        console.log(`playback: ${info.state || 'n/a'}${clip ? ` · clip ${clip.x},${clip.y},${clip.width},${clip.height}` : ''}`);
        if (info.text) console.log(`text: ${info.text}`);
        if (info.live) console.log(`live layout: ${info.live.error ? `unavailable (${info.live.error})` : `${info.live.source || 'none'} · updated ${info.live.updatedAt || 'never'}`}`);
        if (info.error) console.log(`page error: ${info.error}`);
        if (errors.length) console.log(`js errors: ${errors.join(' | ')}`);
    } finally {
        await browser.close();
        server.stop();
    }
}

main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
});
