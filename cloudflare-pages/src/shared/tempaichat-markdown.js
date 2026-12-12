export function parseFencedBlocks(value) {
  const lines = String(value || "").split(/\r?\n/);
  const blocks = [];
  let prose = [];
  let fence = null;
  let code = [];
  const flushProse = () => {
    if (prose.length) blocks.push({ type: "text", text: prose.join("\n") });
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
      blocks.push({ type: "code", language: fence.language, text: code.join("\n") });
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
