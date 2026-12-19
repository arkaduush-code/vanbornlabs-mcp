// Minimal Streamable HTTP JSON-RPC client for the remote Van Born Labs MCP endpoint.
// Uses the global fetch of Node 18+. No runtime dependencies.

import { LATEST_PROTOCOL_VERSION, isJsonRpcResponse, isProtocolVersion } from "./protocol.mjs";
import { endpointSecrets, redact, secretList } from "./redact.mjs";

export const DEFAULT_REMOTE_URL = "https://vanbornlabs.com/mcp";
export const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
// The lazy initialize handshake must never hold a call up for long.
const INIT_TIMEOUT_MS = 5000;
const INIT_RETRY_MS = 30_000;
const SECRET_HEADERS = ["authorization", "payment-signature", "x-payment"];

export const ERR_TIMEOUT = -32001;
export const ERR_HTTP = -32002;
export const ERR_TRANSPORT = -32003;

export class RemoteError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = "RemoteError";
    this.code = code;
    if (data !== undefined) this.data = data;
  }

  toJsonRpc() {
    const e = { code: this.code, message: this.message };
    if (this.data !== undefined) e.data = this.data;
    return e;
  }
}

export class RemoteClient {
  constructor({
    url = DEFAULT_REMOTE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    userAgent = "@vanbornlabs/mcp",
    maxBytes = DEFAULT_MAX_BYTES,
    fetchImpl = globalThis.fetch,
    handshake = true,
    clientVersion = "0.0.0",
    now = Date.now,
  } = {}) {
    this.url = url;
    this.timeoutMs = timeoutMs;
    this.userAgent = userAgent;
    this.maxBytes = maxBytes;
    this.fetch = fetchImpl;
    this.sessionId = "";
    this.nextId = 1;
    this.handshake = handshake;
    this.clientVersion = clientVersion;
    this.now = now;
    // Negotiated with the remote by the lazy initialize handshake (or set by proxy mode).
    this.protocolVersion = "";
    this.initDone = false;
    this.initFailedAt = 0;
    this.initPromise = null;
    // A query string or userinfo password on the endpoint URL may carry a token: never echo
    // it in errors. Decoding is tolerant, so malformed percent-encoding cannot crash startup.
    this.urlSecrets = endpointSecrets(url);
  }

  /** Record the protocol version negotiated with the remote. Ignores malformed values. */
  setProtocolVersion(v) {
    if (isProtocolVersion(v)) this.protocolVersion = v;
  }

  /**
   * One-time MCP initialize handshake with the remote, run lazily before the first request.
   * The remote is stateless, so a failure is not fatal: calls go ahead without a negotiated
   * version and the handshake is retried after a pause. Concurrent callers share one attempt.
   */
  ensureInitialized() {
    if (!this.handshake || this.initDone) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    if (this.initFailedAt && this.now() - this.initFailedAt < INIT_RETRY_MS) {
      return Promise.resolve();
    }
    const timeoutMs = Math.min(this.timeoutMs, INIT_TIMEOUT_MS);
    this.initPromise = (async () => {
      try {
        const resp = await this.send(
          "initialize",
          {
            protocolVersion: LATEST_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "vanbornlabs-mcp", version: this.clientVersion },
          },
          { timeoutMs },
        );
        // send() already checked the JSON-RPC 2.0 envelope. Only a valid initialize result
        // counts: a JSON-RPC error or a malformed result is a failure and gets the same retry
        // backoff as a transport error.
        const result = resp.result;
        if (
          !result ||
          typeof result !== "object" ||
          Array.isArray(result) ||
          !isProtocolVersion(result.protocolVersion)
        ) {
          this.initFailedAt = this.now();
          return;
        }
        this.setProtocolVersion(result.protocolVersion);
        // Sequenced: callers waiting on the handshake are released only after the remote has
        // received notifications/initialized, so no forwarded call can overtake it. If the
        // notification fails, the handshake is not complete: it is retried after the backoff,
        // and calls go ahead in the meantime.
        const note = await this.post(
          { jsonrpc: "2.0", method: "notifications/initialized" },
          { timeoutMs },
        );
        if (note.status < 200 || note.status >= 300) {
          this.initFailedAt = this.now();
          return;
        }
        this.initFailedAt = 0;
        this.initDone = true;
      } catch {
        this.initFailedAt = this.now();
      } finally {
        this.initPromise = null;
      }
    })();
    return this.initPromise;
  }

  /**
   * POST one JSON-RPC payload. Returns { status, messages } where messages are the parsed
   * JSON-RPC objects from a JSON or SSE body. The raw body is not returned, so it cannot leak
   * into errors. Throws RemoteError on timeout or transport error.
   */
  async post(payload, { headers = {}, signal, timeoutMs = this.timeoutMs } = {}) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    const h = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "user-agent": this.userAgent,
      ...headers,
    };
    if (this.sessionId) h["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion) h["mcp-protocol-version"] = this.protocolVersion;
    const secrets = secretList(
      this.urlSecrets,
      SECRET_HEADERS.map((k) => h[k]),
    );
    try {
      const res = await this.fetch(this.url, {
        method: "POST",
        headers: h,
        body: typeof payload === "string" ? payload : JSON.stringify(payload),
        signal: controller.signal,
        redirect: "error",
      });
      const sid = res.headers.get("mcp-session-id");
      if (sid && /^[\x21-\x7e]{1,256}$/.test(sid)) this.sessionId = sid;
      const text = await readCapped(res, this.maxBytes);
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      return { status: res.status, messages: parseBody(text, ct) };
    } catch (err) {
      if (err instanceof RemoteError) throw err;
      if (timedOut) {
        throw new RemoteError(
          ERR_TIMEOUT,
          `Van Born Labs remote did not answer within ${Math.round(timeoutMs / 1000)}s`,
        );
      }
      if (signal && signal.aborted) throw new RemoteError(ERR_TRANSPORT, "Request cancelled");
      throw new RemoteError(
        ERR_TRANSPORT,
        "Could not reach the Van Born Labs remote: " + redact(describeError(err), secrets),
      );
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  /**
   * Call one JSON-RPC method on the remote. Resolves to the full JSON-RPC response object
   * ({ result } or { error }). Throws RemoteError when no usable response came back.
   */
  async rpc(method, params, opts = {}) {
    if (method !== "initialize") await this.ensureInitialized();
    return await this.send(method, params, opts);
  }

  async send(method, params, opts = {}) {
    const id = this.nextId++;
    const body = { jsonrpc: "2.0", id, method };
    if (params !== undefined) body.params = params;
    const { status, messages } = await this.post(body, opts);
    // Only a valid JSON-RPC 2.0 response to this request is accepted. Anything else (for
    // example an HTTP 500 JSON body that merely holds the id and a "result") is dropped, so
    // reflected content never reaches the client.
    const match = messages.find((m) => isJsonRpcResponse(m, id));
    if (match) return match;
    if (status < 200 || status >= 300) {
      // Never copy the raw response body into the error: it could reflect credentials.
      throw new RemoteError(ERR_HTTP, `Van Born Labs remote returned HTTP ${status}`, { status });
    }
    throw new RemoteError(ERR_TRANSPORT, "Van Born Labs remote returned no JSON-RPC response");
  }
}

async function readCapped(res, maxBytes) {
  const len = Number(res.headers.get("content-length"));
  if (Number.isFinite(len) && len > maxBytes) {
    throw new RemoteError(ERR_TRANSPORT, "Remote response too large");
  }
  if (!res.body || typeof res.body.getReader !== "function") return await res.text();
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new RemoteError(ERR_TRANSPORT, "Remote response too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)),
  ).toString("utf8");
}

/** Parse a JSON or text/event-stream body into a flat list of JSON-RPC messages. */
export function parseBody(text, contentType = "") {
  const out = [];
  const push = (v) => {
    if (Array.isArray(v)) for (const x of v) out.push(x);
    else if (v && typeof v === "object") out.push(v);
  };
  if (contentType.includes("text/event-stream")) {
    let data = [];
    const flush = () => {
      if (!data.length) return;
      const payload = data.join("\n");
      data = [];
      try {
        push(JSON.parse(payload));
      } catch {
        // ignore non-JSON events such as pings
      }
    };
    for (const line of text.split(/\r?\n/)) {
      if (line === "") flush();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    flush();
    return out;
  }
  const t = text.trim();
  if (!t) return out;
  try {
    push(JSON.parse(t));
  } catch {
    // not JSON; caller reports based on HTTP status
  }
  return out;
}

function describeError(err) {
  const cause = err && err.cause;
  const parts = [err && err.message ? err.message : String(err)];
  if (cause && (cause.code || cause.message)) parts.push(String(cause.code || cause.message));
  return parts.join(" (") + (parts.length > 1 ? ")" : "");
}
