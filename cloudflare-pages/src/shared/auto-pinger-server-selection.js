export function validAutoPingerUsagePercent(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value * 10) / 10 : null;
}

export function measuredAutoPingerLoad(check) {
  if (check?.status !== "healthy") return null;
  const cpu = validAutoPingerUsagePercent(check.cpuPercent);
  const memory = validAutoPingerUsagePercent(check.memoryPercent);
  if (cpu == null || memory == null) return null;
  return Math.max(cpu, memory);
}

export function recommendedAutoPingerServerId(servers = [], latencies = {}) {
  return servers.map((server, index) => {
    const check = latencies[server.id];
    const load = measuredAutoPingerLoad(check);
    return load == null ? null : {
      id: server.id,
      load,
      latency: Number.isFinite(check.latencyMs) && check.latencyMs >= 0 ? check.latencyMs : Number.POSITIVE_INFINITY,
      index,
    };
  }).filter(Boolean).sort((left, right) => left.load - right.load || left.latency - right.latency || left.index - right.index)[0]?.id || "";
}
