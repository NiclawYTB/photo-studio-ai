const SENSITIVE_KEY = /(authorization|access.?token|refresh.?token|token|secret|password|passwd|api.?key|private.?key|key|cookie|session|card|cvc|cvv|iban|account.?number|payment.?method|email|phone|mobile|address|postal|zip|birth|user.?id|customer.?id|image|base64|data.?url|payload|body|\burl\b|uri|signature|message|details|hint)/i;
const SECRET_VALUE = [
  /Bearer\s+[^\s,;]+/gi,
  /(?:sk|rk|pk|whsec|r8|sb_secret|cs|pi)_[A-Za-z0-9_]+/gi,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  /\b(?:\d[ -]*?){13,19}\b/g,
];

function redactString(value) {
  return SECRET_VALUE.reduce((result, pattern) => result.replace(pattern, '[REDACTED]'), value)
    .replace(/([?&](?:token|key|secret|code|session_id|email|customer|payment_intent)=)[^&#\s]*/gi, '$1[REDACTED]')
    .slice(0, 500);
}

function redact(value, key = '', depth = 0) {
  if (SENSITIVE_KEY.test(key)) return '[REDACTED]';
  if (depth > 5) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' && /amount|price|balance/i.test(key)) return '[REDACTED]';
  if (typeof value === 'bigint') return '[REDACTED]';
  if (value instanceof Error) {
    return { name: String(value.name || 'Error').slice(0, 80), code: typeof value.code === 'string' ? value.code.slice(0, 40) : undefined };
  }
  if (Array.isArray(value)) return value.slice(0, 25).map((entry) => redact(entry, '', depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).slice(0, 35).map(([entryKey, entryValue]) => [
      entryKey.slice(0, 80), redact(entryValue, entryKey, depth + 1),
    ]));
  }
  return value;
}

function write(level, event, context = {}) {
  const safe = redact(context);
  const fields = safe && typeof safe === 'object' && !Array.isArray(safe) ? safe : {};
  const record = {
    ...fields,
    timestamp: new Date().toISOString(),
    level,
    event: redactString(String(event || 'application_event')).slice(0, 100),
  };
  const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log';
  console[method](JSON.stringify(record));
}

module.exports = {
  debug: (event, context) => write('debug', event, context),
  info: (event, context) => write('info', event, context),
  warn: (event, context) => write('warn', event, context),
  error: (event, context) => write('error', event, context),
  redact,
};
