export function filterPingServers(servers, query) {
  const tokens = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (Array.isArray(servers) ? servers : []).filter(server => {
    const searchable = `${server?.label || ""} ${server?.id || ""}`.toLowerCase();
    return tokens.every(token => searchable.includes(token));
  });
}
