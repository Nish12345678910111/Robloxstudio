const MAX_AWK_SOURCE_CHARS = 1_000_000;
const MAX_AWK_OUTPUT_CHARS = 24_000;
const MAX_AWK_LINES = 20_000;
const MAX_AWK_PROGRAM_CHARS = 4_000;
const MAX_AWK_CLAUSES = 50;

function splitAwkFields(line, separator) {
  const source = String(line);
  if (separator === "\\s+") return source.trim() ? source.trim().split(/\s+/) : [];
  if (separator === "\\t") return source.split("\t");
  if (separator !== ",") return source.split(separator);

  const fields = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if (character === "," && !quoted) {
      fields.push(field);
      field = "";
    } else field += character;
  }
  if (quoted) throw new Error("awk found an unterminated quoted CSV field; check the input row's quotes.");
  fields.push(field);
  return fields;
}

function parseAwkClauses(program) {
  const source = String(program || "");
  if (!source.trim() || source.length > MAX_AWK_PROGRAM_CHARS) throw new Error("awk needs a nonempty pattern/action program of at most 4,000 characters.");
  const clauses = [];
  let cursor = 0;
  while (cursor < source.length) {
    while (cursor < source.length && /[\s;]/.test(source[cursor])) cursor++;
    if (cursor >= source.length) break;
    let open = -1, quote = "", escaped = false;
    for (let index = cursor; index < source.length; index++) {
      const character = source[index];
      if (escaped) { escaped = false; continue; }
      if (quote && character === "\\") { escaped = true; continue; }
      if (quote) { if (character === quote) quote = ""; continue; }
      if (character === '"' || character === "'") { quote = character; continue; }
      if (character === "{") { open = index; break; }
      if (character === "}") throw new Error("awk program has an unmatched closing brace.");
    }
    if (open < 0) throw new Error("awk statements must be inside a pattern/action block, such as '$4 == 503 { count++ }'.");
    const pattern = source.slice(cursor, open).trim();
    let close = -1;
    quote = ""; escaped = false;
    for (let index = open + 1; index < source.length; index++) {
      const character = source[index];
      if (escaped) { escaped = false; continue; }
      if (quote && character === "\\") { escaped = true; continue; }
      if (quote) { if (character === quote) quote = ""; continue; }
      if (character === '"' || character === "'") { quote = character; continue; }
      if (character === "{") throw new Error("Nested awk action blocks are not supported; use a simple pattern and action.");
      if (character === "}") { close = index; break; }
    }
    if (close < 0) throw new Error("awk program has an unmatched opening brace.");
    clauses.push({ pattern, action: source.slice(open + 1, close).trim() });
    if (clauses.length > MAX_AWK_CLAUSES) throw new Error(`awk supports at most ${MAX_AWK_CLAUSES} pattern/action blocks.`);
    cursor = close + 1;
  }
  if (!clauses.length) throw new Error("awk did not find any pattern/action blocks.");
  return clauses;
}

function splitAwkList(value) {
  const parts = [];
  let start = 0, quote = "", escaped = false, depth = 0;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (escaped) { escaped = false; continue; }
    if (quote && character === "\\") { escaped = true; continue; }
    if (quote) { if (character === quote) quote = ""; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === "(") depth++;
    else if (character === ")") depth--;
    else if (character === "," && depth === 0) { parts.push(value.slice(start, index).trim()); start = index + 1; }
  }
  parts.push(value.slice(start).trim());
  return parts.filter(Boolean);
}

function splitAwkStatements(action) {
  const statements = [];
  let start = 0, quote = "", escaped = false;
  for (let index = 0; index < action.length; index++) {
    const character = action[index];
    if (escaped) { escaped = false; continue; }
    if (quote && character === "\\") { escaped = true; continue; }
    if (quote) { if (character === quote) quote = ""; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === ";" || character === "\n") { statements.push(action.slice(start, index).trim()); start = index + 1; }
  }
  statements.push(action.slice(start).trim());
  return statements.filter(Boolean);
}

function awkStringLiteral(expression) {
  const source = String(expression || "").trim();
  if (source.length < 2 || !['"', "'"].includes(source[0]) || source.at(-1) !== source[0]) return null;
  return source.slice(1, -1).replace(/\\(n|r|t|\\|"|')/g, (_, escaped) => ({ n: "\n", r: "\r", t: "\t", "\\": "\\", '"': '"', "'": "'" })[escaped]);
}

function numericExpression(expression, fields, variables, record) {
  const source = String(expression || "").trim();
  if (!source) throw new Error("awk arithmetic expressions cannot be empty.");
  const tokens = [];
  const pattern = /\s*(\$\d+|[A-Za-z_][A-Za-z0-9_]*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[()+\-*/%])/gy;
  let cursor = 0;
  while (cursor < source.length) {
    pattern.lastIndex = cursor;
    const match = pattern.exec(source);
    if (!match) throw new Error(`awk cannot evaluate expression ${JSON.stringify(source.slice(cursor, cursor + 40))}.`);
    tokens.push(match[1]);
    cursor = pattern.lastIndex;
  }
  let position = 0;
  const peek = () => tokens[position];
  const primary = () => {
    const token = tokens[position++];
    if (token === "+") return primary();
    if (token === "-") return -primary();
    if (token === "(") {
      const value = additive();
      if (tokens[position++] !== ")") throw new Error("awk expression is missing a closing parenthesis.");
      return value;
    }
    if (token?.startsWith("$")) {
      const fieldNumber = Number(token.slice(1));
      const field = fieldNumber === 0 ? record : fields[fieldNumber - 1];
      return Number(field || 0) || 0;
    }
    if (token && /^[A-Za-z_]/.test(token)) return Number(variables.get(token) || 0) || 0;
    if (token && /^(?:\d|\.)/.test(token)) return Number(token);
    throw new Error("awk expression is incomplete; use numbers, fields, variables, and + - * / with parentheses.");
  };
  const product = () => {
    let value = primary();
    while (["*", "/", "%"].includes(peek())) {
      const operator = tokens[position++], right = primary();
      if ((operator === "/" || operator === "%") && right === 0) throw new Error("awk cannot divide by zero; check the matching row count.");
      value = operator === "*" ? value * right : operator === "/" ? value / right : value % right;
    }
    return value;
  };
  const additive = () => {
    let value = product();
    while (["+", "-"].includes(peek())) {
      const operator = tokens[position++], right = product();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };
  const result = additive();
  if (position !== tokens.length || !Number.isFinite(result)) throw new Error("awk expression did not produce a finite numeric value.");
  return result;
}

function awkValue(expression, fields, variables, record) {
  const source = String(expression || "").trim();
  const literal = awkStringLiteral(source);
  if (literal !== null) return literal;
  const field = source.match(/^\$(\d+)$/);
  if (field) {
    const number = Number(field[1]);
    return number === 0 ? record : String(fields[number - 1] ?? "");
  }
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(source)) return variables.has(source) ? variables.get(source) : 0;
  return numericExpression(source, fields, variables, record);
}

function splitAwkLogical(source, operator) {
  const parts = [];
  let start = 0, depth = 0, quote = "", escaped = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (escaped) { escaped = false; continue; }
    if (quote && character === "\\") { escaped = true; continue; }
    if (quote) { if (character === quote) quote = ""; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === "(") { depth++; continue; }
    if (character === ")") { depth--; continue; }
    if (depth === 0 && source.startsWith(operator, index)) {
      parts.push(source.slice(start, index).trim());
      start = index + operator.length;
      index += operator.length - 1;
    }
  }
  if (!parts.length) return [source.trim()];
  parts.push(source.slice(start).trim());
  if (parts.some(part => !part)) throw new Error("awk logical filters need a comparison on each side of && or ||.");
  return parts;
}

function stripAwkOuterParens(source) {
  let value = source.trim();
  while (value.startsWith("(") && value.endsWith(")")) {
    let depth = 0, quote = "", escaped = false, wrapsAll = true;
    for (let index = 0; index < value.length; index++) {
      const character = value[index];
      if (escaped) { escaped = false; continue; }
      if (quote && character === "\\") { escaped = true; continue; }
      if (quote) { if (character === quote) quote = ""; continue; }
      if (character === '"' || character === "'") { quote = character; continue; }
      if (character === "(") depth++;
      else if (character === ")") {
        depth--;
        if (depth === 0 && index !== value.length - 1) { wrapsAll = false; break; }
        if (depth < 0) throw new Error("awk filter has unmatched parentheses.");
      }
    }
    if (!wrapsAll || depth !== 0) break;
    value = value.slice(1, -1).trim();
  }
  return value;
}

function conditionMatches(pattern, fields, variables, record) {
  const source = stripAwkOuterParens(String(pattern || "").trim());
  if (!source) return true;
  const alternatives = splitAwkLogical(source, "||");
  if (alternatives.length > 1) return alternatives.some(part => conditionMatches(part, fields, variables, record));
  const conjunction = splitAwkLogical(source, "&&");
  if (conjunction.length > 1) return conjunction.every(part => conditionMatches(part, fields, variables, record));
  const match = source.match(/^(\$\d+|NR|NF|[A-Za-z_][A-Za-z0-9_]*)\s*(==|!=|>=|<=|>|<)\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([-+]?(?:\d+\.?\d*|\.\d+)))$/);
  if (!match) throw new Error(`awk supports numeric/string comparisons joined by && or ||; cannot apply pattern ${JSON.stringify(source)}.`);
  const leftSource = match[1];
  const left = leftSource === "NR" ? variables.get("NR") : leftSource === "NF" ? variables.get("NF") : awkValue(leftSource, fields, variables, record);
  const operator = match[2];
  const quoted = match[3] !== undefined || match[4] !== undefined;
  const expected = match[3] !== undefined ? awkStringLiteral(`"${match[3]}"`) : match[4] !== undefined ? awkStringLiteral(`'${match[4]}'`) : Number(match[5]);
  if (operator === "==") return quoted ? String(left) === String(expected) : Number(left) === Number(expected);
  if (operator === "!=") return quoted ? String(left) !== String(expected) : Number(left) !== Number(expected);
  return quoted ? operator === ">" ? String(left) > String(expected) : operator === "<" ? String(left) < String(expected) : operator === ">=" ? String(left) >= String(expected) : String(left) <= String(expected)
    : operator === ">" ? Number(left) > Number(expected) : operator === "<" ? Number(left) < Number(expected) : operator === ">=" ? Number(left) >= Number(expected) : Number(left) <= Number(expected);
}

function appendAwkOutput(state, value) {
  const text = String(value);
  if (state.size + text.length > MAX_AWK_OUTPUT_CHARS) throw new Error("awk output is limited to 24,000 characters.");
  state.lines.push(text);
  state.size += text.length;
}

function formatAwkOutput(format, values) {
  let valueIndex = 0;
  let result = "";
  for (let index = 0; index < format.length; index++) {
    if (format[index] !== "%") { result += format[index]; continue; }
    if (format[index + 1] === "%") { result += "%"; index++; continue; }
    const token = format.slice(index).match(/^%([-+0 ])?(\d{0,4})(?:\.(\d{1,3}))?([disfge])/);
    if (!token) throw new Error("awk printf supports %s, %d, %i, %f, %e, and %g format placeholders only.");
    const [, flag, width, precision, kind] = token;
    const value = values[valueIndex++];
    if (value === undefined) throw new Error("awk printf has more format placeholders than values.");
    let rendered = kind === "s" ? String(value) : kind === "d" || kind === "i" ? String(Math.trunc(Number(value) || 0))
      : kind === "e" ? (Number(value) || 0).toExponential(Number(precision ?? 6))
        : kind === "g" ? String(Number(value) || 0) : (Number(value) || 0).toFixed(Number(precision ?? 6));
    if (flag === "+" && Number(value) >= 0 && kind !== "s") rendered = `+${rendered}`;
    const pad = Number(width) || 0;
    if (rendered.length < pad) rendered = flag === "-" ? rendered.padEnd(pad, " ") : rendered.padStart(pad, flag === "0" ? "0" : " ");
    result += rendered;
    index += token[0].length - 1;
  }
  return result;
}

function runAwkAction(action, fields, variables, record, output) {
  for (const statement of splitAwkStatements(action)) {
    const increment = statement.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+\+|--)$/);
    if (increment) {
      const value = (Number(variables.get(increment[1])) || 0) + (increment[2] === "++" ? 1 : -1);
      variables.set(increment[1], value);
      continue;
    }
    const add = statement.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+=|-=)\s*(.+)$/s);
    if (add) {
      const value = numericExpression(add[3], fields, variables, record);
      variables.set(add[1], (Number(variables.get(add[1])) || 0) + (add[2] === "+=" ? value : -value));
      continue;
    }
    const set = statement.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/s);
    if (set) { variables.set(set[1], numericExpression(set[2], fields, variables, record)); continue; }
    if (/^print(?:\s|$)/.test(statement)) {
      const expression = statement.replace(/^print\s*/, "");
      const rendered = expression ? splitAwkList(expression).map(item => String(awkValue(item, fields, variables, record))).join(" ") : (record || fields.join(" "));
      appendAwkOutput(output, `${rendered}\n`);
      continue;
    }
    if (/^printf\s/.test(statement)) {
      const parts = splitAwkList(statement.replace(/^printf\s+/, ""));
      const format = awkStringLiteral(parts.shift());
      if (format === null) throw new Error("awk printf needs a quoted format string, such as printf \"%.1f\\n\", sum / count.");
      const values = parts.map(item => awkValue(item, fields, variables, record));
      appendAwkOutput(output, formatAwkOutput(format, values));
      continue;
    }
    throw new Error(`awk action ${JSON.stringify(statement)} is unsupported; use field accumulation, count++, print, or printf.`);
  }
}

function validFieldSeparator(separator) {
  return separator === "," || separator === "\\t" || separator === "\\s+" || separator.length === 1 && !/[\u0000-\u001f]/.test(separator);
}

export function runSafeAwk(program, source, separator = "\\s+") {
  const text = String(source ?? "");
  if (text.length > MAX_AWK_SOURCE_CHARS) throw new Error("awk input is limited to 1,000,000 characters.");
  if (typeof separator !== "string" || !separator || separator.length > 8 || !validFieldSeparator(separator)) throw new Error("awk field separators support comma, tab (\\t), whitespace (\\s+), or one literal character.");
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length > MAX_AWK_LINES) throw new Error("awk input is limited to 20,000 lines.");
  const clauses = parseAwkClauses(program);
  const dataClauses = clauses.filter(clause => !/^END$/i.test(clause.pattern));
  const endClauses = clauses.filter(clause => /^END$/i.test(clause.pattern));
  if (!dataClauses.length && !endClauses.length) throw new Error("awk needs a data pattern or END action.");
  if (clauses.some(clause => /^BEGIN$/i.test(clause.pattern))) throw new Error("awk BEGIN is not supported; set field separators with -F instead.");
  const variables = new Map();
  const output = { lines: [], size: 0 };
  let recordNumber = 0;
  for (const line of lines) {
    recordNumber++;
    const fields = splitAwkFields(line, separator);
    variables.set("NR", recordNumber);
    variables.set("NF", fields.length);
    for (const clause of dataClauses) if (conditionMatches(clause.pattern, fields, variables, line)) runAwkAction(clause.action, fields, variables, line, output);
  }
  for (const clause of endClauses) runAwkAction(clause.action, [], variables, "", output);
  return output.lines.join("");
}
