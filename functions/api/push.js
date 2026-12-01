import { getUser } from "../_lib/auth.js";
import { ensureSchema, savePushSubscription, deletePushSubscription } from "../_lib/db.js";
import { clientIp, json, sameOrigin } from "../_lib/http.js";
import { VPN_MSG, vpnBlocked } from "../_lib/netguard.js";
async function guard(request,env,mutate=false){
  if(mutate&&!sameOrigin(request))return {response:json({error:"Request blocked."},403)};
  const user=await getUser(request,env);if(!user)return {response:json({error:"unauthorized"},401)};
  if(await vpnBlocked(clientIp(request)))return {response:json({error:VPN_MSG},403)};
  await ensureSchema(env);return {user};
}
export async function onRequestGet({request,env}){
  const state=await guard(request,env);if(state.response)return state.response;
  return json({publicKey:String(env.VAPID_PUBLIC_KEY||""),configured:Boolean(env.VAPID_PUBLIC_KEY&&env.VAPID_PRIVATE_KEY)});
}
export async function onRequestPost({request,env}){
  try{const state=await guard(request,env,true);if(state.response)return state.response;
    const sub=await request.json().catch(()=>null);
    if(!sub||typeof sub.endpoint!=="string"||!sub.endpoint.startsWith("https://")||!sub.keys?.p256dh||!sub.keys?.auth||sub.endpoint.length>2048)return json({error:"Invalid push subscription."},400);
    if(!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_KEY)return json({error:"Push notifications are not configured yet."},503);
    await savePushSubscription(state.user.id,sub,env);return json({ok:true});
  }catch{return json({error:"Could not save notification settings."},503);}
}
export async function onRequestDelete({request,env}){
  try{const state=await guard(request,env,true);if(state.response)return state.response;
    const body=await request.json().catch(()=>({}));const endpoint=String(body.endpoint||"");
    if(!endpoint.startsWith("https://"))return json({error:"Invalid subscription."},400);
    await deletePushSubscription(endpoint,env);return json({ok:true});
  }catch{return json({error:"Could not disable notifications."},503);}
}
