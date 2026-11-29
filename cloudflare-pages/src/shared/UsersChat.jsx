"use client";
import { useCallback, useEffect, useRef, useState } from "react";

const api = (url, options) => fetch(url, { cache: "no-store", ...options });
const mergeMessages = (oldItems, incoming) => {
  const byId = new Map(oldItems.map(item => [item.id, item]));
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
};
const lastOnline = value => {
  if (!value) return "Last online: unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Last online: unknown";
  return "Last online " + date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
};
const clock = value => value ? new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

export default function UsersChat({ user, initialUserId = null, onToast = () => {} }) {
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState(initialUserId ? String(initialUserId) : null);
  const [activeUser, setActiveUser] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState("");
  const paneRef = useRef(null);
  const cursorRef = useRef(null);
  const initialLoadedRef = useRef(false);
  const activeRef = useRef(activeId);
  const fetchMessagesRef = useRef(null);
  activeRef.current = activeId;

  const loadUsers = useCallback(async () => {
    const response = await api("/api/users");
    if (response.status === 401) { location.replace("/cloudphone/login"); return; }
    const data = await response.json().catch(() => ({}));
    if (response.ok) setUsers(data.users || []);
  }, []);

  useEffect(() => {
    loadUsers();
    const usersTimer = setInterval(() => { if (!document.hidden) loadUsers(); }, 15000);
    const heartbeat = () => api("/api/presence", { method: "POST" }).catch(() => {});
    heartbeat();
    const presenceTimer = setInterval(heartbeat, 30000);
    return () => { clearInterval(usersTimer); clearInterval(presenceTimer); };
  }, [loadUsers]);

  const openChat = useCallback(person => {
    const id = String(person.numericId);
    setActiveId(id);
    setActiveUser(person);
    setMessages([]);
    setHasMore(false);
    cursorRef.current = null;
    setEditingId(null);
    history.pushState({}, "", "/user/" + encodeURIComponent(id) + "/chat");
  }, []);

  const backToUsers = useCallback(() => {
    setActiveId(null);
    setActiveUser(null);
    setMessages([]);
    cursorRef.current = null;
    history.pushState({}, "", "/cloudphone");
  }, []);

  useEffect(() => {
    const onPop = () => {
      const match = location.pathname.match(/^\/user\/(\d+)\/chat\/?$/);
      setActiveId(match ? match[1] : null);
      if (!match) setActiveUser(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const fetchMessages = useCallback(async older => {
    const id = activeRef.current;
    if (!id) return;
    const cursor = cursorRef.current;
    const query = older && cursor ? "?before=" + encodeURIComponent(cursor.before) + "&beforeId=" + encodeURIComponent(cursor.beforeId) : "";
    const pane = paneRef.current;
    const oldHeight = pane?.scrollHeight || 0;
    const oldTop = pane?.scrollTop || 0;
    if (older) setLoadingMore(true);
    else if (!messages.length) setLoading(true);
    try {
      const response = await api("/api/users/" + encodeURIComponent(id) + "/chat" + query);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) location.replace("/cloudphone/login");
        else if (response.status === 404) onToast("warn", "This user account could not be found.");
        return;
      }
      if (String(activeRef.current) !== String(id)) return;
      if (data.user) setActiveUser(data.user);
      setMessages(previous => older ? mergeMessages(data.messages || [], previous) : mergeMessages(previous, data.messages || []));
      if (older || !initialLoadedRef.current) {
        setHasMore(Boolean(data.hasMore));
        cursorRef.current = data.nextCursor || null;
        if (!older) initialLoadedRef.current = true;
      }
      requestAnimationFrame(() => {
        if (!paneRef.current) return;
        if (older) paneRef.current.scrollTop = paneRef.current.scrollHeight - oldHeight + oldTop;
        else if (!messages.length || paneRef.current.scrollHeight - paneRef.current.scrollTop - paneRef.current.clientHeight < 150) {
          paneRef.current.scrollTop = paneRef.current.scrollHeight;
        }
      });
    } catch {
      if (!older) onToast("warn", "Could not connect to chat. Retrying automatically…");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [messages.length, onToast]);

  fetchMessagesRef.current = fetchMessages;
  useEffect(() => {
    if (!activeId) return;
    setMessages([]);
    cursorRef.current = null;
    initialLoadedRef.current = false;
    setLoading(true);
    fetchMessagesRef.current(false);
    const timer = setInterval(() => { if (!document.hidden) fetchMessagesRef.current(false); }, 2500);
    return () => clearInterval(timer);
  }, [activeId]);

  async function sendMessage(event) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || sending || !activeId) return;
    setSending(true);
    try {
      const response = await api("/api/users/" + encodeURIComponent(activeId) + "/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { onToast("warn", data.error || "Message could not be sent."); return; }
      setMessages(previous => mergeMessages(previous, [data.message]));
      setDraft("");
      requestAnimationFrame(() => { if (paneRef.current) paneRef.current.scrollTop = paneRef.current.scrollHeight; });
    } catch { onToast("warn", "Could not send the message. Please try again."); }
    finally { setSending(false); }
  }

  async function saveEdit(message) {
    const content = editText.trim();
    if (!content) return;
    const response = await api("/api/chat/" + encodeURIComponent(message.id), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { onToast("warn", data.error || "Could not edit message."); return; }
    setMessages(previous => previous.map(item => item.id === message.id ? data.message : item));
    setEditingId(null);
    setEditText("");
  }

  async function removeMessage(message) {
    if (!confirm("Delete this message for both users?")) return;
    const response = await api("/api/chat/" + encodeURIComponent(message.id), { method: "DELETE" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { onToast("warn", data.error || "Could not delete message."); return; }
    setMessages(previous => previous.map(item => item.id === message.id ? { ...item, content: "", deleted: true, seenAt: null } : item));
  }

  const filtered = users.filter(person => (person.name + " " + person.username + " " + person.numericId).toLowerCase().includes(search.trim().toLowerCase()));

  if (activeId) {
    const title = activeUser?.name || activeUser?.username || "Loading user…";
    return <section className="usersChat">
      <header className="chatHeader">
        <button className="chatBack" onClick={backToUsers}>← Users</button>
        <div className="chatPersonAvatar">{(title || "?").slice(0, 1).toUpperCase()}</div>
        <div className="chatPersonMeta"><b>{title} {activeUser?.role === "admin" && <span className="adminTag">ADMIN</span>}</b>
          <span>@{activeUser?.username || "…"} · users/{activeId}</span></div>
        <span className="chatLiveHint"><i /> Live chat</span>
      </header>
      <div className="chatMessages" ref={paneRef}>
        {hasMore && <button className="loadMore" disabled={loadingMore} onClick={() => fetchMessagesRef.current(true)}>{loadingMore ? "Loading older messages…" : "↑ Load more messages"}</button>}
        {loading && messages.length === 0 ? <div className="chatEmpty">Loading conversation…</div> :
          messages.length === 0 ? <div className="chatEmpty"><b>Start the conversation 👋</b><span>Send a message to {title}.</span></div> :
          messages.map(message => <article key={message.id} className={"chatMessage " + (message.mine ? "mine" : "theirs")}>
            {editingId === message.id ? <div className="editMessage"><textarea value={editText} maxLength={4000} onChange={event => setEditText(event.target.value)} />
              <div><button onClick={() => saveEdit(message)}>Save</button><button className="chatQuiet" onClick={() => setEditingId(null)}>Cancel</button></div></div> :
              <><p>{message.deleted ? "This message was deleted." : message.content}</p>
                <footer><time>{clock(message.createdAt)}{message.editedAt && !message.deleted ? " · edited" : ""}</time>
                  {message.mine && !message.deleted && <><button className="messageAction" onClick={() => { setEditingId(message.id); setEditText(message.content); }}>Edit</button><button className="messageAction" onClick={() => removeMessage(message)}>Delete</button></>}
                  {message.mine && <span className="readState">{message.seenAt ? "✓✓ Seen" : "✓ Sent"}</span>}
                </footer></>}
          </article>)}
      </div>
      <form className="chatComposer" onSubmit={sendMessage}>
        <textarea value={draft} onChange={event => setDraft(event.target.value)} placeholder="Write a message…" maxLength={4000} rows={1}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(event); } }} />
        <button className="primary" type="submit" disabled={!draft.trim() || sending}>{sending ? "Sending…" : "Send ➤"}</button>
      </form>
      <p className="chatPrivacyNote">Private messages are stored in the NishCloudPhone database. New messages and read receipts refresh automatically.</p>
    </section>;
  }

  return <section className="usersPanel">
    <div className="usersHeading"><div><span className="usersKicker">COMMUNITY</span><h2>All users</h2><p className="muted">Find an account and start a private real-time conversation.</p></div>
      <span className="usersCount">{users.length} users</span></div>
    <input className="userSearch" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, username or user ID…" />
    {filtered.length === 0 ? <div className="usersEmpty">{users.length ? "No users match your search." : "No other users have registered yet."}</div> :
      <div className="usersList">{filtered.map(person => <article className="userRow" key={person.numericId}>
        <div className="userAvatar">{(person.name || person.username || "?").slice(0, 1).toUpperCase()}<i className={person.online ? "online" : ""} /></div>
        <div className="userDetails"><b>{person.name} {person.role === "admin" && <span className="adminTag">ADMIN</span>}</b>
          <span>@{person.username}</span><code>users/{person.numericId}</code>
          <small className={person.online ? "onlineText" : ""}>{person.online ? "● Online now" : lastOnline(person.lastOnline)}</small></div>
        {person.isSelf && <span className="youTag">YOU</span>}<button className="chatStart" disabled={person.isSelf} onClick={() => openChat(person)}>{person.isSelf ? "Your account" : <>Chat <span>↗</span></>}</button>
      </article>)}</div>}
  </section>;
}
