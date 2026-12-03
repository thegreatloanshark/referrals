import { authorizedProfile } from './clerk-auth.js';
import {ACCESS_ROLES} from './directory.js';
export function accessRole(profile){return ACCESS_ROLES.includes(profile?.role)?profile.role:'denied';}
export async function actor(req){
 const profile=await authorizedProfile(req);const role=accessRole(profile);
 return role==='denied'?null:{profile,dsaCode:profile.dsaCode,role};
}
