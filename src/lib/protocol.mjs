// MCP protocol versions this server speaks, newest first, and version-dependent rules.

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

// JSON-RPC batching was removed in MCP 2025-06-18. Only these versions still allow it.
const BATCH_VERSIONS = ["2024-11-05", "2025-03-26"];

const VERSION_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a date-shaped protocol version string such as "2025-06-18". */
export function isProtocolVersion(v) {
  return typeof v === "string" && VERSION_RE.test(v);
}

/**
 * The version an initialize request ends up with: the requested one when it is supported,
 * otherwise the latest. Missing, malformed, older and future versions all negotiate the latest.
 */
export function negotiateVersion(requested) {
  return SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
}

/**
 * Batch rule for an effective (negotiated) version. Batches stay allowed before anything is
 * negotiated (null or undefined) and for exactly 2024-11-05 and 2025-03-26. Every other value,
 * including an unsupported older date, is refused. Pass a client-requested version through
 * negotiateVersion() first.
 */
export function batchingAllowed(version) {
  if (version === undefined || version === null) return true;
  return BATCH_VERSIONS.includes(version);
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * True when `m` is a valid JSON-RPC 2.0 response to the request with this id: jsonrpc is
 * "2.0", the id matches, there is no method, and it carries exactly one of result or an
 * error object.
 */
export function isJsonRpcResponse(m, id) {
  if (!isPlainObject(m) || m.jsonrpc !== "2.0" || m.id !== id || "method" in m) return false;
  const hasResult = "result" in m;
  const hasError = "error" in m;
  if (hasResult === hasError) return false;
  return hasResult || isPlainObject(m.error);
}
