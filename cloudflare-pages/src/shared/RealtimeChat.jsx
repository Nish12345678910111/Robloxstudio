"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./realtime-chat.css";

const api = (path, options = {}) => fetch("/api/realtime-chat" + path, {
  cache: "no-store", ...options,
  headers: { "content-type": "application/json", ...(options.headers || {}) },
});
const responseData = async response => response.json().catch(() => ({}));
const first = value => (value || "S").trim().slice(0, 1).toUpperCase();
const stamp = value => value ? new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
const avatarColor = value => value || "#5865f2";
const chatError = data => data.error || "Something went wrong.";

function Avatar({ name, color = "#5865f2", small = false }) {
  return <span className={`rc-avatar${small ? " small" : ""}`} style={{ "--avatar": color }}>{first(name)}</span>;
}

export default function RealtimeChat({ profileId = null }) {
  const [me, setMe] = useState(null);
  const [servers, setServers] = useState([]);
  const [server, setServer] = useState(null);
  const [channels, setChannels] = useState([]);
  const [channel, setChannel] = useState(null);
  const [conversation, setConversation] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [people, setPeople] = useState([]);
  const [messages, setMessages] = useState([]);
  const [q, setQ] = useState("");
  const [dmSearch, setDmSearch] = useState("");
  const [discover, setDiscover] = useState(false);
  const [newDm, setNewDm] = useState(false);
  const [createServer, setCreateServer] = useState(false);
  const [createChannel, setCreateChannel] = useState(false);
  const [members, setMembers] = useState(false);
  const [settings, setSettings] = useState(false);
  const [serverSettings, setServerSettings] = useState(false);
  const [channelSettings, setChannelSettings] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditEntries, setAuditEntries] = useState([]);
  const [savedOpen, setSavedOpen] = useState(false);
  const [savedMessages, setSavedMessages] = useState([]);
  const [serverName, setServerName] = useState("");
  const [description, setDescription] = useState("");
  const [channelName, setChannelName] = useState("");
  const [channelType, setChannelType] = useState("text");
  const [topic, setTopic] = useState("");
  const [serverIsPublic, setServerIsPublic] = useState(true);
  const [serverIsLocked, setServerIsLocked] = useState(false);
  const [channelIsPrivate, setChannelIsPrivate] = useState(false);
  const [channelIsNsfw, setChannelIsNsfw] = useState(false);
  const [channelIsLocked, setChannelIsLocked] = useState(false);
  const [channelSlowMode, setChannelSlowMode] = useState(0);
  const [channelMemberIds, setChannelMemberIds] = useState([]);
  const [draft, setDraft] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [editText, setEditText] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mobile, setMobile] = useState("servers");
  const [notify, setNotify] = useState(false);
  const [compact, setCompact] = useState(false);
  const [notificationMode, setNotificationMode] = useState("all");
  const bottom = useRef(null);
  const poll = useRef(false);
  const active = useRef({ channel: null, conversation: null });
  const last = useRef("");
  active.current = { channel, conversation };

  const loadHome = useCallback(async (search = "") => {
    const response = await api("/?q=" + encodeURIComponent(search));
    if (response.status === 401) { location.replace("/chat/login"); return; }
    const data = await responseData(response);
    if (!response.ok) throw Error(chatError(data));
    setMe(data.me || null);
    setConversations(data.conversations || []);
    setPeople(data.users || []);
  }, []);

  const loadServers = useCallback(async (search = "") => {
    const response = await api("/servers?q=" + encodeURIComponent(search));
    if (response.status === 401) { location.replace("/chat/login"); return; }
    const data = await responseData(response);
    if (!response.ok) throw Error(chatError(data));
    setServers(data.servers || []);
  }, []);

  const loadServer = useCallback(async (id, { push = true } = {}) => {
    const response = await api("/servers/" + encodeURIComponent(id));
    const data = await responseData(response);
    if (!response.ok) throw Error(chatError(data));
    setServer(data.server);
    setChannels(data.channels || []);
    setConversation(null);
    const previousId = active.current.channel?.id;
    const next = (data.channels || []).find(item => item.id === previousId) || data.channels?.[0] || null;
    setChannel(next ? { ...next, serverId: id } : null);
    setMessages([]);
    setMembers(false);
    setMobile("channels");
    if (push) history.pushState({}, "", "/chat/?server=" + encodeURIComponent(id) + (next ? "&channel=" + encodeURIComponent(next.id) : ""));
  }, []);

  const loadDirect = useCallback(async (numericId, { push = true } = {}) => {
    const id = String(numericId || "");
    if (!/^\d{1,18}$/.test(id)) return;
    const response = await api("/dm/" + encodeURIComponent(id));
    if (response.status === 401) { location.replace("/chat/login"); return; }
    const data = await responseData(response);
    if (!response.ok) throw Error(chatError(data));
    setServer(null);
    setChannels([]);
    setChannel(null);
    setConversation(data.conversation);
    setMessages(data.messages || []);
    setEditingId("");
    setMobile("chat");
    last.current = data.messages?.at(-1)?.id || "";
    if (push) history.pushState({}, "", "/chat/?dm=" + encodeURIComponent(id));
    loadHome().catch(() => {});
  }, [loadHome]);

  const loadGroup = useCallback(async id => {
    const response = await api("/conversations/" + encodeURIComponent(id));
    const data = await responseData(response);
    if (!response.ok) throw Error(chatError(data));
    setServer(null);
    setChannels([]);
    setChannel(null);
    setConversation(data.conversation);
    setMessages(data.messages || []);
    setEditingId("");
    setMobile("chat");
    last.current = data.messages?.at(-1)?.id || "";
    history.pushState({}, "", "/chat/?conversation=" + encodeURIComponent(id));
  }, []);

  const loadActiveMessages = useCallback(async target => {
    if (target.channel) {
      const response = await api(`/servers/${encodeURIComponent(target.channel.serverId)}/channels/${encodeURIComponent(target.channel.id)}/messages`);
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      return data.messages || [];
    }
    if (target.conversation?.kind === "direct") {
      const numericId = target.conversation.other?.numericId;
      if (!numericId) return [];
      const response = await api("/dm/" + encodeURIComponent(numericId));
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      return data.messages || [];
    }
    if (target.conversation?.kind === "group") {
      const response = await api("/conversations/" + encodeURIComponent(target.conversation.id));
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      return data.messages || [];
    }
    return [];
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        await Promise.all([loadHome(), loadServers("")]);
        const params = new URLSearchParams(location.search);
        const initialDm = profileId || params.get("dm");
        const initialConversation = params.get("conversation");
        const initialServer = params.get("server");
        if (initialDm) await loadDirect(initialDm, { push: false });
        else if (initialConversation) await loadGroup(initialConversation);
        else if (initialServer) await loadServer(initialServer, { push: false });
      } catch (cause) { if (live) setError(cause.message || "Could not load chat."); }
      finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [loadHome, loadServers, loadDirect, loadGroup, loadServer, profileId]);

  useEffect(() => {
    const timer = setTimeout(() => loadServers(q).catch(cause => setError(cause.message)), 220);
    return () => clearTimeout(timer);
  }, [q, loadServers]);

  useEffect(() => {
    if (!newDm) return undefined;
    const timer = setTimeout(() => loadHome(dmSearch).catch(cause => setError(cause.message)), 180);
    return () => clearTimeout(timer);
  }, [dmSearch, loadHome, newDm]);

  useEffect(() => {
    if (!channel) return undefined;
    setMessages([]);
    loadActiveMessages({ channel, conversation: null }).then(list => {
      setMessages(list);
      last.current = list.at(-1)?.id || "";
    }).catch(cause => setError(cause.message));
    return undefined;
  }, [channel?.id, channel?.serverId, loadActiveMessages]);

  useEffect(() => {
    if (!conversation) return undefined;
    setMessages([]);
    loadActiveMessages({ channel: null, conversation }).then(list => {
      setMessages(list);
      last.current = list.at(-1)?.id || "";
    }).catch(cause => setError(cause.message));
    return undefined;
  }, [conversation?.id, conversation?.kind, loadActiveMessages]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages.length]);

  useEffect(() => {
    try {
      setNotify(localStorage.getItem("rc-notifications") === "on");
      setCompact(localStorage.getItem("rc-compact") === "on");
    } catch {}
  }, []);

  const draftScope = conversation ? "dm" : channel ? "channel" : "";
  const draftTarget = conversation?.id || channel?.id || "";
  const draftKey = draftScope && draftTarget ? `${draftScope}:${draftTarget}` : "";
  useEffect(() => {
    let live = true;
    setDraft("");
    setDraftReady(false);
    if (!draftKey) return () => { live = false; };
    api("/drafts/" + draftKey.replace(":", "/"))
      .then(responseData)
      .then(data => { if (live) { setDraft(data.content || ""); setDraftReady(true); } })
      .catch(() => { if (live) setDraftReady(true); });
    return () => { live = false; };
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || !draftReady) return undefined;
    const timer = setTimeout(() => {
      const [scope, target] = draftKey.split(":");
      api(`/drafts/${scope}/${encodeURIComponent(target)}`, {
        method: "PUT", body: JSON.stringify({ content: draft }),
      }).catch(() => {});
    }, 450);
    return () => clearTimeout(timer);
  }, [draft, draftKey, draftReady]);

  useEffect(() => {
    let live = true;
    setNotificationMode("all");
    if (!channel?.id) return () => { live = false; };
    api(`/channels/${encodeURIComponent(channel.id)}/notification`)
      .then(responseData)
      .then(data => { if (live && data.mode) setNotificationMode(data.mode); })
      .catch(() => {});
    return () => { live = false; };
  }, [channel?.id]);

  const notifications = async () => {
    if (!("Notification" in window)) { setError("This browser does not support notifications."); return; }
    let permission = Notification.permission;
    if (permission === "default") permission = await Notification.requestPermission();
    const enabled = permission === "granted";
    setNotify(enabled);
    try { localStorage.setItem("rc-notifications", enabled ? "on" : "off"); } catch {}
    if (!enabled) setError("Notifications are blocked. Allow them in your browser settings.");
  };

  const toggleCompact = () => setCompact(value => {
    const next = !value;
    try { localStorage.setItem("rc-compact", next ? "on" : "off"); } catch {}
    return next;
  });

  const copyAccountId = () => {
    const id = String(me?.numericId || "");
    if (id) navigator.clipboard?.writeText(id).then(() => setError("Account ID copied."), () => setError("Could not copy account ID."));
  };

  const refresh = useCallback(async () => {
    if (poll.current || document.hidden) return;
    poll.current = true;
    try {
      await Promise.all([loadServers(q), loadHome(newDm ? dmSearch : "")]);
      const target = active.current;
      if (target.channel || target.conversation) {
        const list = await loadActiveMessages(target);
        const latest = list.at(-1);
        const previousId = last.current;
        if (latest?.id && previousId && latest.id !== previousId && !latest.mine && notify && Notification.permission === "granted") {
          const allowedByChannel = !target.channel || notificationMode !== "nothing";
          const mentionOnlyAllows = notificationMode !== "mentions" || String(latest.content).toLowerCase().includes(`@${me?.username || ""}`.toLowerCase());
          if (allowedByChannel && mentionOnlyAllows) new Notification(target.channel ? `#${target.channel.name}` : (target.conversation?.other?.name || target.conversation?.name || "Direct message"), {
            body: `${latest.sender?.name || "Member"}: ${String(latest.content || "").slice(0, 120)}`, tag: latest.id,
          });
        }
        if (latest?.id) last.current = latest.id;
        setMessages(list);
      }
    } catch {}
    finally { poll.current = false; }
  }, [dmSearch, loadActiveMessages, loadHome, loadServers, me?.username, newDm, notificationMode, notify, q]);

  useEffect(() => {
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const selectServer = async selected => {
    setError(""); setBusy(true);
    try {
      if (!selected.joined) {
        const response = await api(`/servers/${encodeURIComponent(selected.id)}/join`, { method: "POST" });
        const data = await responseData(response);
        if (!response.ok) throw Error(chatError(data));
      }
      await loadServer(selected.id);
      await loadServers(q);
      setDiscover(false);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };

  const selectChannel = selected => {
    if (!server) return;
    setConversation(null);
    setChannel({ ...selected, serverId: server.id });
    setMessages([]); setMobile("chat"); setMembers(false);
    history.pushState({}, "", `/chat/?server=${encodeURIComponent(server.id)}&channel=${encodeURIComponent(selected.id)}`);
  };

  const openDirect = person => {
    setNewDm(false); setDmSearch(""); setError("");
    loadDirect(person.numericId).catch(cause => setError(cause.message));
  };

  const openConversation = item => {
    if (item.kind === "direct") return openDirect(item.other || { numericId: item.other?.numericId });
    loadGroup(item.id).catch(cause => setError(cause.message));
  };

  const home = () => {
    setServer(null); setChannels([]); setChannel(null); setConversation(null); setMessages([]);
    setMembers(false); setMobile("servers"); setDraft(""); history.pushState({}, "", "/chat/");
  };

  const send = async event => {
    event?.preventDefault();
    const content = draft.trim();
    if (!content || busy || (!channel && !conversation)) return;
    setBusy(true);
    try {
      const path = channel
        ? `/servers/${encodeURIComponent(channel.serverId)}/channels/${encodeURIComponent(channel.id)}/messages`
        : conversation.kind === "direct"
          ? `/dm/${encodeURIComponent(conversation.other.numericId)}`
          : `/conversations/${encodeURIComponent(conversation.id)}/messages`;
      const response = await api(path, { method: "POST", body: JSON.stringify({ content }) });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setMessages(current => [...current, { ...data.message, isBookmarked: false }]);
      last.current = data.message.id;
      setDraft("");
      loadHome().catch(() => {});
    } catch (cause) { setError(cause.message || "Message could not be sent."); }
    finally { setBusy(false); }
  };

  const editMessage = async message => {
    const content = editText.trim();
    if (!content) return;
    try {
      const scope = channel ? "?scope=server" : "";
      const response = await api(`/messages/${encodeURIComponent(message.id)}${scope}`, {
        method: "PATCH", body: JSON.stringify({ content }),
      });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setMessages(current => current.map(item => item.id === message.id
        ? { ...item, content: data.message.content, editedAt: data.message.editedAt || new Date().toISOString() }
        : item));
      setEditingId(""); setEditText("");
    } catch (cause) { setError(cause.message || "Could not edit this message."); }
  };

  const deleteMessage = async message => {
    if (!window.confirm("Delete this message? This cannot be undone.")) return;
    try {
      const scope = channel ? "?scope=server" : "";
      const response = await api(`/messages/${encodeURIComponent(message.id)}${scope}`, { method: "DELETE" });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setMessages(current => current.map(item => item.id === message.id
        ? { ...item, content: "This message was deleted", deleted: true }
        : item));
    } catch (cause) { setError(cause.message || "Could not delete this message."); }
  };

  const toggleBookmark = async message => {
    try {
      const scope = channel ? "server" : "dm";
      const response = await api(`/messages/${encodeURIComponent(message.id)}/bookmark?scope=${scope}`, { method: "POST" });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setMessages(current => current.map(item => item.id === message.id ? { ...item, isBookmarked: data.bookmarked } : item));
      if (savedOpen) loadSaved();
    } catch (cause) { setError(cause.message || "Could not save this message."); }
  };

  const loadSaved = async () => {
    const response = await api("/saved");
    const data = await responseData(response);
    if (!response.ok) { setError(chatError(data)); return; }
    setSavedMessages(data.messages || []);
    setSavedOpen(true);
  };

  const cycleNotifications = async () => {
    if (!channel) return;
    const modes = ["all", "mentions", "nothing"];
    const next = modes[(modes.indexOf(notificationMode) + 1) % modes.length];
    const response = await api(`/channels/${encodeURIComponent(channel.id)}/notification`, {
      method: "PUT", body: JSON.stringify({ mode: next }),
    });
    const data = await responseData(response);
    if (!response.ok) { setError(chatError(data)); return; }
    setNotificationMode(data.mode);
  };

  const saveServerSettings = async event => {
    event.preventDefault();
    if (!server) return;
    setBusy(true);
    try {
      const response = await api(`/servers/${encodeURIComponent(server.id)}`, {
        method: "PATCH", body: JSON.stringify({ name: serverName, description, isPublic: serverIsPublic, isLocked: serverIsLocked }),
      });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setServerSettings(false); await loadServer(server.id, { push: false }); await loadServers(q);
    } catch (cause) { setError(cause.message || "Could not update server settings."); }
    finally { setBusy(false); }
  };

  const openServerSettings = () => {
    setServerName(server?.name || ""); setDescription(server?.description || "");
    setServerIsPublic(server?.is_public !== false); setServerIsLocked(Boolean(server?.is_locked));
    setServerSettings(true);
  };

  const openChannelSettings = () => {
    if (!channel) return;
    setChannelName(channel.name || ""); setChannelType(channel.channel_type || "text"); setTopic(channel.topic || "");
    setDescription(channel.description || ""); setChannelIsPrivate(Boolean(channel.is_private));
    setChannelIsNsfw(Boolean(channel.is_nsfw)); setChannelIsLocked(Boolean(channel.is_locked));
    setChannelSlowMode(Number(channel.slow_mode_seconds || 0));
    setChannelMemberIds((channel.member_ids || []).map(String));
    setChannelSettings(true);
  };

  const saveChannelSettings = async event => {
    event.preventDefault();
    if (!server || !channel) return;
    setBusy(true);
    try {
      const response = await api(`/servers/${encodeURIComponent(server.id)}/channels/${encodeURIComponent(channel.id)}`, {
        method: "PATCH", body: JSON.stringify({
          name: channelName, type: channelType, topic, description, isPrivate: channelIsPrivate,
          isNsfw: channelIsNsfw, isLocked: channelIsLocked, slowModeSeconds: channelSlowMode,
          memberIds: channelMemberIds,
        }),
      });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setChannelSettings(false); await loadServer(server.id, { push: false });
    } catch (cause) { setError(cause.message || "Could not update channel settings."); }
    finally { setBusy(false); }
  };

  const deleteChannel = async () => {
    if (!server || !channel || !window.confirm(`Delete #${channel.name} and its messages? This cannot be undone.`)) return;
    setBusy(true);
    try {
      const response = await api(`/servers/${encodeURIComponent(server.id)}/channels/${encodeURIComponent(channel.id)}`, { method: "DELETE" });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setChannelSettings(false); setChannel(null); setMessages([]); await loadServer(server.id, { push: false });
    } catch (cause) { setError(cause.message || "Could not delete the channel."); }
    finally { setBusy(false); }
  };

  const loadAudit = async () => {
    if (!server) return;
    const response = await api(`/servers/${encodeURIComponent(server.id)}/audit-log`);
    const data = await responseData(response);
    if (!response.ok) { setError(chatError(data)); return; }
    setAuditEntries(data.entries || []); setAuditOpen(true);
  };

  const moderate = async (person, action) => {
    if (!server || !window.confirm(`${action[0].toUpperCase()}${action.slice(1)} ${person.display_name || person.name || person.username}?`)) return;
    const body = action === "timeout" ? { action, seconds: 3600 } : { action, reason: "Server moderation" };
    const response = await api(`/servers/${encodeURIComponent(server.id)}/members/${encodeURIComponent(person.numeric_id)}`, {
      method: "POST", body: JSON.stringify(body),
    });
    const data = await responseData(response);
    if (!response.ok) { setError(chatError(data)); return; }
    await loadServer(server.id, { push: false });
  };

  const makeServer = async event => {
    event.preventDefault(); setBusy(true);
    try {
      const response = await api("/servers", { method: "POST", body: JSON.stringify({ name: serverName, description }) });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setCreateServer(false); setServerName(""); setDescription("");
      await loadServers(""); await loadServer(data.server.id);
    } catch (cause) { setError(cause.message || "Could not create server."); }
    finally { setBusy(false); }
  };

  const makeChannel = async event => {
    event.preventDefault(); if (!server) return; setBusy(true);
    try {
      const response = await api(`/servers/${encodeURIComponent(server.id)}/channels`, {
        method: "POST", body: JSON.stringify({
          name: channelName, type: channelType, topic, description: "", isPrivate: false,
          isNsfw: false, slowModeSeconds: 0, memberIds: [],
        }),
      });
      const data = await responseData(response);
      if (!response.ok) throw Error(chatError(data));
      setCreateChannel(false); setChannelName(""); setTopic("");
      await loadServer(server.id, { push: false });
      setChannel({ ...data.channel, serverId: server.id });
    } catch (cause) { setError(cause.message || "Could not create channel."); }
    finally { setBusy(false); }
  };

  const createGroup = async () => {
    const name = window.prompt("Name your group chat");
    if (!name?.trim()) return;
    const response = await api("/groups", { method: "POST", body: JSON.stringify({ name: name.trim() }) });
    const data = await responseData(response);
    if (!response.ok) { setError(chatError(data)); return; }
    await loadHome();
    await loadGroup(data.conversation.id);
  };

  const canManage = Boolean(server && (server.role === "owner" || server.role === "admin"));
  const activeTitle = conversation
    ? (conversation.kind === "direct" ? conversation.other?.name || "Direct message" : conversation.name || "Group chat")
    : channel?.name || "";
  const joinedServers = servers.filter(item => item.joined);
  const directItems = conversations.filter(item => item.kind === "direct" || item.kind === "group");
  const activeDraftLabel = channel ? `Message #${channel.name}` : conversation ? `Message ${activeTitle}` : "";

  if (loading) return <main className="rc-loading"><div className="rc-loader" />Loading Realtime Chat…</main>;

  return <main className={`realtime-chat-app rc-discord${compact ? " rc-compact" : ""}`}>
    <nav className="rc-mobile-nav">
      <button onClick={home}>⌂ <span>Home</span></button>
      <button onClick={() => setDiscover(true)}>⌕ <span>Servers</span></button>
      <label>Channel<select value={channel?.id || ""} onChange={event => {
        const selected = channels.find(item => item.id === event.target.value);
        if (selected) selectChannel(selected);
      }} disabled={!channels.length}><option value="">Select channel</option>{channels.map(item => <option key={item.id} value={item.id}># {item.name}</option>)}</select></label>
      <button onClick={() => setSettings(true)}>⚙ <span>Settings</span></button>
    </nav>

    <aside className={`rc-rail${mobile === "servers" ? " mobile-active" : ""}`}>
      <button className="rc-home-mark" title="Chat home" onClick={home}>✦</button><i className="rc-rail-line" />
      {joinedServers.map(item => <button key={item.id} className={`rc-server-icon${server?.id === item.id ? " active" : ""}`} title={item.name} onClick={() => selectServer(item)}><Avatar name={item.name} color={avatarColor(item.icon_color)} /></button>)}
      <button className="rc-rail-add" title="Create server" onClick={() => setCreateServer(true)}>＋</button>
      <button className="rc-rail-discover" title="Discover servers" onClick={() => setDiscover(true)}>⌕</button>
    </aside>

    <aside className={`rc-channels${mobile === "channels" ? " mobile-active" : ""}`}>
      <header className="rc-side-head">
        <button onClick={home}>← <span>Chat home</span></button>
        <div><b>{server?.name || "Realtime Chat"}</b><small>{server ? "Server channels" : "Community hub"}</small></div>
        {canManage && <button className="rc-add-channel" title="Create channel" onClick={() => setCreateChannel(true)}>＋</button>}
      </header>
      {server ? <>
        <div className="rc-server-info">
          <Avatar name={server.name} color={avatarColor(server.icon_color)} />
          <div><b>{server.name}</b><small>{server.member_count} members</small></div>
          <button onClick={() => setMembers(value => !value)} title="Show members" aria-label="Show members">♙</button>
          {canManage && <button onClick={openServerSettings} title="Server settings" aria-label="Server settings">⚙</button>}
        </div>
        <div className="rc-channel-list">
          <div className="rc-channel-label">CHANNELS {canManage && <button onClick={() => setCreateChannel(true)}>＋</button>}</div>
          {channels.map(item => <button key={item.id} className={`rc-channel${channel?.id === item.id ? " selected" : ""}`} onClick={() => selectChannel(item)}>
            <span>{item.channel_type === "announcement" ? "▤" : "#"}</span>{item.name}{item.is_private && <small title="Private">🔒</small>}
          </button>)}
          {!channels.length && <p className="rc-sidebar-empty">No channels available.</p>}
        </div>
      </> : <div className="rc-home-sidebar">
        <section>
          <div className="rc-sidebar-title"><b>My servers</b><button title="Create server" onClick={() => setCreateServer(true)}>＋</button></div>
          {joinedServers.length ? joinedServers.map(item => <button className="rc-sidebar-item" key={item.id} onClick={() => selectServer(item)}>
            <Avatar name={item.name} color={avatarColor(item.icon_color)} small /><span>{item.name}</span><small>{item.member_count}</small>
          </button>) : <p className="rc-sidebar-empty">Your joined servers will appear here.</p>}
          <button className="rc-sidebar-link" onClick={() => setDiscover(true)}>Discover servers →</button>
        </section>
        <section>
          <div className="rc-sidebar-title"><b>Direct messages</b><button title="New direct message" onClick={() => setNewDm(true)}>＋</button></div>
          {directItems.map(item => <button className={`rc-sidebar-item${conversation?.id === item.id ? " selected" : ""}`} key={item.id} onClick={() => openConversation(item)}>
            <Avatar name={item.other?.name || item.name} color={avatarColor(item.other?.avatarColor)} small />
            <span>{item.other?.name || item.name || "Group chat"}</span>
            {Number(item.unreadCount) > 0 && <small className="rc-unread-count">{item.unreadCount}</small>}
          </button>)}
          {!directItems.length && <p className="rc-sidebar-empty">No conversations yet. Start a DM.</p>}
          <button className="rc-sidebar-link" onClick={() => setNewDm(true)}>＋ New message</button>
          <button className="rc-sidebar-link" onClick={createGroup}>＋ Create a group</button>
        </section>
      </div>}
      <footer className="rc-user-bar">
        <Avatar name={me?.name || "You"} />
        <div><b>{me?.name || "Account"}</b><small>Online</small></div>
        <button className={`rc-bell${notify ? " notify-on" : ""}`} onClick={notifications} title={notify ? "Notifications enabled" : "Enable notifications"} aria-label="Enable notifications">🔔</button>
        <button className="rc-settings-button" onClick={() => setSettings(true)} title="Account settings" aria-label="Account settings">⚙</button>
      </footer>
    </aside>

    <section className="rc-main">
      <header className="rc-top">
        <button className="rc-mobile-menu" onClick={() => setMobile("channels")}>☰ <span>Channels</span></button>
        <button className="rc-home-back" onClick={home}>← Home</button>
        {channel || conversation ? <>
          <div className="rc-current-channel"><b>{channel ? <><span>#</span> {channel.name}</> : activeTitle}</b><small>{channel?.topic || server?.name || conversation?.description || "Direct messages"}</small></div>
          <div className="rc-top-actions">
            {channel && <button className={notificationMode !== "all" ? "notify-on" : ""} onClick={cycleNotifications} title="Cycle channel notifications">{notificationMode === "all" ? "🔔 All" : notificationMode === "mentions" ? "@ Mentions" : "🔕 Muted"}</button>}
            <button onClick={loadSaved}>☆ Saved</button>
            {channel && <button onClick={() => setMembers(value => !value)}>♙ Members</button>}
            {channel && canManage && <button onClick={openChannelSettings}>⚙ Channel</button>}
            {conversation?.kind === "direct" && <button onClick={() => openDirect(conversation.other)}>＋ DM</button>}
          </div>
        </> : <div><b>Explore communities</b><small>Find a server or message someone</small></div>}
      </header>
      {error && <div className="rc-error">{error}<button onClick={() => setError("")}>×</button></div>}

      {channel || conversation ? <>
        <div className="rc-channel-intro">
          <span>{channel ? "#" : "✦"}</span><h2>{channel ? `Welcome to #${channel.name}` : activeTitle}</h2>
          <p>{channel ? (channel.topic || `This is the beginning of the #${channel.name} channel.`) : conversation?.description || "Your private conversation."}</p>
        </div>
        <div className="rc-messages">
          {messages.map(message => <article className="rc-message" key={message.id}>
            <Avatar small name={message.sender?.name} color={avatarColor(message.sender?.avatarColor)} />
            <div className="rc-message-body">
              <div className="rc-message-meta"><b>{message.mine ? "You" : message.sender?.name || "Member"}</b><time>{stamp(message.createdAt)}{message.editedAt ? " · edited" : ""}</time></div>
              {editingId === message.id ? <div className="rc-message-edit"><textarea autoFocus value={editText} maxLength={4000} onChange={event => setEditText(event.target.value)} /><button onClick={() => editMessage(message)}>Save</button><button onClick={() => setEditingId("")}>Cancel</button></div> : <p>{/^https:\/\/[^\s]+\.(?:png|jpe?g|gif|webp|avif)(?:\?[^\s]*)?$/i.test((message.content || "").trim())
                ? <a className="rc-image-link" href={message.content.trim()} target="_blank" rel="noopener noreferrer"><img src={message.content.trim()} alt="Shared image" loading="lazy" onError={event => { event.currentTarget.style.display = "none"; }} /><span>Open image ↗</span></a>
                : message.content}</p>}
              {!message.deleted && <div className="rc-message-actions">
                <button title={message.isBookmarked ? "Remove saved message" : "Save message"} onClick={() => toggleBookmark(message)}>{message.isBookmarked ? "★" : "☆"}</button>
                {message.mine && <><button title="Edit message" onClick={() => { setEditingId(message.id); setEditText(message.content); }}>Edit</button><button title="Delete message" onClick={() => deleteMessage(message)}>Delete</button></>}
              </div>}
            </div>
          </article>)}
          {!messages.length && <div className="rc-empty-messages"><span>✦</span><b>{channel ? `Start the conversation in #${channel.name}` : "Say hello"}</b><small>Your messages will appear here.</small></div>}
          <div ref={bottom} />
        </div>
        <form className="rc-composer" onSubmit={send}>
          <div><button type="button" onClick={() => setDraft(value => value + " 😊")} aria-label="Add emoji">☺</button>
            <textarea value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(event); } }} rows={1} maxLength={4000} placeholder={activeDraftLabel} />
            <button className="rc-send" disabled={!draft.trim() || busy}>➤</button></div>
          <small>{draftReady ? "Draft saved · Enter to send · Shift + Enter for a new line" : "Enter to send · Shift + Enter for a new line"}</small>
        </form>
      </> : <div className="rc-home-view">
        <section className="rc-hero"><small>YOUR COMMUNITY STARTS HERE</small><h1>Find your <em>people.</em></h1><p>Join a server, explore its channels, or start a private conversation.</p>
          <button className="rc-primary" onClick={() => setCreateServer(true)}>＋ Create a server</button>
          <button className="rc-secondary" onClick={() => setDiscover(true)}>Explore servers</button>
          <button className="rc-secondary" onClick={() => setNewDm(true)}>New direct message</button>
        </section>
        <div className="rc-discover-head"><div><b>Joined servers</b><small>Your communities</small></div><button onClick={() => setDiscover(true)}>Discover more →</button></div>
        <div className="rc-server-grid">{joinedServers.slice(0, 8).map(item => <article key={item.id}>
          <Avatar name={item.name} color={avatarColor(item.icon_color)} /><div><b>{item.name}</b><p>{item.description || "A community to connect and chat."}</p><small>{item.member_count} members</small></div>
          <button onClick={() => selectServer(item)}>Open</button>
        </article>)}{!joinedServers.length && <p className="rc-empty-copy">You have not joined a server yet.</p>}</div>
      </div>}

      {members && server && <aside className="rc-members">
        <button className="rc-members-close" onClick={() => setMembers(false)} aria-label="Close members">×</button>
        <h3>{server.name}</h3><p>{server.description}</p><small>{server.member_count} members · {server.role || "Public server"}</small>
        <div className="rc-members-list">{(server.members || []).map(person => <article className="rc-member-row" key={person.numeric_id}>
          <span className={`rc-online-dot${person.online ? " online" : ""}`} />
          <Avatar name={person.display_name || person.name} color={avatarColor(person.avatar_color)} small />
          <div><b>{person.display_name || person.name || person.username}</b><small>@{person.username} · {person.role}</small>
            {(person.is_shadowbanned || person.timed_out_until) && <small className="rc-member-note">{person.is_shadowbanned ? "Shadowbanned" : ""}{person.is_shadowbanned && person.timed_out_until ? " · " : ""}{person.timed_out_until ? "Timed out" : ""}</small>}
          </div>
          {canManage && Number(person.numeric_id) !== Number(me?.numericId) && person.role !== "owner" && <div className="rc-member-actions">
            <button onClick={() => moderate(person, "timeout")} title="Timeout member">⌛</button><button onClick={() => moderate(person, "kick")} title="Kick member">−</button><button onClick={() => moderate(person, "ban")} title="Ban member">×</button>
          </div>}
        </article>)}</div>
        {canManage && <div className="rc-member-panel-actions"><button onClick={() => setAuditOpen(true)}>View audit log</button><button onClick={async () => { const response = await api(`/servers/${server.id}/bans`); const data = await responseData(response); if (response.ok) setAuditEntries((data.bans || []).map(ban => ({ action: "Banned", targetName: ban.name, targetUsername: ban.username, createdAt: ban.createdAt, details: { reason: ban.reason } }))); setAuditOpen(true); }}>Bans</button></div>}
      </aside>}
    </section>

    {settings && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setSettings(false); }}><section className="rc-modal rc-settings-modal">
      <button className="rc-x" onClick={() => setSettings(false)}>×</button><div className="rc-modal-symbol">⚙</div><h2>Account settings</h2><p>Manage your Realtime Chat preferences and account details.</p>
      <div className="rc-settings-profile"><Avatar name={me?.name || "You"} /><div><b>{me?.name || "Account"}</b><small>@{me?.username || "user"}</small></div></div>
      <div className="rc-settings-row"><div><b>Account ID</b><small>{me?.numericId || "—"}</small></div><button onClick={copyAccountId}>Copy ID</button></div>
      <div className="rc-settings-row"><div><b>Browser notifications</b><small>Show alerts while this chat is open</small></div><button className={notify ? "notify-on" : ""} onClick={notifications}>{notify ? "Enabled" : "Enable"}</button></div>
      <div className="rc-settings-row"><div><b>Compact messages</b><small>Reduce spacing to fit more messages</small></div><button className={compact ? "notify-on" : ""} onClick={toggleCompact}>{compact ? "On" : "Off"}</button></div>
      <div className="rc-settings-row"><div><b>Saved messages</b><small>Open your personal saved list</small></div><button onClick={loadSaved}>View</button></div>
      <div className="rc-settings-row"><div><b>Account security</b><small>Sign-in and account registration</small></div><a href="/chat/login">Login page ↗</a></div>
      <button className="rc-primary full" onClick={() => setSettings(false)}>Done</button>
    </section></div>}

    {discover && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setDiscover(false); }}><section className="rc-modal">
      <button className="rc-x" onClick={() => setDiscover(false)}>×</button><div className="rc-modal-symbol">⌕</div><h2>Discover servers</h2><p>Search public servers and join a community.</p>
      <input autoFocus value={q} onChange={event => setQ(event.target.value)} placeholder="Search server names…" />
      <div className="rc-results">{servers.map(item => <article key={item.id}><Avatar name={item.name} color={avatarColor(item.icon_color)} /><div><b>{item.name}</b><small>{item.member_count} members · {item.description}</small></div><button disabled={busy} onClick={() => selectServer(item)}>{item.joined ? "Open" : "Join"}</button></article>)}{!servers.length && <p>No servers found. Try another search.</p>}</div>
    </section></div>}

    {newDm && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setNewDm(false); }}><section className="rc-modal">
      <button className="rc-x" onClick={() => setNewDm(false)}>×</button><div className="rc-modal-symbol">✉</div><h2>New direct message</h2><p>Search by account name, username, or ID.</p>
      <input autoFocus value={dmSearch} onChange={event => setDmSearch(event.target.value)} placeholder="Find someone…" />
      <div className="rc-results">{people.filter(person => Number(person.numericId) !== Number(me?.numericId)).map(person => <article key={person.numericId}>
        <Avatar name={person.name} color={avatarColor(person.avatarColor)} /><div><b>{person.name}</b><small>@{person.username} · ID {person.numericId}</small></div><button onClick={() => openDirect(person)}>Message</button>
      </article>)}{!people.length && <p>No accounts found. Try another search.</p>}</div>
    </section></div>}

    {createServer && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setCreateServer(false); }}><form className="rc-modal" onSubmit={makeServer}>
      <button type="button" className="rc-x" onClick={() => setCreateServer(false)}>×</button><div className="rc-modal-symbol">✦</div><h2>Create a server</h2><p>A #general text channel will be created automatically.</p>
      <label>Server name<input autoFocus required minLength={2} maxLength={60} value={serverName} onChange={event => setServerName(event.target.value)} placeholder="Roblox Community" /></label>
      <label>Description <small>Optional</small><textarea maxLength={240} value={description} onChange={event => setDescription(event.target.value)} placeholder="What is this server about?" /></label>
      <button className="rc-primary full" disabled={busy || serverName.trim().length < 2}>Create server</button>
    </form></div>}

    {createChannel && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setCreateChannel(false); }}><form className="rc-modal" onSubmit={makeChannel}>
      <button type="button" className="rc-x" onClick={() => setCreateChannel(false)}>×</button><div className="rc-modal-symbol">#</div><h2>Create a channel</h2><p>Add a new place to chat in {server?.name}.</p>
      <label>Channel name<input autoFocus required minLength={2} maxLength={40} value={channelName} onChange={event => setChannelName(event.target.value)} placeholder="general-chat" /></label>
      <label>Channel type<select value={channelType} onChange={event => setChannelType(event.target.value)}><option value="text">Text channel</option><option value="announcement">Announcement channel</option></select></label>
      <label>Topic <small>Optional</small><input maxLength={120} value={topic} onChange={event => setTopic(event.target.value)} placeholder="Channel topic" /></label>
      <button className="rc-primary full" disabled={busy || channelName.trim().length < 2}>Create channel</button>
    </form></div>}

    {serverSettings && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setServerSettings(false); }}><form className="rc-modal" onSubmit={saveServerSettings}>
      <button type="button" className="rc-x" onClick={() => setServerSettings(false)}>×</button><div className="rc-modal-symbol">⚙</div><h2>Server settings</h2>
      <label>Server name<input autoFocus minLength={2} maxLength={60} value={serverName} onChange={event => setServerName(event.target.value)} /></label>
      <label>Description<textarea maxLength={240} value={description} onChange={event => setDescription(event.target.value)} /></label>
      <label className="rc-check"><input type="checkbox" checked={serverIsPublic} onChange={event => setServerIsPublic(event.target.checked)} /> Public server</label>
      <label className="rc-check"><input type="checkbox" checked={serverIsLocked} onChange={event => setServerIsLocked(event.target.checked)} /> Lock messages to moderators</label>
      <div className="rc-modal-actions"><button type="button" onClick={() => setServerSettings(false)}>Cancel</button><button className="rc-primary" disabled={busy}>Save settings</button></div>
    </form></div>}

    {channelSettings && channel && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setChannelSettings(false); }}><form className="rc-modal" onSubmit={saveChannelSettings}>
      <button type="button" className="rc-x" onClick={() => setChannelSettings(false)}>×</button><div className="rc-modal-symbol">#</div><h2>Channel settings</h2>
      <label>Channel name<input autoFocus minLength={2} maxLength={40} value={channelName} onChange={event => setChannelName(event.target.value)} /></label>
      <label>Channel type<select value={channelType} onChange={event => setChannelType(event.target.value)}><option value="text">Text channel</option><option value="announcement">Announcement channel</option></select></label>
      <label>Topic<input maxLength={120} value={topic} onChange={event => setTopic(event.target.value)} /></label>
      <label>Description<textarea maxLength={240} value={description} onChange={event => setDescription(event.target.value)} /></label>
      <label>Slow mode<select value={channelSlowMode} onChange={event => setChannelSlowMode(Number(event.target.value))}><option value={0}>Off</option><option value={5}>5 seconds</option><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>1 minute</option><option value={300}>5 minutes</option><option value={600}>10 minutes</option></select></label>
      <label className="rc-check"><input type="checkbox" checked={channelIsPrivate} onChange={event => setChannelIsPrivate(event.target.checked)} /> Private channel</label>
      <label className="rc-check"><input type="checkbox" checked={channelIsNsfw} onChange={event => setChannelIsNsfw(event.target.checked)} /> Mature-content channel</label>
      <label className="rc-check"><input type="checkbox" checked={channelIsLocked} onChange={event => setChannelIsLocked(event.target.checked)} /> Lock channel</label>
      {channelIsPrivate && <div className="rc-private-members"><b>Members who can view this channel</b>{(server?.members || []).filter(person => Number(person.numeric_id) !== Number(me?.numericId)).map(person => {
        const id = String(person.numeric_id), selected = channelMemberIds.includes(id);
        return <label className="rc-check" key={id}><input type="checkbox" checked={selected} onChange={() => setChannelMemberIds(items => selected ? items.filter(item => item !== id) : [...items, id])} />{person.display_name || person.name} · @{person.username}</label>;
      })}</div>}
      <div className="rc-modal-actions"><button type="button" className="rc-danger" disabled={busy} onClick={deleteChannel}>Delete channel</button><button type="button" onClick={() => setChannelSettings(false)}>Cancel</button><button className="rc-primary" disabled={busy}>Save channel</button></div>
    </form></div>}

    {auditOpen && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setAuditOpen(false); }}><section className="rc-modal rc-audit-modal">
      <button className="rc-x" onClick={() => setAuditOpen(false)}>×</button><div className="rc-modal-symbol">☷</div><h2>{auditEntries.some(item => item.action === "Banned") ? "Server bans" : "Audit log"}</h2>
      <div className="rc-audit-list">{auditEntries.map((entry, index) => <article key={`${entry.action}-${entry.targetId || index}-${entry.createdAt}`}>
        <b>{String(entry.action || "Action").replaceAll("_", " ")}</b><small>{entry.actorName ? `${entry.actorName} · ` : ""}{entry.targetName || entry.targetUsername || "Server"} · {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small>
        {entry.details?.reason && <p>{entry.details.reason}</p>}
      </article>)}{!auditEntries.length && <p>No audit events yet.</p>}</div>
    </section></div>}

    {savedOpen && <div className="rc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setSavedOpen(false); }}><section className="rc-modal rc-saved-modal">
      <button className="rc-x" onClick={() => setSavedOpen(false)}>×</button><div className="rc-modal-symbol">☆</div><h2>Saved messages</h2><p>Only you can see your saved list.</p>
      <div className="rc-saved-list">{savedMessages.map(item => <article key={`${item.scope}-${item.id}`}><small>{item.contextName || (item.scope === "server" ? "Server channel" : "Direct message")}</small><p>{item.content}</p><b>{item.senderName || "Member"}</b><time>{stamp(item.createdAt)}</time></article>)}{!savedMessages.length && <p>No saved messages yet. Use ☆ on a message to keep it here.</p>}</div>
    </section></div>}
  </main>;
}
