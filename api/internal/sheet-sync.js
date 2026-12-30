import {clerkBackend} from '../../lib/clerk-auth.js';
import {validateDirectory,directorySnapshot,fetchDirectoryUsers} from '../../lib/directory-sync.js';
import {db,sqlStagePatch,syncDirectorySnapshot} from '../../lib/supabase-server.js';
import {json,secureCompare} from '../../lib/security.js';
import {numericAmount} from '../../lib/lead-quality.js';
const max=100;
const txt=x=>typeof x==='string'?x.trim():'';
function authorized(req){const secret=process.env.SHEET_SYNC_SECRET;const got=String(req.headers['x-sync-secret']||'');return secret?.length>=32 && got && secureCompare(got,secret)}
const LEGACY_STATUSES={'Already in System':'Existing Partner','Already Onboarded':'Existing Partner'};
const LEAD_STATUSES=['Lead Created','Onboarding in Progress','Lead Onboarded','Business Started','Existing Partner','Rejected',...Object.keys(LEGACY_STATUSES)];
const NON_PAYABLE={'Existing Partner':'Existing Partner','Rejected':'Rejected'};
const REASON_MAX=150; // Rejection Reason is free text typed in the Sheet
export default async function handler(req,res){
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 if(!authorized(req))return json(res,401,{error:'Unauthorized'});
 try{
  const {action}=req.body||{};
  if(action==='directory_sync'){
    const rows=validateDirectory(req.body.rows);
    const users=await fetchDirectoryUsers(clerkBackend(),rows);
    const snapshot=directorySnapshot(rows,users);
    const result=await syncDirectorySnapshot(snapshot);
    return json(res,200,{ok:true,result,statuses:snapshot.map(r=>({dsaCode:r.dsa_code,email:r.registered_email,status:r.live_status,role:r.access_role}))});
  }
  if(action==='pull'){
    const jobs=await db('referral_sync_jobs',{filter:`select=lead_id,sync_version&state=in.(pending,failed)&order=updated_at.asc&limit=${max}`});
    const result=[];
    // One query for all pending leads: Cloudflare allows ~50 outbound requests per invocation.
    const ids=(jobs||[]).map(j=>j.lead_id).filter(id=>/^[a-f0-9-]{36}$/i.test(id));
    const leads=ids.length?await db('referral_leads',{filter:`id=in.(${ids.join(',')})&select=*`}):[];
    const byId=new Map((leads||[]).map(l=>[l.id,l]));
    for(const j of jobs||[]){const lead=byId.get(j.lead_id);if(lead)result.push({lead,version:j.sync_version});}
    return json(res,200,{rows:result});
  }
  if(action==='snapshot'){
    // Full, paged lead list so the Sheet can re-add deleted rows and repair drift.
    const page=200,offset=Number(req.body.offset||0);
    if(!Number.isInteger(offset)||offset<0||offset>100000)return json(res,400,{error:'Invalid offset'});
    const rows=await db('referral_leads',{filter:`select=*&order=created_at.asc,id.asc&limit=${page}&offset=${offset}`});
    return json(res,200,{rows:rows||[],next:(rows||[]).length===page?offset+page:null});
  }
  if(action==='ack'){
    const id=txt(req.body.leadId),v=Number(req.body.version);
    if(!/^[a-f0-9-]{36}$/i.test(id)||!Number.isInteger(v)||v<1)return json(res,400,{error:'Invalid ack'});
    // Only acknowledge the version actually written; never lose newer changes.
    await db('referral_sync_jobs',{method:'PATCH',filter:`lead_id=eq.${encodeURIComponent(id)}&target=eq.google_sheets&sync_version=eq.${v}`,body:{state:'synced',synced_at:new Date().toISOString(),last_error:null},prefer:'return=minimal'});
    return json(res,200,{ok:true});
  }
  if(action==='update'){
    const id=txt(req.body.leadId);
    if(!/^[a-f0-9-]{36}$/i.test(id))return json(res,400,{error:'Invalid lead ID'});
    const flags=req.body.stageFlags||{},extra=req.body.sheetExtra||{};
    if(typeof flags!=='object'||Array.isArray(flags)||typeof extra!=='object'||Array.isArray(extra))return json(res,400,{error:'Invalid fields'});
    const safeFlags={};for(const [k,v] of Object.entries(flags)){if(k==='lead_created'||k==='qualified')continue;if(!/^[a-z][a-z0-9_]{0,63}$/.test(k)||typeof v!=='boolean')return json(res,400,{error:'Invalid stage'});safeFlags[k]=v;}
    const safeExtra={};for(const [k,v] of Object.entries(extra)){if(!/^[a-z][a-z0-9_]{0,63}$/.test(k)||!['string','number','boolean'].includes(typeof v))return json(res,400,{error:'Invalid extra column'});safeExtra[k]=String(v).slice(0,500);}
    if(Object.keys(safeFlags).length>40||Object.keys(safeExtra).length>50)return json(res,400,{error:'Too many columns'});
    // The Sheet is an operator-only control plane. Validate the disbursement
    // amount as numeric rupees, not a display band or an arbitrary free text.
    let amount;
    if(Object.hasOwn(req.body,'firstFileAmount')){
      try { amount=numericAmount(req.body.firstFileAmount); }
      catch(e){return json(res,400,{error:e.message});}
    }
    const leadStatus=txt(req.body.leadStatus),firstFileStatus=txt(req.body.firstFileStatus),payout=txt(req.body.referralPayoutGenerated);
    if(leadStatus&&!LEAD_STATUSES.includes(leadStatus))return json(res,400,{error:'Invalid Lead Status'});
    const hasReason=Object.hasOwn(req.body,'rejectionReason'),rejectionReason=txt(req.body.rejectionReason);
    if(hasReason&&(rejectionReason.length>REASON_MAX||/[\u0000-\u001f]/.test(rejectionReason)))return json(res,400,{error:'Rejection Reason must be one line of at most '+REASON_MAX+' characters'});
    if(firstFileStatus&&!['File Disbursed','Paid on FastPay'].includes(firstFileStatus))return json(res,400,{error:'Invalid First File Status'});
    if(payout&&!['Yes','No'].includes(payout))return json(res,400,{error:'Invalid referral payout status'});
    // Stage -> flags. 'Existing Partner' (formerly 'Already in System' / 'Already Onboarded') and 'Rejected'
    // replace the progress stages and are never qualified for payout.
    const canonical=LEGACY_STATUSES[leadStatus]||leadStatus;
    const blocked=NON_PAYABLE[canonical]||'';
    if(leadStatus){Object.assign(safeFlags,{lead_created:true,onboarding_in_progress:canonical==='Onboarding in Progress',
      onboarded:['Lead Onboarded','Business Started'].includes(canonical),business_started:canonical==='Business Started',
      already_in_system:canonical==='Existing Partner',rejected:canonical==='Rejected'});}
    if(firstFileStatus)safeExtra.first_file_status=firstFileStatus;
    if(hasReason)safeExtra.rejection_reason=rejectionReason;
    // Non-payable leads: mark payout No, refuse Yes, and never silently undo a paid lead.
    if(blocked||(!leadStatus&&payout==='Yes')){
      const cur=(await db('referral_leads',{filter:`id=eq.${encodeURIComponent(id)}&select=referral_payout_generated,stage_flags&limit=1`}))?.[0];
      if(!cur)return json(res,404,{error:'Lead not found'});
      const curBlocked=blocked||(!leadStatus&&(cur.stage_flags?.already_in_system===true?NON_PAYABLE['Existing Partner']:cur.stage_flags?.rejected===true?NON_PAYABLE['Rejected']:''));
      if(curBlocked&&cur.referral_payout_generated==='Yes')return json(res,409,{error:'Payout already marked Yes; clear it before setting '+canonical});
      if(curBlocked&&payout==='Yes')return json(res,409,{error:curBlocked+' leads are not qualified for payout'});
      if(blocked&&cur.referral_payout_generated!=='No')await db('referral_leads',{method:'PATCH',filter:`id=eq.${encodeURIComponent(id)}`,body:{referral_payout_generated:'No'},prefer:'return=minimal'});
    }
    // Atomic, database-owned payout timestamp: never reset history on Yes -> No.
    if(payout){
      const prior=(await db('referral_leads',{filter:`id=eq.${encodeURIComponent(id)}&select=referral_payout_generated,referral_payout_generated_at,duplicate_label,first_file_amount,stage_flags,sheet_extra&limit=1`}))?.[0];
      if(!prior)return json(res,404,{error:'Lead not found'});
      if(payout==='Yes'&&prior.duplicate_label==='Duplicate')return json(res,409,{error:'Duplicate referrals cannot be marked paid'});
      if(payout==='Yes'&&(Number(amount===undefined?prior.first_file_amount:amount)<3000000||
         (firstFileStatus||prior.sheet_extra?.first_file_status)!=='Paid on FastPay'||
         !(leadStatus?leadStatus==='Business Started':prior.stage_flags?.business_started)))
        return json(res,409,{error:'Payout requires Business Started, at least ₹30 lakh disbursement and Paid on FastPay'});
      await db('referral_leads',{method:'PATCH',filter:`id=eq.${encodeURIComponent(id)}`,body:{referral_payout_generated:payout,...(payout==='Yes'&&!prior.referral_payout_generated_at?{referral_payout_generated_at:new Date().toISOString()}:{})},prefer:'return=minimal'});
    }
    const changed=await sqlStagePatch(id,safeFlags,safeExtra,amount);
    return json(res,200,{ok:true,changed});
  }
  return json(res,400,{error:'Unknown action'});
 }catch(e){console.error('Sheet sync error',e.message);return json(res,503,{error:'Sheet synchronization unavailable'});}
}
