// Registers one flyer download for the signed-in partner and returns its id, which the
// downloaded flyer's QR carries (?f=<id>) so clicks, form opens and leads can be matched to it.
import crypto from 'node:crypto';
import {json,restrictOrigin} from '../lib/security.js';
import {actor} from '../lib/actor.js';
import {db} from '../lib/supabase-server.js';
import {logUsage,deviceOf} from '../lib/usage.js';
const small=v=>{const n=Number(v);return Number.isInteger(n)&&n>=0&&n<100?n:null;};
export default async function handler(req,res){
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 if(!restrictOrigin(req))return json(res,403,{error:'Origin not allowed'});
 try{
  const viewer=await actor(req);if(!viewer)return json(res,403,{error:'Not signed in'});
  const b=req.body||{};
  const id='f'+[...crypto.randomBytes(10)].map(x=>'abcdefghijklmnopqrstuvwxyz0123456789'[x%36]).join('');
  const style=/^[a-z0-9-]{1,40}$/i.test(String(b.style||''))?String(b.style):null;
  const designation=['Vertical Head','Zonal Head','Regional Head','Team','Team (blank)'].includes(b.designation)?b.designation:null;
  await db('referral_flyers',{method:'POST',body:{id,dsa_code:viewer.dsaCode,style,headline:small(b.headline),callout:small(b.callout),cta:small(b.cta),designation,device:deviceOf(req)},prefer:'return=minimal'});
  await logUsage(viewer.dsaCode,'flyer_download',req,id);
  return json(res,200,{id});
 }catch(e){console.error('Flyer registration failed',e?.message);return json(res,503,{error:'Could not register the flyer.'});}
}
