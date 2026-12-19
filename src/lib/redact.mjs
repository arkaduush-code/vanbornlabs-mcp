// Defense in depth: scrub configured credential values from any string that could reach a
// client or a log line.

const MIN_SECRET = 4;
const MASK = "[redacted]";

/** Collect secret strings, skipping empty or very short values. */
export function secretList(...values) {
  const out = new Set();
  for (const v of values.flat()) {
    if (typeof v !== "string") continue;
    const s = v.trim();
    if (s.length >= MIN_SECRET) out.add(s);
    // "Bearer <token>": also scrub the bare token.
    const m = /^Bearer\s+(\S+)$/i.exec(s);
    if (m && m[1].length >= MIN_SECRET) out.add(m[1]);
  }
  // Longest first so a secret that contains another is masked whole.
  return [...out].sort((a, b) => b.length - a.length);
}

/** Replace every occurrence of each secret in text. */
export function redact(text, secrets) {
  let s = typeof text === "string" ? text : String(text);
  if (!secrets || !secrets.length) return s;
  for (const secret of secrets) if (s.includes(secret)) s = s.split(secret).join(MASK);
  return s;
}

/** Redact every string (and object key) inside a JSON-compatible value. Bounded depth. */
export function redactDeep(value, secrets, depth = 0) {
  if (!secrets || !secrets.length) return value;
  if (typeof value === "string") return redact(value, secrets);
  if (value === null || typeof value !== "object") return value;
  if (depth > 32) return MASK;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, secrets, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    // defineProperty so a "__proto__" key stays a plain data property.
    Object.defineProperty(out, redact(k, secrets), {
      value: redactDeep(v, secrets, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/** Origin plus path of a URL, without userinfo, query or fragment. Safe for logs. */
export function safeUrlForLog(raw) {
  try {
    const u = new URL(raw);
    return u.origin + u.pathname;
  } catch {
    return "(invalid URL)";
  }
}

/** Decode percent-encoding without throwing; malformed input is returned unchanged. */
export function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Values in an endpoint URL that may be credentials: the whole query string, every query
 * parameter value (raw and decoded) and the userinfo password. Never throws.
 */
export function endpointSecrets(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return [];
  }
  const values = [];
  const search = u.search.slice(1);
  if (search) values.push(search, safeDecode(search));
  for (const part of search.split("&")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const v = part.slice(eq + 1);
    values.push(v, safeDecode(v), safeDecode(v.replace(/\+/g, " ")));
  }
  for (const v of u.searchParams.values()) values.push(v);
  if (u.password) values.push(u.password, safeDecode(u.password));
  return secretList(values);
}
