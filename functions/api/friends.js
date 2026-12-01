import { getUser } from "../_lib/auth.js";
import { ensureSchema, findUserByNumericId, listFriendData, createFriendRequest, getFriendship, respondFriendRequest, removeFriendship } from "../_lib/db.js";
import { clientIp, json, sameOrigin } from "../_lib/http.js";
import { VPN_MSG, vpnBlocked } from "../_lib/netguard.js";

async function guard(request, env, mutate = false) {
  if (mutate && !sameOrigin(request)) return { response: json({ error: "Request blocked." }, 403) };
  const user = await getUser(request, env);
  if (!user) return { response: json({ error: "unauthorized" }, 401) };
  if (await vpnBlocked(clientIp(request))) return { response: json({ error: VPN_MSG }, 403) };
  await ensureSchema(env);
  return { user };
}
export async function onRequestGet({ request, env }) {
  try {
    const state = await guard(request,env);
    if (state.response) return state.response;
    return json(await listFriendData(state.user.id,env));
  } catch { return json({ error:"Could not load friend requests." },503); }
}
export async function onRequestPost({ request, env }) {
  try {
    const state = await guard(request,env,true);
    if (state.response) return state.response;
    const numericId=String((await request.json().catch(()=>({}))).numericId||"");
    if (!/^\d{1,18}$/.test(numericId)) return json({error:"Enter a valid user ID."},400);
    const other=await findUserByNumericId(numericId,env);
    if (!other || other.id===state.user.id) return json({error:"User not found."},404);
    const result=await createFriendRequest(state.user.id,other.id,env);
    if (result.status==="accepted") return json({ok:true,status:"accepted",message:"You are already friends."});
    if (!result.created && !result.requestedByMe) return json({error:"This user already sent you a request. Accept it in Requests."},409);
    if (!result.created) return json({error:"Friend request already sent."},409);
    return json({ok:true,status:"pending"},201);
  } catch { return json({error:"Could not send friend request."},503); }
}
export async function onRequestPatch({ request, env, params }) {
  try {
    const state=await guard(request,env,true);
    if (state.response) return state.response;
    const numericId=String(params?.numericId||"");
    const action=String((await request.json().catch(()=>({}))).action||"");
    if (!/^\d{1,18}$/.test(numericId) || !["accept","decline"].includes(action)) return json({error:"Invalid friend request action."},400);
    const other=await findUserByNumericId(numericId,env);
    if (!other) return json({error:"User not found."},404);
    const changed=await respondFriendRequest(state.user.id,other.id,action,env);
    return changed ? json({ok:true}) : json({error:"Incoming request not found."},404);
  } catch { return json({error:"Could not update friend request."},503); }
}
export async function onRequestDelete({ request, env, params }) {
  try {
    const state=await guard(request,env,true);
    if (state.response) return state.response;
    const numericId=String(params?.numericId||"");
    if (!/^\d{1,18}$/.test(numericId)) return json({error:"Invalid user ID."},400);
    const other=await findUserByNumericId(numericId,env);
    if (!other) return json({error:"User not found."},404);
    const removed=await removeFriendship(state.user.id,other.id,env);
    return removed ? json({ok:true,status:removed.status}) : json({error:"Friend or request not found."},404);
  } catch { return json({error:"Could not remove friend."},503); }
}
