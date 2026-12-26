// Cloudflare Worker entry: serves public/ as static assets and runs the api/ handlers
// (written for Vercel's Node req/res style) through a small adapter. Data stays in Supabase and Clerk.
import clerkConfig from '../api/clerk-config.js';
import dashboard from '../api/dashboard.js';
import flyer from '../api/flyer.js';
import leadCreate from '../api/lead-create.js';
import lookup from '../api/lookup.js';
import qr from '../api/qr.js';
import referralRedirect from '../api/referral-redirect.js';
import track from '../api/track.js';
import usage from '../api/usage.js';
import verify from '../api/verify.js';
import sheetSync from '../api/internal/sheet-sync.js';

const ROUTES = {
  '/api/clerk-config': clerkConfig, '/api/dashboard': dashboard, '/api/flyer': flyer,
  '/api/lead-create': leadCreate, '/api/lookup': lookup, '/api/qr': qr,
  '/api/referral-redirect': referralRedirect, '/api/track': track, '/api/usage': usage,
  '/api/verify': verify, '/api/internal/sheet-sync': sheetSync,
};
const MAX_BODY = 1024 * 1024;

async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const text = await request.text();
  if (text.length > MAX_BODY) throw Object.assign(new Error('Body too large'), { status: 413 });
  if (!text) return undefined;
  const type = (request.headers.get('content-type') || '').toLowerCase();
  // Same parsing rules as Vercel's Node runtime: JSON and form bodies become objects, other text stays a string.
  if (type.includes('application/json')) { try { return JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); } }
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  return text;
}

async function runHandler(handler, request, url, extraQuery = {}) {
  const headers = {};
  request.headers.forEach((v, k) => { headers[k] = v; });
  headers.host = url.host;
  if (!headers['x-forwarded-for'] && headers['cf-connecting-ip']) headers['x-forwarded-for'] = headers['cf-connecting-ip'];
  let body;
  try { body = await readBody(request); }
  catch (e) { return new Response(JSON.stringify({ error: e.message }), { status: e.status || 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } }); }
  const req = { method: request.method, url: url.pathname + url.search, headers, body, query: { ...Object.fromEntries(url.searchParams), ...extraQuery } };
  const out = new Headers();
  let status = 200, payload = null, done;
  const finished = new Promise(r => { done = r; });
  const res = {
    get statusCode() { return status; }, set statusCode(v) { status = v; },
    setHeader(k, v) { out.set(k, Array.isArray(v) ? v.join(', ') : String(v)); return res; },
    getHeader(k) { return out.get(k); },
    status(v) { status = v; return res; },
    end(data) { if (data != null) payload = data; done(); return res; },
  };
  await Promise.race([Promise.resolve(handler(req, res)).then(() => done()), finished]);
  if (status === 204 || status === 304 || request.method === 'HEAD') payload = null;
  return new Response(payload, { status, headers: out });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/r/')) {
        const short = decodeURIComponent(url.pathname.slice(3));
        return await runHandler(referralRedirect, request, url, { short });
      }
      const handler = ROUTES[url.pathname.replace(/\/$/, '')];
      if (handler) return await runHandler(handler, request, url);
      if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
      return env.ASSETS.fetch(request);
    } catch (e) {
      console.error('Unhandled request error', url.pathname, e?.message);
      return new Response(JSON.stringify({ error: 'Server error' }), { status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
  },
};
