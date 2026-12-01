import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./chat.css";

const iconPaths = {
  message: <><path d="M4 5h16v11H8l-4 4V5Z"/><path d="M8 9h8M8 12h5"/></>,
  people: <><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.5-3 2.3-4.5 5.5-4.5s5 1.5 5.5 4.5M16 5.5a3 3 0 0 1 0 5.8M17 14.5c2.2.4 3.4 1.9 3.7 4.5"/></>,
  plus: <><path d="M12 4v16M4 12h16"/></>,
  search: <><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 4.5 4.5"/></>,
  inbox: <><path d="M4 5h16v14H4z"/><path d="M4 13h4l2 3h4l2-3h4"/></>,
  bookmark: <path d="M6 4h12v17l-6-4-6 4V4Z"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  close: <><path d="m6 6 12 12M18 6 6 18"/></>,
  send: <><path d="m3 4 18 8-18 8 3-8-3-8Z"/><path d="M6 12h14"/></>,
  users: <><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.2"/><path d="M3 19c.4-3.2 2.4-4.8 6-4.8s5.6 1.6 6 4.8M15 14.6c2.8.1 4.4 1.5 4.8 4.4"/></>,
  back: <><path d="m14 5-7 7 7 7"/><path d="M7 12h12"/></>,
  more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
  shield: <><path d="M12 3 19 6v5c0 5-3.3 8.2-7 10-3.7-1.8-7-5-7-10V6l7-3Z"/><path d="m9 12 2 2 4-4"/></>,
  logout: <><path d="M10 4H5v16h5M14 8l4 4-4 4M8 12h10"/></>,
  group: <><circle cx="8" cy="9" r="3"/><circle cx="16" cy="9" r="3"/><path d="M2 19c0-2.8 2-4.5 6-4.5s6 1.7 6 4.5M10 19c.3-2.5 2-4 5-4s5 1.5 5 4.5"/></>,
};

function Icon({ name, size = 18 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter">{iconPaths[name]}</svg>;
}

function Avatar({ name = "?", username = "", size = "md", group = false }) {
  const initials = String(name || username || "?").trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  return <span className={`chat-avatar chat-avatar-${size}${group ? " chat-avatar-group" : ""}`} aria-hidden="true">{group ? <Icon name="group" size={size === "sm" ? 13 : 17} /> : initials || "?"}</span>;
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function conversationTitle(conversation, userId) {
  if (!conversation) return "New message";
  if (conversation.channelId) return `# ${conversation.name || "channel"}`;
  if (conversation.kind === "group") return conversation.name || "Untitled group";
  const other = (conversation.members || []).find(member => member.id !== userId);
  return other?.name || other?.username || "Direct message";
}

function conversationPerson(conversation, userId) {
  if (!conversation || conversation.kind === "group") return null;
  return (conversation.members || []).find(member => member.id !== userId) || null;
}

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "😮", "😢", "🔥"];
const SERVER_ROLE_PERMISSIONS = [
  ["VIEW_CHANNEL", "View channels"], ["SEND_MESSAGES", "Send messages"],
  ["MANAGE_CHANNELS", "Manage channels"], ["MANAGE_SERVER", "Manage server"],
  ["MANAGE_MESSAGES", "Manage messages"], ["MANAGE_ROLES", "Manage roles"],
  ["CREATE_INVITE", "Create invites"], ["MODERATE_MEMBERS", "Moderate members"],
  ["MANAGE_EVENTS", "Manage events"], ["ADMINISTRATOR", "Administrator"],
];

function ChatMessage({ message, own, canDelete = false, onReply, onReact, onPin, onBookmark, onEdit, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.body || "");
  const [reactionPicker, setReactionPicker] = useState(false);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [historyBusy, setHistoryBusy] = useState(false);

  useEffect(() => setEditDraft(message.body || ""), [message.id, message.body]);

  async function loadHistory() {
    if (historyBusy) return;
    if (history !== null) { setHistory(null); return; }
    setHistoryBusy(true);
    setHistoryError("");
    try {
      const response = await fetch(`/api/chat?messageHistory=${encodeURIComponent(message.id)}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn’t load edit history.");
      setHistory(data.history || []);
    } catch (cause) { setHistoryError(cause.message || "Couldn’t load edit history."); }
    finally { setHistoryBusy(false); }
  }

  async function saveEdit(event) {
    event.preventDefault();
    const saved = await onEdit(message, editDraft);
    if (saved) setEditing(false);
  }

  return <article id={`chat-message-${message.id}`} className={`chat-message${own ? " is-own" : ""}`}>
    <Avatar name={own ? "You" : message.senderName} username={message.senderUsername} size="sm" />
    <div className="chat-message-content">
      {message.replyTo && <div className="chat-reply-reference"><b>↳ {message.replyTo.senderName || "Reply"}</b><span>{message.replyTo.body}</span></div>}
      <div className="chat-message-meta"><b>{own ? "You" : message.senderName || message.senderUsername || "Former member"}</b><time>{formatTime(message.createdAt)}</time>{message.editedAt && <button className="chat-edited-label" onClick={loadHistory}>{historyBusy ? "loading…" : "edited · history"}</button>}{message.isPinned && <span className="chat-pinned-label">PINNED</span>}</div>
      {editing ? <form className="chat-message-edit" onSubmit={saveEdit}><textarea value={editDraft} onChange={event => setEditDraft(event.target.value.slice(0, 2000))} maxLength={2000} autoFocus /><div><button className="chat-button chat-button-primary" type="submit" disabled={!editDraft.trim()}>Save edit</button><button className="chat-button" type="button" onClick={() => { setEditDraft(message.body || ""); setEditing(false); }}>Cancel</button></div></form> : <p>{message.body}</p>}
      {!!message.reactions?.length && <div className="chat-reaction-list">{message.reactions.map(reaction => <button key={reaction.emoji} className={`chat-reaction${reaction.reacted ? " is-reacted" : ""}`} aria-label={`${reaction.emoji}, ${reaction.count} reactions`} onClick={() => onReact(message, reaction.emoji)}>{reaction.emoji}<b>{reaction.count}</b></button>)}</div>}
      {history && <div className="chat-edit-history"><b>Previous versions</b>{history.length ? history.map((version, index) => <p key={`${version.editedAt}-${index}`}><time>{formatTime(version.editedAt)}</time>{version.previousBody}</p>) : <p>No earlier version is available.</p>}</div>}
      {historyError && <p className="chat-history-error">{historyError}</p>}
      <div className="chat-message-tools">
        <button title="Reply" aria-label="Reply" onClick={() => onReply(message)}>↩</button>
        <div className="chat-reaction-picker-wrap"><button title="Add reaction" aria-label="Add reaction" onClick={() => setReactionPicker(value => !value)}>☺</button>{reactionPicker && <div className="chat-reaction-picker">{QUICK_REACTIONS.map(emoji => <button key={emoji} aria-label={`React ${emoji}`} onClick={() => { onReact(message, emoji); setReactionPicker(false); }}>{emoji}</button>)}</div>}</div>
        <button title={message.isPinned ? "Unpin message" : "Pin message"} aria-label={message.isPinned ? "Unpin message" : "Pin message"} onClick={() => onPin(message)}>{message.isPinned ? "⌖" : "⌑"}</button>
        <button title={message.isBookmarked ? "Remove saved message" : "Save message"} aria-label={message.isBookmarked ? "Remove saved message" : "Save message"} onClick={() => onBookmark(message)}><Icon name="bookmark" size={13} /></button>
        {own && <button title="Edit message" aria-label="Edit message" onClick={() => setEditing(true)}>✎</button>}
        {(own || canDelete) && <button className="is-danger" title={own ? "Delete message" : "Delete message as moderator"} aria-label={own ? "Delete message" : "Delete message as moderator"} onClick={() => onDelete(message)}>×</button>}
      </div>
    </div>
  </article>;
}

async function postChat(action) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "That action couldn’t be completed.");
  return data;
}

async function postCommunity(action) {
  const response = await fetch("/api/communities", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "That community action couldn’t be completed.");
  return data;
}

export function ChatLoginGate() {
  return <main className="chat-gate">
    <div className="chat-gate-card">
      <div className="chat-wordmark"><span className="chat-logo">N</span><span>Nish <b>Chat</b></span></div>
      <p className="chat-eyebrow">A quieter corner of Nish Productions</p>
      <h1>Your conversations,<br /><em>all in one place.</em></h1>
      <p className="chat-gate-copy">Sign in with your Nish account to message friends, start group chats, and manage requests.</p>
      <div className="chat-gate-actions"><a className="chat-button chat-button-primary" href="/cloudphone/login?next=%2Fchat">Sign in</a><a className="chat-button" href="/cloudphone/signup?next=%2Fchat">Create an account</a></div>
      <p className="chat-gate-foot">Messages are stored by the service and are not end-to-end encrypted.</p>
    </div>
  </main>;
}

export default function Chat({ user }) {
  const [overview, setOverview] = useState(null);
  const [activeArea, setActiveArea] = useState("messages");
  const [activeId, setActiveId] = useState("");
  const [conversation, setConversation] = useState(null);
  const [draft, setDraft] = useState("");
  const [draftLoadedId, setDraftLoadedId] = useState("");
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [friendSearch, setFriendSearch] = useState("");
  const [friendResults, setFriendResults] = useState([]);
  const [friendTab, setFriendTab] = useState("all");
  const [requestTab, setRequestTab] = useState("friends");
  const [modal, setModal] = useState("");
  const [modalSearch, setModalSearch] = useState("");
  const [modalResults, setModalResults] = useState([]);
  const [groupName, setGroupName] = useState("");
  const [selectedGroupMembers, setSelectedGroupMembers] = useState([]);
  const [quickRecipient, setQuickRecipient] = useState(null);
  const [mobileThread, setMobileThread] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [replyTarget, setReplyTarget] = useState(null);
  const [showPinnedOnly, setShowPinnedOnly] = useState(false);
  const [messageSearch, setMessageSearch] = useState("");
  const [messageResults, setMessageResults] = useState([]);
  const [messageSearchBusy, setMessageSearchBusy] = useState(false);
  const [messageSearchError, setMessageSearchError] = useState("");
  const [presenceMenu, setPresenceMenu] = useState(false);
  const [presenceDraft, setPresenceDraft] = useState({ status: "online", customStatus: "", customStatusEmoji: "", customStatusExpiresIn: 0 });
  const [groupNameEdit, setGroupNameEdit] = useState("");
  const [groupTopicEdit, setGroupTopicEdit] = useState("");
  const [groupInvites, setGroupInvites] = useState([]);
  const [focusMessageId, setFocusMessageId] = useState("");
  const [communityOverview, setCommunityOverview] = useState({ servers: [], discovery: [] });
  const [savedMessages, setSavedMessages] = useState([]);
  const [activeServerId, setActiveServerId] = useState("");
  const [activeServer, setActiveServer] = useState(null);
  const [serverName, setServerName] = useState("");
  const [serverDescription, setServerDescription] = useState("");
  const [serverIsPublic, setServerIsPublic] = useState(true);
  const [serverIsLocked, setServerIsLocked] = useState(false);
  const [serverSearch, setServerSearch] = useState("");
  const [serverSearchResults, setServerSearchResults] = useState([]);
  const [serverSearchBusy, setServerSearchBusy] = useState(false);
  const [serverChannelName, setServerChannelName] = useState("");
  const [serverChannelDescription, setServerChannelDescription] = useState("");
  const [editingChannelId, setEditingChannelId] = useState("");
  const [serverChannelType, setServerChannelType] = useState("text");
  const [serverChannelPrivate, setServerChannelPrivate] = useState(false);
  const [serverChannelMemberIds, setServerChannelMemberIds] = useState([]);
  const [serverChannelNsfw, setServerChannelNsfw] = useState(false);
  const [serverChannelLocked, setServerChannelLocked] = useState(false);
  const [serverChannelSlowMode, setServerChannelSlowMode] = useState(0);
  const [serverChannelCategory, setServerChannelCategory] = useState("");
  const [serverCategoryName, setServerCategoryName] = useState("");
  const [serverRoleName, setServerRoleName] = useState("");
  const [serverRoleColor, setServerRoleColor] = useState("#9b8cff");
  const [serverRolePermissions, setServerRolePermissions] = useState([]);
  const [roleTargetMemberId, setRoleTargetMemberId] = useState("");
  const [roleTargetIds, setRoleTargetIds] = useState([]);
  const [serverMemberTab, setServerMemberTab] = useState("members");
  const [moderationTarget, setModerationTarget] = useState(null);
  const [moderationTimeoutMinutes, setModerationTimeoutMinutes] = useState(60);
  const [moderationBanMinutes, setModerationBanMinutes] = useState(0);
  const [moderationReason, setModerationReason] = useState("");
  const [serverInviteLink, setServerInviteLink] = useState("");
  const [communityBusy, setCommunityBusy] = useState(false);
  const [communityError, setCommunityError] = useState("");
  const composeRef = useRef(null);
  const messageEndRef = useRef(null);
  const draftTouched = useRef(false);
  const typingState = useRef({ conversationId: "", lastSentAt: 0, timer: 0 });

  const refreshOverview = useCallback(async (quiet = false) => {
    try {
      const response = await fetch("/api/chat", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn’t load Nish Chat.");
      setOverview(data);
      setError("");
      return data;
    } catch (cause) {
      if (!quiet) setError(cause.message || "Couldn’t load Nish Chat.");
      return null;
    }
  }, []);

  const refreshCommunities = useCallback(async (quiet = false) => {
    try {
      const response = await fetch("/api/communities", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn’t load communities.");
      setCommunityOverview({ servers: data.servers || [], discovery: data.discovery || [] });
      setCommunityError("");
      return data;
    } catch (cause) {
      if (!quiet) setCommunityError(cause.message || "Couldn’t load communities.");
      return null;
    }
  }, []);

  const refreshSavedMessages = useCallback(async () => {
    try {
      const response = await fetch("/api/chat?saved=1", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn’t load saved messages.");
      setSavedMessages(data.messages || []);
      return data.messages || [];
    } catch (cause) {
      setToast(cause.message || "Couldn’t load saved messages.");
      return null;
    }
  }, []);

  const refreshServer = useCallback(async (id, quiet = false) => {
    if (!id) return null;
    try {
      const response = await fetch(`/api/communities?serverId=${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn’t load this server.");
      setActiveServer(current => current?.id === id || !current ? data.server : current);
      return data.server;
    } catch (cause) {
      if (!quiet) setCommunityError(cause.message || "Couldn’t load this server.");
      return null;
    }
  }, []);

  const refreshConversation = useCallback(async (id, quiet = false, focusId = "") => {
    if (!id) return null;
    try {
      const query = new URLSearchParams({ conversationId: id });
      if (focusId) query.set("focusMessageId", focusId);
      const response = await fetch(`/api/chat?${query.toString()}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "This conversation is unavailable.");
      if (id === activeId || !activeId) {
        setConversation(data.conversation);
        if (data.conversation.channelId) {
          setActiveServerId(data.conversation.serverId || "");
          setActiveArea("community");
        }
      }
      return data.conversation;
    } catch (cause) {
      if (!quiet) setToast(cause.message || "This conversation is unavailable.");
      return null;
    }
  }, [activeId]);

  const stopTyping = useCallback((requestedId) => {
    const current = typingState.current;
    if (current.timer) window.clearTimeout(current.timer);
    current.timer = 0;
    if (!current.conversationId || (requestedId && current.conversationId !== requestedId)) return;
    const conversationId = current.conversationId;
    current.conversationId = "";
    current.lastSentAt = 0;
    postChat({ action: "typing", conversationId, typing: false }).catch(() => {});
  }, []);

  const noteTyping = useCallback((conversationId) => {
    if (!conversationId) return;
    const current = typingState.current;
    if (current.conversationId && current.conversationId !== conversationId) stopTyping();
    const now = Date.now();
    if (current.conversationId !== conversationId || now - current.lastSentAt > 4500) {
      current.conversationId = conversationId;
      current.lastSentAt = now;
      postChat({ action: "typing", conversationId, typing: true }).catch(() => {});
    }
    if (current.timer) window.clearTimeout(current.timer);
    current.timer = window.setTimeout(() => stopTyping(conversationId), 6500);
  }, [stopTyping]);

  useEffect(() => () => stopTyping(), [stopTyping]);

  useEffect(() => {
    refreshOverview();
    const timer = window.setInterval(() => refreshOverview(true), 12000);
    return () => window.clearInterval(timer);
  }, [refreshOverview]);

  useEffect(() => {
    refreshCommunities();
    const timer = window.setInterval(() => refreshCommunities(true), 30000);
    return () => window.clearInterval(timer);
  }, [refreshCommunities]);

  useEffect(() => {
    if (activeArea === "saved") refreshSavedMessages();
  }, [activeArea, refreshSavedMessages]);

  useEffect(() => {
    if (!activeServerId) { setActiveServer(null); return undefined; }
    refreshServer(activeServerId);
    const timer = window.setInterval(() => refreshServer(activeServerId, true), 15000);
    return () => window.clearInterval(timer);
  }, [activeServerId, refreshServer]);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("invite");
    if (!code) return undefined;
    let live = true;
    postCommunity({ action: "join_server", code }).then(async result => {
      if (!live) return;
      setActiveServerId(result.serverId);
      setActiveServer(null);
      setActiveId("");
      setConversation(null);
      setActiveArea("community");
      setToast(result.alreadyMember ? "You’re already a member of this server." : `Joined ${result.serverName || "the server"}.`);
      const url = new URL(window.location.href);
      url.searchParams.delete("invite");
      window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      await Promise.all([refreshCommunities(true), refreshServer(result.serverId, true)]);
    }).catch(cause => { if (live) setToast(cause.message || "That invite link is invalid."); });
    return () => { live = false; };
  }, [refreshCommunities, refreshServer]);

  useEffect(() => {
    const ping = () => {
      if (document.visibilityState === "visible") postChat({ action: "presence_heartbeat" }).catch(() => {});
    };
    ping();
    const timer = window.setInterval(ping, 30000);
    document.addEventListener("visibilitychange", ping);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", ping); };
  }, []);

  useEffect(() => {
    setPresenceDraft({
      status: overview?.presence?.status || "online",
      customStatus: overview?.presence?.customStatus || "",
      customStatusEmoji: overview?.presence?.customStatusEmoji || "",
      customStatusExpiresIn: 0,
    });
  }, [overview?.presence?.status, overview?.presence?.customStatus, overview?.presence?.customStatusEmoji]);

  useEffect(() => {
    if (!activeId) return;
    const focusId = focusMessageId;
    refreshConversation(activeId, false, focusId);
    const timer = window.setInterval(() => refreshConversation(activeId, true), 6000);
    return () => window.clearInterval(timer);
  }, [activeId, refreshConversation, focusMessageId]);

  useEffect(() => {
    let live = true;
    const id = activeId;
    draftTouched.current = false;
    setDraft("");
    setDraftLoadedId("");
    if (!id) return undefined;
    fetch(`/api/chat?draftFor=${encodeURIComponent(id)}`, { cache: "no-store" }).then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn’t load this draft.");
      if (!live) return;
      if (!draftTouched.current) setDraft(data.body || "");
      setDraftLoadedId(id);
    }).catch(() => { if (live) setDraftLoadedId(id); });
    return () => { live = false; };
  }, [activeId]);

  useEffect(() => {
    if (!activeId || draftLoadedId !== activeId) return undefined;
    const conversationId = activeId;
    const timer = window.setTimeout(() => {
      postChat({ action: "save_draft", conversationId, body: draft }).catch(() => {});
    }, 450);
    return () => window.clearTimeout(timer);
  }, [activeId, draft, draftLoadedId]);

  useEffect(() => {
    if (focusMessageId) {
      const target = document.getElementById(`chat-message-${focusMessageId}`);
      if (target) { target.scrollIntoView({ behavior: "smooth", block: "center" }); setFocusMessageId(""); return; }
    }
    if (conversation?.messages?.length) messageEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conversation?.messages?.length, focusMessageId]);

  useEffect(() => {
    const latest = conversation?.messages?.at(-1);
    if (activeId && conversation?.id === activeId && latest?.senderId && latest.senderId !== user.id) {
      postChat({ action: "mark_read", conversationId: activeId }).then(() => refreshOverview(true)).catch(() => {});
    }
  }, [activeId, conversation?.id, conversation?.messages?.length, user.id, refreshOverview]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const term = friendSearch.trim();
    if (activeArea !== "friends" || friendTab !== "add" || term.length < 2) { setFriendResults([]); return undefined; }
    const timer = window.setTimeout(async () => {
      const response = await fetch(`/api/chat?search=${encodeURIComponent(term)}`, { cache: "no-store" }).catch(() => null);
      const data = await response?.json().catch(() => ({}));
      if (response?.ok) setFriendResults(data.users || []);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [activeArea, friendSearch, friendTab]);

  useEffect(() => {
    const term = modalSearch.trim();
    if (modal !== "newMessage" || term.length < 2) { setModalResults([]); return undefined; }
    const timer = window.setTimeout(async () => {
      const response = await fetch(`/api/chat?search=${encodeURIComponent(term)}`, { cache: "no-store" }).catch(() => null);
      const data = await response?.json().catch(() => ({}));
      if (response?.ok) setModalResults(data.users || []);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [modal, modalSearch]);

  useEffect(() => {
    const term = serverSearch.trim();
    if (modal !== "discoverServers" || term.length < 2) { setServerSearchResults([]); setServerSearchBusy(false); return undefined; }
    const timer = window.setTimeout(async () => {
      setServerSearchBusy(true);
      try {
        const response = await fetch(`/api/communities?discover=${encodeURIComponent(term)}`, { cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        if (response.ok) setServerSearchResults(data.servers || []);
      } catch {} finally { setServerSearchBusy(false); }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [modal, serverSearch]);

  const conversations = overview?.conversations || [];
  const messageRequests = overview?.messageRequests || [];
  const incomingRequests = overview?.incomingFriendRequests || [];
  const outgoingRequests = overview?.outgoingFriendRequests || [];
  const friends = overview?.friends || [];
  const blockedUsers = overview?.blockedUsers || [];
  const servers = communityOverview?.servers || [];
  const selectedConversation = useMemo(() => conversations.find(item => item.id === activeId) || null, [conversations, activeId]);
  const headerConversation = conversation || selectedConversation;
  const activeChannel = activeServer?.channels?.find(channel => channel.conversationId === activeId) || null;
  const title = quickRecipient ? (quickRecipient.name || quickRecipient.username) : conversationTitle(headerConversation, user.id);
  const headerPerson = quickRecipient || conversationPerson(headerConversation, user.id);
  const filteredConversations = useMemo(() => {
    const query = sidebarSearch.trim().toLowerCase();
    if (!query) return conversations;
    return conversations.filter(item => {
      const person = conversationPerson(item, user.id);
      const haystack = `${conversationTitle(item, user.id)} ${person?.username || ""} ${item.lastMessage?.body || ""}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [conversations, sidebarSearch, user.id]);

  async function handleAction(action, successMessage = "Done.") {
    setBusy(true);
    try {
      const result = await postChat(action);
      await refreshOverview(true);
      if (successMessage) setToast(result.message || successMessage);
      return result;
    } catch (cause) {
      setToast(cause.message || "That action couldn’t be completed.");
      return null;
    } finally { setBusy(false); }
  }

  async function submitMessageSearch(event) {
    event.preventDefault();
    setMessageSearchBusy(true);
    setMessageSearchError("");
    try {
      const response = await fetch(`/api/chat?messageSearch=${encodeURIComponent(messageSearch.trim())}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Search couldn’t be completed.");
      setMessageResults(data.results || []);
    } catch (cause) { setMessageSearchError(cause.message || "Search couldn’t be completed."); }
    finally { setMessageSearchBusy(false); }
  }

  function openSearchResult(result) {
    stopTyping();
    setQuickRecipient(null);
    setActiveServerId("");
    setActiveServer(null);
    setConversation(null);
    setReplyTarget(null);
    setActiveId(result.conversationId);
    setActiveArea("messages");
    setMobileThread(true);
    setFocusMessageId(result.id);
    setModal("");
  }

  async function refreshActiveConversation() {
    if (activeId) await refreshConversation(activeId, true);
  }

  async function cycleNotificationPreference() {
    if (!activeId) return;
    const modes = ["all", "mentions", "nothing"];
    const current = headerConversation?.notificationMode || "all";
    const mode = modes[(modes.indexOf(current) + 1) % modes.length];
    const result = await handleAction({ action: "set_notification_preference", conversationId: activeId, mode }, "");
    if (result) { await refreshActiveConversation(); setToast(`Notifications set to ${mode === "nothing" ? "muted" : mode}.`); }
  }

  async function saveGroupDetails(event) {
    event.preventDefault();
    const result = await handleAction({ action: "group_details", conversationId: activeId, name: groupNameEdit, topic: groupTopicEdit }, "Group details saved.");
    if (result) { setModal(""); await refreshActiveConversation(); }
  }

  async function addGroupInvites() {
    if (!groupInvites.length) return;
    const result = await handleAction({ action: "group_add_members", conversationId: activeId, memberIds: groupInvites }, "Members added.");
    if (result) { setGroupInvites([]); await refreshActiveConversation(); }
  }

  async function manageGroup(action, memberId, successMessage) {
    const result = await handleAction({ action, conversationId: activeId, memberId }, successMessage);
    if (result) await refreshActiveConversation();
    return result;
  }

  async function savePresence(event) {
    event.preventDefault();
    const result = await handleAction({ action: "set_presence", ...presenceDraft }, "");
    if (result) setPresenceMenu(false);
  }

  function openGroupDetails() {
    setGroupNameEdit(headerConversation?.name || "");
    setGroupTopicEdit(headerConversation?.topic || "");
    setGroupInvites([]);
    setModal("groupDetails");
  }

  function openMessageSearch() {
    setMessageSearch("");
    setMessageResults([]);
    setMessageSearchError("");
    setModal("messageSearch");
  }

  function openServer(server) {
    stopTyping();
    setActiveServerId(server.id);
    setActiveServer(null);
    setQuickRecipient(null);
    setConversation(null);
    setActiveId("");
    setActiveArea("community");
    setMobileThread(false);
    setModal("");
  }

  function selectChannel(channel) {
    stopTyping();
    setQuickRecipient(null);
    setConversation(null);
    setReplyTarget(null);
    setShowPinnedOnly(false);
    setActiveId(channel.conversationId);
    setActiveArea("community");
    setMobileThread(true);
    postChat({ action: "mark_read", conversationId: channel.conversationId }).then(() => refreshOverview(true)).catch(() => {});
  }

  function openCreateServer() {
    setServerName("");
    setServerDescription("");
    setServerIsPublic(true);
    setServerIsLocked(false);
    setModal("createServer");
  }

  function openServerAuditLog() {
    setModal("serverAuditLog");
  }

  function openServerSettings() {
    if (!activeServer) return;
    setServerName(activeServer.name || "");
    setServerDescription(activeServer.description || "");
    setServerIsPublic(Boolean(activeServer.isPublic));
    setServerIsLocked(Boolean(activeServer.isLocked));
    setModal("serverSettings");
  }

  function openServerDiscovery() {
    setServerSearch("");
    setServerSearchResults([]);
    setModal("discoverServers");
  }

  function openCreateCategory() {
    setServerCategoryName("");
    setModal("createCategory");
  }

  function openServerMembers() {
    setServerMemberTab("members");
    setModal("serverMembers");
  }

  function openMemberModeration(member) {
    setModerationTarget(member);
    setModerationTimeoutMinutes(60);
    setModerationBanMinutes(0);
    setModerationReason("");
    setModal("memberModeration");
  }

  function openServerRoles() {
    const members = (activeServer?.members || []).filter(member => String(member.id) !== String(activeServer?.ownerId) && String(member.id) !== String(user.id));
    const target = members[0];
    setServerRoleName("");
    setServerRoleColor("#9b8cff");
    setServerRolePermissions([]);
    setRoleTargetMemberId(target?.id || "");
    setRoleTargetIds((target?.roles || []).filter(role => !role.isDefault).map(role => role.id));
    setModal("serverRoles");
  }

  function selectRoleTarget(memberId) {
    const target = activeServer?.members?.find(member => member.id === memberId);
    setRoleTargetMemberId(memberId);
    setRoleTargetIds((target?.roles || []).filter(role => !role.isDefault).map(role => role.id));
  }

  function openCreateChannel() {
    setServerChannelName("");
    setServerChannelDescription("");
    setEditingChannelId("");
    setServerChannelType("text");
    setServerChannelPrivate(false);
    setServerChannelMemberIds([]);
    setServerChannelNsfw(false);
    setServerChannelLocked(false);
    setServerChannelSlowMode(0);
    setServerChannelCategory(activeServer?.categories?.[0]?.id || "");
    setModal("createChannel");
  }

  function openChannelSettings(channel) {
    if (!channel) return;
    setEditingChannelId(channel.id);
    setServerChannelName(channel.name || "");
    setServerChannelDescription(channel.description || "");
    setServerChannelType(channel.type || "text");
    setServerChannelPrivate(Boolean(channel.isPrivate));
    setServerChannelMemberIds((channel.memberIds || []).map(String));
    setServerChannelNsfw(Boolean(channel.isNsfw));
    setServerChannelLocked(Boolean(channel.isLocked));
    setServerChannelSlowMode(Number(channel.slowModeSeconds || 0));
    setServerChannelCategory(channel.categoryId || "");
    setModal("channelSettings");
  }

  async function createServerSubmit(event) {
    event.preventDefault();
    setCommunityBusy(true);
    try {
      const result = await postCommunity({ action: "create_server", name: serverName, description: serverDescription, isPublic: serverIsPublic });
      setModal("");
      setActiveServerId(result.serverId);
      setActiveServer(null);
      setActiveId(result.conversationId);
      setActiveArea("community");
      setMobileThread(true);
      setToast("Community created.");
      await Promise.all([refreshCommunities(true), refreshServer(result.serverId, true)]);
    } catch (cause) { setToast(cause.message || "Couldn’t create this community."); }
    finally { setCommunityBusy(false); }
  }

  async function saveServerSettings(event) {
    event.preventDefault();
    if (!activeServerId) return;
    setCommunityBusy(true);
    try {
      await postCommunity({
        action: "update_server", serverId: activeServerId, name: serverName,
        description: serverDescription, isPublic: serverIsPublic, isLocked: serverIsLocked,
      });
      setModal("");
      await Promise.all([refreshServer(activeServerId, true), refreshCommunities(true)]);
      setToast("Server settings saved.");
    } catch (cause) { setToast(cause.message || "Couldn’t save server settings."); }
    finally { setCommunityBusy(false); }
  }

  async function createChannelSubmit(event) {
    event.preventDefault();
    if (!activeServerId) return;
    setCommunityBusy(true);
    try {
      const result = await postCommunity({
        action: "create_channel", serverId: activeServerId, name: serverChannelName,
        description: serverChannelDescription, type: serverChannelType,
        isPrivate: serverChannelPrivate, memberIds: serverChannelMemberIds, isNsfw: serverChannelNsfw,
        slowModeSeconds: serverChannelSlowMode, categoryId: serverChannelCategory || null,
      });
      setModal("");
      await refreshServer(activeServerId, true);
      selectChannel({ conversationId: result.conversationId });
      setToast("Channel created.");
    } catch (cause) { setToast(cause.message || "Couldn’t create this channel."); }
    finally { setCommunityBusy(false); }
  }

  async function saveChannelSettings(event) {
    event.preventDefault();
    if (!activeServerId || !editingChannelId) return;
    setCommunityBusy(true);
    try {
      const result = await postCommunity({
        action: "update_channel", serverId: activeServerId, channelId: editingChannelId,
        name: serverChannelName, description: serverChannelDescription, type: serverChannelType,
        isPrivate: serverChannelPrivate, memberIds: serverChannelMemberIds, isNsfw: serverChannelNsfw,
        isLocked: serverChannelLocked, slowModeSeconds: serverChannelSlowMode, categoryId: serverChannelCategory || null,
      });
      setModal("");
      await refreshServer(activeServerId, true);
      if (activeId === result.conversationId) await refreshConversation(activeId, true);
      setToast("Channel settings saved.");
    } catch (cause) { setToast(cause.message || "Couldn’t save channel settings."); }
    finally { setCommunityBusy(false); }
  }

  async function deleteChannel() {
    if (!activeServerId || !editingChannelId) return;
    if (!window.confirm(`Delete #${serverChannelName} and all of its messages? This cannot be undone.`)) return;
    setCommunityBusy(true);
    try {
      await postCommunity({ action: "delete_channel", serverId: activeServerId, channelId: editingChannelId });
      setModal("");
      if (activeServer?.channels?.some(channel => channel.id === editingChannelId && channel.conversationId === activeId)) {
        setActiveId("");
        setConversation(null);
        setReplyTarget(null);
        setMobileThread(false);
      }
      await refreshServer(activeServerId, true);
      setToast("Channel deleted.");
    } catch (cause) { setToast(cause.message || "Couldn’t delete this channel."); }
    finally { setCommunityBusy(false); }
  }

  async function createCategorySubmit(event) {
    event.preventDefault();
    if (!activeServerId) return;
    setCommunityBusy(true);
    try {
      await postCommunity({ action: "create_category", serverId: activeServerId, name: serverCategoryName });
      setModal("");
      await refreshServer(activeServerId, true);
      setToast("Category created.");
    } catch (cause) { setToast(cause.message || "Couldn’t create this category."); }
    finally { setCommunityBusy(false); }
  }

  async function moderateServerMember(member, moderationAction, expiresInMinutes = 0) {
    if (!activeServerId || !member?.id) return;
    const destructive = ["kick", "ban"].includes(moderationAction);
    if (destructive && !window.confirm(`${moderationAction === "kick" ? "Remove" : "Ban"} @${member.username} from ${activeServer?.name || "this server"}?`)) return;
    setCommunityBusy(true);
    try {
      await postCommunity({
        action: "moderate_member", serverId: activeServerId, memberId: member.id,
        moderationAction, expiresInMinutes, reason: moderationReason,
      });
      await refreshServer(activeServerId, true);
      if (moderationAction === "kick" || moderationAction === "ban" || moderationAction === "unban") {
        setModal("serverMembers");
        setServerMemberTab(moderationAction === "unban" ? "bans" : "members");
      } else setModal("serverMembers");
      const messages = {
        timeout: `Timed out @${member.username}.`, untimeout: `Removed @${member.username}’s timeout.`,
        shadowban: `Shadowbanned @${member.username}.`, unshadowban: `Removed @${member.username}’s shadowban.`,
        kick: `Removed @${member.username} from the server.`, ban: `Banned @${member.username}.`, unban: `Unbanned @${member.username}.`,
      };
      setToast(messages[moderationAction] || "Moderation action complete.");
      if (["kick", "ban"].includes(moderationAction)) await refreshCommunities(true);
    } catch (cause) { setToast(cause.message || "Couldn’t complete that moderation action."); }
    finally { setCommunityBusy(false); }
  }

  async function createServerRoleSubmit(event) {
    event.preventDefault();
    if (!activeServerId) return;
    setCommunityBusy(true);
    try {
      await postCommunity({ action: "create_role", serverId: activeServerId, name: serverRoleName, color: serverRoleColor, permissions: serverRolePermissions });
      setServerRoleName("");
      setServerRolePermissions([]);
      await refreshServer(activeServerId, true);
      setToast("Role created.");
    } catch (cause) { setToast(cause.message || "Couldn’t create this role."); }
    finally { setCommunityBusy(false); }
  }

  async function saveServerMemberRoles(event) {
    event.preventDefault();
    if (!activeServerId || !roleTargetMemberId) return;
    setCommunityBusy(true);
    try {
      await postCommunity({ action: "set_member_roles", serverId: activeServerId, memberId: roleTargetMemberId, roleIds: roleTargetIds });
      await refreshServer(activeServerId, true);
      setToast("Member roles updated.");
    } catch (cause) { setToast(cause.message || "Couldn’t update these member roles."); }
    finally { setCommunityBusy(false); }
  }

  async function joinPublicServer(server) {
    setCommunityBusy(true);
    try {
      const result = await postCommunity({ action: "join_public_server", serverId: server.id });
      setModal("");
      await refreshCommunities(true);
      openServer({ id: result.serverId });
      setToast(result.alreadyMember ? "You’re already a member." : `Joined ${result.serverName || server.name}.`);
    } catch (cause) { setToast(cause.message || "Couldn’t join this community."); }
    finally { setCommunityBusy(false); }
  }

  async function createServerInvite() {
    if (!activeServerId) return;
    setCommunityBusy(true);
    try {
      const result = await postCommunity({ action: "create_invite", serverId: activeServerId, expiresInMinutes: 10080 });
      setServerInviteLink(new URL(result.invite.href, window.location.origin).toString());
      setModal("serverInvite");
    } catch (cause) { setToast(cause.message || "Couldn’t create an invite."); }
    finally { setCommunityBusy(false); }
  }

  async function copyInviteLink() {
    try { await navigator.clipboard.writeText(serverInviteLink); setToast("Invite link copied."); }
    catch { setToast("Copy the invite link from the field."); }
  }

  async function leaveActiveServer() {
    if (!activeServerId || !activeServer) return;
    const ownsServer = String(activeServer.ownerId) === String(user.id);
    const confirmation = ownsServer
      ? `Permanently delete ${activeServer.name} and all of its channels and messages? This cannot be undone.`
      : `Leave ${activeServer.name}? You can rejoin later with a public listing or invite.`;
    if (!window.confirm(confirmation)) return;
    setCommunityBusy(true);
    try {
      const result = await postCommunity({ action: ownsServer ? "delete_server" : "leave_server", serverId: activeServerId });
      setActiveServerId("");
      setActiveServer(null);
      setActiveId("");
      setConversation(null);
      setActiveArea("messages");
      setMobileThread(false);
      setToast(ownsServer ? `${result.serverName || "Community"} deleted.` : `Left ${result.serverName || "the community"}.`);
      await refreshCommunities(true);
    } catch (cause) { setToast(cause.message || "Couldn’t update your server membership."); }
    finally { setCommunityBusy(false); }
  }

  async function openFriendDm(friend) {
    stopTyping();
    setBusy(true);
    try {
      const result = await postChat({ action: "open_dm", userId: friend.id });
      setQuickRecipient(null);
      setConversation(null);
      setActiveId(result.conversationId);
      setActiveArea("messages");
      setMobileThread(true);
      await refreshOverview(true);
    } catch (cause) { setToast(cause.message || "Couldn’t open that conversation."); }
    finally { setBusy(false); }
  }

  function selectConversation(id) {
    stopTyping();
    setActiveServerId("");
    setActiveServer(null);
    setQuickRecipient(null);
    setConversation(null);
    setReplyTarget(null);
    setFocusMessageId("");
    setShowPinnedOnly(false);
    setActiveId(id);
    setActiveArea("messages");
    setMobileThread(true);
    postChat({ action: "mark_read", conversationId: id }).then(() => refreshOverview(true)).catch(() => {});
  }

  function startNewMessage(person) {
    if (person.is_friend) { openFriendDm(person); setModal(""); return; }
    if (person.request_received) {
      setModal(""); setActiveArea("requests"); setRequestTab("friends"); setToast("This person already sent you a friend request."); return;
    }
    stopTyping();
    setReplyTarget(null);
    setDraft("");
    setQuickRecipient(person);
    setConversation({ id: "new", kind: "direct", members: [person], messages: [] });
    setActiveId("");
    setActiveArea("messages");
    setModal("");
    setMobileThread(true);
    window.setTimeout(() => composeRef.current?.focus(), 80);
  }

  async function sendMessage(event) {
    event?.preventDefault();
    const message = draft.trim();
    if (!message || busy) return;
    setBusy(true);
    try {
      const action = quickRecipient
        ? { action: "send_message", recipientId: quickRecipient.id, message }
        : { action: "send_message", conversationId: activeId, message, replyToId: replyTarget?.id };
      const result = await postChat(action);
      stopTyping(activeId || undefined);
      setDraft("");
      setReplyTarget(null);
      setQuickRecipient(null);
      setShowPinnedOnly(false);
      setActiveId(result.conversationId);
      setActiveArea(conversation?.channelId ? "community" : "messages");
      await Promise.all([refreshOverview(true), refreshConversation(result.conversationId, true)]);
    } catch (cause) { setToast(cause.message || "Message didn’t send."); }
    finally { setBusy(false); }
  }

  async function createGroup(event) {
    event.preventDefault();
    if (selectedGroupMembers.length < 1) { setToast("Choose at least one friend for the group."); return; }
    const result = await handleAction({ action: "create_group", name: groupName, memberIds: selectedGroupMembers }, "Group created.");
    if (result?.conversationId) {
      setModal(""); setGroupName(""); setSelectedGroupMembers([]); setConversation(null);
      setActiveId(result.conversationId); setActiveArea("messages"); setMobileThread(true);
    }
  }

  function changeArea(area) {
    stopTyping();
    setActiveArea(area);
    setQuickRecipient(null);
    setReplyTarget(null);
    setShowPinnedOnly(false);
    if (area !== "community") { setActiveServerId(""); setActiveServer(null); }
    if (area !== "messages" || activeArea === "community") { setActiveId(""); setConversation(null); setMobileThread(false); }
  }

  async function acceptMessageRequest(request) {
    const result = await handleAction({ action: "respond_message_request", conversationId: request.conversation_id, accept: true }, "Request accepted.");
    if (result) { setConversation(null); setActiveId(request.conversation_id); setActiveArea("messages"); setMobileThread(true); }
  }

  async function signOut() {
    await fetch("/api/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
    location.assign("/cloudphone/login");
  }

  const currentNotificationMode = headerConversation?.notificationMode || "all";
  const notificationLabel = currentNotificationMode === "nothing" ? "Muted" : currentNotificationMode === "mentions" ? "Mentions" : "Notify";
  const totalUnread = conversations.reduce((sum, item) => sum + Number(item.unreadCount || 0), 0);
  const totalMentions = conversations.reduce((sum, item) => sum + Number(item.mentionCount || 0), 0);
  const navItems = [
    { id: "messages", label: "Messages", icon: "message", badge: totalUnread, mentionBadge: totalMentions },
    { id: "friends", label: "Friends", icon: "people", badge: friends.length },
    { id: "requests", label: "Friend requests", icon: "inbox", badge: incomingRequests.length },
    { id: "messageRequests", label: "Message requests", icon: "shield", badge: messageRequests.length },
    { id: "saved", label: "Saved messages", icon: "bookmark", badge: 0 },
  ];

  return <main className={`chat-app${mobileThread ? " chat-mobile-thread" : ""}`}>
    <aside className="chat-rail" aria-label="Main navigation">
      <a className="chat-logo" href="/home" aria-label="Nish Productions home">N</a>
      <span className="chat-rail-divider" />
      <div className="chat-server-rail-list" aria-label="Your communities">{servers.map(server => <button key={server.id} className={`chat-server-rail-button${activeServerId === server.id ? " is-active" : ""}`} title={server.name} aria-label={`Open ${server.name}`} onClick={() => openServer(server)}>{server.name.slice(0, 1).toUpperCase()}</button>)}</div>
      <button className="chat-server-rail-button chat-server-rail-add" title="Create a community" aria-label="Create a community" onClick={openCreateServer}><Icon name="plus" size={17} /></button>
      <button className="chat-server-rail-button chat-server-rail-discover" title="Discover communities" aria-label="Discover communities" onClick={openServerDiscovery}><Icon name="search" size={16} /></button>
      <span className="chat-rail-divider" />
      <button className="chat-rail-button" title="Search messages" aria-label="Search messages" onClick={openMessageSearch}><Icon name="search" /></button>
      {navItems.map(item => <button key={item.id} className={`chat-rail-button${activeArea === item.id ? " is-active" : ""}`} title={item.label} aria-label={item.label} onClick={() => changeArea(item.id)}>
        <Icon name={item.icon} />{item.badge > 0 && <span className="chat-rail-badge">{item.badge > 99 ? "99+" : item.badge}</span>}{item.mentionBadge > 0 && <span className="chat-mention-rail" title={`${item.mentionBadge} unread mentions`}>@</span>}
      </button>)}
      <button className="chat-rail-button chat-rail-plus" title="Start a conversation" aria-label="Start a conversation" onClick={() => { setModal("newMessage"); setModalSearch(""); }}><Icon name="plus" /></button>
      <div className="chat-rail-spacer" />
      <button className="chat-rail-user" title={`Signed in as @${user.username}`} onClick={signOut}><Avatar name={user.name || user.username} size="sm" /></button>
    </aside>

    <aside className={`chat-sidebar${mobileThread ? " is-hidden-mobile" : ""}`}>
      <header className="chat-sidebar-header">
        <div><p className="chat-kicker">{activeServer ? `COMMUNITY · ${activeServer.memberCount || 0} MEMBERS` : "NISH PRODUCTIONS"}</p><h1>{activeServer?.name || "Nish Chat"}</h1></div>
        <div className="chat-header-actions"><button className="chat-square-icon" title="Search messages" aria-label="Search messages" onClick={openMessageSearch}><Icon name="search" size={17} /></button>{activeServerId ? <button className="chat-square-icon" title="Create channel" aria-label="Create channel" onClick={openCreateChannel}><Icon name="plus" /></button> : <button className="chat-square-icon" title="New message" aria-label="New message" onClick={() => { setModal("newMessage"); setModalSearch(""); }}><Icon name="plus" /></button>}</div>
      </header>
      <nav className="chat-sidebar-nav" aria-label="Chat sections">
        {navItems.map(item => <button key={item.id} className={`chat-sidebar-link${activeArea === item.id ? " is-active" : ""}`} onClick={() => changeArea(item.id)}>
          <Icon name={item.icon} size={16} /><span>{item.label}</span>{item.mentionBadge > 0 && <em className="chat-nav-mention">@{item.mentionBadge > 99 ? "99+" : item.mentionBadge}</em>}{item.badge > 0 && <b>{item.badge > 99 ? "99+" : item.badge}</b>}
        </button>)}
      </nav>
      <div className="chat-sidebar-server-picker" aria-label="Your communities">{servers.map(server => <button key={server.id} className={activeServerId === server.id ? "is-active" : ""} onClick={() => openServer(server)} title={server.name}>{server.name}</button>)}<button className="chat-sidebar-server-add" onClick={openCreateServer}>+ Create</button><button className="chat-sidebar-server-add" onClick={openServerDiscovery}>Discover</button></div>
      {activeServerId ? <>
        <div className="chat-section-label"><span>CHANNELS</span>{activeServer?.canManageChannels && <button title="Create channel" aria-label="Create channel" onClick={openCreateChannel}><Icon name="plus" size={15} /></button>}</div>
        <div className="chat-channel-list">
          {!activeServer && <div className="chat-sidebar-empty">Loading community channels…</div>}
          {activeServer?.categories?.map(category => {
            const categoryChannels = (activeServer.channels || []).filter(channel => channel.categoryId === category.id);
            if (!categoryChannels.length) return null;
            return <div key={category.id} className="chat-channel-category"><b>{category.name}</b>{categoryChannels.map(channel => <button key={channel.id} className={`chat-channel-row${channel.conversationId === activeId ? " is-active" : ""}`} onClick={() => selectChannel(channel)}><span className="chat-channel-hash">{channel.type === "voice" ? "◖" : "#"}</span><span className="chat-channel-copy"><b>{channel.name}</b>{channel.unreadCount > 0 && <i>{channel.unreadCount}</i>}</span></button>)}</div>;
          })}
          {(activeServer?.channels || []).filter(channel => !channel.categoryId).map(channel => <button key={channel.id} className={`chat-channel-row${channel.conversationId === activeId ? " is-active" : ""}`} onClick={() => selectChannel(channel)}><span className="chat-channel-hash">{channel.type === "voice" ? "◖" : "#"}</span><span className="chat-channel-copy"><b>{channel.name}</b>{channel.unreadCount > 0 && <i>{channel.unreadCount}</i>}</span></button>)}
          {activeServer && !activeServer.channels?.length && <div className="chat-sidebar-empty">No channels are visible in this community.</div>}
          {communityError && <div className="chat-sidebar-empty">{communityError}</div>}
        </div>
        <div className="chat-section-label"><span>COMMUNITY</span></div>
        <div className="chat-community-actions">{activeServer?.canManageChannels && <button className="chat-sidebar-link" onClick={openCreateCategory}><Icon name="plus" size={15}/><span>Create category</span></button>}{activeServer?.canManage && <button className="chat-sidebar-link" onClick={openServerSettings}><Icon name="shield" size={15}/><span>Server settings</span></button>}{activeServer?.canManage && <button className="chat-sidebar-link" onClick={openServerAuditLog}><Icon name="inbox" size={15}/><span>Audit log</span></button>}{activeServer && <button className="chat-sidebar-link" onClick={openServerMembers}><Icon name="people" size={15}/><span>{activeServer.canModerateMembers ? "Members & moderation" : "View members"}</span></button>}{activeServer?.canManageRoles && <button className="chat-sidebar-link" onClick={openServerRoles}><Icon name="shield" size={15}/><span>Manage roles</span></button>}{activeServer?.canCreateInvite && <button className="chat-sidebar-link" onClick={createServerInvite} disabled={communityBusy}><Icon name="inbox" size={15}/><span>Create invite link</span></button>}{activeServer && <button className="chat-sidebar-link chat-community-leave" onClick={leaveActiveServer} disabled={communityBusy}><Icon name="close" size={15}/><span>{String(activeServer.ownerId) === String(user.id) ? "Delete community" : "Leave community"}</span></button>}<button className="chat-sidebar-link" onClick={() => { setActiveServerId(""); setActiveServer(null); setActiveArea("messages"); setActiveId(""); setConversation(null); }}><Icon name="back" size={15}/><span>Back to direct messages</span></button></div>
      </> : <>
        <div className="chat-section-label"><span>DIRECT MESSAGES</span><button title="New group" aria-label="Create a group" onClick={() => { setModal("newGroup"); setSelectedGroupMembers([]); }}><Icon name="plus" size={15} /></button></div>
        <label className="chat-search chat-conversation-search"><Icon name="search" size={15} /><input value={sidebarSearch} onChange={event => setSidebarSearch(event.target.value)} placeholder="Find a conversation" aria-label="Find a conversation" /></label>
        <div className="chat-conversation-list">
          {filteredConversations.map(item => {
            const person = conversationPerson(item, user.id);
            return <button key={item.id} className={`chat-conversation-row${item.id === activeId ? " is-active" : ""}`} onClick={() => selectConversation(item.id)}>
              <Avatar name={item.kind === "group" ? item.name : person?.name} username={person?.username} group={item.kind === "group"} />
              <span className="chat-conversation-copy"><b>{conversationTitle(item, user.id)}</b><small>{item.lastMessage ? `${item.lastMessage.senderName || ""}: ${item.lastMessage.body}` : item.kind === "group" ? `${item.memberCount} members · Start the conversation` : `@${person?.username || "member"}`}</small></span>
              {item.mentionCount > 0 && <span className="chat-conversation-mention" title={`${item.mentionCount} unread mentions`}>@{item.mentionCount}</span>}
              {item.unreadCount > 0 && <span className="chat-unread-dot" aria-label={`${item.unreadCount} unread`} />}
            </button>;
          })}
          {!filteredConversations.length && <div className="chat-sidebar-empty">{conversations.length ? "No matches." : "Your conversations will show up here."}</div>}
        </div>
      </>}
      <footer className="chat-user-footer">
        <button className="chat-presence-trigger" title="Edit presence and custom status" onClick={() => setPresenceMenu(value => !value)}>
          <span className="chat-presence-avatar"><Avatar name={user.name || user.username} username={user.username} size="sm" /><i className={`chat-presence-dot is-${overview?.presence?.status || "online"}`} /></span>
          <span><b>{user.name || user.username}</b><small><span className={`chat-presence-text is-${overview?.presence?.status || "online"}`}>{overview?.presence?.customStatusEmoji ? `${overview.presence.customStatusEmoji} ` : ""}{overview?.presence?.customStatus || overview?.presence?.status || "online"}</span> · @{user.username}</small></span>
        </button>
        <button title="Sign out" aria-label="Sign out" onClick={signOut}><Icon name="logout" size={16} /></button>
        {presenceMenu && <form className="chat-presence-menu" onSubmit={savePresence}>
          <b>Set your status</b>
          <label>Status<select value={presenceDraft.status} onChange={event => setPresenceDraft(current => ({ ...current, status: event.target.value }))}><option value="online">Online</option><option value="idle">Idle</option><option value="dnd">Do not disturb</option><option value="invisible">Appear offline</option></select></label>
          <label>Custom status<input value={presenceDraft.customStatus} onChange={event => setPresenceDraft(current => ({ ...current, customStatus: event.target.value.slice(0, 80) }))} maxLength={80} placeholder="What are you up to?" /></label>
          <div className="chat-presence-extra"><label>Emoji<input value={presenceDraft.customStatusEmoji} onChange={event => setPresenceDraft(current => ({ ...current, customStatusEmoji: event.target.value.slice(0, 8) }))} maxLength={8} placeholder="🙂" /></label><label>Clear after<select value={presenceDraft.customStatusExpiresIn} onChange={event => setPresenceDraft(current => ({ ...current, customStatusExpiresIn: Number(event.target.value) }))}><option value={0}>Never</option><option value={15}>15 minutes</option><option value={60}>1 hour</option><option value={240}>4 hours</option><option value={1440}>Today</option></select></label></div>
          <button className="chat-button chat-button-primary" disabled={busy}>Save status</button>
        </form>}
      </footer>
    </aside>

    <section className="chat-main">
      {activeArea === "messages" || activeArea === "community" ? <>
        {headerConversation || quickRecipient ? <>
          <header className="chat-topbar">
            <button className="chat-back-button" aria-label="Back to conversations" onClick={() => setMobileThread(false)}><Icon name="back" /></button>
            <Avatar name={title} username={headerPerson?.username} group={headerConversation?.kind === "group" && !headerConversation?.channelId} size="sm" />
            <div className="chat-topbar-title"><h2>{title}</h2><p>{headerConversation?.channelId ? `${headerConversation.serverName || activeServer?.name || "Community"} · ${headerConversation.channelType || "text"} channel` : headerConversation?.kind === "group" ? (headerConversation.topic || `${headerConversation.members?.length || headerConversation.memberCount || 0} members`) : headerPerson ? <><i className={`chat-presence-dot is-${headerPerson.presence || "offline"}`} />{conversation?.typingUsers?.length ? `${conversation.typingUsers.map(person => person.name || person.username).join(", ")} typing…` : `${headerPerson.presence || "offline"} · @${headerPerson.username}`}</> : "New direct message"}</p></div>
            {quickRecipient && <span className="chat-request-note">First message creates a message request</span>}
            {headerConversation?.channelId && activeId && <div className="chat-topbar-actions"><button className={`chat-quiet-button${currentNotificationMode !== "all" ? " is-selected" : ""}`} title="Cycle notification preference" onClick={cycleNotificationPreference}>{notificationLabel}</button><button className={`chat-quiet-button${showPinnedOnly ? " is-selected" : ""}`} onClick={() => setShowPinnedOnly(value => !value)}>Pins</button>{activeServer?.canManageChannels && activeChannel && <button className="chat-quiet-button" title="Channel settings" aria-label="Channel settings" onClick={() => openChannelSettings(activeChannel)}><Icon name="shield" size={13} /></button>}</div>}
            {headerConversation?.kind === "group" && !headerConversation?.channelId && activeId && <div className="chat-topbar-actions"><button className={`chat-quiet-button${currentNotificationMode !== "all" ? " is-selected" : ""}`} title="Cycle notification preference" onClick={cycleNotificationPreference}>{notificationLabel}</button><button className={`chat-quiet-button${showPinnedOnly ? " is-selected" : ""}`} onClick={() => setShowPinnedOnly(value => !value)}>Pins</button><button className="chat-quiet-button" onClick={openGroupDetails}>Group info</button><button className="chat-quiet-button" onClick={() => handleAction({ action: "leave_group", conversationId: activeId }, "You left the group.").then(result => { if (result) { stopTyping(); setActiveId(""); setConversation(null); setMobileThread(false); } })}>Leave</button></div>}
            {headerConversation?.kind === "direct" && activeId && <div className="chat-topbar-actions"><button className={`chat-quiet-button${currentNotificationMode !== "all" ? " is-selected" : ""}`} title="Cycle notification preference" onClick={cycleNotificationPreference}>{notificationLabel}</button><button className={`chat-quiet-button${showPinnedOnly ? " is-selected" : ""}`} onClick={() => setShowPinnedOnly(value => !value)}>Pins</button></div>}
          </header>
          <div className="chat-message-scroll">
            {!conversation?.messages?.length ? <div className="chat-conversation-start"><Avatar name={title} username={headerPerson?.username} group={headerConversation?.kind === "group"} size="lg" /><p className="chat-kicker">YOU’RE HERE</p><h2>{title}</h2><p>{quickRecipient ? `Send a first message to @${quickRecipient.username}. They can accept or decline the message request.` : "This is the beginning of the conversation."}</p></div> : <div className="chat-message-list">
              {(showPinnedOnly ? conversation.messages.filter(message => message.isPinned) : conversation.messages).map(message => <ChatMessage key={message.id} message={message} own={message.senderId === user.id} canDelete={Boolean(conversation?.canManageMessages)} onReply={target => { setReplyTarget(target); composeRef.current?.focus(); }} onReact={async (target, emoji) => { const result = await handleAction({ action: "toggle_reaction", messageId: target.id, emoji }, ""); if (result) await refreshActiveConversation(); }} onPin={async target => { const result = await handleAction({ action: "toggle_pin", messageId: target.id }, ""); if (result) await refreshActiveConversation(); }} onBookmark={async target => { const result = await handleAction({ action: "toggle_bookmark", messageId: target.id }, ""); if (result) { await Promise.all([refreshActiveConversation(), refreshSavedMessages()]); } }} onEdit={async (target, body) => { const result = await handleAction({ action: "edit_message", messageId: target.id, message: body }, "Message edited."); if (result) await refreshActiveConversation(); return Boolean(result); }} onDelete={async target => { if (!window.confirm(own ? "Delete this message? This can’t be undone." : "Delete this member’s message? This moderation action can’t be undone.")) return; const result = await handleAction({ action: "delete_message", messageId: target.id }, "Message deleted."); if (result) await refreshActiveConversation(); }} />)}
              {showPinnedOnly && !conversation.messages.some(message => message.isPinned) && <div className="chat-sidebar-empty">There are no pinned messages in this conversation yet.</div>}
              <div ref={messageEndRef} />
            </div>}
          </div>
          {activeId && conversation?.typingUsers?.length > 0 && <div className="chat-typing-line">{conversation.typingUsers.map(person => person.name || `@${person.username}`).join(", ")} {conversation.typingUsers.length === 1 ? "is" : "are"} typing…</div>}
          <form className="chat-composer" onSubmit={sendMessage}>
            {replyTarget && <div className="chat-reply-composer"><span><b>Replying to {replyTarget.senderName || "message"}</b><small>{replyTarget.body}</small></span><button type="button" aria-label="Cancel reply" onClick={() => setReplyTarget(null)}>×</button></div>}
            <textarea ref={composeRef} value={draft} onChange={event => { const value = event.target.value.slice(0, 2000); draftTouched.current = true; setDraft(value); if (activeId && value.trim()) noteTyping(activeId); else stopTyping(activeId || undefined); }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(event); } }} placeholder={`Message ${title} · use @username to mention`} maxLength={2000} aria-label={`Message ${title}`} />
            <div className="chat-composer-bottom"><span>Enter to send · Shift+Enter for a new line <i>{draft.length}/2000</i></span><button className="chat-send-button" type="submit" disabled={busy || !draft.trim()} aria-label="Send message"><Icon name="send" size={17} /></button></div>
          </form>
        </> : activeArea === "community" ? <EmptyCommunity server={activeServer} onCreateChannel={openCreateChannel} onInvite={createServerInvite} onDiscover={openServerDiscovery} canManage={activeServer?.canManageChannels} /> : <EmptyMessages onNewMessage={() => { setModal("newMessage"); setModalSearch(""); }} onNewGroup={() => { setModal("newGroup"); setSelectedGroupMembers([]); }} />}
      </> : activeArea === "friends" ? <FriendsPanel
        friends={friends} blockedUsers={blockedUsers} friendTab={friendTab} setFriendTab={setFriendTab}
        search={friendSearch} setSearch={setFriendSearch} results={friendResults} busy={busy}
        onAdd={username => handleAction({ action: "send_friend_request", username }, "Friend request sent.")}
        onMessage={openFriendDm} onRemove={friend => handleAction({ action: "remove_friend", userId: friend.id }, "Friend removed.")}
        onBlock={friend => handleAction({ action: "block_user", userId: friend.id }, "Account blocked.")}
        onUnblock={person => handleAction({ action: "unblock_user", userId: person.id }, "Account unblocked.")}
        onRequests={() => { setActiveArea("requests"); setRequestTab("friends"); }}
      /> : activeArea === "requests" ? <RequestsPanel
        incoming={incomingRequests} outgoing={outgoingRequests} tab={requestTab} setTab={setRequestTab} busy={busy}
        onAccept={request => handleAction({ action: "respond_friend_request", requestId: request.id, accept: true }, "Friend request accepted.")}
        onDecline={request => handleAction({ action: "respond_friend_request", requestId: request.id, accept: false }, "Request declined.")}
        onCancel={request => handleAction({ action: "cancel_friend_request", requestId: request.id }, "Request cancelled.")}
      /> : activeArea === "messageRequests" ? <MessageRequestsPanel
        requests={messageRequests} busy={busy}
        onAccept={acceptMessageRequest}
        onDecline={request => handleAction({ action: "respond_message_request", conversationId: request.conversation_id, accept: false }, "Message request declined.")}
        onBlock={request => handleAction({ action: "block_user", userId: request.user_id }, "Account blocked.")}
      /> : <SavedMessagesPanel messages={savedMessages} onOpen={openSearchResult} onRemove={async message => {
        const result = await handleAction({ action: "toggle_bookmark", messageId: message.id }, "");
        if (result) await refreshSavedMessages();
      }} />}
      {error && <div className="chat-error-banner">{error} <button onClick={() => refreshOverview()}>Retry</button></div>}
    </section>

    {modal && <div className="chat-modal-layer" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setModal(""); }}>
      {modal === "newMessage" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="new-message-title">
        <header><div><p className="chat-kicker">START A CONVERSATION</p><h2 id="new-message-title">New message</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <label className="chat-field-label">Find a person by username<input autoFocus value={modalSearch} onChange={event => setModalSearch(event.target.value)} placeholder="Type at least 2 characters" /></label>
        <div className="chat-modal-results">{modalSearch.trim().length < 2 ? <p className="chat-muted-copy">Search for friends or other Nish Chat users.</p> : modalResults.map(person => <div className="chat-user-result" key={person.id}><Avatar name={person.name} username={person.username} /><span><b>{person.name}</b><small>@{person.username}{person.is_friend ? " · Friend" : person.request_sent ? " · Request pending" : ""}</small></span>
          {person.request_received ? <button className="chat-button" onClick={() => { setModal(""); setActiveArea("requests"); setRequestTab("friends"); }}>Review request</button> : person.request_sent ? <span className="chat-inline-state">Pending</span> : <button className="chat-button chat-button-primary" onClick={() => startNewMessage(person)}>Message</button>}</div>)}</div>
        <p className="chat-modal-footnote">If you message someone who isn’t your friend, it will arrive as a message request.</p>
      </section> : modal === "newGroup" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="new-group-title">
        <header><div><p className="chat-kicker">PRIVATE GROUP CONVERSATION</p><h2 id="new-group-title">Create a group</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form onSubmit={createGroup}>
          <label className="chat-field-label">Group name<input autoFocus value={groupName} onChange={event => setGroupName(event.target.value)} placeholder="Weekend plans" maxLength={60} /></label>
          <p className="chat-field-label">Choose friends <span className="chat-muted-copy">{selectedGroupMembers.length}/9 selected</span></p>
          <div className="chat-modal-results chat-group-picker">{friends.map(friend => {
            const selected = selectedGroupMembers.includes(friend.id);
            return <button type="button" key={friend.id} className={`chat-user-result chat-user-result-button${selected ? " is-selected" : ""}`} onClick={() => setSelectedGroupMembers(current => selected ? current.filter(id => id !== friend.id) : current.length < 9 ? [...current, friend.id] : current)}>
              <Avatar name={friend.name} username={friend.username} /><span><b>{friend.name}</b><small>@{friend.username}</small></span><span className={`chat-select-check${selected ? " is-on" : ""}`}>{selected && <Icon name="check" size={14} />}</span>
            </button>;
          })}{!friends.length && <p className="chat-muted-copy">Add a friend first to start a group.</p>}</div>
          <div className="chat-modal-actions"><button type="button" className="chat-button" onClick={() => setModal("")}>Cancel</button><button className="chat-button chat-button-primary" disabled={busy || !selectedGroupMembers.length}>Create group</button></div>
        </form>
      </section> : modal === "createServer" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="create-server-title">
        <header><div><p className="chat-kicker">START A COMMUNITY</p><h2 id="create-server-title">Create a server</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form className="chat-community-form" onSubmit={createServerSubmit}>
          <label className="chat-field-label">Server name<input autoFocus value={serverName} onChange={event => setServerName(event.target.value.slice(0, 60))} maxLength={60} placeholder="Creative studio" required /></label>
          <label className="chat-field-label">Description <span className="chat-muted-copy">Optional</span><textarea value={serverDescription} onChange={event => setServerDescription(event.target.value.slice(0, 500))} maxLength={500} rows={3} placeholder="What will this community be about?" /></label>
          <label className="chat-check-label"><input type="checkbox" checked={serverIsPublic} onChange={event => setServerIsPublic(event.target.checked)} /> Listed in public discovery. Turn off to make it invite-only.</label>
          <p className="chat-modal-footnote">Your server and channels are stored in PostgreSQL. You can create invite links after it is set up.</p>
          <div className="chat-modal-actions"><button type="button" className="chat-button" onClick={() => setModal("")}>Cancel</button><button className="chat-button chat-button-primary" disabled={communityBusy || serverName.trim().length < 2}>{communityBusy ? "Creating…" : "Create server"}</button></div>
        </form>
      </section> : modal === "discoverServers" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="discover-title">
        <header><div><p className="chat-kicker">PUBLIC SPACES</p><h2 id="discover-title">Discover communities</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <label className="chat-field-label">Search public servers<input autoFocus value={serverSearch} onChange={event => setServerSearch(event.target.value.slice(0, 100))} placeholder="Search by name or description" /></label>
        <div className="chat-modal-results chat-server-discovery-list">{serverSearchBusy ? <p className="chat-muted-copy">Searching…</p> : (serverSearch.trim().length >= 2 ? serverSearchResults : communityOverview.discovery || []).map(server => <article className="chat-server-result" key={server.id}><Avatar name={server.name} size="sm" group /><span><b>{server.name}</b><small>{server.memberCount} members · {server.description || "A public Nish community"}</small></span><button className="chat-button chat-button-primary" disabled={communityBusy || servers.some(member => member.id === server.id)} onClick={() => joinPublicServer(server)}>{servers.some(member => member.id === server.id) ? "Joined" : "Join"}</button></article>)}{!serverSearchBusy && serverSearch.trim().length >= 2 && !serverSearchResults.length && <p className="chat-muted-copy">No public communities matched.</p>}</div>
        <div className="chat-modal-actions"><button className="chat-button" onClick={openCreateServer}>Create a server</button><button className="chat-button" onClick={() => setModal("")}>Done</button></div>
      </section> : modal === "serverAuditLog" ? <section className="chat-modal chat-audit-modal" role="dialog" aria-modal="true" aria-labelledby="server-audit-title">
        <header><div><p className="chat-kicker">{activeServer?.name || "COMMUNITY"}</p><h2 id="server-audit-title">Audit log</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <div className="chat-audit-list">{(activeServer?.auditLog || []).map((entry, index) => <article className="chat-audit-entry" key={`${entry.createdAt}-${index}`}>
          <b>{String(entry.action || "activity").replaceAll("_", " ")}</b>
          <small>{entry.actorName || entry.actorUsername || "Former member"}{entry.targetName || entry.targetUsername ? ` → ${entry.targetName || entry.targetUsername}` : ""} · {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small>
          {entry.details && Object.keys(entry.details).length > 0 && <code>{JSON.stringify(entry.details)}</code>}
        </article>)}{!activeServer?.auditLog?.length && <p className="chat-muted-copy">No community activity has been recorded yet.</p>}</div>
        <div className="chat-modal-actions"><button className="chat-button" onClick={() => setModal("")}>Done</button></div>
      </section> : modal === "serverSettings" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="server-settings-title">
        <header><div><p className="chat-kicker">COMMUNITY CONTROLS</p><h2 id="server-settings-title">Server settings</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form className="chat-community-form" onSubmit={saveServerSettings}>
          <label className="chat-field-label">Server name<input autoFocus value={serverName} onChange={event => setServerName(event.target.value.slice(0, 60))} maxLength={60} required /></label>
          <label className="chat-field-label">Description<textarea value={serverDescription} onChange={event => setServerDescription(event.target.value.slice(0, 500))} maxLength={500} rows={3} /></label>
          <label className="chat-check-label"><input type="checkbox" checked={serverIsPublic} onChange={event => setServerIsPublic(event.target.checked)} /> Listed in public discovery</label>
          <label className="chat-check-label"><input type="checkbox" checked={serverIsLocked} onChange={event => setServerIsLocked(event.target.checked)} /> Lock the server so only managers can post</label>
          <div className="chat-modal-actions"><button type="button" className="chat-button" onClick={() => setModal("")}>Cancel</button><button className="chat-button chat-button-primary" disabled={communityBusy || serverName.trim().length < 2}>{communityBusy ? "Saving…" : "Save settings"}</button></div>
        </form>
      </section> : modal === "createChannel" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="create-channel-title">
        <header><div><p className="chat-kicker">{activeServer?.name || "COMMUNITY"}</p><h2 id="create-channel-title">Create a channel</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form className="chat-community-form" onSubmit={createChannelSubmit}>
          <label className="chat-field-label">Channel name<input autoFocus value={serverChannelName} onChange={event => setServerChannelName(event.target.value.slice(0, 80))} maxLength={80} placeholder="announcements" required /></label>
          <label className="chat-field-label">Channel type<select value={serverChannelType} onChange={event => setServerChannelType(event.target.value)}><option value="text">Text</option><option value="announcement">Announcement</option><option value="forum">Forum</option><option value="voice">Voice (state tracking)</option><option value="stage">Stage (state tracking)</option></select></label>
          <label className="chat-field-label">Description <span className="chat-muted-copy">Optional</span><textarea value={serverChannelDescription} onChange={event => setServerChannelDescription(event.target.value.slice(0, 300))} maxLength={300} rows={2} placeholder="What belongs in this channel?" /></label>
          <label className="chat-field-label">Slow mode<select value={serverChannelSlowMode} onChange={event => setServerChannelSlowMode(Number(event.target.value))}><option value={0}>Off</option><option value={5}>5 seconds</option><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>1 minute</option><option value={300}>5 minutes</option><option value={600}>10 minutes</option></select></label>
          <label className="chat-field-label">Category<select value={serverChannelCategory} onChange={event => setServerChannelCategory(event.target.value)}><option value="">No category</option>{(activeServer?.categories || []).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label className="chat-check-label"><input type="checkbox" checked={serverChannelPrivate} onChange={event => { setServerChannelPrivate(event.target.checked); if (!event.target.checked) setServerChannelMemberIds([]); }} /> Private channel</label>
          {serverChannelPrivate && <div className="chat-channel-private-members"><b>Invite members <small>{serverChannelMemberIds.length}/100</small></b>{(activeServer?.members || []).filter(member => String(member.id) !== String(user.id)).map(member => {
            const selected = serverChannelMemberIds.includes(member.id);
            return <label className="chat-check-label" key={member.id}><input type="checkbox" checked={selected} disabled={!selected && serverChannelMemberIds.length >= 100} onChange={() => setServerChannelMemberIds(current => selected ? current.filter(id => id !== member.id) : current.length < 100 ? [...current, member.id] : current)} />{member.name} · @{member.username}</label>;
          })}{!activeServer?.members?.length && <small>No other members to invite yet.</small>}</div>}
          <label className="chat-check-label"><input type="checkbox" checked={serverChannelNsfw} onChange={event => setServerChannelNsfw(event.target.checked)} /> Mature-content channel</label>
          <div className="chat-modal-actions"><button type="button" className="chat-button" onClick={() => setModal("")}>Cancel</button><button className="chat-button chat-button-primary" disabled={communityBusy || !serverChannelName.trim()}>{communityBusy ? "Creating…" : "Create channel"}</button></div>
        </form>
      </section> : modal === "channelSettings" ? <section className="chat-modal chat-group-modal" role="dialog" aria-modal="true" aria-labelledby="channel-settings-title">
        <header><div><p className="chat-kicker">{activeServer?.name || "COMMUNITY"}</p><h2 id="channel-settings-title">Channel settings</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form className="chat-community-form" onSubmit={saveChannelSettings}>
          <label className="chat-field-label">Channel name<input autoFocus value={serverChannelName} onChange={event => setServerChannelName(event.target.value.slice(0, 80))} maxLength={80} required /></label>
          <label className="chat-field-label">Channel type<select value={serverChannelType} onChange={event => setServerChannelType(event.target.value)}><option value="text">Text</option><option value="announcement">Announcement</option><option value="forum">Forum</option><option value="voice">Voice (state tracking)</option><option value="stage">Stage (state tracking)</option></select></label>
          <label className="chat-field-label">Description<textarea value={serverChannelDescription} onChange={event => setServerChannelDescription(event.target.value.slice(0, 300))} maxLength={300} rows={2} /></label>
          <label className="chat-field-label">Slow mode<select value={serverChannelSlowMode} onChange={event => setServerChannelSlowMode(Number(event.target.value))}><option value={0}>Off</option><option value={5}>5 seconds</option><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>1 minute</option><option value={300}>5 minutes</option><option value={600}>10 minutes</option></select></label>
          <label className="chat-field-label">Category<select value={serverChannelCategory} onChange={event => setServerChannelCategory(event.target.value)}><option value="">No category</option>{(activeServer?.categories || []).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label className="chat-check-label"><input type="checkbox" checked={serverChannelPrivate} onChange={event => { setServerChannelPrivate(event.target.checked); if (!event.target.checked) setServerChannelMemberIds([]); }} /> Private channel</label>
          {serverChannelPrivate && <div className="chat-channel-private-members"><b>Members with access <small>{serverChannelMemberIds.length}/100</small></b>{(activeServer?.members || []).filter(member => String(member.id) !== String(user.id)).map(member => {
            const memberId = String(member.id);
            const selected = serverChannelMemberIds.includes(memberId);
            return <label className="chat-check-label" key={memberId}><input type="checkbox" checked={selected} disabled={!selected && serverChannelMemberIds.length >= 100} onChange={() => setServerChannelMemberIds(current => selected ? current.filter(id => id !== memberId) : current.length < 100 ? [...current, memberId] : current)} />{member.name} · @{member.username}</label>;
          })}</div>}
          <label className="chat-check-label"><input type="checkbox" checked={serverChannelNsfw} onChange={event => setServerChannelNsfw(event.target.checked)} /> Mature-content channel</label>
          <label className="chat-check-label"><input type="checkbox" checked={serverChannelLocked} onChange={event => setServerChannelLocked(event.target.checked)} /> Lock channel for moderation</label>
          <div className="chat-modal-actions"><button type="button" className="chat-icon-danger" disabled={communityBusy} onClick={deleteChannel}>Delete channel</button><button type="button" className="chat-button" onClick={() => setModal("")}>Cancel</button><button className="chat-button chat-button-primary" disabled={communityBusy || !serverChannelName.trim()}>{communityBusy ? "Saving…" : "Save channel"}</button></div>
        </form>
      </section> : modal === "createCategory" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="create-category-title">
        <header><div><p className="chat-kicker">{activeServer?.name || "COMMUNITY"}</p><h2 id="create-category-title">Create a category</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form className="chat-community-form" onSubmit={createCategorySubmit}>
          <label className="chat-field-label">Category name<input autoFocus value={serverCategoryName} onChange={event => setServerCategoryName(event.target.value.slice(0, 60))} maxLength={60} placeholder="Voice Channels" required /></label>
          <div className="chat-modal-actions"><button type="button" className="chat-button" onClick={() => setModal("")}>Cancel</button><button className="chat-button chat-button-primary" disabled={communityBusy || !serverCategoryName.trim()}>{communityBusy ? "Creating…" : "Create category"}</button></div>
        </form>
      </section> : modal === "serverMembers" ? <section className="chat-modal chat-group-modal" role="dialog" aria-modal="true" aria-labelledby="server-members-title">
        <header><div><p className="chat-kicker">{activeServer?.name || "COMMUNITY"}</p><h2 id="server-members-title">Members</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <div className="chat-tabs" role="tablist">
          <button className={serverMemberTab === "members" ? "is-active" : ""} onClick={() => setServerMemberTab("members")}>Members <b>{activeServer?.memberCount || 0}</b></button>
          {activeServer?.canModerateMembers && <button className={serverMemberTab === "bans" ? "is-active" : ""} onClick={() => setServerMemberTab("bans")}>Bans <b>{activeServer?.bans?.length || 0}</b></button>}
        </div>
        {serverMemberTab === "members" ? <div className="chat-server-members-list">{(activeServer?.members || []).map(member => <article className="chat-server-member-result" key={member.id}>
          <Avatar name={member.name} username={member.username} size="sm" />
          <span><b>{member.name || member.username}{String(member.id) === String(user.id) ? " · you" : ""}</b><small>@{member.username} · joined {formatTime(member.joinedAt)}</small>
            <i>{(member.roles || []).filter(role => !role.isDefault).map(role => role.name).join(" · ") || "Member"}{member.isShadowbanned ? " · shadowbanned" : ""}{member.timedOutUntil && new Date(member.timedOutUntil).getTime() > Date.now() ? " · timed out" : ""}</i>
          </span>
          {activeServer?.canModerateMembers && String(member.id) !== String(activeServer?.ownerId) && String(member.id) !== String(user.id) && <button className="chat-button" onClick={() => openMemberModeration(member)}>Manage</button>}
        </article>)}{!activeServer?.members?.length && <p className="chat-muted-copy">No server members were found.</p>}</div> : <div className="chat-server-members-list">{(activeServer?.bans || []).map(ban => <article className="chat-server-member-result" key={ban.id}>
          <Avatar name={ban.name} username={ban.username} size="sm" />
          <span><b>{ban.name || ban.username}</b><small>@{ban.username} · {ban.expiresAt ? `expires ${new Date(ban.expiresAt).toLocaleDateString()}` : "permanent ban"}</small><i>{ban.reason || "No reason provided"}</i></span>
          <button className="chat-button" disabled={communityBusy} onClick={() => moderateServerMember(ban, "unban")}>Unban</button>
        </article>)}{!activeServer?.bans?.length && <p className="chat-muted-copy">No active bans.</p>}</div>}
      </section> : modal === "memberModeration" ? <section className="chat-modal chat-member-moderation" role="dialog" aria-modal="true" aria-labelledby="member-moderation-title">
        <header><div><p className="chat-kicker">{activeServer?.name || "COMMUNITY MODERATION"}</p><h2 id="member-moderation-title">Manage member</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("serverMembers")}><Icon name="close" /></button></header>
        <div className="chat-moderation-target"><Avatar name={moderationTarget?.name} username={moderationTarget?.username} /><span><b>{moderationTarget?.name || "Member"}</b><small>@{moderationTarget?.username}</small></span></div>
        <label className="chat-field-label">Moderation reason <span className="chat-muted-copy">Optional, 300 characters max</span><textarea value={moderationReason} onChange={event => setModerationReason(event.target.value.slice(0, 300))} maxLength={300} rows={2} placeholder="Add context for the audit log" /></label>
        <div className="chat-moderation-section">
          <b>Timeout</b>
          {moderationTarget?.timedOutUntil && new Date(moderationTarget.timedOutUntil).getTime() > Date.now()
            ? <><small>Timed out until {new Date(moderationTarget.timedOutUntil).toLocaleString()}</small><button className="chat-button" disabled={communityBusy} onClick={() => moderateServerMember(moderationTarget, "untimeout")}>Remove timeout</button></>
            : <div className="chat-moderation-inline"><select value={moderationTimeoutMinutes} onChange={event => setModerationTimeoutMinutes(Number(event.target.value))}><option value={5}>5 minutes</option><option value={15}>15 minutes</option><option value={60}>1 hour</option><option value={1440}>1 day</option><option value={10080}>7 days</option></select><button className="chat-button" disabled={communityBusy} onClick={() => moderateServerMember(moderationTarget, "timeout", moderationTimeoutMinutes)}>Timeout member</button></div>}
        </div>
        <div className="chat-moderation-section">
          <b>Visibility</b><small>Shadowbanned messages are hidden from other community members.</small><button className="chat-button" disabled={communityBusy} onClick={() => moderateServerMember(moderationTarget, moderationTarget?.isShadowbanned ? "unshadowban" : "shadowban")}>{moderationTarget?.isShadowbanned ? "Remove shadowban" : "Shadowban member"}</button>
        </div>
        <div className="chat-moderation-section chat-moderation-danger">
          <b>Remove member</b><div className="chat-moderation-inline"><select value={moderationBanMinutes} onChange={event => setModerationBanMinutes(Number(event.target.value))}><option value={0}>Permanent ban</option><option value={1440}>1 day</option><option value={10080}>7 days</option><option value={43200}>30 days</option></select><button className="chat-button" disabled={communityBusy} onClick={() => moderateServerMember(moderationTarget, "ban", moderationBanMinutes)}>Ban member</button><button className="chat-button" disabled={communityBusy} onClick={() => moderateServerMember(moderationTarget, "kick")}>Kick</button></div>
        </div>
        <div className="chat-modal-actions"><button className="chat-button" onClick={() => setModal("serverMembers")}>Back to members</button></div>
      </section> : modal === "serverRoles" ? <section className="chat-modal chat-group-modal" role="dialog" aria-modal="true" aria-labelledby="server-roles-title">
        <header><div><p className="chat-kicker">{activeServer?.name || "COMMUNITY"}</p><h2 id="server-roles-title">Roles & permissions</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <div className="chat-role-create">
          <p className="chat-section-label">CREATE A ROLE</p>
          <form className="chat-community-form" onSubmit={createServerRoleSubmit}>
            <label className="chat-field-label">Role name<input value={serverRoleName} onChange={event => setServerRoleName(event.target.value.slice(0, 32))} maxLength={32} placeholder="Community helper" required /></label>
            <label className="chat-field-label">Role color<input className="chat-color-input" type="color" value={serverRoleColor} onChange={event => setServerRoleColor(event.target.value)} /></label>
            <div className="chat-role-permissions">{SERVER_ROLE_PERMISSIONS.map(([permission, label]) => <label className="chat-check-label" key={permission}><input type="checkbox" checked={serverRolePermissions.includes(permission)} onChange={() => setServerRolePermissions(current => current.includes(permission) ? current.filter(item => item !== permission) : [...current, permission])} />{label}</label>)}</div>
            <button className="chat-button chat-button-primary" disabled={communityBusy || !serverRoleName.trim()}>{communityBusy ? "Saving…" : "Create role"}</button>
          </form>
        </div>
        <form className="chat-community-form chat-role-assign" onSubmit={saveServerMemberRoles}>
          <p className="chat-section-label">ASSIGN ROLES TO A MEMBER</p>
          <label className="chat-field-label">Member<select value={roleTargetMemberId} onChange={event => selectRoleTarget(event.target.value)}><option value="">Choose a member</option>{(activeServer?.members || []).filter(member => String(member.id) !== String(activeServer?.ownerId) && String(member.id) !== String(user.id)).map(member => <option key={member.id} value={member.id}>{member.name} · @{member.username}</option>)}</select></label>
          <div className="chat-role-permissions">{(activeServer?.roles || []).filter(role => !role.isDefault && role.name !== "Owner").map(role => <label className="chat-check-label" key={role.id}><input type="checkbox" checked={roleTargetIds.includes(role.id)} onChange={() => setRoleTargetIds(current => current.includes(role.id) ? current.filter(id => id !== role.id) : [...current, role.id])} />{role.name}</label>)}</div>
          {!activeServer?.roles?.some(role => !role.isDefault && role.name !== "Owner") && <p className="chat-muted-copy">Create a role to assign it to members.</p>}
          <button className="chat-button chat-button-primary" disabled={communityBusy || !roleTargetMemberId}>{communityBusy ? "Saving…" : "Save member roles"}</button>
        </form>
      </section> : modal === "serverInvite" ? <section className="chat-modal" role="dialog" aria-modal="true" aria-labelledby="server-invite-title">
        <header><div><p className="chat-kicker">INVITE PEOPLE</p><h2 id="server-invite-title">Invite to {activeServer?.name || "your server"}</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <p className="chat-muted-copy">This random invite link is valid for seven days and stored as a hashed token in PostgreSQL.</p>
        <label className="chat-field-label">Invite link<div className="chat-invite-link"><input readOnly value={serverInviteLink} /><button className="chat-button chat-button-primary" onClick={copyInviteLink}>Copy</button></div></label>
        <div className="chat-modal-actions"><button className="chat-button" onClick={() => setModal("")}>Done</button></div>
      </section> : modal === "groupDetails" ? <section className="chat-modal chat-group-modal" role="dialog" aria-modal="true" aria-labelledby="group-details-title">
        <header><div><p className="chat-kicker">GROUP CONVERSATION</p><h2 id="group-details-title">Group details</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form className="chat-group-details-form" onSubmit={saveGroupDetails}>
          <label className="chat-field-label">Group name<input value={groupNameEdit} onChange={event => setGroupNameEdit(event.target.value.slice(0, 60))} maxLength={60} disabled={!conversation?.members?.some(member => member.id === user.id && member.role === "owner")} /></label>
          <label className="chat-field-label">Topic<textarea value={groupTopicEdit} onChange={event => setGroupTopicEdit(event.target.value.slice(0, 200))} maxLength={200} rows={2} placeholder="What is this group for?" disabled={!conversation?.members?.some(member => member.id === user.id && member.role === "owner")} /></label>
          {conversation?.members?.some(member => member.id === user.id && member.role === "owner") && <button className="chat-button chat-button-primary" disabled={busy || !groupNameEdit.trim()}>Save group details</button>}
        </form>
        <div className="chat-group-members-heading"><b>Members</b><span>{conversation?.members?.length || 0}/10</span></div>
        <div className="chat-group-member-list">{(conversation?.members || []).map(member => <div className="chat-group-member-row" key={member.id}>
          <Avatar name={member.name} username={member.username} size="sm" /><span><b>{member.name || member.username}</b><small>@{member.username} · {member.id === user.id ? "you" : member.presence || "offline"}</small></span><em className={member.role === "owner" ? "is-owner" : ""}>{member.role === "owner" ? "OWNER" : "MEMBER"}</em>
          {conversation?.members?.some(person => person.id === user.id && person.role === "owner") && member.id !== user.id && <div className="chat-group-member-actions"><button className="chat-button" disabled={busy} onClick={() => { if (window.confirm(`Transfer group ownership to @${member.username}?`)) manageGroup("group_transfer_owner", member.id, "Group ownership transferred."); }}>Make owner</button><button className="chat-icon-danger" disabled={busy} aria-label={`Remove ${member.name || member.username}`} onClick={() => { if (window.confirm(`Remove @${member.username} from this group?`)) manageGroup("group_remove_member", member.id, "Member removed."); }}>Remove</button></div>}
        </div>)}</div>
        {conversation?.members?.some(member => member.id === user.id && member.role === "owner") && <div className="chat-group-invites">
          <div className="chat-group-members-heading"><b>Invite friends</b><span>{groupInvites.length} selected</span></div>
          <div className="chat-group-invite-list">{friends.filter(friend => !(conversation?.members || []).some(member => member.id === friend.id)).map(friend => {
            const selected = groupInvites.includes(friend.id);
            return <button type="button" key={friend.id} className={`chat-group-invite-row${selected ? " is-selected" : ""}`} onClick={() => setGroupInvites(current => selected ? current.filter(id => id !== friend.id) : current.length < 9 ? [...current, friend.id] : current)}><Avatar name={friend.name} username={friend.username} size="sm"/><span>{friend.name || friend.username}</span><i>{selected ? "✓" : "+"}</i></button>;
          })}{!friends.length && <p className="chat-muted-copy">Add a friend before inviting people to this group.</p>}</div>
          <button className="chat-button chat-button-primary" disabled={busy || !groupInvites.length} onClick={addGroupInvites}>Add selected friends</button>
        </div>}
      </section> : <section className="chat-modal chat-search-modal" role="dialog" aria-modal="true" aria-labelledby="message-search-title">
        <header><div><p className="chat-kicker">SEARCH YOUR CONVERSATIONS</p><h2 id="message-search-title">Message search</h2></div><button className="chat-square-icon" aria-label="Close" onClick={() => setModal("")}><Icon name="close" /></button></header>
        <form className="chat-message-search-form" onSubmit={submitMessageSearch}><input autoFocus value={messageSearch} onChange={event => setMessageSearch(event.target.value.slice(0, 250))} placeholder="Search words or filters…" aria-label="Search messages"/><button className="chat-button chat-button-primary" disabled={messageSearchBusy}>Search</button></form>
        <p className="chat-search-help">Filters: <code>from:@name</code> <code>in:group</code> <code>has:link</code> <code>after:YYYY-MM-DD</code> <code>before:YYYY-MM-DD</code></p>
        {messageSearchError && <p className="chat-history-error">{messageSearchError}</p>}
        <div className="chat-modal-results chat-search-results-list">{messageSearchBusy ? <p className="chat-muted-copy">Searching PostgreSQL…</p> : messageResults.map(result => <button className="chat-search-result" key={result.id} onClick={() => openSearchResult(result)}><b>{result.senderName || result.senderUsername || "Former member"} · {result.kind === "group" ? result.name || "Group" : `@${result.senderUsername || "direct message"}`}</b><span>{result.body}</span><time>{formatTime(result.createdAt)}</time></button>)}{!messageSearchBusy && !messageSearchError && !messageResults.length && messageSearch.trim() && <p className="chat-muted-copy">No matching messages. Try another term or filter.</p>}</div>
      </section>}
    </div>}
    {toast && <div className="chat-toast" role="status">{toast}</div>}
  </main>;
}

function EmptyMessages({ onNewMessage, onNewGroup }) {
  return <div className="chat-empty-state">
    <div className="chat-empty-art"><Icon name="message" size={32} /><span><Icon name="people" size={20} /></span></div>
    <p className="chat-kicker">NISH CHAT</p><h2>Good conversations start here.</h2>
    <p>Pick a direct message, invite a friend, or make a group for everyone.</p>
    <div><button className="chat-button chat-button-primary" onClick={onNewMessage}><Icon name="plus" size={15} /> New message</button><button className="chat-button" onClick={onNewGroup}><Icon name="group" size={15} /> Create group</button></div>
  </div>;
}

function EmptyCommunity({ server, onCreateChannel, onInvite, onDiscover, canManage }) {
  return <div className="chat-empty-state">
    <div className="chat-empty-art"><Icon name="users" size={32} /><span><Icon name="message" size={18} /></span></div>
    <p className="chat-kicker">{server ? "COMMUNITY" : "NISH COMMUNITIES"}</p>
    <h2>{server ? `Welcome to ${server.name}` : "Choose a community."}</h2>
    <p>{server ? "Select a channel from the sidebar to join the conversation." : "Create a space for your people, or discover public communities."}</p>
    <div>{server ? <>{canManage && <button className="chat-button chat-button-primary" onClick={onCreateChannel}><Icon name="plus" size={15} /> Create channel</button>}{server.canCreateInvite && <button className="chat-button" onClick={onInvite}>Invite people</button>}</> : <button className="chat-button chat-button-primary" onClick={onDiscover}><Icon name="search" size={15} /> Discover communities</button>}</div>
  </div>;
}

function FriendsPanel({ friends, blockedUsers, friendTab, setFriendTab, search, setSearch, results, busy, onAdd, onMessage, onRemove, onBlock, onUnblock, onRequests }) {
  return <div className="chat-page-panel">
    <header className="chat-page-heading"><div><p className="chat-kicker">YOUR PEOPLE</p><h2>Friends</h2><p>Manage your connections and start a conversation.</p></div><button className="chat-button chat-button-primary" onClick={() => setFriendTab("add")}><Icon name="plus" size={15} /> Add a friend</button></header>
    <div className="chat-tabs" role="tablist">
      <button className={friendTab === "all" ? "is-active" : ""} onClick={() => setFriendTab("all")}>All friends <b>{friends.length}</b></button>
      <button className={friendTab === "add" ? "is-active" : ""} onClick={() => setFriendTab("add")}>Add friend</button>
      <button className={friendTab === "blocked" ? "is-active" : ""} onClick={() => setFriendTab("blocked")}>Blocked <b>{blockedUsers.length}</b></button>
    </div>
    {friendTab === "all" && <>
      <label className="chat-search chat-friend-search"><Icon name="search" size={15} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Filter your friends" aria-label="Filter friends" /></label>
      <div className="chat-friend-list">{friends.filter(friend => `${friend.name} ${friend.username}`.toLowerCase().includes(search.trim().toLowerCase())).map(friend => <div className="chat-friend-row" key={friend.id}>
        <Avatar name={friend.name} username={friend.username} /><span><b>{friend.name}</b><small><i className={`chat-presence-dot is-${friend.presence || "offline"}`} /> @{friend.username} · {friend.presence || "offline"}</small></span><div className="chat-row-actions"><button className="chat-button" onClick={() => onMessage(friend)}>Message</button><button className="chat-icon-danger" aria-label={`Remove ${friend.name}`} title="Remove friend" onClick={() => onRemove(friend)}>Remove</button><button className="chat-icon-danger" aria-label={`Block ${friend.name}`} title="Block account" onClick={() => onBlock(friend)}><Icon name="shield" size={15} /></button></div>
      </div>)}{!friends.length && <EmptyPanel title="No friends yet" text="Add someone by their exact Nish username, then start a DM or group chat." action={onRequests} actionLabel="View requests" />}</div>
    </>}
    {friendTab === "add" && <section className="chat-add-friend">
      <h3>Add by username</h3><p>Search for a Nish Chat user and send a friend request.</p>
      <form className="chat-add-form" onSubmit={event => { event.preventDefault(); onAdd(search); }}><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Enter a username" maxLength={32} /><button className="chat-button chat-button-primary" disabled={busy || search.trim().length < 3}>Send request</button></form>
      <div className="chat-search-results">{results.map(person => <div className="chat-user-result" key={person.id}><Avatar name={person.name} username={person.username} /><span><b>{person.name}</b><small>@{person.username}</small></span>{person.is_friend ? <span className="chat-inline-state">Already friends</span> : person.request_sent ? <span className="chat-inline-state">Request sent</span> : person.request_received ? <button className="chat-button" onClick={onRequests}>Respond</button> : <button className="chat-button chat-button-primary" onClick={() => onAdd(person.username)}>Add friend</button>}</div>)}
        {search.trim().length >= 2 && !results.length && <p className="chat-muted-copy">No matching accounts found.</p>}
      </div>
    </section>}
    {friendTab === "blocked" && <div className="chat-friend-list">{blockedUsers.map(person => <div className="chat-friend-row" key={person.id}><Avatar name={person.name} username={person.username} /><span><b>{person.name}</b><small>@{person.username}</small></span><button className="chat-button" onClick={() => onUnblock(person)}>Unblock</button></div>)}{!blockedUsers.length && <EmptyPanel title="No blocked users" text="People you block will be listed here." />}</div>}
  </div>;
}

function RequestsPanel({ incoming, outgoing, tab, setTab, busy, onAccept, onDecline, onCancel }) {
  return <div className="chat-page-panel">
    <header className="chat-page-heading"><div><p className="chat-kicker">CONNECTIONS</p><h2>Friend requests</h2><p>Choose who you want to connect with.</p></div></header>
    <div className="chat-tabs" role="tablist"><button className={tab === "friends" ? "is-active" : ""} onClick={() => setTab("friends")}>Received <b>{incoming.length}</b></button><button className={tab === "sent" ? "is-active" : ""} onClick={() => setTab("sent")}>Sent <b>{outgoing.length}</b></button></div>
    <div className="chat-friend-list">{tab === "friends" ? incoming.map(request => <div className="chat-friend-row" key={request.id}><Avatar name={request.sender_name} username={request.sender_username} /><span><b>{request.sender_name}</b><small>@{request.sender_username} · sent {formatTime(request.created_at)}</small></span><div className="chat-row-actions"><button className="chat-button chat-button-primary" disabled={busy} onClick={() => onAccept(request)}>Accept</button><button className="chat-button" disabled={busy} onClick={() => onDecline(request)}>Ignore</button></div></div>) : outgoing.map(request => <div className="chat-friend-row" key={request.id}><Avatar name={request.receiver_name} username={request.receiver_username} /><span><b>{request.receiver_name}</b><small>@{request.receiver_username} · waiting for a reply</small></span><button className="chat-button" disabled={busy} onClick={() => onCancel(request)}>Cancel request</button></div>)}
      {tab === "friends" && !incoming.length && <EmptyPanel title="No incoming requests" text="When someone sends you a friend request, it’ll appear here." />}
      {tab === "sent" && !outgoing.length && <EmptyPanel title="No pending requests" text="Friend requests you send will show up here until they respond." />}
    </div>
  </div>;
}

function MessageRequestsPanel({ requests, busy, onAccept, onDecline, onBlock }) {
  return <div className="chat-page-panel">
    <header className="chat-page-heading"><div><p className="chat-kicker">INBOX FILTER</p><h2>Message requests</h2><p>Review messages from people who aren’t on your friends list.</p></div></header>
    <div className="chat-request-list">{requests.map(request => <article className="chat-request-card" key={request.conversation_id}>
      <div className="chat-friend-row"><Avatar name={request.name} username={request.username} /><span><b>{request.name}</b><small>@{request.username} · {formatTime(request.last_message?.createdAt || request.created_at)}</small></span></div>
      <p className="chat-request-preview">{request.last_message?.body || "No preview available."}</p>
      <div className="chat-row-actions"><button className="chat-button chat-button-primary" disabled={busy} onClick={() => onAccept(request)}>Accept</button><button className="chat-button" disabled={busy} onClick={() => onDecline(request)}>Ignore</button><button className="chat-icon-danger" disabled={busy} title="Block account" aria-label={`Block ${request.name}`} onClick={() => onBlock(request)}><Icon name="shield" size={15} /></button></div>
    </article>)}{!requests.length && <EmptyPanel title="You’re all caught up" text="New message requests will be collected here instead of mixed into your DMs." />}</div>
  </div>;
}

function SavedMessagesPanel({ messages, onOpen, onRemove }) {
  return <div className="chat-page-panel">
    <header className="chat-page-heading"><div><p className="chat-kicker">YOUR PERSONAL COLLECTION</p><h2>Saved messages</h2><p>Keep useful messages close, across direct messages and communities.</p></div></header>
    <div className="chat-saved-list">{messages.map(message => <article className="chat-saved-message" key={message.id}>
      <button className="chat-saved-open" onClick={() => onOpen(message)}>
        <span className="chat-saved-context"><Icon name="bookmark" size={13} />{message.channelName ? `#${message.channelName} · ${message.serverName || "Community"}` : message.kind === "group" ? message.name || "Group conversation" : `@${message.senderUsername || "direct message"}`}</span>
        <p>{message.body}</p>
        <span className="chat-saved-meta">{message.senderName || message.senderUsername || "Former member"} · saved {formatTime(message.bookmarkedAt)}</span>
      </button>
      <button className="chat-icon-danger" title="Remove saved message" aria-label="Remove saved message" onClick={() => onRemove(message)}><Icon name="close" size={15} /></button>
    </article>)}{!messages.length && <EmptyPanel title="No saved messages yet" text="Use the bookmark control on any message to keep it here." />}</div>
  </div>;
}

function EmptyPanel({ title, text, action, actionLabel }) {
  return <div className="chat-empty-panel"><span className="chat-empty-mark">—</span><h3>{title}</h3><p>{text}</p>{action && <button className="chat-button" onClick={action}>{actionLabel}</button>}</div>;
}
