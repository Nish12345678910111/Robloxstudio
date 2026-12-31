const MAX_TABLE_COLUMNS = 8;
const MAX_TABLE_ROWS = 30;
const MAX_TABLE_CELL_CHARS = 240;
const MAX_QUESTION_OPTIONS = 6;

function cleanRichText(value, maximumLength) {
  if (typeof value !== "string") return "";
  return value.replaceAll("\u0000", "").trim().slice(0, maximumLength);
}

function cleanTableCell(value) {
  if (value === null) return "";
  if (typeof value === "string") return value.slice(0, MAX_TABLE_CELL_CHARS);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  return null;
}

function parseDataTable(source) {
  let value;
  try { value = JSON.parse(source); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.headers) || !Array.isArray(value.rows)) return null;
  if (value.headers.length < 1 || value.headers.length > MAX_TABLE_COLUMNS || value.rows.length > MAX_TABLE_ROWS) return null;
  const headers = value.headers.map(header => typeof header === "string" ? cleanRichText(header, 100) : "");
  if (headers.some(header => !header)) return null;
  const rows = [];
  for (const row of value.rows) {
    if (!Array.isArray(row) || row.length !== headers.length) return null;
    const cells = row.map(cleanTableCell);
    if (cells.some(cell => cell === null)) return null;
    rows.push(cells);
  }
  const totalCharacters = headers.concat(rows.flat()).reduce((total, cell) => total + cell.length, 0);
  if (totalCharacters > 12_000) return null;
  return {
    type: "data-table",
    ...(typeof value.title === "string" && value.title.trim() ? { title: cleanRichText(value.title, 120) } : {}),
    headers,
    rows,
  };
}

function parseSelectableQuestion(source) {
  let value;
  try { value = JSON.parse(source); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.options)) return null;
  const prompt = cleanRichText(value.prompt ?? value.question, 240);
  if (!prompt || value.options.length < 2 || value.options.length > MAX_QUESTION_OPTIONS) return null;
  const options = value.options.map(option => cleanRichText(option, 180));
  if (options.some(option => !option)) return null;
  return {
    type: "question",
    prompt,
    options,
    allowMultiple: value.allowMultiple !== false && value.multipleSelection !== false,
    allowCustomAnswer: true,
    ...(typeof value.customAnswerLabel === "string" && value.customAnswerLabel.trim()
      ? { customAnswerLabel: cleanRichText(value.customAnswerLabel, 60) }
      : {}),
  };
}

function parseCallout(source) {
  let value;
  try { value = JSON.parse(source); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const text = cleanRichText(value.text ?? value.body, 1_200);
  if (!text) return null;
  const supportedTones = new Set(["info", "success", "warning", "danger"]);
  const requestedTone = String(value.tone || "info").toLowerCase();
  return {
    type: "callout",
    tone: supportedTones.has(requestedTone) ? requestedTone : "info",
    title: cleanRichText(value.title, 100),
    text,
  };
}

function parseRichFence(language, source) {
  const normalizedLanguage = String(language || "").toLowerCase();
  const text = String(source || "").trim();
  if (!text) return null;
  if (["large-text", "large_text", "display-text"].includes(normalizedLanguage) && text.length <= 1_200) {
    return { type: "large-text", text };
  }
  if (["highlight", "highlighted-text"].includes(normalizedLanguage) && text.length <= 1_200) {
    return { type: "highlight", text };
  }
  if (["data-table", "table"].includes(normalizedLanguage)) return parseDataTable(text);
  if (["question", "selectable-question"].includes(normalizedLanguage)) return parseSelectableQuestion(text);
  if (["callout", "notice"].includes(normalizedLanguage)) return parseCallout(text);
  return null;
}

function splitPipeRow(line) {
  const source = String(line || "").trim();
  if (!source.includes("|")) return null;
  const cells = [];
  let cell = "";
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === "\\" && source[index + 1] === "|") {
      cell += "|";
      index++;
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += character;
  }
  cells.push(cell.trim());
  if (source.startsWith("|") && cells[0] === "") cells.shift();
  if (source.endsWith("|") && cells.at(-1) === "") cells.pop();
  return cells.length >= 2 ? cells : null;
}

function isMarkdownTableSeparator(cells) {
  return Array.isArray(cells) && cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

function parseTextBlocks(value) {
  const lines = String(value || "").split(/\r?\n/);
  const blocks = [];
  let prose = [];
  const flushProse = () => {
    const text = prose.join("\n").trim();
    if (text) blocks.push({ type: "text", text });
    prose = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const heading = line.match(/^ {0,3}(#{1,3})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flushProse();
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      continue;
    }

    const firstRow = splitPipeRow(line);
    const separator = splitPipeRow(lines[index + 1] || "");
    if (firstRow && separator && firstRow.length === separator.length && isMarkdownTableSeparator(separator)) {
      const rows = [];
      let rowIndex = index + 2;
      let valid = firstRow.length <= MAX_TABLE_COLUMNS;
      while (rowIndex < lines.length) {
        const row = splitPipeRow(lines[rowIndex]);
        if (!row) break;
        if (row.length !== firstRow.length || rows.length >= MAX_TABLE_ROWS) { valid = false; break; }
        rows.push(row.map(cell => cell.slice(0, MAX_TABLE_CELL_CHARS)));
        rowIndex++;
      }
      const totalCharacters = firstRow.concat(rows.flat()).reduce((total, cell) => total + cell.length, 0);
      if (valid && totalCharacters <= 12_000) {
        flushProse();
        blocks.push({ type: "data-table", headers: firstRow.map(cell => cell.slice(0, 100)), rows });
        index = rowIndex - 1;
        continue;
      }
    }

    const calloutMarker = line.match(/^>\s*\[!(NOTE|INFO|TIP|SUCCESS|WARNING|CAUTION|DANGER|IMPORTANT)\]\s*(.*)$/i);
    if (calloutMarker) {
      const marker = calloutMarker[1].toUpperCase();
      const tone = marker === "SUCCESS" ? "success" : ["WARNING", "CAUTION"].includes(marker) ? "warning" : marker === "DANGER" ? "danger" : "info";
      const title = calloutMarker[2].trim() || (marker === "NOTE" || marker === "INFO" ? "Note" : marker[0] + marker.slice(1).toLowerCase());
      const calloutLines = [];
      let nextIndex = index + 1;
      while (nextIndex < lines.length) {
        const quoteLine = lines[nextIndex].match(/^>\s?(.*)$/);
        if (!quoteLine || /^\s*\[!/.test(quoteLine[1])) break;
        calloutLines.push(quoteLine[1]);
        nextIndex++;
      }
      const text = calloutLines.join("\n").slice(0, 1_200);
      flushProse();
      blocks.push({ type: "callout", tone, title, text });
      index = nextIndex - 1;
      continue;
    }

    prose.push(line);
  }
  flushProse();
  return blocks;
}

export function parseFencedBlocks(value) {
  const lines = String(value || "").split(/\r?\n/);
  const blocks = [];
  let prose = [];
  let fence = null;
  let code = [];
  const flushProse = () => {
    if (prose.length) blocks.push(...parseTextBlocks(prose.join("\n")));
    prose = [];
  };

  for (const line of lines) {
    if (!fence) {
      const opening = line.match(/^ {0,3}(`{3,}|~{3,})(?:\s*([A-Za-z0-9_+#.-]{1,40}))?\s*$/);
      if (!opening) { prose.push(line); continue; }
      flushProse();
      fence = { marker: opening[1], language: opening[2] || "" };
      code = [];
      continue;
    }
    const closing = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
    if (closing && closing[1][0] === fence.marker[0] && closing[1].length >= fence.marker.length) {
      const source = code.join("\n");
      const richBlock = parseRichFence(fence.language, source);
      blocks.push(richBlock || { type: "code", language: fence.language, text: source });
      fence = null;
      code = [];
      continue;
    }
    code.push(line);
  }

  if (fence) blocks.push({ type: "code", language: fence.language, text: code.join("\n") });
  flushProse();
  return blocks;
}

export function splitInlineHighlights(value) {
  const source = String(value || "");
  const parts = [];
  const pattern = /==([^=\n]{1,500})==/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source))) {
    if (match.index > cursor) parts.push({ type: "text", text: source.slice(cursor, match.index) });
    parts.push({ type: "highlight", text: match[1] });
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) parts.push({ type: "text", text: source.slice(cursor) });
  return parts.length ? parts : [{ type: "text", text: source }];
}
