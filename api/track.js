// Records a dashboard action of the signed-in partner (B2B usage reporting). Known events only.
import {json,restrictOrigin} from '../lib/security.js';
import {actor} from '../lib/actor.js';
import {logUsage,CLIENT_EVENTS} from '../lib/usage.js';
export default async function handler(req,res){
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 if(!restrictOrigin(req))return json(res,403,{error:'Origin not allowed'});
 try{
  const viewer=await actor(req);if(!viewer)return json(res,403,{error:'Not signed in'});
  const event=String(req.body?.event||'');if(!CLIENT_EVENTS.has(event))return json(res,400,{error:'Unknown event'});
  await logUsage(viewer.dsaCode,event,req,String(req.body?.detail||''));
  return json(res,200,{ok:true});
 }catch(e){console.error('Track failed',e?.message);return json(res,202,{});}
}
