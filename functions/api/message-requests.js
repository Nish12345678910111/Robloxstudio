import { getUser } from "../_lib/auth.js";
import { ensureSchema, findUserByNumericId, listMessageRequests, respondMessageRequest } from "../_lib/db.js";
import { clientIp, json, sameOrigin } from "../_lib/http.js";
import { VPN_MSG, vpnBlocked } from "../_lib/netguard.js";

async function guard(request,env,mutate=false){
  if(mutate&&!sameOrigin(request))return {response:json({error:"Request blocked."},403)};
  const user=await getUser(request,env);
  if(!user)return {response:json({error:"unauthorized"},401)};
  if(await vpnBlocked(clientIp(request)))return {response:json({error:VPN_MSG},403)};
  await ensureSchema(env);
  return {user};
}
export async function onRequestGet({request,env}){
  try{const state=await guard(request,env);if(state.response)return state.response;
    return json({requests:await listMessageRequests(state.user.id,env)});
  }catch{return json({error:"Could not load message requests."},503);}
}
export async function onRequestPost({request,env,params}){
  try{const state=await guard(request,env,true);if(state.response)return state.response;
    const numericId=String(params?.numericId||"");
    const action=String((await request.json().catch(()=>({}))).action||"");
    if(!/^\\d{1,18}$/.test(numericId)||!["accept","decline"].includes(action))return json({error:"Invalid message request action."},400);
    const sender=await findUserByNumericId(numericId,env);
    if(!sender)return json({error:"User not found."},404);
    const changed=await respondMessageRequest(state.user.id,sender.id,action,env);
    return changed?json({ok:true,status:action==="accept"?"accepted":"declined"}):json({error:"Message request not found."},404);
  }catch{return json({error:"Could not update message request."},503);}
}
