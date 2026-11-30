"use client";
import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import "./realtime-chat.css";

const api=(path,options={})=>fetch("/api/realtime-chat"+path,{cache:"no-store",...options,headers:{"content-type":"application/json",...(options.headers||{})}});
const avatarText=p=>(p?.name||p?.username||"U").trim().slice(0,1).toUpperCase();
const time=t=>t?new Date(t).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):"";
const dateLabel=t=>{const d=new Date(t),n=new Date();return d.toDateString()===n.toDateString()?"Today":d.toLocaleDateString([],{month:"short",day:"numeric",year:d.getFullYear()===n.getFullYear()?undefined:"numeric"});};
const safeError=async r=>(await r.json().catch(()=>({}))).error||"Something went wrong. Please try again.";
function Avatar({person,size="normal",online=false}){return <span className={"rc-avatar rc-avatar-"+size} style={{"--avatar":person?.avatarColor||"#5865f2"}}>{avatarText(person)}{online&&<i/>}</span>;}
function Icon({children}){return <span className="rc-icon" aria-hidden="true">{children}</span>;}

export default function RealtimeChat({profileId=null}){
 const [me,setMe]=useState(null),[conversations,setConversations]=useState([]),[users,setUsers]=useState([]);
 const [active,setActive]=useState(null),[messages,setMessages]=useState([]),[profile,setProfile]=useState(null);
 const [query,setQuery]=useState(""),[draft,setDraft]=useState(""),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [showSidebar,setShowSidebar]=useState(true),[showDetails,setShowDetails]=useState(false),[showCreate,setShowCreate]=useState(false),[showInvite,setShowInvite]=useState(false);
 const [groupName,setGroupName]=useState(""),[groupDescription,setGroupDescription]=useState(""),[inviteId,setInviteId]=useState("");
 const [replyTo,setReplyTo]=useState(null),[editing,setEditing]=useState(null),[mobileMenu,setMobileMenu]=useState(false);
 const listRef=useRef(null),pollRef=useRef(false),bottomRef=useRef(null),activeRef=useRef(null);
 activeRef.current=active;

 const loadHome=useCallback(async(search="")=>{
   const r=await api("/?q="+encodeURIComponent(search));
   if(r.status===401){location.replace("/cloudphone/login");return;}
   const data=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(data.error||"Unable to load chat.");
   setMe(data.me);setConversations(data.conversations||[]);setUsers(data.users||[]);
 },[]);
 const loadConversation=useCallback(async item=>{
   if(!item)return;
   const url=item.kind==="direct"&&item.other?"/dm/"+item.other.numericId:"/conversations/"+item.id;
   const r=await api(url);const data=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(data.error||"Unable to open conversation.");
   setActive(data.conversation);setMessages(data.messages||[]);setProfile(data.conversation?.other||null);
   setReplyTo(null);setEditing(null);
 },[]);
 const openUser=useCallback(async person=>{
   if(!person?.numericId)return;
   setError("");setBusy(true);
   try{
     const r=await api("/dm/"+person.numericId);const data=await r.json().catch(()=>({}));
     if(!r.ok)throw new Error(data.error||"Unable to open direct message.");
     setActive(data.conversation);setMessages(data.messages||[]);setProfile(person);setShowSidebar(false);setShowDetails(false);
     history.pushState({},"","/chat/users/"+person.numericId);
     await loadHome(query);
   }catch(e){setError(e.message);}finally{setBusy(false);}
 },[loadHome,query]);
 const openConversation=useCallback(async item=>{
   setError("");setBusy(true);
   try{await loadConversation(item);setShowSidebar(false);setShowDetails(false);history.pushState({},"",item.kind==="direct"&&item.other?"/chat/users/"+item.other.numericId:"/chat/?group="+item.id);await api("/conversations/"+item.id+"/read",{method:"POST"}).catch(()=>{});await loadHome(query);}
   catch(e){setError(e.message);}finally{setBusy(false);}
 },[loadConversation,loadHome,query]);

 useEffect(()=>{let live=true;(async()=>{try{await loadHome("");if(profileId){const r=await api("/users/"+profileId);const d=await r.json().catch(()=>({}));if(r.ok&&live){setProfile(d.user);await openUser(d.user);}}}catch(e){if(live)setError(e.message);}finally{if(live)setLoading(false);}})();return()=>{live=false;};},[]);
 useEffect(()=>{const timer=setTimeout(()=>{loadHome(query).catch(e=>setError(e.message));},220);return()=>clearTimeout(timer);},[query,loadHome]);
 useEffect(()=>{
   const tick=async()=>{if(pollRef.current||document.hidden)return;pollRef.current=true;try{
     await loadHome(query);
     const current=activeRef.current;if(current){const url=current.kind==="direct"&&current.other?"/dm/"+current.other.numericId:"/conversations/"+current.id;const r=await api(url);if(r.ok){const d=await r.json();setMessages(old=>{const incoming=d.messages||[];if(old.length===incoming.length&&old.every((m,i)=>m.id===incoming[i].id&&m.content===incoming[i].content&&JSON.stringify(m.reactions)===JSON.stringify(incoming[i].reactions)))return old;return incoming;});setActive(d.conversation);}}
   }catch{}finally{pollRef.current=false;}};
   const timer=setInterval(tick,4000);return()=>clearInterval(timer);
 },[loadHome,query]);
 useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:"smooth",block:"end"});},[messages.length]);
 useEffect(()=>{const pop=()=>{const m=location.pathname.match(/^\/chat\/users\/(\d+)\/?$/);if(m){api("/dm/"+m[1]).then(r=>r.json()).then(d=>{if(d.conversation){setActive(d.conversation);setMessages(d.messages||[]);setProfile(d.conversation.other);setShowSidebar(false);}}).catch(()=>{});}else{setActive(null);setMessages([]);setProfile(null);setShowSidebar(true);}};window.addEventListener("popstate",pop);return()=>window.removeEventListener("popstate",pop);},[]);

 const groupedMessages=useMemo(()=>{let last="";return messages.map(m=>{const label=dateLabel(m.createdAt),show=label!==last;last=label;return {...m,showDate:show,dateText:label};});},[messages]);
 const send=async e=>{e?.preventDefault();const content=draft.trim();if(!content||!active||busy)return;setBusy(true);setError("");try{const r=await api("/conversations/"+active.id+"/messages",{method:"POST",body:JSON.stringify({content,replyToId:replyTo?.id})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Message could not be sent.");setMessages(old=>[...old,d.message]);setDraft("");setReplyTo(null);await loadHome(query);}catch(e){setError(e.message);}finally{setBusy(false);}};
 const createGroup=async e=>{e.preventDefault();if(groupName.trim().length<2)return;setBusy(true);try{const r=await api("/groups",{method:"POST",body:JSON.stringify({name:groupName,description:groupDescription})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Could not create group.");setShowCreate(false);setGroupName("");setGroupDescription("");await loadHome(query);await openConversation(d.conversation);}catch(e){setError(e.message);}finally{setBusy(false);}};
 const invite=async e=>{e.preventDefault();if(!active||!inviteId.trim())return;setBusy(true);try{const r=await api("/groups/"+active.id+"/members",{method:"POST",body:JSON.stringify({numericId:inviteId.trim()})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Could not add member.");setShowInvite(false);setInviteId("");await loadConversation(active);setError("Member added to group.");}catch(e){setError(e.message);}finally{setBusy(false);}};
 const react=async(message,emoji)=>{try{const r=await api("/messages/"+message.id+"/reactions",{method:"POST",body:JSON.stringify({emoji})});if(!r.ok)throw new Error(await safeError(r));const url=active.kind==="direct"&&active.other?"/dm/"+active.other.numericId:"/conversations/"+active.id;const d=await (await api(url)).json();setMessages(d.messages||[]);}catch(e){setError(e.message);}};
 const editMessage=async message=>{const content=window.prompt("Edit message",message.content);if(content===null||!content.trim())return;try{const r=await api("/messages/"+message.id,{method:"PATCH",body:JSON.stringify({content})});if(!r.ok)throw new Error(await safeError(r));setMessages(old=>old.map(m=>m.id===message.id?{...m,content,editedAt:new Date().toISOString()}:m));}catch(e){setError(e.message);}};
 const deleteMessage=async message=>{if(!window.confirm("Delete this message?"))return;try{const r=await api("/messages/"+message.id,{method:"DELETE"});if(!r.ok)throw new Error(await safeError(r));setMessages(old=>old.map(m=>m.id===message.id?{...m,content:"This message was deleted",deleted:true}:m));}catch(e){setError(e.message);}};
 const startHome=()=>{setActive(null);setMessages([]);setProfile(null);setShowSidebar(true);history.pushState({},"","/chat/");};
 const title=active?.kind==="group"?active.name:active?.other?.name||profile?.name||"Direct messages";
 const isGroup=active?.kind==="group";
 const canInvite=isGroup&&["owner","admin"].includes(active.role);

 if(loading)return <main className="rc-loading"><div className="rc-loader"/><span>Loading conversations…</span></main>;
 return <main className="realtime-chat-app">
  <aside className={"rc-sidebar "+(showSidebar?"rc-sidebar-open":"")}>
   <div className="rc-brand"><button className="rc-brand-mark" onClick={startHome}>N</button><div><b>Messages</b><small>Community chat</small></div><button className="rc-mobile-close" onClick={()=>setShowSidebar(false)}>×</button></div>
   <div className="rc-side-search"><Icon>⌕</Icon><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find people or chats"/></div>
   <div className="rc-side-scroll">
    <div className="rc-section-label">MESSAGES <button onClick={()=>setShowCreate(true)} title="Create group">＋</button></div>
    {conversations.length===0&&<div className="rc-side-empty">No conversations yet. Find someone below to start chatting.</div>}
    {conversations.map(c=><button key={c.id} className={"rc-conversation "+(active?.id===c.id?"selected":"")} onClick={()=>openConversation(c)}>
      {c.kind==="group"?<span className="rc-group-avatar">#</span>:<Avatar person={c.other||{name:c.name}}/>}
      <span className="rc-conv-copy"><b>{c.name}</b><small>{c.lastMessage|| (c.kind==="group"?"Group conversation":"Start a conversation")}</small></span>
      <span className="rc-conv-meta">{c.lastMessageAt&&<small>{time(c.lastMessageAt)}</small>}{c.unreadCount>0&&<i>{c.unreadCount>99?"99+":c.unreadCount}</i>}</span>
    </button>)}
    <div className="rc-section-label rc-people-label">DISCOVER PEOPLE <span>{users.length}</span></div>
    {users.map(p=><button className="rc-person" key={p.numericId} onClick={()=>openUser(p)}><Avatar person={p} online={p.online}/><span><b>{p.name}</b><small>@{p.username} · #{p.numericId}</small></span><Icon>›</Icon></button>)}
    {users.length===0&&<div className="rc-side-empty">No matching users found.</div>}
   </div>
   <div className="rc-account"><Avatar person={me||{name:"You"}}/><span><b>{me?.name||"Your account"}</b><small>#{me?.numericId||""}</small></span><button onClick={()=>location.href="/cloudphone"} title="Open Cloud Phone">↗</button></div>
  </aside>
  <section className="rc-main">
   <header className="rc-topbar"><button className="rc-mobile-menu" onClick={()=>setShowSidebar(true)}>☰</button>{active?<><Avatar person={isGroup?{name:active.name}:active.other||profile}/><div className="rc-top-title"><b>{title}</b><small>{isGroup?"Group conversation":"Direct message"}{active.other?.online?" · Online":""}</small></div><div className="rc-top-actions">{canInvite&&<button onClick={()=>setShowInvite(true)}>＋ Add people</button>}<button onClick={()=>setShowDetails(v=>!v)} title="Conversation details">ⓘ</button></div></>:<div className="rc-top-title"><b>Your messages</b><small>Pick a conversation or find someone to chat with</small></div>}</header>
   {error&&<div className="rc-alert" role="status">{error}<button onClick={()=>setError("")}>×</button></div>}
   {!active?<div className="rc-welcome"><div className="rc-welcome-art"><span>✦</span><i/><i/><i/></div><h1>Your space to talk.</h1><p>Start a direct conversation, create a group, and keep in touch with your community.</p><div className="rc-welcome-actions"><button className="rc-primary" onClick={()=>document.querySelector(".rc-side-search input")?.focus()}>Find people</button><button className="rc-secondary" onClick={()=>setShowCreate(true)}>＋ Create a group</button></div><div className="rc-feature-row"><span>⚡ Realtime chat</span><span>♡ Reactions</span><span>↗ Group conversations</span></div></div>:
   <><div className="rc-message-scroll" ref={listRef}>{groupedMessages.map((m,i)=><React.Fragment key={m.id}>{m.showDate&&<div className="rc-date-divider"><span>{m.dateText}</span></div>}<article className={"rc-message "+(m.mine?"mine":"")}>
     {!m.mine&&<Avatar person={m.sender} size="small"/>}<div className="rc-message-body"><div className="rc-message-meta"><b>{m.mine?"You":m.sender?.name||m.sender?.username}</b><time>{time(m.createdAt)} {m.editedAt?"· edited":""}</time></div>
      <div className={"rc-bubble "+(m.deleted?"deleted":"")}>{m.content}</div>
      {m.replyToId&&<small className="rc-reply-label">↪ Reply</small>}
      <div className="rc-message-tools">{!m.deleted&&<><button onClick={()=>setReplyTo(m)} title="Reply">↩</button><button onClick={()=>react(m,"❤️")} title="React">♡</button>{m.mine&&<><button onClick={()=>editMessage(m)} title="Edit">✎</button><button onClick={()=>deleteMessage(m)} title="Delete">⌫</button></>}</>}</div>
      {m.reactions?.length>0&&<div className="rc-reactions">{m.reactions.map(r=><button key={r.emoji} className={r.mine?"on":""} onClick={()=>react(m,r.emoji)}>{r.emoji} {r.count}</button>)}</div>}
     </div></article></React.Fragment>)}<div ref={bottomRef}/></div>
    <form className="rc-composer" onSubmit={send}>{replyTo&&<div className="rc-replying">Replying to {replyTo.sender?.name||"message"}: {replyTo.content.slice(0,90)}<button type="button" onClick={()=>setReplyTo(null)}>×</button></div>}<div className="rc-compose-row"><button type="button" className="rc-attach" title="Insert a smile" onClick={()=>setDraft(v=>v+" 😊")}>☺</button><textarea value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}}} maxLength={4000} rows={1} placeholder={"Message "+title+"…"} aria-label="Message text"/><span className="rc-char-count">{draft.length>3500?draft.length+"/4000":""}</span><button className="rc-send" disabled={!draft.trim()||busy} type="submit">➤</button></div><small>Enter to send · Shift + Enter for a new line</small></form>
   </>}
  </section>
  {showDetails&&active&&<aside className="rc-details"><button className="rc-details-close" onClick={()=>setShowDetails(false)}>×</button><div className="rc-details-hero">{isGroup?<span className="rc-group-avatar large">#</span>:<Avatar person={active.other||profile} size="large"/>}<h3>{title}</h3><small>{isGroup?"Group conversation":"Direct message"}</small></div>{!isGroup&&<><p>{profile?.bio||"This member hasn't added a bio yet."}</p><div className="rc-detail-note">Public ID · #{profile?.numericId||active.other?.numericId}</div></>}{isGroup&&<><p>{active.description||"A place for this group to talk."}</p><div className="rc-member-list"><b>Members · {active.members?.length||0}</b>{(active.members||[]).map(member=><div key={member.numericId}><Avatar person={member} size="small"/><span>{member.name}<small>#{member.numericId}</small></span></div>)}</div>{canInvite&&<button className="rc-primary full" onClick={()=>setShowInvite(true)}>＋ Add people</button>}</>}<div className="rc-detail-note">Messages in this chat are private to its participants.</div></aside>}
  </section>
  {showCreate&&<div className="rc-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setShowCreate(false);}}><form className="rc-modal" onSubmit={createGroup}><button type="button" className="rc-modal-x" onClick={()=>setShowCreate(false)}>×</button><span className="rc-modal-icon">#</span><h2>Create a group</h2><p>Start a group conversation and invite people to join.</p><label>Group name<input autoFocus value={groupName} onChange={e=>setGroupName(e.target.value)} maxLength={80} minLength={2} required placeholder="e.g. Game night"/></label><label>Description <small>Optional</small><textarea value={groupDescription} onChange={e=>setGroupDescription(e.target.value)} maxLength={240} placeholder="What's this group about?"/></label><button className="rc-primary full" disabled={busy||groupName.trim().length<2}>Create group</button></form></div>}
  {showInvite&&<div className="rc-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setShowInvite(false);}}><form className="rc-modal" onSubmit={invite}><button type="button" className="rc-modal-x" onClick={()=>setShowInvite(false)}>×</button><span className="rc-modal-icon">＋</span><h2>Invite to group</h2><p>Enter the public user ID of the person to add.</p><label>User ID<input autoFocus value={inviteId} onChange={e=>setInviteId(e.target.value.replace(/\D/g,"").slice(0,18))} inputMode="numeric" required placeholder="e.g. 28484848"/></label><button className="rc-primary full" disabled={busy||!inviteId}>Add member</button></form></div>}
 </main>;
}
