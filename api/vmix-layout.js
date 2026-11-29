/**
 * Live vMix layout store — region overrides for the overlay graphics.
 *
 *   GET  /api/vmix-layout                → { layout, updatedAt, source, persisted }
 *   POST /api/vmix-layout  { merge }     → merge regions (theme → graphic → region → props)
 *   POST /api/vmix-layout  { clear }     → clear { theme, graphic?, region? }
 *   PUT  /api/vmix-layout  { layout }    → replace the whole layout
 *
 * Writes need `Authorization: Bearer <VMIX_LAYOUT_TOKEN>` (or ?token=).
 * Storage: Vercel KV when KV_REST_API_URL/KV_REST_API_TOKEN are set, else
 * an in-memory map (single instance, lost on cold start — fine for local dev).
 *
 * Overlay pages merge this on top of vmix-layout.js defaults and
 * public/data/vmix-layout.json, and poll it so vMix picks up changes live.
 */

const KV_KEY = 'vmix:layout';
const MAX_BYTES = 200 * 1024;
const KEY_RE = /^[a-z0-9_-]{1,48}$/i;

const REGION_KEYS = new Set([
    'color',
    'transform',
    'left',
    'top',
    'width',
    'height',
    'gap',
    'columnGap',
    'rowGap',
    'fontSize',
    'scale',
    'fadeInDelay',
    'fadeInDuration',
    'fadeOutDuration',
]);
const PLAYBACK_KEYS = new Set(['textInMs', 'pauseAtMs', 'textOutMs', 'outroMs']);

let memory = { layout: {}, updatedAt: null };

function setCors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Cache-Control', 'no-store');
}

async function kvStore() {
    if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return null;
    try {
        const { kv } = await import('@vercel/kv');
        return kv;
    } catch {
        return null;
    }
}

async function readState() {
    const store = await kvStore();
    if (!store) return { ...memory, source: 'memory', persisted: false };
    try {
        const data = await store.get(KV_KEY);
        if (data && typeof data === 'object' && data.layout && typeof data.layout === 'object') {
            return { layout: data.layout, updatedAt: data.updatedAt || null, source: 'kv', persisted: true };
        }
        return { layout: {}, updatedAt: null, source: 'kv', persisted: true };
    } catch (err) {
        return { ...memory, source: 'memory', persisted: false, error: err?.message || 'kv read failed' };
    }
}

async function writeState(layout) {
    const updatedAt = new Date().toISOString();
    const store = await kvStore();
    if (store) {
        await store.set(KV_KEY, { layout, updatedAt });
        memory = { layout, updatedAt };
        return { layout, updatedAt, source: 'kv', persisted: true };
    }
    memory = { layout, updatedAt };
    return { layout, updatedAt, source: 'memory', persisted: false };
}

function cleanValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const s = value.trim();
        if (!s || s.length > 160) return null;
        if (/[<>{}]/.test(s)) return null;
        return s;
    }
    return null;
}

function cleanRegion(id, props) {
    if (!props || typeof props !== 'object' || Array.isArray(props)) return null;
    const allowed = id === '_playback' ? PLAYBACK_KEYS : REGION_KEYS;
    const out = {};
    for (const [key, raw] of Object.entries(props)) {
        if (!allowed.has(key)) continue;
        const v = cleanValue(raw);
        if (v == null) continue;
        out[key] = v;
    }
    return out;
}

/** Validate theme → graphic → region → props; drops anything unknown. */
function cleanLayout(input) {
    const out = {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
    for (const [theme, graphics] of Object.entries(input)) {
        if (!KEY_RE.test(theme) || !graphics || typeof graphics !== 'object') continue;
        for (const [graphic, regions] of Object.entries(graphics)) {
            if (!KEY_RE.test(graphic) || !regions || typeof regions !== 'object') continue;
            for (const [region, props] of Object.entries(regions)) {
                if (!KEY_RE.test(region)) continue;
                const clean = cleanRegion(region, props);
                if (!clean) continue;
                out[theme] ??= {};
                out[theme][graphic] ??= {};
                out[theme][graphic][region] = clean;
            }
        }
    }
    return out;
}

function mergeLayout(base, patch) {
    const out = JSON.parse(JSON.stringify(base || {}));
    for (const [theme, graphics] of Object.entries(patch)) {
        out[theme] ??= {};
        for (const [graphic, regions] of Object.entries(graphics)) {
            out[theme][graphic] ??= {};
            for (const [region, props] of Object.entries(regions)) {
                if (Object.keys(props).length === 0) {
                    delete out[theme][graphic][region];
                } else {
                    out[theme][graphic][region] = props;
                }
            }
            if (!Object.keys(out[theme][graphic]).length) delete out[theme][graphic];
        }
        if (!Object.keys(out[theme]).length) delete out[theme];
    }
    return out;
}

function clearLayout(base, { theme, graphic, region }) {
    const out = JSON.parse(JSON.stringify(base || {}));
    if (!theme || !KEY_RE.test(theme) || !out[theme]) return out;
    if (!graphic) {
        delete out[theme];
        return out;
    }
    if (!KEY_RE.test(graphic) || !out[theme][graphic]) return out;
    if (!region) {
        delete out[theme][graphic];
    } else if (KEY_RE.test(region)) {
        delete out[theme][graphic][region];
        if (!Object.keys(out[theme][graphic]).length) delete out[theme][graphic];
    }
    if (!Object.keys(out[theme]).length) delete out[theme];
    return out;
}

function readToken(req) {
    const header = String(req.headers?.authorization || '');
    const m = header.match(/^Bearer\s+(.+)$/i);
    if (m) return m[1].trim();
    const q = req.query?.token;
    return typeof q === 'string' ? q.trim() : '';
}

function authorized(req) {
    const expected = String(process.env.VMIX_LAYOUT_TOKEN || '').trim();
    if (!expected) return { ok: false, status: 503, error: 'VMIX_LAYOUT_TOKEN is not set on the server. Add it in Vercel → Project → Settings → Environment Variables.' };
    const given = readToken(req);
    if (!given || given !== expected) return { ok: false, status: 401, error: 'Missing or invalid layout token.' };
    return { ok: true };
}

function readBody(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string' && req.body.trim()) {
        try {
            return JSON.parse(req.body);
        } catch {
            return null;
        }
    }
    return {};
}

function tooLarge(layout) {
    return Buffer.byteLength(JSON.stringify(layout), 'utf8') > MAX_BYTES;
}

export default async function handler(req, res) {
    setCors(res);
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }

    if (req.method === 'GET') {
        const state = await readState();
        res.status(200).json({
            layout: state.layout,
            updatedAt: state.updatedAt,
            source: state.source,
            persisted: state.persisted,
            ...(state.error ? { warning: state.error } : {}),
        });
        return;
    }

    if (req.method !== 'POST' && req.method !== 'PUT') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
    }

    const auth = authorized(req);
    if (!auth.ok) {
        res.status(auth.status).json({ error: auth.error });
        return;
    }

    const body = readBody(req);
    if (!body) {
        res.status(400).json({ error: 'Body must be JSON.' });
        return;
    }

    try {
        const current = await readState();
        let next;
        if (req.method === 'PUT') {
            next = cleanLayout(body.layout);
        } else if (body.clear && typeof body.clear === 'object') {
            next = clearLayout(current.layout, body.clear);
        } else if (body.merge && typeof body.merge === 'object') {
            next = mergeLayout(current.layout, cleanLayout(body.merge));
        } else {
            res.status(400).json({ error: 'POST body needs { merge } or { clear }; PUT needs { layout }.' });
            return;
        }
        if (tooLarge(next)) {
            res.status(413).json({ error: `Layout exceeds ${MAX_BYTES} bytes.` });
            return;
        }
        const saved = await writeState(next);
        res.status(200).json({
            ok: true,
            layout: saved.layout,
            updatedAt: saved.updatedAt,
            source: saved.source,
            persisted: saved.persisted,
            ...(saved.persisted
                ? {}
                : { warning: 'Saved in memory only — link Vercel KV (KV_REST_API_URL / KV_REST_API_TOKEN) to persist.' }),
        });
    } catch (err) {
        res.status(500).json({ error: err?.message || 'Failed to save layout.' });
    }
}
