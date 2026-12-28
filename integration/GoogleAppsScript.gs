/** NoBroker Loans referral sync (V15). The LIVE Database sheet schema is authoritative.
 * Do not run legacy V14 migration against the live workbook.
 * Run syncReferrals only after deploying matching V15 API + Supabase migration.
 */
const FIXED = ['Lead ID','VH Code','VH Name','Referrer Name','Referrer DSA Code','Referrer Mobile','Referrer Email','Referrer City','Referred Name','Referred Mobile','Referred Email','Referred City','Lead Status','First File Amount (INR)','First File Status','Referral Payout Generated','Last Updated','Total Timeline','Duplicate Label','Original Lead ID','Created At','Token Fingerprint','Landing URL','Consent','UTM Source','UTM Medium','UTM Campaign','UTM Content','UTM Term'];
const STAGES=['Lead Created','Onboarding in Progress','Lead Onboarded','Business Started','Existing Partner','Rejected'];
// Optional operator column, created automatically to the right of the existing columns. Shown to the VH for Rejected leads.
const REASON_HEADER='Rejection Reason',REASON_MAX=150; // free text, no dropdown
const LEGACY_STAGES={'Already in System':'Existing Partner','Already Onboarded':'Existing Partner'}; // old names, converted in the Sheet on the next sync
const FILE_STATUSES=['File Disbursed','Paid on FastPay'];
function prop(k){const v=PropertiesService.getScriptProperties().getProperty(k);if(!v)throw Error('Missing Script Property '+k);return v;}
function spreadsheet(){return SpreadsheetApp.openById(prop('SPREADSHEET_ID'));}
function sheet(){const sh=spreadsheet().getSheetByName('Database');if(!sh)throw Error('Database tab missing');return sh;}
// Server address for the two-way sync (Cloudflare). No Script Property needed.
const API_BASE='https://nb-referrals.nbloans.workers.dev';
function api(action,payload){const base=API_BASE;if(!/^https:\/\/[-a-z0-9.]+$/i.test(base))throw Error('Bad API base');const r=UrlFetchApp.fetch(base+'/api/internal/sheet-sync',{method:'post',contentType:'application/json',payload:JSON.stringify(Object.assign({action},payload||{})),headers:{'x-sync-secret':prop('SHEET_SYNC_SECRET')},muteHttpExceptions:true});if(r.getResponseCode()<200||r.getResponseCode()>299)throw Error('Referral sync failed: '+r.getResponseCode()+' '+r.getContentText().slice(0,180));return JSON.parse(r.getContentText());}
function headers(sh){const h=sh.getRange(1,1,1,FIXED.length).getDisplayValues()[0];if(FIXED.some((name,i)=>h[i]!==name))throw Error('Database headers do not match approved V15 schema. No changes made.');return h;}
function safeCell(v){const t=String(v==null?'':v);return /^[=+@\-\t\r]/.test(t)?"'"+t:t;}
function leadStatus(lead){const f=lead.stage_flags||{};return f.rejected?'Rejected':f.already_in_system?'Existing Partner':f.business_started?'Business Started':f.onboarded?'Lead Onboarded':f.onboarding_in_progress?'Onboarding in Progress':'Lead Created';}
// 1-based column of 'Rejection Reason'; adds it (with its dropdown) after the last used column if missing.
function reasonColumn(sh){const last=Math.max(sh.getLastColumn(),FIXED.length);const h=sh.getRange(1,1,1,last).getDisplayValues()[0];let c=h.indexOf(REASON_HEADER)+1;
 if(!c){c=last+1;if(c>sh.getMaxColumns())sh.insertColumnsAfter(sh.getMaxColumns(),c-sh.getMaxColumns());sh.getRange(1,c).setValue(REASON_HEADER);console.log('Added column '+REASON_HEADER+' at column '+c);}
 // Free-text column, no dropdown: replace any dropdown with a character limit (only touches the Sheet when needed).
 try{const cur=sh.getRange(2,c).getDataValidation();
  if(!cur||cur.getCriteriaType()!==SpreadsheetApp.DataValidationCriteria.CUSTOM_FORMULA||!String(cur.getCriteriaValues()[0]).endsWith('<='+REASON_MAX)){
   const a1=sh.getRange(2,c).getA1Notation().replace(/\d+$/,'');
   sh.getRange(2,c,Math.max(sh.getMaxRows()-1,1),1).setDataValidation(SpreadsheetApp.newDataValidation().requireFormulaSatisfied('=LEN('+a1+'2)<='+REASON_MAX).setAllowInvalid(false).setHelpText('Type the rejection reason (max '+REASON_MAX+' characters).').build());
   console.log('Rejection Reason set to free text (max '+REASON_MAX+' characters)');}
 }catch(e){console.log('Rejection Reason rule not updated: '+e.message);}
 return c;}
function reasonValues(sh,rc,n){return n>0?sh.getRange(2,rc,n,1).getDisplayValues().map(x=>String(x[0]).trim()):[];}
function baseRow(lead,h){const a=lead.form_answers||{};const payout=lead.referral_payout_generated||'';const fileStatus=lead.sheet_extra?.first_file_status||'';const start=Date.parse(lead.created_at||'');const end=Date.parse(lead.referral_payout_generated_at||'');const days=Number.isFinite(start)&&Number.isFinite(end)&&payout==='Yes'?Math.max(0,Math.floor((end-start)/86400000)):'';const m={
 'Lead ID':lead.id,'VH Code':lead.dsa_code,'VH Name':lead.vh_name||'',
 'Referrer Name':a.referrerName,'Referrer DSA Code':lead.referrer_dsa_code||a.referrerDsaCode||'',
 'Referrer Mobile':a.referrerMobile,'Referrer Email':a.referrerEmail,'Referrer City':a.referrerCity,
 'Referred Name':a.referredName,'Referred Mobile':a.referredMobile,'Referred Email':a.referredEmail,'Referred City':a.referredCity,
 'Lead Status':leadStatus(lead),'First File Amount (INR)':lead.first_file_amount==null?'':String(lead.first_file_amount),
 'First File Status':fileStatus,'Referral Payout Generated':payout==='Yes'?'Yes':payout==='No'?'No':'',
 'Last Updated':lead.updated_at,'Total Timeline':days,'Duplicate Label':lead.duplicate_label||'New',
 'Original Lead ID':lead.original_lead_id||'','Created At':lead.created_at,'Token Fingerprint':lead.token_fingerprint||'',
 'Landing URL':lead.landing_url||'','Consent':a.consent===true?'Yes':'No',
 'UTM Source':lead.utm_source,'UTM Medium':lead.utm_medium,'UTM Campaign':lead.utm_campaign,'UTM Content':lead.utm_content,'UTM Term':lead.utm_term
 };return h.map(key=>safeCell(m[key]));}
function fingerprint(v){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(v)).map(b=>('0'+(b&255).toString(16)).slice(-2)).join('');}
function readSheetEdits(sh,h,rc){
 const n=sh.getLastRow()-1;if(n<=0)return;const rows=sh.getRange(2,1,n,h.length).getDisplayValues(),reasons=reasonValues(sh,rc,n);
 const props=PropertiesService.getScriptProperties();const col=Object.fromEntries(h.map((k,i)=>[k,i]));
 rows.forEach((row,i)=>{const id=row[col['Lead ID']];if(!/^[0-9a-f-]{36}$/i.test(id))return;
  try{
  let status=row[col['Lead Status']].trim();if(LEGACY_STAGES[status]){status=LEGACY_STAGES[status];sh.getRange(i+2,col['Lead Status']+1).setValue(status);}
  const firstStatus=row[col['First File Status']].trim(),payout=row[col['Referral Payout Generated']].trim();
  if(status&&!STAGES.includes(status))throw Error('Invalid Lead Status for '+id);
  if(firstStatus&&!FILE_STATUSES.includes(firstStatus))throw Error('Invalid First File Status for '+id);
  if(payout&&!['Yes','No'].includes(payout))throw Error('Invalid Referral Payout Generated for '+id);
  const amount=row[col['First File Amount (INR)']].trim().replace(/,/g,'');
  const data={};if(status)data.leadStatus=status;if(firstStatus)data.firstFileStatus=firstStatus;
  if(payout)data.referralPayoutGenerated=payout;
  if(amount)data.firstFileAmount=amount;
  const reason=String(reasons[i]||'').trim();if(reason.length>REASON_MAX)throw Error('Rejection Reason longer than '+REASON_MAX+' characters for '+id);
  if(reason||status==='Rejected')data.rejectionReason=reason;
  const hash=fingerprint(data),k='v15entry_'+id;if(props.getProperty(k)===hash)return;
  api('update',Object.assign({leadId:id},data));props.setProperty(k,hash);
  }catch(e){console.log('Row '+(i+2)+' (Lead '+id.slice(0,8)+'): edit not saved, will retry next run: '+e.message);}
 });
}
// New lead rows go directly under the last row with a Lead ID in column A. getLastRow() also counts
// formulas, checkboxes or stray values in other columns, which pushed new leads far down the tab.
function nextLeadRow(sh){const last=sh.getLastRow();if(last<2)return 2;
 const rows=sh.getRange(2,1,last-1,12).getDisplayValues();let r=rows.length;while(r>0&&!String(rows[r-1][0]).trim())r--;
 // Never overwrite a hand-typed row: skip rows that have any referrer/referred details (columns D:L).
 while(r<rows.length&&rows[r].slice(3,12).some(x=>String(x).trim()))r++;
 return r+2;}
function writePending(sh,h){
 const pending=api('pull',{}).rows||[],n=sh.getLastRow()-1;
 const ids=n>0?sh.getRange(2,1,n,1).getDisplayValues().map(x=>x[0]):[],idx=new Map(ids.map((id,i)=>[id,i+2]));
 // Do not overwrite operator-owned fields on existing rows. Their Sheet values remain authoritative.
 const editable=new Set(['Lead Status','First File Amount (INR)','First File Status','Referral Payout Generated']);
 for(const item of pending){const lead=item.lead;if(!lead?.id)continue;const values=baseRow(lead,h);
  if(idx.has(lead.id)){const row=idx.get(lead.id);for(let c=0;c<h.length;c++){if(editable.has(h[c]))continue;sh.getRange(row,c+1).setValue(values[c]);}}
  else{const row=nextLeadRow(sh);sh.getRange(row,1,1,h.length).setValues([values]);idx.set(lead.id,row);}
  api('ack',{leadId:lead.id,version:item.version});
 }
}
// Keep the Database tab identical to Supabase (Supabase is the source of truth for leads):
// re-add deleted lead rows, restore drifted lead details, fill blank operator columns,
// and report (never delete) rows whose Lead ID is unknown or repeated.
const OPERATOR_COLUMNS=new Set(['Lead Status','First File Amount (INR)','First File Status','Referral Payout Generated']);
const SET_ONCE_COLUMNS=new Set(['Last Updated','Created At']); // timestamps: only filled when blank, to avoid date-format churn
function allLeads(){const out=[];let offset=0;while(offset!==null){const r=api('snapshot',{offset});out.push(...(r.rows||[]));offset=r.next;if(out.length>100000)throw Error('Too many leads');}return out;}
function sameCell(have,want){
 const a=String(have==null?'':have).trim(),b=String(want==null?'':want).replace(/^'/,'').trim();if(a===b)return true;
 const na=a.replace(/,/g,''),nb=b.replace(/,/g,'');if(na!==''&&nb!==''&&!isNaN(na)&&!isNaN(nb))return Number(na)===Number(nb);
 return false;
}
function reconcileReferrals(sh,h,rc){
 const leads=allLeads(),n=sh.getLastRow()-1,rows=n>0?sh.getRange(2,1,n,h.length).getDisplayValues():[];
 const idx=new Map(),dupRows=[],noIdRows=[];
 rows.forEach((r,i)=>{const id=r[0].trim();if(!id){if(r.some(x=>String(x).trim()))noIdRows.push(i+2);return;}if(idx.has(id))dupRows.push(i+2);else idx.set(id,i);});
 const known=new Set(),append=[];let fixed=0;
 for(const lead of leads){if(!lead?.id)continue;known.add(lead.id);const want=baseRow(lead,h);
  if(!idx.has(lead.id)){append.push(want);continue;}
  const i=idx.get(lead.id),have=rows[i];
  for(let c=1;c<h.length;c++){
   const blank=String(have[c]).trim()==='';
   if(OPERATOR_COLUMNS.has(h[c])||SET_ONCE_COLUMNS.has(h[c])){if(blank&&want[c]!==''){sh.getRange(i+2,c+1).setValue(want[c]);fixed++;}continue;}
   if(!sameCell(have[c],want[c])){sh.getRange(i+2,c+1).setValue(want[c]);fixed++;}
  }
 }
 if(append.length)sh.getRange(nextLeadRow(sh),1,append.length,h.length).setValues(append);
 if(rc){const want=new Map(leads.filter(l=>l?.stage_flags?.rejected&&l.sheet_extra?.rejection_reason).map(l=>[l.id,l.sheet_extra.rejection_reason]));
  if(want.size){const m=sh.getLastRow()-1,ids=m>0?sh.getRange(2,1,m,1).getDisplayValues():[],rs=reasonValues(sh,rc,m);
   ids.forEach((r,i)=>{const w=want.get(String(r[0]).trim());if(w&&!rs[i]){sh.getRange(i+2,rc).setValue(w);fixed++;}});}}
 const unknownRows=[];idx.forEach((i,id)=>{if(!known.has(id))unknownRows.push(i+2);});
 const report='Reconcile: '+leads.length+' leads in Supabase; re-added '+append.length+' missing row(s); repaired '+fixed+' cell(s)'+
  (unknownRows.length?'; Lead ID not in Supabase at rows '+unknownRows.join(', '):'')+
  (dupRows.length?'; repeated Lead ID at rows '+dupRows.join(', '):'')+
  (noIdRows.length?'; rows without Lead ID: '+noIdRows.join(', '):'');
 console.log(report);return {added:append.length,fixed,unknownRows,dupRows,noIdRows};
}
// Keeps the Lead Status column's dropdown in step with STAGES.
// Only rewrites the rule when its options differ, so normal runs change nothing.
function ensureLeadStatusDropdown(sh,h){
 try{const c=h.indexOf('Lead Status')+1;if(c<1)return;const rows=Math.max(sh.getMaxRows()-1,1),range=sh.getRange(2,c,rows,1);
  const cur=sh.getRange(2,c).getDataValidation(),vals=cur&&cur.getCriteriaType()===SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST?cur.getCriteriaValues()[0]:null;
  if(vals&&vals.length===STAGES.length&&STAGES.every((s,i)=>vals[i]===s))return;
  range.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STAGES,true).setAllowInvalid(false).build());
  console.log('Lead Status dropdown updated: '+STAGES.join(', '));
 }catch(e){console.log('Lead Status dropdown not updated: '+e.message);}
}
function syncReferrals(){const lock=LockService.getScriptLock();if(!lock.tryLock(10000))return;try{const sh=sheet(),h=headers(sh);ensureLeadStatusDropdown(sh,h);const rc=reasonColumn(sh);readSheetEdits(sh,h,rc);writePending(sh,h);reconcileReferrals(sh,h,rc);}finally{lock.releaseLock();}}
function installReferralSync(){ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncReferrals').forEach(t=>ScriptApp.deleteTrigger(t));ScriptApp.newTrigger('syncReferrals').timeBased().everyMinutes(5).create();syncReferrals();}

// The live Database worksheet is already migrated. No schema-altering action is provided here.

// V16: independent directory trigger; existing lead sync stays unchanged.
// Rows with missing or invalid details are never sent to the server: they show Pending
// (no access) in column E, while every valid row keeps syncing.
const VH_HEADERS=['Name','Number','Email','DSA Code','Live Status','Access Role'];
// Column G (Super Admins only): comma-separated states they may see, or 'Pan India' (blank = Pan India).
const VH_STATES=['Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chhattisgarh','Goa','Gujarat','Haryana','Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal','Andaman and Nicobar Islands','Chandigarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Jammu and Kashmir','Ladakh','Lakshadweep','Puducherry'];
const VH_STATE_ALIASES={ap:'Andhra Pradesh',andhra:'Andhra Pradesh',ts:'Telangana',tg:'Telangana',telengana:'Telangana',ka:'Karnataka',mh:'Maharashtra',tn:'Tamil Nadu',up:'Uttar Pradesh',mp:'Madhya Pradesh',wb:'West Bengal',orissa:'Odisha',newdelhi:'Delhi',ncr:'Delhi',delhincr:'Delhi',pondicherry:'Puducherry',jk:'Jammu and Kashmir',jandk:'Jammu and Kashmir',uttaranchal:'Uttarakhand',chattisgarh:'Chhattisgarh',hp:'Himachal Pradesh',uk:'Uttarakhand',rj:'Rajasthan',gj:'Gujarat',kl:'Kerala',pb:'Punjab',hr:'Haryana',br:'Bihar',od:'Odisha',jh:'Jharkhand',cg:'Chhattisgarh'};
function vhStateKey(v){return String(v||'').toLowerCase().replace(/&/g,'and').replace(/[^a-z]/g,'');}
function vhResolveState(v){const k=vhStateKey(v);return VH_STATES.find(s=>vhStateKey(s)===k)||VH_STATE_ALIASES[k]||null;}
// Returns {states, bad}: states [] means Pan India; bad lists unrecognised names.
function vhParseStates(raw){const list=String(raw||'').split(',').map(x=>x.trim()).filter(Boolean);
 if(!list.length||list.some(x=>/^(pan|all)\s*india$/i.test(x)))return {states:[],bad:[]};
 const states=[],bad=[];list.forEach(x=>{const s=vhResolveState(x);if(!s)bad.push(x);else if(states.indexOf(s)<0)states.push(s);});return {states,bad};}
function directoryRows(sh){
 const h=sh.getRange(1,1,1,6).getDisplayValues()[0];
 if(VH_HEADERS.some((v,i)=>h[i]!==v))throw Error('Vertical Heads headers do not match A:F.');
 // Reads columns A:G (G holds Super Admin states). getLastRow() counts content in ANY column
 // (helper formulas, checkboxes, stray cells), so blank A:F rows at the bottom are ignored
 // before applying the 500-row limit.
 const last=sh.getLastRow();if(last<2)throw Error('Vertical Heads tab has no rows');
 if(last>10001)throw Error('Vertical Heads tab has content beyond row 10001; clear stray cells below the list');
 const rows=sh.getRange(2,1,last-1,7).getDisplayValues();let n=rows.length;
 while(n>0&&rows[n-1].slice(0,6).every(x=>!String(x).trim()))n--;
 if(n<1)throw Error('Vertical Heads tab has no rows');
 if(n>500)throw Error('Vertical Heads list has '+n+' rows; the limit is 500');
 return rows.slice(0,n);
}
function vhHasData(r){return [r[0],r[1],r[2],r[3],r[5]].some(x=>String(x).trim());}
// Accepts 98765 43210, 98765-43210, +91 9876543210, 09876543210 -> 9876543210.
function vhMobile(v){let d=String(v).replace(/[\s\-().]/g,'');if(/^\+91\d{10}$/.test(d))d=d.slice(3);else if(/^0\d{10}$/.test(d))d=d.slice(1);return d;}
// Returns {problems, rows}: problems maps sheet row number -> list of reasons; rows are the valid rows to sync.
function vhValidate(all){
 const problems={},rows=[],seenCode={},seenEmail={},add=(row,msg)=>(problems[row]=problems[row]||[]).push(msg);
 const parsed=all.map((r,i)=>{const row=i+2;if(!vhHasData(r))return null;
  const name=String(r[0]).trim(),mobile=vhMobile(r[1]),email=String(r[2]).trim().toLowerCase(),dsaCode=String(r[3]).trim(),role=String(r[5]).trim();
  if(!name||name.length>180)add(row,'A Name is missing');
  if(!/^\d{10}$/.test(mobile))add(row,'B Number must be 10 digits');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)add(row,'C Email is missing or invalid');
  if(!/^DSA\d{5,20}$/.test(dsaCode))add(row,'D DSA Code is missing or not DSA + digits');
  if(!['','VH','Super Admin','Team'].includes(role))add(row,'F Access Role must be VH, Super Admin, Team or blank');
  const geo=role==='Super Admin'?vhParseStates(r[6]):{states:[],bad:[]};
  if(geo.bad.length)add(row,'G State not recognised: '+geo.bad.join(', '));
  if(dsaCode)(seenCode[dsaCode]=seenCode[dsaCode]||[]).push(row);
  if(email)(seenEmail[email]=seenEmail[email]||[]).push(row);
  return {row,name,mobile,email,dsaCode,role,states:geo.states};});
 // Duplicates: no row in the group gets access until the Sheet is corrected.
 Object.values(seenCode).filter(g=>g.length>1).forEach(g=>g.forEach(row=>add(row,'D DSA Code repeated in rows '+g.join(', '))));
 Object.values(seenEmail).filter(g=>g.length>1).forEach(g=>g.forEach(row=>add(row,'C Email repeated in rows '+g.join(', '))));
 parsed.forEach(p=>{if(p&&!problems[p.row])rows.push(p);});
 return {problems,rows};
}
function syncVerticalHeads(){
 const lock=LockService.getScriptLock();if(!lock.tryLock(10000))return;
 try{
  const sh=spreadsheet().getSheetByName('Vertical Heads');if(!sh)throw Error('Vertical Heads tab missing');
  const before=directoryRows(sh);const {problems,rows}=vhValidate(before);
  let statuses=new Map();
  if(rows.length){const payload=rows.map(p=>({name:p.name,mobile:p.mobile,email:p.email,dsaCode:p.dsaCode,role:p.role,states:p.states}));
   const result=api('directory_sync',{rows:payload});if(!result.ok||result.statuses.length!==payload.length)throw Error('Incomplete directory response');
   statuses=new Map(result.statuses.map(r=>[r.dsaCode,r]));}
  // Do not write statuses into changed/reordered rows while the request was in flight.
  const current=directoryRows(sh);const identity=r=>JSON.stringify([r[0],r[1],r[2],r[3],r[5],r[6]]);
  if(current.length!==before.length||current.some((r,i)=>identity(r)!==identity(before[i])))throw Error('Directory edited during sync. Retry.');
  const values=current.map((r,i)=>{if(!vhHasData(r))return [''];if(problems[i+2])return ['Pending'];
   const v=statuses.get(String(r[3]).trim());return [v&&v.email===String(r[2]).trim().toLowerCase()?v.status:'Pending'];});
  sh.getRange(2,5,values.length,1).setValues(values);
  const skipped=Object.keys(problems);if(skipped.length)Logger.log('Pending due to missing/invalid details: rows '+skipped.join(', ')+'. Run checkVerticalHeads for reasons.');
 }finally{lock.releaseLock();}
}
function installVerticalHeadSync(){
 syncVerticalHeads();
 ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncVerticalHeads').forEach(t=>ScriptApp.deleteTrigger(t));
 ScriptApp.newTrigger('syncVerticalHeads').timeBased().everyMinutes(5).create();
}
// Read-only helper: lists rows that will show Pending because of missing/invalid details, and why.
function checkVerticalHeads(){
 const sh=spreadsheet().getSheetByName('Vertical Heads');if(!sh)throw Error('Vertical Heads tab missing');
 const all=directoryRows(sh);const {problems,rows}=vhValidate(all);const bad=Object.keys(problems);
 bad.forEach(row=>Logger.log('Row '+row+': '+problems[row].join('; ')));
 rows.filter(p=>p.role==='Super Admin').forEach(p=>Logger.log('Row '+p.row+': Super Admin, '+(p.states.length?'states '+p.states.join(', '):'Pan India (all leads)')+(String(all[p.row-2][6]||'').trim()?'':' - column G is blank')));
 Logger.log(rows.length+' row(s) OK and syncing; '+bad.length+' row(s) Pending until fixed.');
}
