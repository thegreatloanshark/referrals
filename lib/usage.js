// First-party usage events for the B2B partner portal (Vertical Heads / Team / Super Admins).
// Stored server-side against the partner's DSA code for campaign usage reports. Deliberately minimal:
// no IP address, no full user agent, no keystrokes or page content, nothing about prospects.
import {db} from './supabase-server.js';

export const CLIENT_EVENTS = new Set(['tab_view','flyer_download','qr_download','link_copy','csv_export']);
const ALL_EVENTS = new Set([...CLIENT_EVENTS,'portal_open','link_click','form_open']);
const TABS = new Set(['overview','referrals','creative','settings','usage']);
// Each downloaded flyer gets an id; its QR/link carries ?f=<id> so clicks, form opens and leads match it.
export const FLYER_ID = /^f[a-z0-9]{10}$/;
export const flyerIdOf = v => (typeof v === 'string' && FLYER_ID.test(v)) ? v : null;
/** The flyer id only if that flyer was made by this partner (otherwise null). */
export async function ownFlyer(id, dsaCode) {
  const f = flyerIdOf(id); if (!f) return null;
  try { const r = await db('referral_flyers', {filter:`id=eq.${f}&select=dsa_code&limit=1`}); return r?.[0]?.dsa_code === dsaCode ? f : null; }
  catch { return null; }
}

export const deviceOf = req => /Mobi|Android|iPhone|iPad/i.test(String(req?.headers?.['user-agent']||'')) ? 'mobile' : 'desktop';

/** Record one event. Never throws: reporting must not break the portal. */
export async function logUsage(dsaCode, event, req, detail) {
  try {
    if (!/^DSA\d{5,20}$/.test(String(dsaCode||'')) || !ALL_EVENTS.has(event)) return;
    const safeDetail = event === 'tab_view' ? (TABS.has(detail) ? detail : null)
      : ['flyer_download','link_click','form_open'].includes(event) ? flyerIdOf(detail) : null;
    await db('referral_usage_events', {method:'POST', body:{dsa_code:dsaCode, event, detail:safeDetail, device:deviceOf(req)}, prefer:'return=minimal'});
  } catch (e) { console.error('Usage log skipped', e?.message); }
}

/** Who may open usage reports: comma-separated DSA codes in USAGE_REPORT_VIEWERS (default: Shivankur). */
export function canViewUsage(viewer) {
  const allowed = new Set(String(process.env.USAGE_REPORT_VIEWERS || 'DSA00100001').split(',').map(x => x.trim()).filter(Boolean));
  return !!viewer && viewer.role === 'super_admin' && allowed.has(viewer.dsaCode);
}
