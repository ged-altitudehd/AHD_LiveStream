#!/usr/bin/env node
/**
 * Read or change the live vMix layout (/api/vmix-layout) without a deploy.
 *
 *   node scripts/vmix-layout-publish.mjs pull [--out layout.json]
 *   node scripts/vmix-layout-publish.mjs set   --theme kri --graphic lower --region lower-event color=#ffffff fontSize=30px
 *   node scripts/vmix-layout-publish.mjs push  --file layout.json [--replace]
 *   node scripts/vmix-layout-publish.mjs clear --theme kri --graphic lower [--region lower-event]
 *
 * Auth: --token or VMIX_LAYOUT_TOKEN. Target: --base or VMIX_BASE_URL
 * (default https://traccar-overlay.vercel.app). Use --base http://localhost:3000 with `npm start`.
 *
 * Region ids are the data-vg-layout names in vmix-graphics.js (see LAYOUT_IDS in
 * vmix-layout-editor.js). Props: color, left, top, width, height, gap, columnGap,
 * rowGap, fontSize, transform, scale, fadeInDelay, fadeInDuration, fadeOutDuration.
 */
import { readFile, writeFile } from 'node:fs/promises';

const DEFAULT_BASE = 'https://traccar-overlay.vercel.app';

function parseArgs(argv) {
    const out = { _: [], kv: {} };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith('--')) {
            const key = a.slice(2);
            const val = argv[i + 1];
            if (val == null || val.startsWith('--')) out[key] = true;
            else {
                out[key] = val;
                i++;
            }
        } else if (a.includes('=')) {
            const j = a.indexOf('=');
            out.kv[a.slice(0, j)] = a.slice(j + 1);
        } else out._.push(a);
    }
    return out;
}

async function call(base, method, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}/api/vmix-layout`, {
        method,
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
}

function report(data) {
    const n = Object.values(data.layout || {}).reduce(
        (acc, graphics) => acc + Object.values(graphics).reduce((a, regions) => a + Object.keys(regions).length, 0),
        0,
    );
    console.log(`live layout: ${n} region(s) · source ${data.source} · persisted ${data.persisted} · updated ${data.updatedAt || 'never'}`);
    if (data.warning) console.log(`warning: ${data.warning}`);
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const cmd = args._[0] || 'pull';
    const base = String(args.base || process.env.VMIX_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
    const token = args.token || process.env.VMIX_LAYOUT_TOKEN || '';

    if (cmd === 'pull') {
        const data = await call(base, 'GET');
        report(data);
        const text = JSON.stringify(data.layout, null, 2);
        if (args.out) {
            await writeFile(args.out, `${text}\n`);
            console.log(`saved: ${args.out}`);
        } else console.log(text);
        return;
    }

    if (!token) throw new Error('A token is required: --token or VMIX_LAYOUT_TOKEN (same value as the Vercel env var).');

    if (cmd === 'set') {
        const { theme, graphic, region } = args;
        if (!theme || !graphic || !region) throw new Error('set needs --theme --graphic --region and key=value pairs');
        if (!Object.keys(args.kv).length) throw new Error('set needs at least one key=value, e.g. color=#fff');
        const data = await call(base, 'POST', { merge: { [theme]: { [graphic]: { [region]: args.kv } } } }, token);
        report(data);
        console.log(JSON.stringify(data.layout?.[theme]?.[graphic] || {}, null, 2));
        return;
    }

    if (cmd === 'push') {
        if (!args.file) throw new Error('push needs --file layout.json');
        const raw = JSON.parse(await readFile(args.file, 'utf8'));
        const layout = raw && typeof raw === 'object' && 'layout' in raw ? raw.layout : raw;
        const data = args.replace
            ? await call(base, 'PUT', { layout }, token)
            : await call(base, 'POST', { merge: layout }, token);
        report(data);
        return;
    }

    if (cmd === 'clear') {
        if (!args.theme) throw new Error('clear needs --theme [--graphic [--region]]');
        const data = await call(base, 'POST', { clear: { theme: args.theme, graphic: args.graphic, region: args.region } }, token);
        report(data);
        return;
    }

    throw new Error(`Unknown command "${cmd}". Use pull | set | push | clear.`);
}

main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
});
