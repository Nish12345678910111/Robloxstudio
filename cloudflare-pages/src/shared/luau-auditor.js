function maskLuauCommentsAndStrings(source) {
  const text = String(source);
  const chars = text.split("");
  let quote = "";
  let escaped = false;
  let lineComment = false;
  let longDelimiter = "";
  const mask = index => { if (chars[index] !== "\n" && chars[index] !== "\r") chars[index] = " "; };
  for (let index = 0; index < chars.length;) {
    const current = chars[index];
    if (lineComment) {
      if (current === "\n" || current === "\r") lineComment = false;
      else mask(index);
      index++;
      continue;
    }
    if (longDelimiter) {
      if (text.startsWith(longDelimiter, index)) {
        for (let offset = 0; offset < longDelimiter.length; offset++) mask(index + offset);
        index += longDelimiter.length;
        longDelimiter = "";
      } else { mask(index); index++; }
      continue;
    }
    if (quote) {
      mask(index);
      if (escaped) escaped = false;
      else if (current === "\\") escaped = true;
      else if (current === quote) quote = "";
      index++;
      continue;
    }
    if (current === "-" && chars[index + 1] === "-") {
      const opening = text.slice(index, index + 40).match(/^--\[(=*)\[/);
      if (opening) {
        longDelimiter = `]${opening[1]}]`;
        for (let offset = 0; offset < opening[0].length; offset++) mask(index + offset);
        index += opening[0].length;
      } else { lineComment = true; mask(index); mask(index + 1); index += 2; }
      continue;
    }
    if (current === "'" || current === '"') { quote = current; mask(index); index++; continue; }
    if (current === "[") {
      const opening = text.slice(index, index + 20).match(/^\[(=*)\[/);
      if (opening) {
        longDelimiter = `]${opening[1]}]`;
        for (let offset = 0; offset < opening[0].length; offset++) mask(index + offset);
        index += opening[0].length;
        continue;
      }
    }
    index++;
  }
  return chars.join("");
}

const RULES = [
  {
    id: "loadstring", severity: "high", pattern: /\bloadstring\s*\(/i,
    title: "Dynamic code execution",
    guidance: "Avoid loadstring for user or remote input. It can execute arbitrary code and is disabled by default in Roblox; use explicit, reviewed ModuleScripts instead.",
  },
  {
    id: "asset-require", severity: "high", pattern: /\brequire\s*\(\s*\d+\s*\)/i,
    title: "Numeric asset require",
    guidance: "Review the asset owner, source, permissions, and update history before requiring a numeric asset ID. Prefer a version-controlled ModuleScript you own.",
  },
  {
    id: "server-http", severity: "medium", pattern: /\bHttpService\s*:\s*(?:GetAsync|PostAsync|RequestAsync)\s*\(/i,
    title: "External HTTP request",
    guidance: "Keep HTTP requests on the server, validate destinations and responses, handle failures with pcall, and never expose API secrets to a LocalScript.",
  },
  {
    id: "datastore-write", severity: "medium", pattern: /\b(?:SetAsync|UpdateAsync|IncrementAsync)\s*\(/i,
    title: "DataStore write needs failure handling",
    guidance: "Wrap DataStore calls in pcall, respect request budgets, validate the key and value size, and use UpdateAsync when concurrent writes can conflict.",
  },
  {
    id: "datastore-read", severity: "medium", pattern: /\b(?:\w*(?:data|ordered|memory))?store\s*:\s*GetAsync\s*\(/i,
    title: "DataStore read needs failure handling",
    guidance: "Wrap reads in pcall and plan for throttling or unavailable data. Avoid making a DataStore request for every frame or repeated event.",
  },
  {
    id: "remote-server", severity: "medium", pattern: /\bOnServerEvent\s*:\s*Connect\s*\(/i,
    title: "Validate remote-event input",
    guidance: "Treat every client argument as untrusted. Check types, ownership, range, permissions, and rate limits on the server before changing game state.",
  },
  {
    id: "remote-function", severity: "medium", pattern: /\bOnServerInvoke\s*=/i,
    title: "Validate remote-function input",
    guidance: "Validate every client-supplied argument and permission on the server. Keep invoke handlers bounded and avoid yielding on untrusted work.",
  },
  {
    id: "client-remote", severity: "info", pattern: /\b(?:FireServer|InvokeServer)\s*\(/i,
    title: "Server must validate this request",
    guidance: "A LocalScript can request an action, but the server must independently validate the request and apply the authoritative result.",
  },
  {
    id: "busy-loop", severity: "high", pattern: /\bwhile\s+true\s+do\b/i,
    title: "Unbounded loop",
    guidance: "Ensure every loop yields or exits. Prefer event-driven code or task.wait with a deliberate interval to avoid freezing a script.",
  },
  {
    id: "legacy-wait", severity: "info", pattern: /(?<![.\w])wait\s*\(/i,
    title: "Legacy wait call",
    guidance: "Use task.wait for a scheduler-aware delay, or use events when you need to wait for a condition.",
  },
  {
    id: "touch-no-debounce", severity: "info", pattern: /\.Touched\s*:\s*Connect\s*\(/i,
    title: "Touched events can fire repeatedly",
    guidance: "Add a per-player or per-object debounce, validate the touching instance, and avoid awarding rewards multiple times from one contact.",
  },
  {
    id: "random-security", severity: "medium", pattern: /\bmath\.random\s*\(/i,
    title: "Non-cryptographic random value",
    guidance: "Do not use math.random for secrets, security tokens, or valuable outcomes that must be unpredictable. Use a trusted server-side design for those cases.",
  },
  {
    id: "deprecated-spawn", severity: "info", pattern: /(?<![.\w])(?:spawn|delay)\s*\(/i,
    title: "Legacy scheduling function",
    guidance: "Prefer task.spawn or task.delay for new code, and keep spawned work cancellable or bounded where possible.",
  },
];

const SEVERITY_WEIGHT = Object.freeze({ high: 3, medium: 2, info: 1 });

export function auditLuauSource(value) {
  const source = String(value ?? "");
  if (!source.trim()) throw new Error("Paste Luau code or load the sample before running the audit.");
  if (source.length > 100_000) throw new Error("Luau source is limited to 100,000 characters per audit.");
  const lines = source.split(/\r?\n/);
  const codeLines = maskLuauCommentsAndStrings(source).split(/\r?\n/);
  const findings = [];
  for (let index = 0; index < codeLines.length; index++) {
    const code = codeLines[index];
    for (const rule of RULES) {
      if (!rule.pattern.test(code)) continue;
      findings.push({ id: rule.id, severity: rule.severity, title: rule.title, guidance: rule.guidance, line: index + 1, snippet: lines[index].trim().slice(0, 220) });
      if (findings.length >= 500) break;
    }
    if (findings.length >= 500) break;
  }

  for (const hit of findings.filter(item => ["datastore-write", "datastore-read"].includes(item.id))) {
    const start = Math.max(0, hit.line - 5);
    const end = Math.min(lines.length, hit.line + 3);
    const context = codeLines.slice(start, end).join("\n");
    if (/\bpcall\s*\(/.test(context)) hit.guidance += " A nearby pcall was found; verify that its error result is checked.";
  }

  findings.sort((a, b) => (SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity]) || a.line - b.line);
  return Object.freeze({
    lines: lines.length,
    findings: Object.freeze(findings.map(item => Object.freeze(item))),
    counts: Object.freeze({
      high: findings.filter(item => item.severity === "high").length,
      medium: findings.filter(item => item.severity === "medium").length,
      info: findings.filter(item => item.severity === "info").length,
    }),
    note: "Static suggestions only: this browser audit does not execute Luau, parse every Roblox API, or replace manual review and Roblox Studio testing.",
  });
}
