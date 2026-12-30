const TOOL_CALL_OPEN = "<tool_call";
const TOOL_CALL_CLOSE = "</tool_call>";
const PIPE_TOOL_OPEN = "<|tool_call:start|>";
const PIPE_TOOL_CLOSE = "<|tool_call:end|>";
const DSML_MARKER = "<｜DSML｜";
const DSML_CLOSE_MARKER = "</｜DSML｜";
const MAX_PARSED_CALLS = 20;

function decodeMarkupEntities(value) {
  return String(value || "")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function readAttribute(attributes, name) {
  const match = String(attributes || "").match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return decodeMarkupEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
}

function parseJsonText(value) {
  let text = decodeMarkupEntities(value).trim();
  text = text.replace(/^```(?:json|javascript)?\s*/i, "").replace(/\s*```$/, "").trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function normalizeArgumentObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value === "string") {
    const parsed = parseJsonText(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  }
  return null;
}

function callShape(value, fallbackName = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const functionShape = value.function && typeof value.function === "object" ? value.function : null;
  const name = String(value.name || value.tool || value.functionName || functionShape?.name || fallbackName || "").trim();
  const rawArguments = value.arguments ?? value.args ?? value.parameters ?? value.input ?? functionShape?.arguments ?? {};
  const args = normalizeArgumentObject(rawArguments);
  if (!name || !args) return null;
  return { name, arguments: args };
}

function callsFromJson(value) {
  const values = Array.isArray(value) ? value
    : Array.isArray(value?.tool_calls) ? value.tool_calls
      : Array.isArray(value?.calls) ? value.calls : [value];
  return values.map(item => callShape(item)).filter(Boolean).slice(0, MAX_PARSED_CALLS);
}

function dsmlParameterValue(value) {
  const text = decodeMarkupEntities(value).replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "").trim();
  if (!text) return "";
  try { return JSON.parse(text); } catch { return text; }
}

function parseDsmlInvocation(attributes, body) {
  const name = readAttribute(attributes, "name") || readAttribute(attributes, "tool") || readAttribute(attributes, "function");
  if (!name) return null;
  const args = {};
  const parameterPattern = /<｜DSML｜\s*parameter\b([^>]*)>([\s\S]*?)(?:<\/｜DSML｜\s*parameter\s*>|<｜DSML｜\/\s*parameter\s*>)/gi;
  let parameterCount = 0;
  for (const match of body.matchAll(parameterPattern)) {
    const key = readAttribute(match[1], "name") || readAttribute(match[1], "key");
    if (!key || key.length > 64 || Object.keys(args).length >= 100) continue;
    const value = dsmlParameterValue(match[2]);
    if (["arguments", "args", "parameters", "input"].includes(key) && value && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(args, value);
    } else {
      args[key] = value;
    }
    parameterCount++;
  }
  if (!parameterCount) {
    const json = parseJsonText(body.replace(/<｜DSML｜[^>]*>/g, " ").replace(/<\/｜DSML｜[^>]*>/g, " "));
    const parsed = normalizeArgumentObject(json);
    if (parsed) Object.assign(args, parsed);
  }
  return { name, arguments: args };
}

function parseDsmlCalls(block) {
  const calls = [];
  const invocationPattern = /<｜DSML｜\s*invoke\b([^>]*)>([\s\S]*?)(?:<\/｜DSML｜\s*invoke\s*>|<｜DSML｜\/\s*invoke\s*>)/gi;
  for (const match of block.matchAll(invocationPattern)) {
    const call = parseDsmlInvocation(match[1], match[2]);
    if (call) calls.push(call);
    if (calls.length >= MAX_PARSED_CALLS) break;
  }
  if (calls.length) return calls;
  const plain = block.replace(/<\/?｜DSML｜[^>]*>/g, " ").trim();
  return callsFromJson(parseJsonText(plain));
}

function parseToolCallBlock(block) {
  const opening = String(block || "").match(/^<tool_call\b([^>]*)>/i);
  if (!opening) return [];
  const inner = String(block).slice(opening[0].length).replace(/<\/tool_call\s*>\s*$/i, "").trim();
  const attributes = opening[1] || "";
  const fallbackName = readAttribute(attributes, "name") || readAttribute(attributes, "tool") || readAttribute(attributes, "function");
  const payload = parseJsonText(inner);
  const calls = callsFromJson(payload);
  if (calls.length) return calls;
  if (fallbackName) {
    const args = normalizeArgumentObject(payload) || {};
    return [{ name: fallbackName, arguments: args }];
  }
  const functionMatch = inner.match(/<function(?:\s+name\s*=\s*(?:"([^"]+)"|'([^']+)')|\s*=\s*([A-Za-z_][\w-]*))[^>]*>([\s\S]*?)<\/function\s*>/i);
  if (functionMatch) {
    const name = functionMatch[1] || functionMatch[2] || functionMatch[3] || "";
    const body = functionMatch[4] || "";
    const args = {};
    for (const match of body.matchAll(/<parameter\s+(?:name\s*=\s*)?(?:"([^"]+)"|'([^']+)'|([A-Za-z_][\w-]*))[^>]*>([\s\S]*?)<\/parameter\s*>/gi)) {
      const key = match[1] || match[2] || match[3];
      args[key] = dsmlParameterValue(match[4]);
    }
    return name ? [{ name, arguments: args }] : [];
  }
  return [];
}

function firstJsonObject(text) {
  const source = String(text || "");
  for (let start = 0; start < source.length; start++) {
    if (source[start] !== "{" && source[start] !== "[") continue;
    const opening = source[start];
    const closing = opening === "{" ? "}" : "]";
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let index = start; index < source.length; index++) {
      const character = source[index];
      if (quoted) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') quoted = false;
        continue;
      }
      if (character === '"') { quoted = true; continue; }
      if (character === opening) depth++;
      else if (character === closing && --depth === 0) {
        const parsed = parseJsonText(source.slice(start, index + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        break;
      }
    }
  }
  return null;
}

function parsePipeToolCallBlock(block) {
  const source = String(block || "");
  const start = source.indexOf(PIPE_TOOL_OPEN);
  const end = source.indexOf(PIPE_TOOL_CLOSE, start + PIPE_TOOL_OPEN.length);
  if (start < 0 || end < 0) return [];
  const body = source.slice(start + PIPE_TOOL_OPEN.length, end).trim();
  const payload = parseJsonText(body);
  const calls = callsFromJson(payload);
  if (calls.length) return calls;
  const name = readAttribute(body, "name") || readAttribute(body, "tool") || readAttribute(body, "function");
  if (!name) return [];
  const argumentMarker = body.match(/\b(?:arguments|args|parameters|input)\s*[:=]\s*/i);
  const argumentText = argumentMarker ? body.slice(argumentMarker.index + argumentMarker[0].length).trim() : "";
  const argumentsValue = normalizeArgumentObject(parseJsonText(argumentText)) || firstJsonObject(argumentText || body) || {};
  return [{ name, arguments: argumentsValue }];
}

/** Parse a complete raw model tool-call block without returning its invocation text. */
export function parseToolCallMarkup(block) {
  const source = String(block || "");
  if (source.includes(PIPE_TOOL_OPEN)) return parsePipeToolCallBlock(source);
  if (/^\s*<tool_call\b/i.test(source)) return parseToolCallBlock(source);
  if (source.includes(DSML_MARKER)) return parseDsmlCalls(source);
  return [];
}

function indexOfIgnoreCase(source, needle, from = 0) {
  return source.toLowerCase().indexOf(needle.toLowerCase(), from);
}

function findEnvelopeEnd(source, openEnd, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<\\/｜DSML｜\\s*${escaped}\\s*>`, "i"),
    new RegExp(`<｜DSML｜\\/\\s*${escaped}\\s*>`, "i"),
    new RegExp(`<｜DSML｜\\s*${escaped}\\s*>`, "i"),
  ];
  let earliest = null;
  for (const pattern of patterns) {
    const match = pattern.exec(source.slice(openEnd));
    if (!match) continue;
    const index = openEnd + match.index;
    if (earliest === null || index < earliest.index) earliest = { index, end: index + match[0].length };
  }
  return earliest;
}

function earliestMarker(source) {
  const toolCloseIndex = indexOfIgnoreCase(source, TOOL_CALL_CLOSE.slice(0, -1));
  const toolIndex = indexOfIgnoreCase(source, TOOL_CALL_OPEN);
  const pipeToolIndex = source.indexOf(PIPE_TOOL_OPEN);
  const pipeToolCloseIndex = source.indexOf(PIPE_TOOL_CLOSE);
  const dsmlCloseIndex = source.indexOf(DSML_CLOSE_MARKER);
  const dsmlIndex = source.indexOf(DSML_MARKER);
  const candidates = [
    toolIndex >= 0 ? { index: toolIndex, type: "tool" } : null,
    toolCloseIndex >= 0 ? { index: toolCloseIndex, type: "tool-close" } : null,
    pipeToolIndex >= 0 ? { index: pipeToolIndex, type: "pipe-tool" } : null,
    pipeToolCloseIndex >= 0 ? { index: pipeToolCloseIndex, type: "pipe-tool-close" } : null,
    dsmlIndex >= 0 ? { index: dsmlIndex, type: "dsml" } : null,
    dsmlCloseIndex >= 0 ? { index: dsmlCloseIndex, type: "dsml-close" } : null,
  ].filter(Boolean);
  return candidates.sort((a, b) => a.index - b.index)[0] || null;
}

function potentialSuffixLength(source) {
  const lower = source.toLowerCase();
  let held = 0;
  for (const marker of [TOOL_CALL_OPEN.toLowerCase(), TOOL_CALL_CLOSE.toLowerCase(), PIPE_TOOL_OPEN.toLowerCase(), PIPE_TOOL_CLOSE.toLowerCase(), DSML_MARKER.toLowerCase(), DSML_CLOSE_MARKER.toLowerCase()]) {
    const max = Math.min(source.length, marker.length - 1);
    for (let length = max; length > held; length--) {
      if (marker.startsWith(lower.slice(-length))) { held = length; break; }
    }
  }
  return held;
}

function stripResidualMarkers(text) {
  return String(text || "")
    .replace(/<\/?tool_call\b[^>]*>/gi, "")
    .replace(/<\|tool_call:(?:start|end)\|>/gi, "")
    .replace(/<\/?｜DSML｜[^>]*>/g, "");
}

/**
 * Incrementally forwards ordinary assistant text while withholding raw tool markup.
 * Complete blocks are parsed into function calls; incomplete blocks are discarded.
 */
export function createToolMarkupStreamParser(onText = () => {}, onToolCall = () => {}) {
  let buffer = "";

  function emitSafe(text) {
    const clean = stripResidualMarkers(text);
    if (clean) onText(clean);
  }

  function emitCalls(block) {
    for (const call of parseToolCallMarkup(block).slice(0, MAX_PARSED_CALLS)) onToolCall(call);
  }

  function process(final = false) {
    while (buffer) {
      const marker = earliestMarker(buffer);
      if (!marker) {
        const held = potentialSuffixLength(buffer);
        const safeEnd = buffer.length - held;
        if (safeEnd > 0) emitSafe(buffer.slice(0, safeEnd));
        buffer = buffer.slice(safeEnd);
        if (final) buffer = "";
        return;
      }
      if (marker.index > 0) {
        emitSafe(buffer.slice(0, marker.index));
        buffer = buffer.slice(marker.index);
        continue;
      }

      if (marker.type === "tool-close" || marker.type === "pipe-tool-close" || marker.type === "dsml-close") {
        const closeEnd = buffer.indexOf(">");
        if (closeEnd < 0) { if (final) buffer = ""; return; }
        buffer = buffer.slice(closeEnd + 1);
        continue;
      }

      if (marker.type === "pipe-tool") {
        const closeAt = buffer.indexOf(PIPE_TOOL_CLOSE, PIPE_TOOL_OPEN.length);
        if (closeAt < 0) { if (final) buffer = ""; return; }
        const blockEnd = closeAt + PIPE_TOOL_CLOSE.length;
        emitCalls(buffer.slice(0, blockEnd));
        buffer = buffer.slice(blockEnd);
        continue;
      }

      if (marker.type === "tool") {
        const openEnd = buffer.indexOf(">");
        if (openEnd < 0) { if (final) buffer = ""; return; }
        const closeAt = indexOfIgnoreCase(buffer, TOOL_CALL_CLOSE, openEnd + 1);
        if (closeAt < 0) { if (final) buffer = ""; return; }
        const blockEnd = closeAt + TOOL_CALL_CLOSE.length;
        emitCalls(buffer.slice(0, blockEnd));
        buffer = buffer.slice(blockEnd);
        continue;
      }

      const tagMatch = buffer.match(/^<｜DSML｜\s*([^>]*)>/i);
      if (!tagMatch) { if (final) buffer = ""; return; }
      const tagEnd = tagMatch[0].length;
      const rawTagName = tagMatch[1].trim();
      if (rawTagName.startsWith("/")) {
        buffer = buffer.slice(tagEnd);
        continue;
      }
      const tagName = rawTagName.trim();
      if (/^(?:function_calls|calls)$/i.test(tagName)) {
        const close = findEnvelopeEnd(buffer, tagEnd, tagName);
        if (!close) {
          if (final) {
            emitCalls(buffer);
            buffer = "";
          }
          return;
        }
        emitCalls(buffer.slice(0, close.end));
        buffer = buffer.slice(close.end);
        continue;
      }
      if (/^invoke\b/i.test(tagName)) {
        const closePattern = /(?:<\/｜DSML｜\s*invoke\s*>|<｜DSML｜\/\s*invoke\s*>)/i;
        const close = closePattern.exec(buffer.slice(tagEnd));
        if (!close) { if (final) buffer = ""; return; }
        const blockEnd = tagEnd + close.index + close[0].length;
        emitCalls(buffer.slice(0, blockEnd));
        buffer = buffer.slice(blockEnd);
        continue;
      }
      if (/^parameter\b/i.test(tagName)) {
        const closePattern = /(?:<\/｜DSML｜\s*parameter\s*>|<｜DSML｜\/\s*parameter\s*>)/i;
        const close = closePattern.exec(buffer.slice(tagEnd));
        if (!close) { if (final) buffer = ""; return; }
        buffer = buffer.slice(tagEnd + close.index + close[0].length);
        continue;
      }
      if (/^\/?(?:function_calls|calls|invoke|parameter)\b/i.test(tagMatch[1].trim())) {
        buffer = buffer.slice(tagEnd);
        continue;
      }
      // Unknown DSML tags may contain invocation data: hide through their matching
      // close tag instead of risking a partial argument leak into visible text.
      const close = findEnvelopeEnd(buffer, tagEnd, tagName.split(/\s+/)[0]);
      if (close) buffer = buffer.slice(close.end);
      else if (final) buffer = "";
      else return;
    }
  }

  return {
    push(value) {
      if (typeof value !== "string" || !value) return;
      buffer += value;
      process(false);
    },
    finish() { process(true); },
  };
}

/** Remove complete, residual, and incomplete tool markup before browser rendering. */
export function stripToolMarkupForDisplay(value) {
  const visible = [];
  const parser = createToolMarkupStreamParser(text => visible.push(text));
  parser.push(String(value || ""));
  parser.finish();
  return visible.join("");
}
