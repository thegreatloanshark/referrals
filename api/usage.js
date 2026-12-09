// Partner usage report: only for viewers listed in USAGE_REPORT_VIEWERS (default Shivankur, DSA00100001).
import {json} from '../lib/security.js';
import {actor} from '../lib/actor.js';
import {db,usageReport} from '../lib/supabase-server.js';
import {canViewUsage} from '../lib/usage.js';
const DAY=86400000;
export default async function handler(req,res){
 if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
 try{
  const viewer=await actor(req);
  if(!viewer||!canViewUsage(viewer))return json(res,403,{error:'Usage reports are restricted.'});
  const days=Math.min(365,Math.max(1,parseInt(req.query?.days,10)||30));
  const until=new Date(),since=new Date(until.getTime()-days*DAY);
  const [events,directory,leads]=await Promise.all([
   usageReport(since.toISOString(),until.toISOString()),
   db('referral_vh_access',{filter:'select=dsa_code,vh_name,access_role,live_status&order=vh_name.asc&limit=1000'}),
   db('referral_leads',{filter:`select=dsa_code&created_at=gte.${encodeURIComponent(since.toISOString())}&limit=10000`})
  ]);
  const rows=new Map();
  const row=code=>{if(!rows.has(code))rows.set(code,{dsaCode:code,name:'',role:null,status:null,lastActive:null,portal_open:0,tab_view:0,flyer_download:0,qr_download:0,link_copy:0,csv_export:0,link_click:0,form_open:0,leads:0});return rows.get(code);};
  for(const d of directory||[]){if(!d.access_role&&d.live_status==='Inactive')continue;const r=row(d.dsa_code);r.name=d.vh_name;r.role=d.access_role;r.status=d.live_status;}
  for(const e of events||[]){const r=row(e.dsa_code);if(e.event==='last_seen'){r.lastActive=e.last_at;continue;}if(e.event in r)r[e.event]=Number(e.n)||0;}
  for(const l of leads||[]){if(l.dsa_code)row(l.dsa_code).leads++;}
  return json(res,200,{days,since:since.toISOString(),until:until.toISOString(),rows:[...rows.values()]});
 }catch(e){console.error('Usage report failed',e?.message);return json(res,503,{error:'Usage report unavailable.'});}
}
