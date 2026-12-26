"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { pushSpaRoute } from "./spa-navigation.js";
import { reportClientIssue } from "./client-issue-feed.js";

const api = (url, options) => fetch(url, { cache: "no-store", ...options });
const isRecord = value => value && typeof value === "object" && !Array.isArray(value);
const isRecordList = value => Array.isArray(value) && value.every(isRecord);
const isPersonList = value => isRecordList(value) && value.every(person => typeof person.numericId === "string" || Number.isSafeInteger(person.numericId));
const sameMessage = (a,b) => a.id===b.id && a.content===b.content && a.deleted===b.deleted && a.editedAt===b.editedAt && a.seenAt===b.seenAt;
const mergeMessages = (oldItems, incoming) => {
  const byId = new Map(oldItems.map(item => [item.id,item]));
  for (const item of incoming) {
    const old=byId.get(item.id);
    if (!old || !sameMessage(old,item)) byId.set(item.id,item);
  }
  const next=[...byId.values()].sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt));
  return next.length===oldItems.length && next.every((item,index)=>item===oldItems[index]) ? oldItems : next;
};
const lastOnline = value => {
  if (!value) return "Last online: unknown";
  const date=new Date(value);
  if (Number.isNaN(date.getTime())) return "Last online: unknown";
  return "Last online " + date.toLocaleString([], {dateStyle:"medium",timeStyle:"short"});
};
const clock = value => value ? new Date(value).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}) : "";
const personName = person => person?.name || person?.username || "User";
const pushKeyBytes = value => {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const raw = atob((value + padding).replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(raw, char => char.charCodeAt(0));
};

export default function UsersChat({user,initialUserId=null,onToast=()=>{},routeBase="/user",onSessionExpired=null}) {
  const routeBasePath = routeBase === "/chat" ? "/chat" : "/cloudphone";
  const profilePath = useCallback(numericId => routeBase === "/chat"
    ? `/chat/users/${encodeURIComponent(numericId)}`
    : `/user/${encodeURIComponent(numericId)}/chat`, [routeBase]);
  const cloudPhoneLoginUrl = useCallback(() => {
    const isNishChat = routeBase === "/chat";
    const next = isNishChat ? `${location.pathname}${location.search}` : "/cloudphone";
    const loginPath = "/home/account/login";
    return loginPath + "?next=" + encodeURIComponent(next);
  }, [routeBase]);
  const handleSessionExpired = useCallback(() => {
    if (typeof onSessionExpired === "function") onSessionExpired();
    else location.replace(cloudPhoneLoginUrl());
  }, [cloudPhoneLoginUrl, onSessionExpired]);
  const [users,setUsers]=useState([]);
  const [friendData,setFriendData]=useState({friends:[],incomingRequests:[],outgoingRequests:[]});
  const [messageRequests,setMessageRequests]=useState([]);
  const [chatAccess,setChatAccess]=useState({canReply:true,incomingMessageRequest:false,messageRequestStatus:null});
  const [pushEnabled,setPushEnabled]=useState(false);
  const [pushBusy,setPushBusy]=useState(false);
  const [section,setSection]=useState("all");
  const [search,setSearch]=useState("");
  const [activeId,setActiveId]=useState(initialUserId?String(initialUserId):null);
  const [activeUser,setActiveUser]=useState(null);
  const [messages,setMessages]=useState([]);
  const [draft,setDraft]=useState("");
  const [hasMore,setHasMore]=useState(false);
  const [loadingMore,setLoadingMore]=useState(false);
  const [sending,setSending]=useState(false);
  const [loading,setLoading]=useState(false);
  const [loadError,setLoadError]=useState("");
  const [editingId,setEditingId]=useState(null);
  const [editText,setEditText]=useState("");
  const [friendBusy,setFriendBusy]=useState({});
  const paneRef=useRef(null);
  const cursorRef=useRef(null);
  const initialLoadedRef=useRef(false);
  const inFlightRef=useRef(false);
  const activeRef=useRef(activeId);
  const fetchMessagesRef=useRef(null);
  activeRef.current=activeId;

  const loadDirectory=useCallback(async()=>{
    const [userResponse,friendResponse,requestResponse]=await Promise.all([api("/api/users"),api("/api/friends"),api("/api/message-requests")]);
    if(userResponse.status===401 || friendResponse.status===401 || requestResponse.status===401){handleSessionExpired();return;}
    if(!userResponse.ok || !friendResponse.ok || !requestResponse.ok){reportClientIssue("nish_chat","service_unavailable");return;}
    const [userData,friendJson,requestJson]=await Promise.all([
      userResponse.json().catch(()=>({})),friendResponse.json().catch(()=>({})),requestResponse.json().catch(()=>({}))
    ]);
    if(!isPersonList(userData.users) || !isPersonList(friendJson.friends) || !isPersonList(friendJson.incomingRequests) || !isPersonList(friendJson.outgoingRequests) || !isPersonList(requestJson.requests)){
      reportClientIssue("nish_chat","service_unavailable");
      return;
    }
    setUsers(userData.users);
    setFriendData({friends:friendJson.friends,incomingRequests:friendJson.incomingRequests,outgoingRequests:friendJson.outgoingRequests});
    setMessageRequests(requestJson.requests);
  },[handleSessionExpired,onToast]);

  useEffect(()=>{
    loadDirectory();
    const timer=setInterval(()=>{if(!document.hidden)loadDirectory();},20000);
    return()=>clearInterval(timer);
  },[loadDirectory]);

  useEffect(()=>{
    if(!("serviceWorker" in navigator))return;
    navigator.serviceWorker.register("/sw.js").then(registration=>registration.pushManager.getSubscription())
      .then(subscription=>{if(subscription)setPushEnabled(true);}).catch(()=>{});
  },[]);

  const openChat=useCallback(person=>{
    const id=String(person.numericId);
    setActiveId(id);setActiveUser(person);setMessages([]);setHasMore(false);setLoadError("");
    const pendingRequest=messageRequests.some(item=>String(item.numericId)===id);
    setChatAccess({canReply:!pendingRequest,incomingMessageRequest:pendingRequest,messageRequestStatus:pendingRequest?"pending":null});
    cursorRef.current=null;initialLoadedRef.current=false;inFlightRef.current=false;setEditingId(null);
    pushSpaRoute({ chat: true }, profilePath(id));
  },[messageRequests,profilePath]);

  const backToUsers=useCallback(()=>{
    setActiveId(null);setActiveUser(null);setMessages([]);setDraft("");setLoadError("");
    cursorRef.current=null;initialLoadedRef.current=false;pushSpaRoute({},routeBasePath);
  },[routeBasePath]);

  useEffect(()=>{
    const onPop=()=>{
      const match=routeBase === "/chat"
        ? location.pathname.match(/^\/chat\/users\/(\d+)\/?$/)
        : location.pathname.match(/^\/user\/(\d+)\/chat\/?$/);
      setActiveId(match?match[1]:null);
      if(!match)setActiveUser(null);
    };
    window.addEventListener("popstate",onPop);
    return()=>window.removeEventListener("popstate",onPop);
  },[routeBase]);

  const fetchMessages=useCallback(async older=>{
    const id=activeRef.current;
    if(!id || inFlightRef.current || (older && !cursorRef.current))return;
    inFlightRef.current=true;
    const firstLoad=!older&&!initialLoadedRef.current;
    if(firstLoad){setLoading(true);setLoadError("");}
    if(older)setLoadingMore(true);
    const pane=paneRef.current,oldHeight=pane?.scrollHeight||0,oldTop=pane?.scrollTop||0;
    const cursor=cursorRef.current;
    const query=older&&cursor?"?before="+encodeURIComponent(cursor.before)+"&beforeId="+encodeURIComponent(cursor.beforeId):"";
    try{
      const response=await api("/api/users/"+encodeURIComponent(id)+"/chat"+query);
      const data=await response.json().catch(()=>({}));
      if(!response.ok){
        if(response.status===401)handleSessionExpired();
        else if(response.status===404)onToast("warn",data.error||"This user account could not be found.");
        else if(firstLoad)setLoadError(data.error||"Could not load this conversation. Tap Retry.");
        return;
      }
      if(!Array.isArray(data.messages) || !data.messages.every(message => isRecord(message) && typeof message.id === "string" && typeof message.content === "string")){
        reportClientIssue("nish_chat","service_unavailable");
        if(firstLoad)setLoadError("The conversation service returned an unavailable response. Tap Retry later.");
        return;
      }
      if(String(activeRef.current)!==String(id))return;
      if(data.user)setActiveUser(data.user);
      if(!older)setChatAccess({canReply:data.canReply!==false,incomingMessageRequest:Boolean(data.incomingMessageRequest),messageRequestStatus:data.messageRequestStatus||null});
      setMessages(previous=>older?mergeMessages(data.messages||[],previous):mergeMessages(previous,data.messages||[]));
      if(older||firstLoad){
        setHasMore(Boolean(data.hasMore));
        cursorRef.current=data.nextCursor||null;
        if(!older)initialLoadedRef.current=true;
      }
      setLoadError("");
      requestAnimationFrame(()=>{
        if(!paneRef.current)return;
        if(older)paneRef.current.scrollTop=paneRef.current.scrollHeight-oldHeight+oldTop;
        else if(firstLoad || paneRef.current.scrollHeight-paneRef.current.scrollTop-paneRef.current.clientHeight<150)
          paneRef.current.scrollTop=paneRef.current.scrollHeight;
      });
    }catch{
      if(firstLoad)setLoadError("Connection failed. Tap Retry to load messages.");
    }finally{
      inFlightRef.current=false;
      if(firstLoad)setLoading(false);
      setLoadingMore(false);
    }
  },[handleSessionExpired,onToast]);

  fetchMessagesRef.current=fetchMessages;
  useEffect(()=>{
    if(!activeId)return;
    setMessages([]);setHasMore(false);setLoadError("");cursorRef.current=null;
    initialLoadedRef.current=false;inFlightRef.current=false;
    fetchMessagesRef.current(false);
    const timer=setInterval(()=>{if(!document.hidden)fetchMessagesRef.current(false);},4000);
    return()=>clearInterval(timer);
  },[activeId]);

  async function sendMessage(event){
    event.preventDefault();
    const content=draft.trim();
    if(!content||sending||!activeId)return;
    setSending(true);
    try{
      const response=await api("/api/users/"+encodeURIComponent(activeId)+"/chat",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({content})
      });
      const data=await response.json().catch(()=>({}));
      if(response.status===401){handleSessionExpired();return;}
      if(!response.ok){onToast("warn",data.error||"Message could not be sent.");return;}
      if(data.messageRequestStatus)setChatAccess(current=>({...current,canReply:true,messageRequestStatus:data.messageRequestStatus}));
      setMessages(previous=>mergeMessages(previous,[data.message]));
      setDraft("");
      requestAnimationFrame(()=>{if(paneRef.current)paneRef.current.scrollTop=paneRef.current.scrollHeight;});
    }catch{onToast("warn","Could not send the message. Please try again.");}
    finally{setSending(false);}
  }

  async function saveEdit(message){
    const content=editText.trim();if(!content)return;
    const response=await api("/api/chat/"+encodeURIComponent(message.id),{
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({content})
    });
    const data=await response.json().catch(()=>({}));
    if(response.status===401){handleSessionExpired();return;}
    if(!response.ok){onToast("warn",data.error||"Could not edit message.");return;}
    setMessages(previous=>previous.map(item=>item.id===message.id?data.message:item));
    setEditingId(null);setEditText("");
  }

  async function removeMessage(message){
    if(!confirm("Delete this message for both users?"))return;
    const response=await api("/api/chat/"+encodeURIComponent(message.id),{method:"DELETE"});
    const data=await response.json().catch(()=>({}));
    if(response.status===401){handleSessionExpired();return;}
    if(!response.ok){onToast("warn",data.error||"Could not delete message.");return;}
    setMessages(previous=>previous.map(item=>item.id===message.id?{...item,content:"",deleted:true,seenAt:null}:item));
  }


  async function enablePush(){
    if(pushBusy)return;
    setPushBusy(true);
    try{
      if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)){
        onToast("warn","This browser does not support web push notifications.");return;
      }
      const permission=await Notification.requestPermission();
      if(permission!=="granted"){onToast("warn","Allow notifications in your browser settings to enable friend alerts.");return;}
      const keyResponse=await api("/api/push");
      const keyData=await keyResponse.json().catch(()=>({}));
      if(keyResponse.status===401){handleSessionExpired();return;}
      if(!keyResponse.ok||!keyData.publicKey){onToast("warn",keyData.error||"Push notifications are not configured on the server yet.");return;}
      const registration=await navigator.serviceWorker.register("/sw.js");
      let subscription=await registration.pushManager.getSubscription();
      if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushKeyBytes(keyData.publicKey)});
      const response=await api("/api/push",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(subscription)});
      const data=await response.json().catch(()=>({}));
      if(response.status===401){handleSessionExpired();return;}
      if(!response.ok){onToast("warn",data.error||"Could not enable notifications.");return;}
      setPushEnabled(true);onToast("ok","Friend message notifications enabled.");
    }catch{onToast("warn","Could not enable notifications on this browser.");}
    finally{setPushBusy(false);}
  }

  async function respondMessageRequest(numericId,action){
    const response=await api("/api/message-requests/"+encodeURIComponent(numericId),{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action})
    });
    const data=await response.json().catch(()=>({}));
    if(response.status===401){handleSessionExpired();return;}
    if(!response.ok){onToast("warn",data.error||"Could not update message request.");return;}
    if(String(activeId)===String(numericId)){
      setChatAccess({canReply:action==="accept",incomingMessageRequest:false,messageRequestStatus:action==="accept"?"accepted":"declined"});
      if(action==="decline"){backToUsers();}
      else fetchMessagesRef.current(false);
    }
    onToast("ok",action==="accept"?"Message request accepted. You can now chat.":"Message request declined.");
    await loadDirectory();
  }

  async function friendAction(numericId,action){
    const id=String(numericId);
    setFriendBusy(current=>({...current,[id]:true}));
    try{
      let response,data;
      if(action==="send"){
        response=await api("/api/friends",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({numericId:id})});
      }else if(action==="accept"||action==="decline"){
        response=await api("/api/friends/"+encodeURIComponent(id),{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action})});
      }else{
        if(action==="unfriend"&&!confirm("Remove this friend?"))return;
        response=await api("/api/friends/"+encodeURIComponent(id),{method:"DELETE"});
      }
      data=await response.json().catch(()=>({}));
      if(response.status===401){handleSessionExpired();return;}
      if(!response.ok){onToast("warn",data.error||"Friend action failed.");return;}
      onToast("ok",action==="send"?"Friend request sent.":action==="accept"?"Friend request accepted.":action==="decline"?"Request declined.":action==="cancel"?"Friend request cancelled.":"Friend removed.");
      await loadDirectory();
    }catch{onToast("warn","Could not update friends. Try again.");}
    finally{setFriendBusy(current=>{const next={...current};delete next[id];return next;});}
  }

  const friendIds=new Set(friendData.friends.map(item=>String(item.numericId)));
  const outgoingIds=new Set(friendData.outgoingRequests.map(item=>String(item.numericId)));
  const incomingIds=new Set(friendData.incomingRequests.map(item=>String(item.numericId)));
  const searchable = person => [person.name,person.username,person.numericId].filter(Boolean).join(" ").toLowerCase();
  const filtered=users.filter(person=>searchable(person).includes(search.trim().toLowerCase()));
  const filteredFriends=friendData.friends.filter(person=>searchable(person).includes(search.trim().toLowerCase()));
  const onlineCount=users.filter(person=>person.online).length;

  const renderUserRow=(person,mode="all")=>{
    const id=String(person.numericId),self=person.isSelf,friend=friendIds.has(id),outgoing=outgoingIds.has(id),incoming=incomingIds.has(id),busy=Boolean(friendBusy[id]);
    return <article className="userRow" key={id}>
      <div className="userAvatar">{personName(person).slice(0,1).toUpperCase()}<i className={person.online?"online":""}/></div>
      <div className="userDetails"><b>{personName(person)} {person.role==="admin"&&<span className="adminTag">ADMIN</span>}</b>
        <span>@{person.username}</span><code>users/{id}</code>
        <small className={person.online?"onlineText":""}>{person.online?"● Online now":lastOnline(person.lastOnline)}</small></div>
      <div className="userActions">
        {self?<span className="youTag">YOU</span>:<>
          {friend?<span className="friendTag">FRIENDS</span>:outgoing?<span className="requestTag">REQUEST SENT</span>:incoming?<button disabled={busy} className="friendAction" onClick={()=>friendAction(id,"accept")}>Accept</button>:mode==="friends"?null:<button disabled={busy} className="friendAction" onClick={()=>friendAction(id,"send")}>{busy?"…":"＋ Add friend"}</button>}
          <button className="chatStart" onClick={()=>openChat(person)}>Chat <span>↗</span></button>
          {mode==="friends"&&<button className="unfriendBtn" disabled={busy} onClick={()=>friendAction(id,"unfriend")}>Unfriend</button>}
          {mode==="all"&&outgoing&&<button className="unfriendBtn" disabled={busy} onClick={()=>friendAction(id,"cancel")}>Cancel</button>}
        </>}
      </div>
    </article>;
  };

  if(activeId){
    const title=personName(activeUser);
    return <section className="usersChat">
      <header className="chatHeader">
        <button className="chatBack" onClick={backToUsers}>← Users</button>
        <div className="chatPersonAvatar">{title.slice(0,1).toUpperCase()}</div>
        <div className="chatPersonMeta"><b>{title} {activeUser?.role==="admin"&&<span className="adminTag">ADMIN</span>}</b>
          <span>@{activeUser?.username||"…"} · users/{activeId}</span></div>
        <span className="chatLiveHint"><i/> Live chat</span>
      </header>
      {chatAccess.incomingMessageRequest&&<div className="messageRequestBanner">
        <div><b>Message request</b><span>This person isn't your friend. Accept to start chatting, or decline the request.</span></div>
        <button className="friendAction" onClick={()=>respondMessageRequest(activeId,"accept")}>Accept</button>
        <button className="unfriendBtn" onClick={()=>respondMessageRequest(activeId,"decline")}>Decline</button>
      </div>}
      <div className="chatMessages" ref={paneRef}>
        {hasMore&&<button className="loadMore" disabled={loadingMore} onClick={()=>fetchMessagesRef.current(true)}>{loadingMore?"Loading older messages…":"↑ Load more messages"}</button>}
        {loading&&messages.length===0?<div className="chatEmpty">Loading conversation…</div>:
          loadError&&messages.length===0?<div className="chatEmpty"><b>{loadError}</b><button className="loadMore" onClick={()=>fetchMessagesRef.current(false)}>Retry</button></div>:
          messages.length===0?<div className="chatEmpty"><b>Start the conversation 👋</b><span>Send a message to {title}.</span></div>:
          messages.map(message=><article key={message.id} className={"chatMessage "+(message.mine?"mine":"theirs")}>
            {editingId===message.id?<div className="editMessage"><textarea value={editText} maxLength={4000} onChange={event=>setEditText(event.target.value)}/>
              <div><button onClick={()=>saveEdit(message)}>Save</button><button className="chatQuiet" onClick={()=>setEditingId(null)}>Cancel</button></div></div>:
              <><p>{message.deleted?"This message was deleted.":message.content}</p>
                <footer><time>{clock(message.createdAt)}{message.editedAt&&!message.deleted?" · edited":""}</time>
                  {message.mine&&!message.deleted&&<><button className="messageAction" onClick={()=>{setEditingId(message.id);setEditText(message.content);}}>Edit</button><button className="messageAction" onClick={()=>removeMessage(message)}>Delete</button></>}
                  {message.mine&&<span className="readState">{message.seenAt?"✓✓ Seen":"✓ Sent"}</span>}
                </footer></>}
          </article>)}
      </div>
      <form className="chatComposer" onSubmit={sendMessage}>
        <textarea value={draft} onChange={event=>setDraft(event.target.value)} placeholder="Write a message…" maxLength={4000} rows={1}
          onKeyDown={event=>{if(event.key==="Enter"&&!event.shiftKey){event.preventDefault();sendMessage(event);}}}/>
        <button className="primary" type="submit" disabled={!draft.trim()||sending||!chatAccess.canReply}>{sending?"Sending…":chatAccess.canReply?"Send ➤":"Accept request to reply"}</button>
      </form>
      <p className="chatPrivacyNote">{chatAccess.incomingMessageRequest?"Read this message request before deciding whether to accept it.": "Private messages are saved to your account. Push alerts are sent only when an accepted friend messages you."}</p>
    </section>;
  }

  return <section className="usersPanel">
    <div className="usersHeading">
      <div className="usersHeadingCopy">
        <span className="usersKicker">NISH CLOUD PHONE · COMMUNITY</span>
        <h2>Your people, all in one place.</h2>
        <p className="muted">Discover members, connect with friends and keep private conversations together.</p>
      </div>
      <div className="usersHeaderActions">
        <span className="usersCount"><i/> {users.length} members</span>
        <button className={pushEnabled?"pushEnableBtn enabled":"pushEnableBtn"} onClick={enablePush} disabled={pushBusy}>{pushBusy?"Enabling…":pushEnabled?"✓ Notifications on":"♢ Enable notifications"}</button>
      </div>
    </div>
    <div className="usersStats">
      <div className="usersStat"><span>Total members</span><b>{users.length.toLocaleString()}</b></div>
      <div className="usersStat"><span>Online now</span><b className="statOnline">{onlineCount.toLocaleString()}</b></div>
      <div className="usersStat"><span>Your friends</span><b>{friendData.friends.length.toLocaleString()}</b></div>
      <div className="usersStat"><span>New requests</span><b>{(friendData.incomingRequests.length+messageRequests.length).toLocaleString()}</b></div>
    </div>
    <div className="userTabs" role="tablist" aria-label="User sections">
      <button role="tab" aria-selected={section==="all"} className={section==="all"?"userTab active":"userTab"} onClick={()=>setSection("all")}>All members <b>{users.length}</b></button>
      <button role="tab" aria-selected={section==="requests"} className={section==="requests"?"userTab active":"userTab"} onClick={()=>setSection("requests")}>Requests <b>{friendData.incomingRequests.length+messageRequests.length}</b></button>
      <button role="tab" aria-selected={section==="friends"} className={section==="friends"?"userTab active":"userTab"} onClick={()=>setSection("friends")}>Friends <b>{friendData.friends.length}</b></button>
    </div>
    <div className="usersSearchWrap">
      <span className="usersSearchIcon" aria-hidden="true">⌕</span>
      <input className="userSearch" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search by name, username or member ID…"/>
      {search&&<button className="usersClearSearch" type="button" onClick={()=>setSearch("")}>Clear</button>}
    </div>
    {section==="all"&&(filtered.length===0?<div className="usersEmpty">{users.length?"No users match your search.":"No users have registered yet."}</div>:<div className="usersList">{filtered.map(person=>renderUserRow(person,"all"))}</div>)}
    {section==="requests"&&<div className="usersList">
      <h3 className="requestGroupTitle">Message requests <span>{messageRequests.length}</span></h3>
      {messageRequests.length===0?<div className="usersEmpty">No new message requests. Messages from people who aren't your friends will appear here.</div>:messageRequests.filter(person=>[person.name,person.username,person.numericId,person.preview].filter(Boolean).join(" ").toLowerCase().includes(search.trim().toLowerCase())).map(person=><article className="userRow messageRequestRow" key={"message-"+person.numericId}>
        <div className="userAvatar">{personName(person).slice(0,1).toUpperCase()}<i className={person.online?"online":""}/></div>
        <div className="userDetails"><b>{personName(person)} <span className="messageRequestTag">MESSAGE REQUEST</span></b><span>@{person.username}</span><code>users/{person.numericId}</code><p className="requestPreview">{person.preview||"Sent you a message"}</p><small>{person.online?"● Online now":lastOnline(person.lastOnline)}</small></div>
        <div className="userActions">
          <button className="chatStart" onClick={()=>openChat(person)}>View message</button>
          <button className="friendAction" onClick={()=>respondMessageRequest(person.numericId,"accept")}>Accept</button>
          <button className="unfriendBtn" onClick={()=>respondMessageRequest(person.numericId,"decline")}>Decline</button>
        </div>
      </article>)}
      <h3 className="requestGroupTitle">Incoming friend requests</h3>
      {friendData.incomingRequests.length===0?<div className="usersEmpty">No new friend requests.</div>:friendData.incomingRequests.map(person=><article className="userRow" key={person.numericId}>
        <div className="userAvatar">{personName(person).slice(0,1).toUpperCase()}<i className={person.online?"online":""}/></div>
        <div className="userDetails"><b>{personName(person)} {person.role==="admin"&&<span className="adminTag">ADMIN</span>}</b><span>@{person.username}</span><code>users/{person.numericId}</code><small>{person.online?"● Online now":lastOnline(person.lastOnline)}</small></div>
        <div className="userActions">
          <button className="friendAction" disabled={Boolean(friendBusy[String(person.numericId)])} onClick={()=>friendAction(person.numericId,"accept")}>Accept request</button>
          <button className="unfriendBtn" disabled={Boolean(friendBusy[String(person.numericId)])} onClick={()=>friendAction(person.numericId,"decline")}>Decline</button>
        </div>
      </article>)}
      <h3 className="requestGroupTitle">Sent requests</h3>
      {friendData.outgoingRequests.length===0?<div className="usersEmpty">No pending sent requests.</div>:friendData.outgoingRequests.map(person=><article className="userRow" key={person.numericId}>
        <div className="userAvatar">{personName(person).slice(0,1).toUpperCase()}<i className={person.online?"online":""}/></div>
        <div className="userDetails"><b>{personName(person)}</b><span>@{person.username}</span><code>users/{person.numericId}</code><small>Waiting for response</small></div>
        <div className="userActions">
          <button className="unfriendBtn" disabled={Boolean(friendBusy[String(person.numericId)])} onClick={()=>friendAction(person.numericId,"cancel")}>Cancel request</button>
        </div>
      </article>)}
    </div>}
    {section==="friends"&&(filteredFriends.length===0?<div className="usersEmpty">{friendData.friends.length?"No friends match your search.":"You haven't added any friends yet."}</div>:<div className="usersList">{filteredFriends.map(person=>renderUserRow(person,"friends"))}</div>)}
  </section>;
}
