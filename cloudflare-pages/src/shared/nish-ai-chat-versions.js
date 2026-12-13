function withoutVersionMetadata(message) {
  if (!message || typeof message !== "object") return message;
  const { versions, activeVersionIndex, ...plain } = message;
  return plain;
}

function safeActiveIndex(message) {
  const count = Array.isArray(message?.versions) ? message.versions.length : 0;
  const requested = Number(message?.activeVersionIndex);
  return count ? Math.max(0, Math.min(count - 1, Number.isSafeInteger(requested) ? requested : 0)) : 0;
}

function followingTurnEnd(messages, userIndex) {
  let end = userIndex + 1;
  while (end < messages.length && messages[end]?.role !== "user") end++;
  return end;
}

export function synchronizeTurnVersions(messages) {
  const source = Array.isArray(messages) ? messages : [];
  return source.map((message, index) => {
    if (message?.role !== "user" || !Array.isArray(message.versions) || !message.versions.length) return message;
    const versions = message.versions.map(version => ({
      userMessage: withoutVersionMetadata(version?.userMessage) || withoutVersionMetadata(message),
      followingMessages: Array.isArray(version?.followingMessages) ? version.followingMessages.map(withoutVersionMetadata) : [],
    }));
    const activeVersionIndex = safeActiveIndex({ ...message, versions });
    const end = followingTurnEnd(source, index);
    versions[activeVersionIndex] = {
      userMessage: withoutVersionMetadata(message),
      followingMessages: source.slice(index + 1, end).map(withoutVersionMetadata),
    };
    return { ...message, versions, activeVersionIndex };
  });
}

export function createEditedTurnVersion(messages, userMessageId, content, makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`) {
  const source = synchronizeTurnVersions(messages);
  const userIndex = source.findIndex(message => message?.id === userMessageId && message.role === "user");
  if (userIndex < 0) return null;
  const current = source[userIndex];
  const editedContent = String(content ?? "");
  if (!editedContent.trim() || editedContent === current.content) return null;

  const end = followingTurnEnd(source, userIndex);
  const currentFollowing = source.slice(userIndex + 1, end).map(withoutVersionMetadata);
  const versions = Array.isArray(current.versions) && current.versions.length
    ? current.versions.map(version => ({
      userMessage: withoutVersionMetadata(version?.userMessage),
      followingMessages: Array.isArray(version?.followingMessages) ? version.followingMessages.map(withoutVersionMetadata) : [],
    }))
    : [{ userMessage: withoutVersionMetadata(current), followingMessages: currentFollowing }];
  const activeVersionIndex = safeActiveIndex({ ...current, versions });
  versions[activeVersionIndex] = { userMessage: withoutVersionMetadata(current), followingMessages: currentFollowing };

  const userMessage = { ...withoutVersionMetadata(current), content: editedContent };
  const assistantMessage = { id: makeId(), role: "assistant", content: "", artifacts: [] };
  versions.push({ userMessage: withoutVersionMetadata(userMessage), followingMessages: [assistantMessage] });
  const versionedUserMessage = { ...userMessage, versions, activeVersionIndex: versions.length - 1 };
  const next = [
    ...source.slice(0, userIndex),
    versionedUserMessage,
    assistantMessage,
    ...source.slice(end),
  ];
  const synchronized = synchronizeTurnVersions(next);
  return {
    messages: synchronized,
    userMessage: synchronized[userIndex],
    assistantMessage: synchronized[userIndex + 1],
    history: synchronized.slice(0, userIndex + 1),
  };
}

export function switchTurnVersion(messages, userMessageId, nextVersionIndex) {
  const source = synchronizeTurnVersions(messages);
  const userIndex = source.findIndex(message => message?.id === userMessageId && message.role === "user");
  if (userIndex < 0) return null;
  const current = source[userIndex];
  const versions = current.versions;
  if (!Array.isArray(versions) || !Number.isSafeInteger(nextVersionIndex) || nextVersionIndex < 0 || nextVersionIndex >= versions.length) return null;
  if (nextVersionIndex === safeActiveIndex(current)) return source;
  const selected = versions[nextVersionIndex];
  if (!selected?.userMessage || typeof selected.userMessage.content !== "string") return null;
  const end = followingTurnEnd(source, userIndex);
  const userMessage = {
    ...withoutVersionMetadata(selected.userMessage),
    versions,
    activeVersionIndex: nextVersionIndex,
  };
  const followingMessages = Array.isArray(selected.followingMessages) ? selected.followingMessages.map(withoutVersionMetadata) : [];
  return synchronizeTurnVersions([
    ...source.slice(0, userIndex),
    userMessage,
    ...followingMessages,
    ...source.slice(end),
  ]);
}
