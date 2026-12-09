// Partner usage report: only for viewers listed in USAGE_REPORT_VIEWERS (default Shivankur, DSA00100001).
// Two kinds of data, kept clearly apart:
//  - full history: last sign-in (from Clerk, since each partner joined) and leads (referral_leads);
//  - tracked activity (portal opens, downloads, link clicks, form opens): only exists since usage
//    tracking began, so the response says when that was and conversion uses the same window.
import {json} from '../lib/security.js';
import {actor} from '../lib/actor.js';
import {db,usageReport,usageDaily} from '../lib/supabase-server.js';
import {canViewUsage} from '../lib/usage.js';
import {clerkBackend} from '../lib/clerk-auth.js';
const DAY=86400000;
const iso=v=>{if(v===null||v===undefined||v==='')return null;const d=new Date(typeof v==='number'?v:String(v));return Number.isFinite(d.getTime())?d.toISOString():null;};
const later=(a,b)=>!a?b:!b?a:(a>b?a:b);

async function clerkSignIns(ids){
 const out=new Map();if(!ids.length)return out;
 try{const client=clerkBackend();
  for(let i=0;i<ids.length;i+=100){const page=await client.users.getUserList({userId:ids.slice(i,i+100),limit:100});
   for(const u of page?.data||[])out.set(u.id,{lastSignIn:iso(u.lastSignInAt),lastActive:iso(u.lastActiveAt)});}
 }catch(e){console.error('Usage report: Clerk sign-ins unavailable',e?.message);}
 return out;
}

export default async function handler(req,res){
 if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
 try{
  const viewer=await actor(req);
  if(!viewer||!canViewUsage(viewer))return json(res,403,{error:'Usage reports are restricted.'});
  const days=Math.min(365,Math.max(1,parseInt(req.query?.days,10)||30));
  const until=new Date(),since=new Date(until.getTime()-days*DAY);
  const sinceIso0=since.toISOString();
  const [events,directory,leads,first,flyersInPeriod,flyerEvents]=await Promise.all([
   usageReport(since.toISOString(),until.toISOString()),
   db('referral_vh_access',{filter:'select=dsa_code,vh_name,access_role,live_status,clerk_user_id&order=vh_name.asc&limit=1000'}),
   db('referral_leads',{filter:'select=dsa_code,created_at,flyer_id&order=created_at.desc&limit=20000'}),
   db('referral_usage_events',{filter:'select=at&order=at.asc&limit=1'}),
   db('referral_flyers',{filter:`select=id,dsa_code,created_at,style,headline,callout,cta,designation&created_at=gte.${encodeURIComponent(sinceIso0)}&order=created_at.desc&limit=5000`}),
   db('referral_usage_events',{filter:`select=event,detail&detail=not.is.null&event=in.(link_click,form_open)&at=gte.${encodeURIComponent(sinceIso0)}&limit=100000`})
  ]);
  const trackingSince=first?.[0]?.at?iso(first[0].at):null;
  const rows=new Map();
  const row=code=>{if(!rows.has(code))rows.set(code,{dsaCode:code,name:'',role:null,status:null,signedUp:false,lastSignIn:null,lastActive:null,lastLead:null,leads:0,leadsTracked:0,flyer_clicks:0,flyer_leads:0,portal_open:0,tab_view:0,flyer_download:0,qr_download:0,link_copy:0,csv_export:0,link_click:0,form_open:0});return rows.get(code);};
  const signIns=await clerkSignIns((directory||[]).map(d=>d.clerk_user_id).filter(Boolean));
  for(const d of directory||[]){
   if(!d.access_role&&d.live_status==='Inactive')continue;
   const r=row(d.dsa_code);r.name=d.vh_name;r.role=d.access_role;r.status=d.live_status;
   const c=d.clerk_user_id?signIns.get(d.clerk_user_id):null;
   r.signedUp=!!d.clerk_user_id;r.lastSignIn=c?.lastSignIn||null;r.lastActive=later(c?.lastActive||null,c?.lastSignIn||null);
  }
  for(const e of events||[]){const r=row(e.dsa_code);if(e.event==='last_seen'){r.lastActive=later(r.lastActive,iso(e.last_at));continue;}if(e.event in r)r[e.event]=Number(e.n)||0;}
  const sinceIso=since.toISOString();
  for(const l of leads||[]){if(!l.dsa_code)continue;const r=row(l.dsa_code),at=iso(l.created_at);
   r.lastLead=later(r.lastLead,at);
   if(at&&at>=sinceIso)r.leads++;
   if(at&&trackingSince&&at>=trackingSince&&at>=sinceIso)r.leadsTracked++;}
  // Flyer performance: each downloaded flyer and the QR clicks / form opens / leads that came through it.
  const flyers=new Map((flyersInPeriod||[]).map(f=>[f.id,{...f,clicks:0,opens:0,leads:0}]));
  const missing=new Set();
  for(const e of flyerEvents||[])if(!flyers.has(e.detail))missing.add(e.detail);
  for(const l of leads||[])if(l.flyer_id&&!flyers.has(l.flyer_id)&&iso(l.created_at)>=sinceIso)missing.add(l.flyer_id);
  if(missing.size){const ids=[...missing].filter(x=>/^f[a-z0-9]{10}$/.test(x)).slice(0,300);
   if(ids.length)for(const f of await db('referral_flyers',{filter:`select=id,dsa_code,created_at,style,headline,callout,cta,designation&id=in.(${ids.join(',')})`})||[])flyers.set(f.id,{...f,clicks:0,opens:0,leads:0});}
  for(const e of flyerEvents||[]){const f=flyers.get(e.detail);if(!f)continue;if(e.event==='link_click')f.clicks++;else f.opens++;}
  for(const l of leads||[]){const f=l.flyer_id&&flyers.get(l.flyer_id);if(f&&iso(l.created_at)>=sinceIso)f.leads++;}
  for(const f of flyers.values()){const r=rows.get(f.dsa_code);if(r){r.flyer_clicks+=f.clicks;r.flyer_leads+=f.leads;}}
  const flyerList=[...flyers.values()].map(f=>({id:f.id,dsaCode:f.dsa_code,name:rows.get(f.dsa_code)?.name||'',createdAt:iso(f.created_at),style:f.style,headline:f.headline,callout:f.callout,cta:f.cta,designation:f.designation,clicks:f.clicks,opens:f.opens,leads:f.leads}))
   .sort((a,b)=>b.leads-a.leads||b.clicks-a.clicks||String(b.createdAt).localeCompare(String(a.createdAt)));
  // Timeline: compact daily rows [IST day, DSA code, flyer id|null, metric, count]. Leads come from the
  // referral records (full history); the other metrics only exist since tracking began.
  const istDay=t=>new Date(new Date(t).getTime()+330*60000).toISOString().slice(0,10);
  const timeline=[];
  for(const d of await usageDaily(sinceIso,until.toISOString()).catch(e=>{console.error('Usage timeline',e?.message);return [];}))
   timeline.push([String(d.day).slice(0,10),d.dsa_code,d.flyer||null,d.event,Number(d.n)||0]);
  const leadDays=new Map();
  for(const l of leads||[]){const at=iso(l.created_at);if(!l.dsa_code||!at||at<sinceIso)continue;const k=[istDay(at),l.dsa_code,l.flyer_id||null].join('|');leadDays.set(k,(leadDays.get(k)||0)+1);}
  for(const [k,n] of leadDays){const [day,code,flyer]=k.split('|');timeline.push([day,code,flyer||null,'lead',n]);}
  return json(res,200,{days,since:sinceIso,until:until.toISOString(),trackingSince,rows:[...rows.values()],flyers:flyerList,timeline});
 }catch(e){console.error('Usage report failed',e?.message);return json(res,503,{error:'Usage report unavailable.'});}
}
