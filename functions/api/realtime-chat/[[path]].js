import { getUser } from "../../_lib/auth.js";
import { ensureRealtimeChatSchema, chatQuery, safeChatUser } from "../../_lib/realtime-chat.js";
import { handleRealtimeChatExtra } from "./extras.js";
import { json, sameOrigin } from "../../_lib/http.js";

const clean = value => String(value ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMOJIS = new Set(["👍","❤️","😂","🎉","🔥","😮","😢","👀","👎"]);
const fail = (message, status=400) => json({error:message},status);

async function member(conversationId,userId,env) {
  const {rows}=await chatQuery(env,"SELECT role,last_read_at FROM realtime_chat_members WHERE conversation_id=$1 AND user_id=$2",[conversationId,userId]);
  return rows[0]||null;
}
async function publicUserByNumeric(numericId,env) {
  const {rows}=await chatQuery(env,`SELECT u.id,u.numeric_id,u.name,u.username,u.last_seen_at,(u.last_seen_at>now()-interval '2 minutes') AS online,p.display_name,p.bio,p.avatar_color
    FROM users_cloudphone u LEFT JOIN realtime_chat_profiles p ON p.user_id=u.id
    WHERE u.numeric_id=$1 LIMIT 1`,[numericId]);
  return rows[0]||null;
}
async function conversationPayload(id,userId,env) {
  const {rows}=await chatQuery(env,`SELECT c.id,c.kind,c.name,c.description,c.created_at,c.updated_at,
      m.role,m.last_read_at,
      CASE WHEN c.kind='direct' THEN (SELECT u.numeric_id FROM realtime_chat_members om JOIN users_cloudphone u ON u.id=om.user_id WHERE om.conversation_id=c.id AND om.user_id<>$2 LIMIT 1) END AS other_numeric_id,
      (SELECT count(*)::int FROM realtime_chat_messages x WHERE x.conversation_id=c.id AND x.sender_id<>$2 AND x.created_at>m.last_read_at AND x.deleted_at IS NULL) AS unread_count,
      (SELECT content FROM realtime_chat_messages x WHERE x.conversation_id=c.id ORDER BY x.created_at DESC LIMIT 1) AS last_message,
      (SELECT created_at FROM realtime_chat_messages x WHERE x.conversation_id=c.id ORDER BY x.created_at DESC LIMIT 1) AS last_message_at
    FROM realtime_chat_conversations c JOIN realtime_chat_members m ON m.conversation_id=c.id
    WHERE c.id=$1 AND m.user_id=$2`,[id,userId]);
  const row=rows[0]; if(!row)return null;
  let other=null;
  if(row.other_numeric_id) { const raw=await publicUserByNumeric(row.other_numeric_id,env); other=safeChatUser(raw); }
  let members=[];
  if(row.kind==="group") {
    const result=await chatQuery(env,`SELECT u.numeric_id,u.name,u.username,p.display_name,p.avatar_color
      FROM realtime_chat_members m JOIN users_cloudphone u ON u.id=m.user_id
      LEFT JOIN realtime_chat_profiles p ON p.user_id=u.id
      WHERE m.conversation_id=$1 ORDER BY CASE WHEN m.role='owner' THEN 0 ELSE 1 END,m.joined_at ASC`,[id]);
    members=result.rows.map(r=>({numericId:Number(r.numeric_id),name:r.display_name||r.name,username:r.username,avatarColor:r.avatar_color||"#5865f2"}));
  }
  return {id:row.id,kind:row.kind,name:row.name||other?.name||"Direct message",description:row.description,role:row.role,other,members,unreadCount:row.unread_count,lastMessage:row.last_message||"",lastMessageAt:row.last_message_at||row.updated_at,createdAt:row.created_at};
}
async function messagesFor(id,userId,env,before=null) {
  const args=[id]; let filter="";
  if(before){args.push(before);filter=" AND m.created_at < $2";}
  const meRows=await chatQuery(env,"SELECT numeric_id FROM users_cloudphone WHERE id=$1",[userId]);
  const myNumericId=String(meRows.rows[0]?.numeric_id||"");
  const {rows}=await chatQuery(env,`SELECT m.id,m.content,m.created_at,m.edited_at,m.deleted_at,m.reply_to_id,
      u.numeric_id AS sender_numeric_id,u.username AS sender_username,u.name AS sender_name,
      p.display_name AS sender_display_name,p.avatar_color,
      COALESCE((SELECT json_agg(json_build_object('emoji',r.emoji,'count',r.n,'mine',r.mine)) FROM (
        SELECT emoji,count(*)::int AS n,bool_or(user_id=$${args.length+1}) AS mine FROM realtime_chat_reactions WHERE message_id=m.id GROUP BY emoji
      ) r),'[]'::json) AS reactions,
      EXISTS(SELECT 1 FROM realtime_chat_dm_bookmarks bookmark WHERE bookmark.message_id=m.id AND bookmark.user_id=$${args.length+1}) AS is_bookmarked
    FROM realtime_chat_messages m JOIN users_cloudphone u ON u.id=m.sender_id
    LEFT JOIN realtime_chat_profiles p ON p.user_id=u.id
    WHERE m.conversation_id=$1 ${filter}
    ORDER BY m.created_at DESC,m.id DESC LIMIT 60`,[...args,userId]);
  return rows.reverse().map(r=>({id:r.id,content:r.deleted_at?"This message was deleted":r.content,deleted:Boolean(r.deleted_at),editedAt:r.edited_at,createdAt:r.created_at,replyToId:r.reply_to_id,sender:{numericId:Number(r.sender_numeric_id),username:r.sender_username,name:r.sender_display_name||r.sender_name,avatarColor:r.avatar_color||"#5865f2"},mine:String(r.sender_numeric_id)===myNumericId,reactions:r.reactions||[],isBookmarked:Boolean(r.is_bookmarked)}));
}
async function createDirect(a,b,env) {
  const low=[a.id,b.id].sort()[0], high=[a.id,b.id].sort()[1], key=low+":"+high;
  const {rows}=await chatQuery(env,`INSERT INTO realtime_chat_conversations(kind,dm_key)
    VALUES('direct',$1) ON CONFLICT(dm_key) DO UPDATE SET updated_at=realtime_chat_conversations.updated_at
    RETURNING id`,[key]);
  const id=rows[0].id;
  await chatQuery(env,`INSERT INTO realtime_chat_members(conversation_id,user_id,role)
    VALUES($1,$2,'member'),($1,$3,'member') ON CONFLICT DO NOTHING`,[id,a.id,b.id]);
  return id;
}

export async function onRequest({request,env,params={}}) {
  if(!["GET","HEAD"].includes(request.method)&&!sameOrigin(request))return fail("Request blocked.",403);
  const user=await getUser(request,env); if(!user)return fail("Sign in to use chat.",401);
  try {
    await ensureRealtimeChatSchema(env);
    const path=Array.isArray(params.path)?params.path:String(params.path||"").split("/").filter(Boolean);
    const method=request.method;
    const extra=await handleRealtimeChatExtra({request,env,user,path,method});
    if(extra)return extra;
    if(path.length===0 && method==="GET") {
      await chatQuery(env,"UPDATE users_cloudphone SET last_seen_at=now() WHERE id=$1 AND (last_seen_at IS NULL OR last_seen_at<now()-interval '30 seconds')",[user.id]);
      const q=clean(new URL(request.url).searchParams.get("q")).slice(0,40);
      const [convs,people]=await Promise.all([
        chatQuery(env,`SELECT id FROM realtime_chat_conversations c JOIN realtime_chat_members m ON m.conversation_id=c.id
          WHERE m.user_id=$1 ORDER BY c.updated_at DESC LIMIT 100`,[user.id]),
        chatQuery(env,`SELECT u.id,u.numeric_id,u.name,u.username,u.last_seen_at,p.display_name,p.bio,p.avatar_color
          FROM users_cloudphone u LEFT JOIN realtime_chat_profiles p ON p.user_id=u.id
          WHERE u.id<>$1 AND ($2='' OR u.username ILIKE '%'||$2||'%' OR u.name ILIKE '%'||$2||'%' OR u.numeric_id::text=$2)
          ORDER BY u.last_seen_at DESC NULLS LAST,u.created_at DESC LIMIT 50`,[user.id,q])
      ]);
      const conversations=(await Promise.all(convs.rows.map(x=>conversationPayload(x.id,user.id,env)))).filter(Boolean);
      return json({conversations,users:people.rows.map(safeChatUser),me:{numericId:Number(user.numeric_id),username:user.username,name:user.name}});
    }
    if(path[0]==="servers"&&path.length===1&&method==="GET") {
      const q=clean(new URL(request.url).searchParams.get("q")).slice(0,60);
      const {rows}=await chatQuery(env,"SELECT s.id,s.name,s.description,s.icon_color,s.created_at,s.is_public,s.is_locked,(SELECT count(*)::int FROM realtime_chat_server_members sm WHERE sm.server_id=s.id) AS member_count,EXISTS(SELECT 1 FROM realtime_chat_server_members mine WHERE mine.server_id=s.id AND mine.user_id=$1) AS joined FROM realtime_chat_servers s WHERE (s.is_public=true OR EXISTS(SELECT 1 FROM realtime_chat_server_members mine WHERE mine.server_id=s.id AND mine.user_id=$1)) AND ($2='' OR s.name ILIKE '%'||$2||'%' OR s.description ILIKE '%'||$2||'%') ORDER BY joined DESC,member_count DESC,s.created_at DESC LIMIT 100",[user.id,q]);
      return json({servers:rows});
    }
    if(path[0]==="servers"&&path.length===1&&method==="POST") {
      const body=await request.json().catch(()=>({})),name=clean(body.name),description=clean(body.description).slice(0,240);
      if(name.length<2||name.length>60)return fail("Server names must contain 2–60 characters.");
      const {rows}=await chatQuery(env,"WITH created AS (INSERT INTO realtime_chat_servers(name,description,owner_id) VALUES($1,$2,$3) RETURNING id,name,description,icon_color,created_at), joined AS (INSERT INTO realtime_chat_server_members(server_id,user_id,role) SELECT id,$3,'owner' FROM created RETURNING server_id), channel AS (INSERT INTO realtime_chat_channels(server_id,name,channel_type,topic,position,created_by) SELECT id,'general','text','Welcome to your new server',0,$3 FROM created RETURNING id,server_id) SELECT created.*,channel.id AS first_channel_id FROM created JOIN channel ON channel.server_id=created.id",[name,description,user.id]);
      return json({server:rows[0]},201);
    }
    if(path[0]==="servers"&&path.length===2&&method==="GET") {
      const id=path[1];if(!UUID.test(id))return fail("Invalid server.",404);
      const {rows}=await chatQuery(env,"SELECT s.id,s.name,s.description,s.icon_color,s.created_at,s.is_public,s.is_locked,m.role,(SELECT count(*)::int FROM realtime_chat_server_members sm WHERE sm.server_id=s.id) AS member_count FROM realtime_chat_servers s LEFT JOIN realtime_chat_server_members m ON m.server_id=s.id AND m.user_id=$2 WHERE s.id=$1 AND (s.is_public=true OR m.user_id IS NOT NULL)",[id,user.id]);
      if(!rows.length)return fail("Server not found.",404);
      const channels=await chatQuery(env,"SELECT c.id,c.name,c.channel_type,c.topic,c.description,c.position,c.category_id,c.is_private,c.is_nsfw,c.slow_mode_seconds,c.is_locked,COALESCE(pref.mode,'all') AS notification_mode,(SELECT COALESCE(json_agg(account.numeric_id ORDER BY access.joined_at),'[]'::json) FROM realtime_chat_channel_members access JOIN users_cloudphone account ON account.id=access.user_id WHERE access.channel_id=c.id) AS member_ids FROM realtime_chat_channels c LEFT JOIN realtime_chat_notification_overrides pref ON pref.channel_id=c.id AND pref.user_id=$2 WHERE c.server_id=$1 AND (c.is_private=false OR EXISTS(SELECT 1 FROM realtime_chat_server_members mine WHERE mine.server_id=c.server_id AND mine.user_id=$2 AND mine.role IN ('owner','admin')) OR EXISTS(SELECT 1 FROM realtime_chat_channel_members cm WHERE cm.channel_id=c.id AND cm.user_id=$2)) ORDER BY c.position,c.created_at",[id,user.id]);
      const people=rows[0].role?await chatQuery(env,"SELECT u.numeric_id,u.username,u.name,p.display_name,p.avatar_color,m.role,m.nickname,m.is_shadowbanned,m.timed_out_until,u.last_seen_at,(u.last_seen_at>now()-interval '2 minutes') AS online FROM realtime_chat_server_members m JOIN users_cloudphone u ON u.id=m.user_id LEFT JOIN realtime_chat_profiles p ON p.user_id=u.id WHERE m.server_id=$1 ORDER BY CASE WHEN m.role='owner' THEN 0 WHEN m.role='admin' THEN 1 ELSE 2 END,lower(COALESCE(p.display_name,u.name)),lower(u.username) LIMIT 200",[id]):{rows:[]};
      return json({server:{...rows[0],members:people.rows.map(person=>({...person,numeric_id:Number(person.numeric_id)}))},channels:channels.rows});
    }
    if(path[0]==="servers"&&path.length===3&&path[2]==="join"&&method==="POST") {
      const id=path[1];if(!UUID.test(id))return fail("Invalid server.");
      const {rows}=await chatQuery(env,"SELECT id,is_public FROM realtime_chat_servers WHERE id=$1",[id]);
      if(!rows.length||!rows[0].is_public)return fail("Server not found.",404);
      const ban=await chatQuery(env,"SELECT 1 FROM realtime_chat_server_bans WHERE server_id=$1 AND user_id=$2 AND (expires_at IS NULL OR expires_at>now())",[id,user.id]);
      if(ban.rows.length)return fail("You are banned from this server.",403);
      await chatQuery(env,"INSERT INTO realtime_chat_server_members(server_id,user_id,role) VALUES($1,$2,'member') ON CONFLICT DO NOTHING",[id,user.id]);
      return json({ok:true});
    }
    if(path[0]==="servers"&&path.length===3&&path[2]==="channels"&&method==="POST") {
      const id=path[1];if(!UUID.test(id))return fail("Invalid server.");
      const {rows:access}=await chatQuery(env,"SELECT role FROM realtime_chat_server_members WHERE server_id=$1 AND user_id=$2",[id,user.id]);
      if(!access.length)return fail("Join this server first.",403);
      if(!["owner","admin"].includes(access[0].role))return fail("Only server admins can create channels.",403);
      const body=await request.json().catch(()=>({})),name=clean(body.name).toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,""),type=["text","announcement"].includes(body.type)?body.type:"text",topic=clean(body.topic).slice(0,120),description=clean(body.description).slice(0,240),isPrivate=body.isPrivate===true,isNsfw=body.isNsfw===true,slowMode=Math.max(0,Math.min(21600,Math.trunc(Number(body.slowModeSeconds)||0))),categoryId=body.categoryId||null;
      if(name.length<2||name.length>40)return fail("Channel names must be 2–40 characters.");
      if(categoryId){if(!UUID.test(String(categoryId)))return fail("Choose a valid category.");const category=await chatQuery(env,"SELECT 1 FROM realtime_chat_categories WHERE id=$1 AND server_id=$2",[categoryId,id]);if(!category.rows.length)return fail("Category not found.",404);}
      const memberIds=[...new Set((Array.isArray(body.memberIds)?body.memberIds:[]).map(String))];
      if(memberIds.length>100||memberIds.some(value=>!/^\d{1,18}$/.test(value)))return fail("Choose valid channel members.");
      if(isPrivate&&memberIds.length){const valid=await chatQuery(env,"SELECT count(*)::int AS n FROM realtime_chat_server_members m JOIN users_cloudphone u ON u.id=m.user_id WHERE m.server_id=$1 AND u.numeric_id=ANY($2::bigint[])",[id,memberIds]);if(valid.rows[0].n!==memberIds.length)return fail("Private channels can only include current server members.",403);}
      const {rows}=await chatQuery(env,"INSERT INTO realtime_chat_channels(server_id,category_id,name,channel_type,topic,description,position,created_by,is_private,is_nsfw,slow_mode_seconds) VALUES($1,$2,$3,$4,$5,$6,(SELECT COALESCE(max(position),0)+1 FROM realtime_chat_channels WHERE server_id=$1),$7,$8,$9,$10) RETURNING id,name,channel_type,topic,description,position,category_id,is_private,is_nsfw,slow_mode_seconds,is_locked,created_at",[id,categoryId,name,type,topic,description,user.id,isPrivate,isNsfw,slowMode]);
      if(isPrivate){await chatQuery(env,"INSERT INTO realtime_chat_channel_members(channel_id,user_id,added_by) SELECT $1,m.user_id,$2 FROM realtime_chat_server_members m JOIN users_cloudphone u ON u.id=m.user_id WHERE m.server_id=$3 AND (u.id=$2 OR u.numeric_id=ANY($4::bigint[])) ON CONFLICT DO NOTHING",[rows[0].id,user.id,id,memberIds]);}
      await chatQuery(env,"INSERT INTO realtime_chat_audit_logs(server_id,actor_id,action,target_id,details) VALUES($1,$2,'channel_created',$3,jsonb_build_object('name',$4,'private',$5))",[id,user.id,rows[0].id,name,isPrivate]);
      return json({channel:rows[0]},201);
    }
    if(path[0]==="servers"&&path.length===5&&path[2]==="channels"&&path[4]==="messages"&&(method==="GET"||method==="POST")) {
      const serverId=path[1],channelId=path[3];if(!UUID.test(serverId)||!UUID.test(channelId))return fail("Invalid channel.",404);
      const {rows:access}=await chatQuery(env,"SELECT c.id,c.channel_type,c.is_private,c.is_locked,c.slow_mode_seconds,s.is_locked AS server_locked,m.role,m.is_shadowbanned,m.timed_out_until,EXISTS(SELECT 1 FROM realtime_chat_channel_members cm WHERE cm.channel_id=c.id AND cm.user_id=$3) AS channel_member FROM realtime_chat_channels c JOIN realtime_chat_servers s ON s.id=c.server_id JOIN realtime_chat_server_members m ON m.server_id=s.id AND m.user_id=$3 WHERE c.id=$2 AND c.server_id=$1",[serverId,channelId,user.id]);
      if(!access.length)return fail("Join this server to read its channels.",403);
      const isAdmin=["owner","admin"].includes(access[0].role);
      if(access[0].is_private&&!access[0].channel_member&&!isAdmin)return fail("This private channel is not available to you.",403);
      if(method==="GET") {
        const {rows}=await chatQuery(env,"SELECT m.id,m.content,m.created_at,m.edited_at,m.deleted_at,m.reply_to_id,u.numeric_id,u.username,u.name,p.display_name,p.avatar_color,EXISTS(SELECT 1 FROM realtime_chat_server_bookmarks bookmark WHERE bookmark.message_id=m.id AND bookmark.user_id=$2) AS is_bookmarked FROM realtime_chat_server_messages m JOIN users_cloudphone u ON u.id=m.sender_id LEFT JOIN realtime_chat_profiles p ON p.user_id=u.id WHERE m.channel_id=$1 AND (m.sender_id=$2 OR NOT EXISTS(SELECT 1 FROM realtime_chat_server_members shadow WHERE shadow.server_id=m.server_id AND shadow.user_id=m.sender_id AND shadow.is_shadowbanned=true)) ORDER BY m.created_at DESC,m.id DESC LIMIT 80",[channelId,user.id]);
        return json({messages:rows.reverse().map(r=>({id:r.id,content:r.deleted_at?"This message was deleted":r.content,deleted:Boolean(r.deleted_at),editedAt:r.edited_at,createdAt:r.created_at,replyToId:r.reply_to_id,mine:String(r.numeric_id)===String(user.numeric_id),isBookmarked:Boolean(r.is_bookmarked),sender:{numericId:Number(r.numeric_id),username:r.username,name:r.display_name||r.name,avatarColor:r.avatar_color||"#5865f2"}}))});
      }
      if((access[0].is_locked||access[0].server_locked)&&!isAdmin)return fail("This channel is locked for moderation.",423);
      if(access[0].channel_type==="announcement"&&!isAdmin)return fail("Only server moderators can post announcements.",403);
      if(access[0].timed_out_until&&new Date(access[0].timed_out_until).getTime()>Date.now()&&!isAdmin)return fail("You are temporarily timed out from this server.",403);
      const body=await request.json().catch(()=>({})),content=clean(body.content);
      if(!content||content.length>4000)return fail("Messages must contain 1–4000 characters.");
      const slowMode=Number(access[0].slow_mode_seconds||0);
      if(slowMode>0&&!isAdmin){const recent=await chatQuery(env,"SELECT 1 FROM realtime_chat_server_messages WHERE channel_id=$1 AND sender_id=$2 AND created_at>now()-($3::int*interval '1 second') LIMIT 1",[channelId,user.id,slowMode]);if(recent.rows.length)return fail("Slow mode is on. Wait before sending another message.",429);}
      const {rows:rate}=await chatQuery(env,"SELECT count(*)::int AS n FROM realtime_chat_server_messages WHERE sender_id=$1 AND created_at>now()-interval '10 seconds'",[user.id]);
      if(rate[0].n>=8)return fail("You're sending messages too quickly. Try again in a moment.",429);
      const {rows}=await chatQuery(env,"INSERT INTO realtime_chat_server_messages(server_id,channel_id,sender_id,content,reply_to_id) VALUES($1,$2,$3,$4,$5) RETURNING id,content,created_at",[serverId,channelId,user.id,content,UUID.test(body.replyToId||"")?body.replyToId:null]);
      return json({message:{id:rows[0].id,content:rows[0].content,createdAt:rows[0].created_at,mine:true,sender:{numericId:Number(user.numeric_id),name:user.name,username:user.username}}},201);
    }
    if(path[0]==="users"&&path.length===2&&method==="GET") {
      if(!/^\d{1,18}$/.test(path[1]))return fail("Invalid user ID.");
      const raw=await publicUserByNumeric(path[1],env); if(!raw)return fail("User not found.",404);
      const profile=safeChatUser(raw);
      const {rows}=await chatQuery(env,"SELECT count(*)::int AS groups FROM realtime_chat_members m JOIN realtime_chat_conversations c ON c.id=m.conversation_id WHERE m.user_id=$1 AND c.kind='group'",[raw.id]);
      return json({user:profile,sharedGroups:rows[0]?.groups||0});
    }
    if(path[0]==="dm"&&path.length===2&&(method==="GET"||method==="POST")) {
      if(!/^\d{1,18}$/.test(path[1]))return fail("Invalid user ID.");
      const target=await publicUserByNumeric(path[1],env); if(!target)return fail("User not found.",404);
      if(target.id===user.id)return fail("You cannot open a DM with yourself.");
      const id=await createDirect(user,target,env);
      if(method==="GET") {
        await chatQuery(env,"UPDATE realtime_chat_members SET last_read_at=now() WHERE conversation_id=$1 AND user_id=$2",[id,user.id]);
        const [conversation,messages]=await Promise.all([conversationPayload(id,user.id,env),messagesFor(id,user.id,env)]);
        return json({conversation,messages});
      }
      const body=await request.json().catch(()=>({}));
      const content=clean(body.content);
      if(!content||content.length>4000)return fail("Messages must contain 1–4000 characters.");
      const {rows:rate}=await chatQuery(env,"SELECT count(*)::int AS n FROM realtime_chat_messages WHERE sender_id=$1 AND created_at>now()-interval '10 seconds'",[user.id]);
      if(rate[0].n>=8)return fail("You're sending messages too quickly. Try again in a moment.",429);
      const {rows}=await chatQuery(env,"INSERT INTO realtime_chat_messages(conversation_id,sender_id,content,reply_to_id) VALUES($1,$2,$3,$4) RETURNING id,content,created_at",[id,user.id,content,UUID.test(body.replyToId||"")?body.replyToId:null]);
      await chatQuery(env,"UPDATE realtime_chat_conversations SET updated_at=now() WHERE id=$1",[id]);
      return json({message:{id:rows[0].id,content:rows[0].content,createdAt:rows[0].created_at,mine:true,sender:{numericId:Number(user.numeric_id),name:user.name,username:user.username}}},201);
    }
    if(path[0]==="groups"&&path.length===1&&method==="POST") {
      const body=await request.json().catch(()=>({})),name=clean(body.name),description=clean(body.description).slice(0,240);
      if(name.length<2||name.length>80)return fail("Group names must contain 2–80 characters.");
      const {rows}=await chatQuery(env,`WITH created AS (
        INSERT INTO realtime_chat_conversations(kind,name,description,owner_id) VALUES('group',$1,$2,$3) RETURNING id
      ), joined AS (
        INSERT INTO realtime_chat_members(conversation_id,user_id,role) SELECT id,$3,'owner' FROM created RETURNING conversation_id
      ) SELECT conversation_id AS id FROM joined`,[name,description,user.id]);
      const id=rows[0].id;
      return json({conversation:await conversationPayload(id,user.id,env)},201);
    }
    if(path[0]==="groups"&&path.length===3&&path[2]==="members"&&method==="POST") {
      const groupId=path[1]; if(!UUID.test(groupId))return fail("Invalid group.");
      const current=await member(groupId,user.id,env); if(!current)return fail("Group not found.",404);
      if(!["owner","admin"].includes(current.role))return fail("Only group admins can invite members.",403);
      const body=await request.json().catch(()=>({})),target=await publicUserByNumeric(body.numericId,env);
      if(!target)return fail("User not found.",404);
      const {rows:count}=await chatQuery(env,"SELECT count(*)::int AS n FROM realtime_chat_members WHERE conversation_id=$1",[groupId]);
      if(count[0].n>=50)return fail("Groups can have up to 50 members.");
      await chatQuery(env,"INSERT INTO realtime_chat_members(conversation_id,user_id,role) VALUES($1,$2,'member') ON CONFLICT DO NOTHING",[groupId,target.id]);
      return json({ok:true});
    }
    if(path[0]==="conversations"&&path.length===2&&method==="GET") {
      const id=path[1]; if(!UUID.test(id))return fail("Invalid conversation.");
      const access=await member(id,user.id,env); if(!access)return fail("Conversation not found.",404);
      const [conversation,messages]=await Promise.all([conversationPayload(id,user.id,env),messagesFor(id,user.id,env)]);
      await chatQuery(env,"UPDATE realtime_chat_members SET last_read_at=now() WHERE conversation_id=$1 AND user_id=$2",[id,user.id]);
      return json({conversation,messages,role:access.role});
    }
    if(path[0]==="conversations"&&path.length===3&&path[2]==="messages"&&method==="POST") {
      const id=path[1]; if(!UUID.test(id)||!await member(id,user.id,env))return fail("Conversation not found.",404);
      const body=await request.json().catch(()=>({})),content=clean(body.content);
      if(!content||content.length>4000)return fail("Messages must contain 1–4000 characters.");
      const {rows:rate}=await chatQuery(env,"SELECT count(*)::int AS n FROM realtime_chat_messages WHERE sender_id=$1 AND created_at>now()-interval '10 seconds'",[user.id]);
      if(rate[0].n>=8)return fail("You're sending messages too quickly. Try again in a moment.",429);
      const {rows}=await chatQuery(env,"INSERT INTO realtime_chat_messages(conversation_id,sender_id,content,reply_to_id) VALUES($1,$2,$3,$4) RETURNING id,content,created_at",[id,user.id,content,UUID.test(body.replyToId||"")?body.replyToId:null]);
      await chatQuery(env,"UPDATE realtime_chat_conversations SET updated_at=now() WHERE id=$1",[id]);
      return json({message:{id:rows[0].id,content:rows[0].content,createdAt:rows[0].created_at,mine:true,sender:{numericId:Number(user.numeric_id),name:user.name,username:user.username}}},201);
    }
    if(path[0]==="conversations"&&path.length===3&&path[2]==="read"&&method==="POST") {
      if(!UUID.test(path[1])||!await member(path[1],user.id,env))return fail("Conversation not found.",404);
      await chatQuery(env,"UPDATE realtime_chat_members SET last_read_at=now() WHERE conversation_id=$1 AND user_id=$2",[path[1],user.id]);return json({ok:true});
    }
    if(path[0]==="messages"&&path.length===2&&(method==="PATCH"||method==="DELETE")) {
      const id=path[1];if(!UUID.test(id))return fail("Message not found.",404);
      const serverScope=new URL(request.url).searchParams.get("scope")==="server";
      if(method==="PATCH"){
        const body=await request.json().catch(()=>({})),content=clean(body.content);
        if(!content||content.length>4000)return fail("Messages must contain 1–4000 characters.");
        const updated=serverScope
          ? await chatQuery(env,"UPDATE realtime_chat_server_messages message SET content=$1,edited_at=now() FROM realtime_chat_server_members member WHERE message.id=$2 AND message.sender_id=$3 AND message.deleted_at IS NULL AND member.server_id=message.server_id AND member.user_id=$3 AND EXISTS(SELECT 1 FROM realtime_chat_channels channel WHERE channel.id=message.channel_id AND (channel.is_private=false OR EXISTS(SELECT 1 FROM realtime_chat_channel_members access WHERE access.channel_id=channel.id AND access.user_id=$3) OR member.role IN ('owner','admin'))) RETURNING message.id,message.content,message.edited_at",[content,id,user.id])
          : await chatQuery(env,"UPDATE realtime_chat_messages message SET content=$1,edited_at=now() FROM realtime_chat_members member WHERE message.id=$2 AND message.sender_id=$3 AND message.deleted_at IS NULL AND member.conversation_id=message.conversation_id AND member.user_id=$3 RETURNING message.id,message.content,message.edited_at",[content,id,user.id]);
        if(!updated.rows.length)return fail("Message not found or you cannot edit it.",404);
        return json({message:updated.rows[0]});
      }
      const removed=serverScope
        ? await chatQuery(env,"UPDATE realtime_chat_server_messages message SET deleted_at=now(),content='Deleted message' FROM realtime_chat_server_members member WHERE message.id=$1 AND message.sender_id=$2 AND message.deleted_at IS NULL AND member.server_id=message.server_id AND member.user_id=$2 AND EXISTS(SELECT 1 FROM realtime_chat_channels channel WHERE channel.id=message.channel_id AND (channel.is_private=false OR EXISTS(SELECT 1 FROM realtime_chat_channel_members access WHERE access.channel_id=channel.id AND access.user_id=$2) OR member.role IN ('owner','admin')))",[id,user.id])
        : await chatQuery(env,"UPDATE realtime_chat_messages message SET deleted_at=now(),content='Deleted message' FROM realtime_chat_members member WHERE message.id=$1 AND message.sender_id=$2 AND message.deleted_at IS NULL AND member.conversation_id=message.conversation_id AND member.user_id=$2",[id,user.id]);
      return removed.rowCount?json({ok:true}):fail("Message not found or you cannot delete it.",404);
    }
    if(path[0]==="messages"&&path.length===3&&path[2]==="reactions"&&method==="POST") {
      const id=path[1];if(!UUID.test(id))return fail("Message not found.",404);
      const body=await request.json().catch(()=>({})),emoji=clean(body.emoji);
      if(!EMOJIS.has(emoji))return fail("That reaction is not supported.");
      const {rows}=await chatQuery(env,"SELECT m.conversation_id FROM realtime_chat_messages m JOIN realtime_chat_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$2 WHERE m.id=$1",[id,user.id]);
      if(!rows.length)return fail("Message not found.",404);
      const exists=await chatQuery(env,"SELECT 1 FROM realtime_chat_reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3",[id,user.id,emoji]);
      if(exists.rowCount)await chatQuery(env,"DELETE FROM realtime_chat_reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3",[id,user.id,emoji]);
      else await chatQuery(env,"INSERT INTO realtime_chat_reactions(message_id,user_id,emoji) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[id,user.id,emoji]);
      return json({ok:true});
    }
    return fail("Not found.",404);
  } catch(error) {
    return json({error:"Chat is temporarily unavailable. Please try again."},503);
  }
}

export const onRequestGet=ctx=>onRequest({...ctx,request:ctx.request});
export const onRequestPost=ctx=>onRequest({...ctx,request:ctx.request});
export const onRequestPatch=ctx=>onRequest({...ctx,request:ctx.request});
export const onRequestDelete=ctx=>onRequest({...ctx,request:ctx.request});
