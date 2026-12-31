const SENSITIVE_KEY = "(?:API[_-]?KEY|SECRET(?:[_-]?(?:KEY|TOKEN))?|TOKEN|PASSWORD|PASSWD|AUTH(?:ORIZATION)?|CREDENTIALS?|PRIVATE[_-]?(?:KEY|KEYS)|ACCESS[_-]?(?:KEY|TOKEN)|CLIENT[_-]?SECRET|(?:DATABASE|DB|POSTGRES(?:QL)?|MYSQL|MARIADB|MONGO(?:DB)?|REDIS)[_-]?(?:URL|URI|DSN|CONNECTION(?:[_-]?STRING)?|PASSWORD)|CONNECTION[_-]?(?:URL|STRING|KEY)|SESSION[_-]?(?:KEY|SECRET|TOKEN)|JWT|ANON[_-]?KEY|SERVICE[_-]?ROLE|SIGNING[_-]?KEY|ENCRYPTION[_-]?KEY|COOKIE(?:[_-]?SECRET)?)";
const KEY_VALUE = new RegExp(String.raw`([\x22\x27\x60]?[A-Za-z0-9_.-]*(?:${SENSITIVE_KEY})[A-Za-z0-9_.-]*[\x22\x27\x60]?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|[^\s,;}\]\r\n]+)`, "gi");
const AUTH_VALUE = /(^|[,{;\s])(["']?(?:proxy-)?authorization["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,;}\r\n]+)/gim;
const PRIVATE_KEY_BLOCK = /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/gi;

function maskedValue(value) {
  const raw = String(value || "");
  if (raw === "[REDACTED" || raw === "[REDACTED]") return "[REDACTED]";
  const quote = /^[\x22\x27\x60]/.test(raw) ? raw[0] : "";
  return `${quote}[REDACTED]${quote}`;
}

/** Redact credential-like assignments before file text reaches AI context or tool output. */
export function redactCredentialContext(value) {
  let text = String(value ?? "").replace(PRIVATE_KEY_BLOCK, "[REDACTED PRIVATE KEY]");
  text = text.replace(KEY_VALUE, (_match, prefix, rawValue) => `${prefix}${maskedValue(rawValue)}`);
  text = text.replace(AUTH_VALUE, (_match, boundary, prefix, rawValue) => `${boundary}${prefix}${maskedValue(rawValue)}`);
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}={0,2}/gi, "Bearer [REDACTED]");
  return text;
}

const INTERNAL_TOOL_DIAGNOSTIC = /(?:\b(?:TypeError|ReferenceError|SyntaxError|RangeError|AggregateError|InternalError):|\b(?:stack trace|traceback|uncaught exception|node:internal|SQLSTATE|ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN)\b|\b(?:fetch|network) failed\b|(?:^|\s)at\s+[\w.$<>/-]+\s*\(|\/(?:home|root|var|tmp|srv|app)\/|[A-Za-z]:\\|\b(?:postgres(?:ql)?|mysql|mongodb|redis):\/\/|https?:\/\/[^\s/@:]+:[^\s/@]+@|\b(?:API[_ -]?KEY|ACCESS[_ -]?TOKEN|AUTHORIZATION|PASSWORD|PRIVATE[_ -]?KEY)\s*[:=])/i;

/** Keep concise, intentional tool guidance while hiding credentials and runtime internals from chat UI. */
export function sanitizeUserFacingToolDiagnostic(value, { fallback = "The tool could not be completed safely.", maxLength = 320 } = {}) {
  const text = redactCredentialContext(String(value ?? ""))
    .replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!text || INTERNAL_TOOL_DIAGNOSTIC.test(text)) return fallback;
  const limit = Number.isSafeInteger(maxLength) && maxLength > 0 ? maxLength : 320;
  return text.slice(0, limit).trim();
}
