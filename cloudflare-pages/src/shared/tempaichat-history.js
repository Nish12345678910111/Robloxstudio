export function buildConversationHistory(conversation) {
  const normalized = [];
  for (const message of conversation) {
    if (message.superseded) continue;
    const content = String(message.content || "").trim();
    if (!content) continue;
    const entry = { role: message.role, content };
    const previous = normalized.at(-1);
    if (previous?.role === entry.role) {
      if (entry.role === "user") previous.content = `${previous.content}\n\n${entry.content}`.slice(-8_000);
      else previous.content = entry.content;
    } else normalized.push(entry);
  }
  while (normalized[0]?.role === "assistant") normalized.shift();
  return normalized.slice(-47);
}
