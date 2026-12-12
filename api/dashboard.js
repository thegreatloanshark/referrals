import {json} from '../lib/security.js';
import {actor} from '../lib/actor.js';
import {db} from '../lib/supabase-server.js';
import {qualityFor} from '../lib/lead-quality.js';
import {leadGeo} from '../lib/india-geo.js';
import {canViewUsage} from '../lib/usage.js';
export default async function handler(req,res){
 if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
 try{
  const viewer=await actor(req);
  if(!viewer)return json(res,403,{error:'Access restricted to approved Vertical Heads.'});
  // Ownership filtering happens in the server, never from a request parameter.
  const scope=viewer.role==='super_admin'?'':`&dsa_code=eq.${encodeURIComponent(viewer.dsaCode)}`;
  // Read every page in the authorized scope so totals are not silently capped at 1,000.
  let rows=[];const pageSize=1000;
  for(let offset=0;;){
   const page=await db('referral_leads',{filter:`select=id,created_at,dsa_code,referrer_dsa_code,form_answers,stage_flags,sheet_extra,duplicate_label,referral_payout_generated,first_file_amount,updated_at&order=created_at.desc,id.desc&limit=${pageSize}&offset=${offset}${scope}`});
   rows.push(...page);if(page.length<pageSize)break;offset+=page.length;
  }
  // Super Admin geography: a state-tagged Super Admin (column G) sees leads whose referred
  // partner's city OR referrer's city is in one of their states, plus their own link's leads.
  // Unmapped cities are visible only to Pan India Super Admins. Filtering is server-side.
  const superAdmin=viewer.role==='super_admin';
  const states=superAdmin&&Array.isArray(viewer.profile.states)?viewer.profile.states:[];
  const geo=new Map();
  if(superAdmin){
   for(const lead of rows)geo.set(lead.id,leadGeo(lead));
   if(states.length){const allowed=new Set(states);
    rows=rows.filter(l=>{const g=geo.get(l.id);return l.dsa_code===viewer.dsaCode||allowed.has(g.referred.state)||allowed.has(g.referrer.state);});}
  }
  // Exact amount is exposed only inside an already authorized, owner-scoped response.
  // Ordinary VH UI reveals it in Details; only Super Admin gets band/grade.
  const safeRows=rows.map(({first_file_amount,sheet_extra,...lead})=>({
     ...lead, first_file_amount,
     // Only the rejection reason leaves the server; other operator-only Sheet fields stay private.
     ...(lead.stage_flags?.rejected===true&&sheet_extra?.rejection_reason?{rejection_reason:String(sheet_extra.rejection_reason).slice(0,80)}:{}),
     ...(superAdmin?{geo:geo.get(lead.id)}:{}),
     ...(viewer.role==='super_admin'?{first_file_quality:lead.stage_flags?.business_started?qualityFor(first_file_amount):{band:null,grade:null}}:{})
  }));
  const counts={total:rows.length,lead_created:0,onboarding_in_progress:0,onboarded:0,business_started:0,already_in_system:0,rejected:0};
  for(const lead of rows){
   const flags=lead.stage_flags||{};
   const current=flags.rejected===true?'rejected':flags.already_in_system===true?'already_in_system':flags.business_started===true?'business_started':flags.onboarded===true?'onboarded':flags.onboarding_in_progress===true?'onboarding_in_progress':'lead_created';
   counts[current]++;
  }
  return json(res,200,{canViewUsage:canViewUsage(viewer),role:viewer.role,scope:superAdmin?{type:states.length?'states':'pan_india',states}:{type:'own'},profile:{name:viewer.profile.name,dsaCode:viewer.dsaCode},counts,leads:safeRows});
 }catch(e){console.error('Dashboard failed',e?.message);return json(res,503,{error:'Unable to load dashboard.'});}
}
