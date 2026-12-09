// First-party usage events for the B2B partner portal (Vertical Heads / Team / Super Admins).
// Stored server-side against the partner's DSA code for campaign usage reports. Deliberately minimal:
// no IP address, no full user agent, no keystrokes or page content, nothing about prospects.
import {db} from './supabase-server.js';

export const CLIENT_EVENTS = new Set(['tab_view','flyer_download','qr_download','link_copy','csv_export']);
const ALL_EVENTS = new Set([...CLIENT_EVENTS,'portal_open','link_click','form_open']);
const TABS = new Set(['overview','referrals','creative','settings','usage']);

export const deviceOf = req => /Mobi|Android|iPhone|iPad/i.test(String(req?.headers?.['user-agent']||'')) ? 'mobile' : 'desktop';

/** Record one event. Never throws: reporting must not break the portal. */
export async function logUsage(dsaCode, event, req, detail) {
  try {
    if (!/^DSA\d{5,20}$/.test(String(dsaCode||'')) || !ALL_EVENTS.has(event)) return;
    const safeDetail = event === 'tab_view' ? (TABS.has(detail) ? detail : null) : null;
    await db('referral_usage_events', {method:'POST', body:{dsa_code:dsaCode, event, detail:safeDetail, device:deviceOf(req)}, prefer:'return=minimal'});
  } catch (e) { console.error('Usage log skipped', e?.message); }
}

/** Who may open usage reports: comma-separated DSA codes in USAGE_REPORT_VIEWERS (default: Shivankur). */
export function canViewUsage(viewer) {
  const allowed = new Set(String(process.env.USAGE_REPORT_VIEWERS || 'DSA00100001').split(',').map(x => x.trim()).filter(Boolean));
  return !!viewer && viewer.role === 'super_admin' && allowed.has(viewer.dsaCode);
}
