import {clerkFetch} from '/clerk-login.js';
import {renderLeadMap} from '/india-map.js';
import {HEADLINES} from '/creative-templates.js';
import {series,renderTimeline,timelinePng} from '/usage-timeline.js';
// Records a partner action for usage reports (B2B portal analytics). Fire-and-forget.
export function track(event,detail){clerkFetch('/api/track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event,detail})}).catch(()=>{});}
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={lead_created:'Lead Created',onboarding_in_progress:'Onboarding in Progress',onboarded:'Lead Onboarded',business_started:'Business Started',already_in_system:'Existing Partner',rejected:'Rejected'};
const NOT_PAYABLE=new Set(['already_in_system','rejected']);
const reasonOf=l=>stage(l)==='rejected'?(l.rejection_reason||''):'';
let scope={type:'own'},leads=[],role='vh',active='overview',token='',shortReferralPath='';
const leadName=l=>l.form_answers?.referredName||l.form_answers?.referred_name||'Unnamed partner';
const stage=l=>{const f=l.stage_flags||{};return f.rejected===true?'rejected':f.already_in_system===true?'already_in_system':f.business_started===true?'business_started':f.onboarded===true?'onboarded':f.onboarding_in_progress===true?'onboarding_in_progress':'lead_created';};
function showTab(next){
 active=next;
 if(window.matchMedia('(max-width:780px)').matches){$('vhDashboardShell')?.classList.add('vh-sidebar-closed');const b=$('vhSidebarBackdrop');if(b)b.hidden=true;$('vhToggleSidebar')?.setAttribute('aria-expanded','false');}
 document.querySelectorAll('[data-vh-tab]').forEach(el=>{el.classList.toggle('active',el.closest('.vh-nav')&&el.dataset.vhTab===next);});
 for(const tab of ['overview','referrals','creative','settings','usage'])$('vh-'+tab)?.classList.toggle('active',tab===next);
 if(next==='referrals')renderAll();
 if(next==='usage')loadUsage();
 track('tab_view',next);
}
const referralAnswer=(lead,...keys)=>{for(const key of keys){const value=lead.form_answers?.[key];if(value!==undefined&&value!==null&&value!=='')return value;}return '—';};
const referrerCode=lead=>lead.referrer_dsa_code||referralAnswer(lead,'referrerDsaCode','referrer_dsa_code');
const formatMoney=value=>value===null||value===undefined||value===''?'—':`₹${Number(value).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
function referrerCell(lead){
 const name=referralAnswer(lead,'referrerName','referrer_name');
 const code=referrerCode(lead);
 return `<div class="vh-referrer"><strong>${esc(name)}</strong><small>DSA Code: ${esc(code)}</small><details class="vh-referrer-more"><summary>Contact details</summary><div><span>Mobile: ${esc(referralAnswer(lead,'referrerMobile','referrer_mobile'))}</span><span>Email: ${esc(referralAnswer(lead,'referrerEmail','referrer_email'))}</span><span>City: ${esc(referralAnswer(lead,'referrerCity','referrer_city'))}</span></div></details></div>`;
}
// Column filters for the All Referrals table (every column except Referred Partner).
const colFilters={id:'',created:'all',referrer:'',vh:'all',dup:'all',payout:'all',band:'all'};
const DAY=86400000;
function createdMatch(iso,v){if(v==='all')return true;const d=new Date(iso),now=new Date(),t0=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime(),t=d.getTime();
 if(v==='today')return t>=t0;if(v==='yesterday')return t>=t0-DAY&&t<t0;if(v==='7d')return t>=t0-6*DAY;if(v==='30d')return t>=t0-29*DAY;
 if(v==='month')return d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth();
 if(v==='lastmonth'){const lm=new Date(now.getFullYear(),now.getMonth()-1,1);return d.getFullYear()===lm.getFullYear()&&d.getMonth()===lm.getMonth();}return true;}
const payoutOf=l=>l.referral_payout_generated||'Pending';
const bandOf=l=>l.first_file_quality?.band||'No band';
function colMatch(l){const f=colFilters;
 if(f.id&&!l.id.toLowerCase().includes(f.id.toLowerCase()))return false;
 if(!createdMatch(l.created_at,f.created))return false;
 if(f.referrer){const q=f.referrer.toLowerCase();if(!(String(referralAnswer(l,'referrerName','referrer_name')).toLowerCase().includes(q)||String(referrerCode(l)).toLowerCase().includes(q)))return false;}
 if(f.vh!=='all'&&l.dsa_code!==f.vh)return false;
 if(f.dup!=='all'&&(l.duplicate_label||'New')!==f.dup)return false;
 if(f.payout!=='all'&&payoutOf(l)!==f.payout)return false;
 if(f.band!=='all'&&bandOf(l)!==f.band)return false;
 return true;}
const opt=(v,t,cur)=>`<option value="${esc(v)}"${v===cur?' selected':''}>${esc(t)}</option>`;
const distinct=(fn)=>[...new Set(leads.map(fn))].filter(Boolean).sort();
function filterRow(admin){const f=colFilters,stageVal=$('vhStageFilter')?.value||'all';
 const sel=(key,label,values)=>`<select data-col="${key}" aria-label="Filter ${label}">${opt('all','All',f[key])}${values.map(v=>opt(v,v,f[key])).join('')}</select>`;
 const cells=[];
 if(admin){cells.push(`<th><input data-col="id" type="search" placeholder="Lead ID" aria-label="Filter Lead ID" value="${esc(f.id)}"></th>`);
  cells.push(`<th><select data-col="created" aria-label="Filter Created">${[['all','All dates'],['today','Today'],['yesterday','Yesterday'],['7d','Last 7 days'],['30d','Last 30 days'],['month','This month'],['lastmonth','Last month']].map(([v,t])=>opt(v,t,f.created)).join('')}</select></th>`);}
 cells.push('<th></th>');
 cells.push(`<th><input data-col="referrer" type="search" placeholder="Name or DSA code" aria-label="Filter Referrer" value="${esc(f.referrer)}"></th>`);
 if(admin)cells.push(`<th>${sel('vh','VH Code',distinct(l=>l.dsa_code))}</th>`);
 cells.push(`<th><select data-col="stage" aria-label="Filter Lead Status">${opt('all','All',stageVal)}${Object.entries(labels).map(([k,t])=>opt(k,t,stageVal)).join('')}</select></th>`);
 cells.push(`<th>${sel('dup','Duplicate Status',[...new Set(['New','Maybe Duplicate','Duplicate',...distinct(l=>l.duplicate_label||'New')])])}</th>`);
 cells.push(`<th>${sel('payout','Referral Payout Status',[...new Set(['Pending','Yes','No',...distinct(payoutOf)])])}</th>`);
 if(admin){const bands=distinct(bandOf).filter(b=>b!=='No band');cells.push(`<th>${sel('band','First File Band',[...bands,'No band'])}</th>`);}
 cells.push('<th><button type="button" class="vh-col-clear" data-col-clear>Clear</button></th>');
 return `<tr class="vh-col-filters">${cells.join('')}</tr>`;}
function tableHead(admin,filters){return `<thead><tr>${admin?'<th>Lead ID</th><th>Created</th>':''}<th>Referred Partner</th><th>Referrer</th>${admin?'<th>VH Code</th>':''}<th>Lead Status</th><th>Duplicate Status</th><th>Referral Payout Status</th>${admin?'<th>First File Band / Grade</th>':''}<th></th></tr>${filters?filterRow(admin):''}</thead>`;}
function tableBody(rows,admin,emptyText){
 const body=rows.map(l=>{
  const st=stage(l);const css={lead_created:'created',onboarding_in_progress:'progress',onboarded:'onboarded',business_started:'business',already_in_system:'already',rejected:'rejected'}[st];const why=reasonOf(l);
  const adminPrefix=admin?`<td><strong>${esc(l.id.slice(0,8))}</strong></td><td>${esc(new Date(l.created_at).toLocaleDateString('en-IN'))}</td>`:'';
  const quality=admin?`<td><strong class="vh-quality">${esc(l.first_file_quality?.band||'—')}</strong><small>${esc(l.first_file_quality?.grade?'Grade '+l.first_file_quality.grade:'')}</small></td>`:'';
  return `<tr>${adminPrefix}<td><strong>${esc(leadName(l))}</strong><small>${esc(referralAnswer(l,'referredEmail','referred_email'))}</small></td><td>${referrerCell(l)}</td>${admin?`<td>${esc(l.dsa_code)}</td>`:''}<td><span class="vh-badge ${css}">${esc(labels[st])}</span>${why?`<small class="vh-reason">${esc(why)}</small>`:''}</td><td><span class="vh-duplicate ${l.duplicate_label==='Duplicate'?'duplicate':l.duplicate_label==='Maybe Duplicate'?'maybe':''}">${esc(l.duplicate_label||'New')}</span></td><td>${esc(l.referral_payout_generated||'Pending')}</td>${quality}<td><button type="button" class="vh-detail-btn" data-lead-id="${esc(l.id)}">Details</button></td></tr>`;
 }).join('');
 return body||`<tr><td colspan="${admin?10:6}" class="vh-empty">${emptyText}</td></tr>`;}
function table(rows,{filters=false}={}){const admin=role==='super_admin';
 const empty=filters&&leads.length?'No referrals match these filters.':'No leads yet. Share your referral link to get started.';
 return `<div class="vh-table-scroll"><table class="vh-table">${tableHead(admin,filters)}<tbody>${tableBody(rows,admin,empty)}</tbody></table></div>`;}
// Pan India Super Admins: State, then optional City, matching the referred partner's OR the referrer's location.
const UNMAPPED='__unmapped';
const sides=l=>[l.geo?.referred,l.geo?.referrer].filter(Boolean);
function geoMatch(l){const st=$('vhStateFilter')?.hidden?'all':($('vhStateFilter')?.value||'all');if(st==='all')return true;
 if(st===UNMAPPED)return sides(l).some(g=>!g.state);
 const city=$('vhCityFilter')?.value||'all';return sides(l).some(g=>g.state===st&&(city==='all'||g.city===city));}
function setupGeoFilters(){const sf=$('vhStateFilter'),cf=$('vhCityFilter');if(!sf||!cf)return;
 const on=role==='super_admin'&&scope.type==='pan_india';sf.hidden=!on;cf.hidden=!on;if(!on)return;
 const keep=sf.value,states=[...new Set(leads.flatMap(l=>sides(l).map(g=>g.state).filter(Boolean)))].sort();
 const unmapped=leads.some(l=>sides(l).some(g=>!g.state));
 sf.innerHTML='';sf.add(new Option('All states','all'));for(const s of states)sf.add(new Option(s,s));if(unmapped)sf.add(new Option('Unmapped city',UNMAPPED));
 sf.value=[...sf.options].some(o=>o.value===keep)?keep:'all';fillCities();}
function fillCities(){const sf=$('vhStateFilter'),cf=$('vhCityFilter');const st=sf.value,keep=cf.value;cf.innerHTML='';
 cf.add(new Option(st==='all'||st===UNMAPPED?'All cities':`All cities in ${st}`,'all'));
 if(st!=='all'&&st!==UNMAPPED)for(const c of [...new Set(leads.flatMap(l=>sides(l).filter(g=>g.state===st).map(g=>g.city)))].sort())cf.add(new Option(c,c));
 cf.disabled=cf.options.length<2;cf.value=[...cf.options].some(o=>o.value===keep)?keep:'all';}
function filteredLeads(){return baseLeads().filter(geoMatch);}
// Stage + search only (the map shows these, then highlights the chosen place).
function baseLeads(){let q=$('vhSearch')?.value.trim().toLowerCase()||'';let f=$('vhStageFilter')?.value||'all';return leads.filter(l=>colMatch(l)&&(f==='all'||stage(l)===f)&&(l.id.toLowerCase().includes(q)||leadName(l).toLowerCase().includes(q)||String(l.dsa_code).toLowerCase().includes(q)||String(l.referrer_dsa_code||l.form_answers?.referrerDsaCode||'').toLowerCase().includes(q)));}
let headSig='';
function renderAll(){const host=$('vhAllLeads'),admin=role==='super_admin',rows=filteredLeads();
 const sig=role; // the header (and its option lists) is rebuilt when new data loads: render() resets headSig
 const tb=host.querySelector('tbody');
 if(tb&&host.querySelector('.vh-col-filters')&&sig===headSig){tb.innerHTML=tableBody(rows,admin,leads.length?'No referrals match these filters.':'No leads yet. Share your referral link to get started.');const st=host.querySelector('[data-col=stage]');if(st)st.value=$('vhStageFilter')?.value||'all';}
 else{host.innerHTML=table(rows,{filters:true});headSig=sig;}
 updateMap();}
function onColFilter(e){const el=e.target.closest('[data-col]');if(!el)return;const k=el.dataset.col;
 if(k==='stage'){$('vhStageFilter').value=el.value;}else colFilters[k]=el.value;renderAll();}
function pickState(s){const sf=$('vhStateFilter');const v=s||'all';if(![...sf.options].some(o=>o.value===v))sf.add(new Option(v,v));sf.value=v;$('vhCityFilter').value='all';fillCities();renderAll();}
function pickCity(c){const cf=$('vhCityFilter');const v=c||'all';if(![...cf.options].some(o=>o.value===v))cf.add(new Option(v,v));cf.value=v;renderAll();}
function updateMap(){const host=$('vhGeoMap');if(!host)return;const on=role==='super_admin'&&scope.type==='pan_india';host.hidden=!on;if(!on)return;
 const st=$('vhStateFilter').value,ct=$('vhCityFilter').value;
 renderLeadMap(host,{leads:baseLeads(),state:st==='all'||st===UNMAPPED?null:st,city:ct==='all'?null:ct,onState:pickState,onCity:pickCity}).catch(e=>{console.error(e);host.hidden=true;});}
function render(data){
 headSig='';role=data.role||'vh';const un=$('vhUsageNav');if(un)un.hidden=!data.canViewUsage;scope=data.scope||{type:role==='super_admin'?'pan_india':'own'};leads=Array.isArray(data.leads)?data.leads:[];setupGeoFilters();
 // Derive a mutually exclusive split from authorized rows, also compatible with an older API response.
 const split=Object.fromEntries(Object.keys(labels).map(k=>[k,0]));
 for(const lead of leads)split[stage(lead)]++;
 $('vhTotalLeads').textContent=leads.length.toLocaleString('en-IN');
 $('vhStats').innerHTML=Object.keys(labels).map(k=>`<div class="vh-stat"><span>${labels[k]}</span><strong>${split[k].toLocaleString('en-IN')}</strong><small>${NOT_PAYABLE.has(k)?'Not qualified for payout':'Current stage'}</small></div>`).join('');
 $('vhRecent').innerHTML=table(leads.slice(0,5));
 $('vhReferralsHeading').textContent=role==='super_admin'?'All Referrals':'My Referrals';
 $('vhProfileRole').textContent=role==='super_admin'?(scope.type==='states'&&scope.states?.length?`Super Admin · ${scope.states.join(', ')}`:'Super Admin · All India'):role==='team'?'Team · Own DSA only':'Vertical Head · Own DSA only';
 renderAll();
}
function showLead(id){
 const l=leads.find(x=>x.id===id);if(!l)return;
 const admin=role==='super_admin';
 const referred=[['Referred Name',referralAnswer(l,'referredName','referred_name')],['Referred Mobile',referralAnswer(l,'referredMobile','referred_mobile')],['Referred Email',referralAnswer(l,'referredEmail','referred_email')],['Referred City',referralAnswer(l,'referredCity','referred_city')]];
 const pairs=admin?[
   ['Lead ID',l.id],['Created',new Date(l.created_at).toLocaleString('en-IN')],['VH Code',l.dsa_code],
   ['Referrer Name',referralAnswer(l,'referrerName','referrer_name')],['Referrer DSA Code',referrerCode(l)],
   ['Referrer Mobile',referralAnswer(l,'referrerMobile','referrer_mobile')],['Referrer Email',referralAnswer(l,'referrerEmail','referrer_email')],['Referrer City',referralAnswer(l,'referrerCity','referrer_city')],
   ...referred,['Lead Status',labels[stage(l)]],...(reasonOf(l)?[['Rejection Reason',reasonOf(l)]]:[]),['Duplicate Status',l.duplicate_label||'New'],
   ['Referral Payout Generated',l.referral_payout_generated||'Pending'],['Exact First File Amount',formatMoney(l.first_file_amount)],
   ['First File Business Band',l.first_file_quality?.band||'—'],['First File Grade',l.first_file_quality?.grade||'—'],
   ...Object.entries(l.form_answers||{}).filter(([k])=>!['referrerName','referrer_name','referrerDsaCode','referrer_dsa_code','referrerMobile','referrer_mobile','referrerEmail','referrer_email','referrerCity','referrer_city','referredName','referred_name','referredMobile','referred_mobile','referredEmail','referred_email','referredCity','referred_city'].includes(k)).map(([k,v])=>[k.replace(/([A-Z])/g,' $1'),typeof v==='object'?JSON.stringify(v):String(v)])
 ]:[['Lead ID',l.id],...referred,['Lead Status',labels[stage(l)]],...(reasonOf(l)?[['Rejection Reason',reasonOf(l)]]:[]),['Exact First File Amount',formatMoney(l.first_file_amount)]];
 $('vhLeadDetails').innerHTML=pairs.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');$('vhLeadBackdrop').hidden=false;
}
function install(){if(window.__vhDashboardInstalled)return;window.__vhDashboardInstalled=true;
 document.addEventListener('click',e=>{const tab=e.target.closest('[data-vh-tab]');if(tab){showTab(tab.dataset.vhTab);return;}const lead=e.target.closest('[data-lead-id]');if(lead)showLead(lead.dataset.leadId);});
 $('vhAllLeads').addEventListener('input',e=>{if(e.target.matches('input[data-col]'))onColFilter(e);});$('vhAllLeads').addEventListener('change',e=>{if(e.target.matches('select[data-col]'))onColFilter(e);});
 $('vhAllLeads').addEventListener('click',e=>{if(e.target.closest('[data-col-clear]')){Object.assign(colFilters,{id:'',created:'all',referrer:'',vh:'all',dup:'all',payout:'all',band:'all'});$('vhStageFilter').value='all';headSig='';renderAll();}});
 $('vhSearch').addEventListener('input',renderAll);$('vhStageFilter').addEventListener('change',renderAll);$('vhStateFilter').addEventListener('change',()=>{$('vhCityFilter').value='all';fillCities();renderAll();});$('vhCityFilter').addEventListener('change',renderAll);
 $('vhCloseDrawer').addEventListener('click',()=>$('vhLeadBackdrop').hidden=true);$('vhLeadBackdrop').addEventListener('click',e=>{if(e.target===$('vhLeadBackdrop'))$('vhLeadBackdrop').hidden=true;});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')$('vhLeadBackdrop').hidden=true;});
 const heroCopy=$('vhHeroCopyLink');if(heroCopy)heroCopy.addEventListener('click',()=> $('vhCopyLink').click());
 const shell=$('vhDashboardShell'),toggle=$('vhToggleSidebar'),backdrop=$('vhSidebarBackdrop');
 const mobile=()=>window.matchMedia('(max-width:780px)').matches;
 const setSidebar=(closed,save)=>{shell.classList.toggle('vh-sidebar-closed',closed);toggle.setAttribute('aria-expanded',String(!closed));backdrop.hidden=closed||!mobile();if(save&&!mobile()){try{localStorage.setItem('nbl_vh_sidebar_closed',closed?'1':'0')}catch{}}};
 const remember=()=>{let closed=false;try{closed=localStorage.getItem('nbl_vh_sidebar_closed')==='1'}catch{}setSidebar(mobile()?true:closed,false)};
 remember();window.addEventListener('resize',remember);
 toggle.addEventListener('click',()=>setSidebar(!shell.classList.contains('vh-sidebar-closed'),true));
 $('vhCloseSidebar').addEventListener('click',()=>setSidebar(true,false));
 backdrop.addEventListener('click',()=>setSidebar(true,false));
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&mobile())setSidebar(true,false)});
 $('vhCopyLink').addEventListener('click',async()=>{track('link_copy');if(!token)return;await navigator.clipboard.writeText(shortReferralPath?`${location.origin}${shortReferralPath}`:`${location.origin}/form?ref=${encodeURIComponent(token)}`);$('vhCopyLink').textContent='Copied!';});
 $('vhExport').addEventListener('click',()=>{track('csv_export');
  const admin=role==='super_admin';
  const fields=['Lead ID','Created At','VH Code','Referrer DSA Code','Referred Name','Referred Email','Lead Status','Rejection Reason','Duplicate Status','Referral Payout Generated','Exact First File Amount',...(admin?['First File Band','First File Grade','Referred City','Referred State','Referrer City','Referrer State']:[])];
  const data=filteredLeads().map(l=>[l.id,l.created_at,l.dsa_code,referrerCode(l),leadName(l),referralAnswer(l,'referredEmail','referred_email'),labels[stage(l)],reasonOf(l),l.duplicate_label||'New',l.referral_payout_generated||'Pending',l.first_file_amount??'',...(admin?[l.first_file_quality?.band||'',l.first_file_quality?.grade||'',l.geo?.referred?.city||'',l.geo?.referred?.state||'Unmapped',l.geo?.referrer?.city||'',l.geo?.referrer?.state||'Unmapped']:[])]);
  const csv=[fields,...data].map(row=>row.map(x=>'"'+String(x??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='NoBroker-Loans-Referrals.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
 });
 $('vhSignOut').addEventListener('click',()=>window.Clerk?.signOut().then(()=>location.assign('/vh-only')));
}
export async function loadReferralDashboard(profile,referralToken,shortPath){
 install();token=referralToken||'';shortReferralPath=shortPath||'';
 $('vhDashboardShell').hidden=false;document.body.classList.add('vh-active');
 $('vhGreeting').textContent=`Welcome back, ${profile.name||'Vertical Head'}`;
 $('vhCode').textContent=profile.dsaCode||'—';
 $('vhProfileName').textContent=profile.name||'—';$('vhProfileDesignation').textContent=profile.designation||'Vertical Head';$('vhProfileCode').textContent=profile.dsaCode||'—';
 $('vhReferralLink').textContent=token?shortReferralPath?`${location.origin}${shortReferralPath}`:`${location.origin}/form?ref=${encodeURIComponent(token)}`:'Link not available';
 $('vhDashboardNotice').hidden=true;
 showTab('overview');
 try{const r=await clerkFetch('/api/dashboard');const data=await r.json();if(!r.ok)throw Error(data.error||'Unable to load referrals');render(data);}
 catch(e){$('vhDashboardNotice').textContent='Could not load referral data. '+(e.message||'Please refresh and try again.');$('vhDashboardNotice').hidden=false;}
}

// The artwork remains rendered by app.js; this avoids generating any new
// brand assets or QR data from untrusted frontend fields.
export function mirrorFlyerPreview(){const source=document.getElementById('flyer'),target=document.getElementById('vhHeroPreview');if(!source||!target)return;const c=target.getContext('2d');c.clearRect(0,0,target.width,target.height);c.drawImage(source,0,0,target.width,target.height);}

// ---- Partner usage report (only rendered for viewers the server allows) ----
let usage=null,uScope={type:'all'};
const ago=iso=>{if(!iso)return 'Never';const m=(Date.now()-new Date(iso).getTime())/60000;if(m<60)return `${Math.max(1,Math.round(m))} min ago`;const h=m/60;if(h<24)return `${Math.round(h)} h ago`;const d=h/24;return d<30?`${Math.round(d)} day${Math.round(d)===1?'':'s'} ago`:new Date(iso).toLocaleDateString('en-IN');};
const roleLabel=r=>r==='super_admin'?'Super Admin':r==='team'?'Team':r==='vh'?'VH':'—';
const fmtWhen=iso=>new Date(iso).toLocaleString('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});
const tracked=r=>r.portal_open+r.tab_view+r.flyer_download+r.qr_download+r.link_copy+r.csv_export;
const activeIn=r=>tracked(r)>0||(!!r.lastActive&&!!usage&&r.lastActive>=usage.since);
const signInLabel=r=>!r.signedUp?'Not signed up':r.lastSignIn?ago(r.lastSignIn):'Signed up, no sign-in yet';
const pconv=r=>r.form_open?Math.round(100*r.leadsTracked/r.form_open):null;
const fconv=f=>f.opens?Math.round(100*f.leads/f.opens):null;
const styleName=v=>{const o=[...($('style')?.options||[])].find(x=>x.value===v);return o?o.text:(v||'—');};
const headlineName=i=>{const h=HEADLINES?.[i];return typeof h==='string'?h:'—';};
// Column filters (both tables)
const NUM=[['any','Any'],['0','0'],['1','1+'],['5','5+'],['10','10+'],['25','25+']];
const numOk=(v,n)=>v==='any'||(v==='0'?n===0:n>=Number(v));
const WHEN=[['any','Any time'],['1','Last 24 h'],['7','Last 7 days'],['30','Last 30 days'],['old','Over 30 days ago'],['none','None']];
const whenOk=(v,iso)=>{if(v==='any')return true;if(v==='none')return !iso;if(!iso)return false;const age=(Date.now()-new Date(iso).getTime())/86400000;return v==='old'?age>30:age<=Number(v);};
const CONV=[['any','Any'],['none','—'],['lt25','Under 25%'],['25','25–50%'],['50','Over 50%']];
const convOk=(v,c)=>v==='any'||(v==='none'?c===null:c!==null&&(v==='lt25'?c<25:v==='25'?c>=25&&c<=50:c>50));
const uf={partner:'',signin:'any',lastlead:'any',leads:'any',portal_open:'any',flyer_download:'any',qr_download:'any',link_copy:'any',link_click:'any',form_open:'any',conv:'any'};
const ff={downloaded:'any',partner:'',design:'all',clicks:'any',opens:'any',leads:'any',conv:'any'};
const PCOLS=[['partner','Partner','text'],['signin','Last signed in','when'],['lastlead','Last lead','when'],['leads','Leads','num'],['portal_open','Portal opens*','num'],['flyer_download','Flyer downloads*','num'],['qr_download','QR downloads*','num'],['link_copy','Links copied*','num'],['link_click','Link clicks*','num'],['form_open','Form opens*','num'],['conv','Form → Lead*','conv']];
const FCOLS=[['downloaded','Downloaded','date'],['partner','Partner','text'],['design','Design','design'],['clicks','QR scans','num'],['opens','Form opens','num'],['leads','Leads','num'],['conv','Form → Lead','conv']];
const sel=(key,tab,opts,cur)=>`<select data-uf="${tab}:${key}" aria-label="Filter ${key}">${opts.map(([v,t])=>`<option value="${esc(v)}"${v===cur?' selected':''}>${esc(t)}</option>`).join('')}</select>`;
function filterCell(tab,[key,label,kind],state){
 if(kind==='text')return `<th><input data-uf="${tab}:${key}" type="search" placeholder="Name or DSA code" aria-label="Filter ${esc(label)}" value="${esc(state[key])}"></th>`;
 if(kind==='when')return `<th>${sel(key,tab,key==='signin'?WHEN.map(([v,t])=>[v,v==='none'?'Not signed up':t]):WHEN.map(([v,t])=>[v,v==='none'?'No leads':t]),state[key])}</th>`;
 if(kind==='num')return `<th>${sel(key,tab,NUM,state[key])}</th>`;
 if(kind==='conv')return `<th>${sel(key,tab,CONV,state[key])}</th>`;
 if(kind==='date')return `<th>${sel(key,tab,[['any','Any time'],['1','Today'],['7','Last 7 days'],['30','Last 30 days']],state[key])}</th>`;
 if(kind==='design')return `<th>${sel(key,tab,[['all','All designs'],...[...new Set((usage?.flyers||[]).map(f=>f.style))].filter(Boolean).map(v=>[v,styleName(v)])],state[key])}</th>`;}
function usageRows(){if(!usage)return [];const a=$('vhUsageActivity')?.value||'all',q=uf.partner.trim().toLowerCase();
 return usage.rows.filter(r=>(a==='all'||(a==='active'&&activeIn(r))||(a==='inactive'&&r.signedUp&&!activeIn(r))||(a==='never'&&!r.signedUp))
  &&(!q||String(r.name).toLowerCase().includes(q)||r.dsaCode.toLowerCase().includes(q))
  &&(uf.signin==='none'?!r.signedUp:whenOk(uf.signin,r.lastSignIn))&&whenOk(uf.lastlead,r.lastLead)
  &&['leads','portal_open','flyer_download','qr_download','link_copy','link_click','form_open'].every(k=>numOk(uf[k],r[k]||0))&&convOk(uf.conv,pconv(r)))
  .sort((x,y)=>(y.lastActive||'').localeCompare(x.lastActive||'')||y.leads-x.leads||String(x.name).localeCompare(String(y.name)));}
function flyerRows(){if(!usage?.flyers)return [];const q=ff.partner.trim().toLowerCase();
 return usage.flyers.filter(f=>(!q||String(f.name).toLowerCase().includes(q)||f.dsaCode.toLowerCase().includes(q)||f.id.includes(q))&&(ff.downloaded==='any'||whenOk(ff.downloaded,f.createdAt))&&(ff.design==='all'||f.style===ff.design)
  &&numOk(ff.clicks,f.clicks)&&numOk(ff.opens,f.opens)&&numOk(ff.leads,f.leads)&&convOk(ff.conv,fconv(f)));}
const pRow=r=>`<tr data-scope-code="${esc(r.dsaCode)}" class="${uScope.type==='partner'&&uScope.code===r.dsaCode?'vh-row-sel':''}"><td><strong>${esc(r.name||'—')}</strong><small>${esc(r.dsaCode)} · ${esc(roleLabel(r.role))}${r.status&&r.status!=='Active'?' · '+esc(r.status):''}</small></td><td>${esc(signInLabel(r))}</td><td>${r.lastLead?esc(ago(r.lastLead)):'No leads yet'}</td><td><strong>${r.leads}</strong></td><td>${r.portal_open}</td><td>${r.flyer_download}</td><td>${r.qr_download}</td><td>${r.link_copy}</td><td>${r.link_click}</td><td>${r.form_open}</td><td>${pconv(r)===null?'—':pconv(r)+'%'}</td></tr>`;
const fRow=f=>`<tr data-scope-flyer="${esc(f.id)}" class="${uScope.type==='flyer'&&uScope.flyer===f.id?'vh-row-sel':''}"><td><strong>${esc(f.createdAt?new Date(f.createdAt).toLocaleDateString('en-IN'):'—')}</strong><small>${esc(f.id)}</small></td><td><strong>${esc(f.name||'—')}</strong><small>${esc(f.dsaCode)}</small></td><td><strong>${esc(styleName(f.style))}</strong><small>${esc(headlineName(f.headline))}</small></td><td>${f.clicks}</td><td>${f.opens}</td><td><strong>${f.leads}</strong></td><td>${fconv(f)===null?'—':fconv(f)+'%'}</td></tr>`;
function buildTables(){
 $('vhUsageTable').innerHTML=`<div class="vh-table-scroll"><table class="vh-table vh-usage-table vh-clickable"><thead><tr>${PCOLS.map(c=>`<th>${esc(c[1])}</th>`).join('')}</tr><tr class="vh-col-filters">${PCOLS.map(c=>filterCell('p',c,uf)).join('')}</tr></thead><tbody></tbody></table></div>`;
 $('vhFlyerTable').innerHTML=`<div class="vh-table-scroll"><table class="vh-table vh-usage-table vh-clickable"><thead><tr>${FCOLS.map(c=>`<th>${esc(c[1])}</th>`).join('')}</tr><tr class="vh-col-filters">${FCOLS.map(c=>filterCell('f',c,ff)).join('')}</tr></thead><tbody></tbody></table></div>`;}
function scopeSeries(){const s=uScope;if(s.type==='partner')return {code:s.code};if(s.type==='flyer')return {flyer:s.flyer};
 const filtered=usageRows();return filtered.length===usage.rows.length?{}:{codes:new Set(filtered.map(r=>r.dsaCode))};}
function scopeLabel(){const s=uScope;if(s.type==='partner')return `Partner: ${s.label}`;if(s.type==='flyer')return `Flyer ${s.flyer} · ${s.label}`;
 const n=usageRows().length;return n===usage.rows.length?'All partners':`${n} partner${n===1?'':'s'} matching the table filters`;}
function renderTimelineView(){if(!usage)return;const host=$('vhTimeline');if(!host)return;
 renderTimeline(host,series(usage.timeline,usage.days,scopeSeries()),{title:scopeLabel()});
 $('vhTimelineScope').textContent=`${scopeLabel()} · ${usage.days>90?'weekly':'daily'} · click a partner or flyer row to focus`;$('vhTimelineAll').hidden=uScope.type==='all';}
function renderUsage(){if(!usage)return;const rows=usageRows(),all=usage.rows,sum=k=>all.reduce((n,r)=>n+(r[k]||0),0);
 const since=usage.trackingSince?fmtWhen(usage.trackingSince):null;
 const tiles=[['Active partners',`${all.filter(activeIn).length} / ${all.filter(r=>r.role).length}`,'signed in or used the portal in this period'],['Leads submitted',sum('leads'),'in this period'],['Flyers downloaded',sum('flyer_download'),since?`since ${since}`:'tracking not started'],['Referral link opens',sum('link_click')+' · '+sum('form_open'),since?`clicks · form opens since ${since}`:'tracking not started']];
 $('vhUsageStats').innerHTML=tiles.map(([t,v,x])=>`<div class="vh-stat"><span>${esc(t)}</span><strong>${esc(String(v))}</strong><small>${esc(x)}</small></div>`).join('');
 const note=$('vhUsageSince');if(note)note.textContent=since?`Columns marked * are tracked since ${since}, when activity tracking began. Sign-ins and leads cover full history.`:'Activity tracking has not recorded anything yet. Sign-ins and leads cover full history.';
 if(!$('vhUsageTable').querySelector('.vh-col-filters'))buildTables();
 $('vhUsageTable').querySelector('tbody').innerHTML=rows.map(pRow).join('')||'<tr><td colspan="11" class="vh-empty">No partners match these filters.</td></tr>';
 const fr=flyerRows();$('vhFlyerTable').querySelector('tbody').innerHTML=fr.map(fRow).join('')||`<tr><td colspan="7" class="vh-empty">${usage.flyers?.length?'No flyers match these filters.':'No flyers downloaded in this period yet.'}</td></tr>`;
 renderTimelineView();}
async function loadUsage(){const days=$('vhUsageDays')?.value||'30';$('vhUsageTable').innerHTML='<p class="vh-muted">Loading…</p>';
 try{const r=await clerkFetch('/api/usage?days='+encodeURIComponent(days));const data=await r.json();if(!r.ok)throw Error(data.error||'Usage report unavailable.');usage=data;buildTables();renderUsage();}
 catch(e){$('vhUsageTable').innerHTML=`<p class="vh-muted">${esc(e.message)}</p>`;}}
function onUsageFilter(e){const el=e.target.closest('[data-uf]');if(!el)return;const [tab,key]=el.dataset.uf.split(':');(tab==='p'?uf:ff)[key]=el.value;renderUsage();}
const csvDownload=(name,head,data)=>{const csv=[head,...data].map(row=>row.map(x=>'"'+String(x??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);};
const pCsvRow=r=>[r.name,r.dsaCode,roleLabel(r.role),r.status||'',r.signedUp?(r.lastSignIn||''):'Not signed up',r.lastLead||'',r.leads,r.portal_open,r.flyer_download,r.qr_download,r.link_copy,r.link_click,r.form_open,pconv(r)??''];
const P_HEAD=['Partner','DSA Code','Role','Status','Last signed in','Last lead','Leads (period)','Portal opens*','Flyer downloads*','QR downloads*','Links copied*','Link clicks*','Form opens*','Form to lead %*'];
const fCsvRow=f=>[f.createdAt||'',f.id,f.name,f.dsaCode,styleName(f.style),headlineName(f.headline),f.clicks,f.opens,f.leads,fconv(f)??''];
const F_HEAD=['Downloaded','Flyer ID','Partner','DSA Code','Design','Headline','QR scans','Form opens','Leads','Form to lead %'];
// PDF (jsPDF + AutoTable, MIT, bundled in /vendor and loaded only when needed)
const loadScript=src=>new Promise((res,rej)=>{if(document.querySelector(`script[src="${src}"]`))return res();const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>rej(Error('Could not load the PDF generator.'));document.head.append(s);});
const pdfText=v=>String(v??'').replace(/→/g,'->').replace(/[–—]/g,'-').replace(/·/g,'|').replace(/₹/g,'Rs ').replace(/[^\x20-\x7E\xA0-\xFF]/g,'');
async function downloadPdf(){if(!usage)return;const btn=$('vhUsagePdf');const label=btn.textContent;btn.disabled=true;btn.textContent='Preparing PDF…';
 try{await loadScript('/vendor/jspdf-2.5.2.umd.min.js');await loadScript('/vendor/jspdf-autotable-3.8.4.min.js');
  const {jsPDF}=window.jspdf;const doc=new jsPDF({orientation:'landscape',unit:'pt',format:'a4',compress:true});const W=doc.internal.pageSize.getWidth(),M=36;
  const period=$('vhUsageDays').selectedOptions[0].text,now=new Date().toLocaleString('en-IN');
  doc.setFont('helvetica','bold');doc.setFontSize(18);doc.setTextColor(25);doc.text('NoBroker Loans - Partner Usage Report',M,46);
  doc.setFont('helvetica','normal');doc.setFontSize(10);doc.setTextColor(100);
  doc.text(pdfText(`Period: ${period}  |  Generated: ${now}  |  Timeline: ${scopeLabel()}`),M,64);
  if(usage.trackingSince)doc.text(pdfText(`Columns marked * are tracked since ${fmtWhen(usage.trackingSince)}. Sign-ins and leads cover full history.`),M,78);
  const all=usage.rows,sum=k=>all.reduce((n,r)=>n+(r[k]||0),0);
  const tiles=[['Active partners',`${all.filter(activeIn).length} / ${all.filter(r=>r.role).length}`],['Leads submitted',String(sum('leads'))],['Flyers downloaded*',String(sum('flyer_download'))],['Link clicks | form opens*',`${sum('link_click')} | ${sum('form_open')}`]];
  const tw=(W-2*M-30)/4;tiles.forEach(([t,v],i)=>{const x=M+i*(tw+10);doc.setDrawColor(230);doc.roundedRect(x,92,tw,52,6,6);doc.setFontSize(9);doc.setTextColor(110);doc.text(pdfText(t),x+10,108);doc.setFont('helvetica','bold');doc.setFontSize(18);doc.setTextColor(25);doc.text(pdfText(v),x+10,132);doc.setFont('helvetica','normal');});
  const img=await timelinePng(series(usage.timeline,usage.days,scopeSeries()),{title:scopeLabel()});
  const iw=W-2*M,ih=iw*img.h/img.w;doc.setFontSize(12);doc.setTextColor(25);doc.setFont('helvetica','bold');doc.text('Timeline',M,166);doc.setFont('helvetica','normal');
  doc.addImage(img.data,'JPEG',M,174,iw,Math.min(ih,doc.internal.pageSize.getHeight()-174-M));
  const tableOpts={styles:{fontSize:8,cellPadding:4},headStyles:{fillColor:[216,0,0],textColor:255},margin:{left:M,right:M}};
  doc.addPage();doc.setFontSize(13);doc.setFont('helvetica','bold');doc.setTextColor(25);doc.text('Partners',M,40);
  doc.autoTable({...tableOpts,startY:50,head:[P_HEAD.map(pdfText)],body:usageRows().map(r=>pCsvRow(r).map(v=>pdfText(v&&String(v).match(/^\d{4}-\d\d-\d\dT/)?new Date(v).toLocaleDateString('en-IN'):v)))});
  const fr=flyerRows();let y=doc.lastAutoTable.finalY+28;if(y>doc.internal.pageSize.getHeight()-80){doc.addPage();y=40;}
  doc.setFontSize(13);doc.setFont('helvetica','bold');doc.text('Flyer performance',M,y);
  doc.autoTable({...tableOpts,startY:y+10,head:[F_HEAD.map(pdfText)],body:fr.length?fr.map(f=>fCsvRow(f).map(v=>pdfText(v&&String(v).match(/^\d{4}-\d\d-\d\dT/)?new Date(v).toLocaleDateString('en-IN'):v))):[['No flyers in this period','','','','','','','','','']]});
  const pages=doc.getNumberOfPages();for(let i=1;i<=pages;i++){doc.setPage(i);doc.setFontSize(8);doc.setTextColor(140);doc.setFont('helvetica','normal');doc.text(`Confidential - NoBroker Loans | Page ${i} of ${pages}`,M,doc.internal.pageSize.getHeight()-16);}
  doc.save(`Partner-Usage-${usage.days}d-${new Date().toISOString().slice(0,10)}.pdf`);}
 catch(e){alert(e.message||'Could not create the PDF.');}
 finally{btn.disabled=false;btn.textContent=label;}}
if($('vhUsageDays')){
 $('vhUsageDays').addEventListener('change',()=>{uScope={type:'all'};loadUsage();});$('vhUsageActivity').addEventListener('change',renderUsage);
 for(const id of ['vhUsageTable','vhFlyerTable']){const h=$(id);h.addEventListener('input',e=>{if(e.target.matches('input[data-uf]'))onUsageFilter(e);});h.addEventListener('change',e=>{if(e.target.matches('select[data-uf]'))onUsageFilter(e);});
  h.addEventListener('click',e=>{if(e.target.closest('thead'))return;const tr=e.target.closest('tr[data-scope-code],tr[data-scope-flyer]');if(!tr)return;
   if(tr.dataset.scopeCode){const r=usage.rows.find(x=>x.dsaCode===tr.dataset.scopeCode);uScope=uScope.type==='partner'&&uScope.code===r.dsaCode?{type:'all'}:{type:'partner',code:r.dsaCode,label:`${r.name||r.dsaCode} (${r.dsaCode})`};}
   else{const f=usage.flyers.find(x=>x.id===tr.dataset.scopeFlyer);uScope=uScope.type==='flyer'&&uScope.flyer===f.id?{type:'all'}:{type:'flyer',flyer:f.id,label:`${f.name||f.dsaCode}, ${styleName(f.style)}`};}
   renderUsage();$('vhTimeline').scrollIntoView({behavior:'smooth',block:'nearest'});});}
 $('vhTimelineAll').addEventListener('click',()=>{uScope={type:'all'};renderUsage();});
 $('vhUsagePdf').addEventListener('click',downloadPdf);
 $('vhUsageExport').addEventListener('click',()=>csvDownload(`Partner-Usage-${usage?.days||30}d.csv`,P_HEAD,usageRows().map(pCsvRow)));
 $('vhFlyerExport').addEventListener('click',()=>csvDownload(`Flyer-Performance-${usage?.days||30}d.csv`,F_HEAD,flyerRows().map(fCsvRow)));}
