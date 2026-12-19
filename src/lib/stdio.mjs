// Newline-delimited JSON-RPC over stdio. Requests are handled concurrently; each response is
// written as one line as soon as it is ready. Only JSON-RPC ever goes to the output stream.

const DEFAULT_MAX_LINE = 16 * 1024 * 1024;
const MAX_BATCH = 100;

/**
 * Run a JSON-RPC loop. `handler(msg, { signal, emit })` returns a response object or null.
 * `batchPolicy(batch)` returns null when the batch is accepted, or the reason it is not (MCP
 * 2025-06-18 removed batching). It sees the batch so an initialize inside it counts too. Resolves after input ends and every in-flight request settled.
 */
export function runStdio({
  input,
  output,
  handler,
  log = () => {},
  maxLine = DEFAULT_MAX_LINE,
  batchPolicy = () => null,
}) {
  const pending = new Set();
  const controllers = new Map(); // request id -> AbortController

  const emit = (obj) => {
    output.write(JSON.stringify(obj) + "\n");
  };

  const handleOne = async (msg) => {
    if (msg && typeof msg === "object" && msg.method === "notifications/cancelled") {
      const rid = msg.params && msg.params.requestId;
      const c = controllers.get(rid);
      if (c) c.abort();
    }
    const hasId =
      msg && typeof msg === "object" && !Array.isArray(msg) && "id" in msg && "method" in msg;
    const key = hasId ? msg.id : undefined;
    const controller = new AbortController();
    if (hasId) controllers.set(key, controller);
    try {
      const resp = await handler(msg, { signal: controller.signal, emit });
      // A cancelled request gets no response, per the MCP cancellation rules.
      if (controller.signal.aborted) return null;
      return resp;
    } catch (err) {
      log("handler error: " + (err && err.stack ? err.stack : String(err)));
      if (!hasId) return null;
      return { jsonrpc: "2.0", id: key, error: { code: -32603, message: "Internal error" } };
    } finally {
      if (hasId && controllers.get(key) === controller) controllers.delete(key);
    }
  };

  const handleLine = async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      emit({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (Array.isArray(msg)) {
      const refused = batchPolicy(msg);
      if (refused) {
        emit({ jsonrpc: "2.0", id: null, error: { code: -32600, message: refused } });
        return;
      }
      if (msg.length === 0 || msg.length > MAX_BATCH) {
        emit({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32600,
            message: `Invalid Request: batch must hold 1 to ${MAX_BATCH} messages`,
          },
        });
        return;
      }
      const out = (await Promise.all(msg.map(handleOne))).filter(Boolean);
      if (out.length) emit(out);
      return;
    }
    const resp = await handleOne(msg);
    if (resp) emit(resp);
  };

  const track = (line) => {
    const p = handleLine(line).catch((err) => log("line error: " + String(err)));
    pending.add(p);
    p.finally(() => pending.delete(p));
  };

  return new Promise((resolve) => {
    let buf = "";
    let discarding = false;
    input.setEncoding("utf8");
    input.on("data", (chunk) => {
      let start = 0;
      for (;;) {
        const nl = chunk.indexOf("\n", start);
        if (nl === -1) break;
        const piece = chunk.slice(start, nl);
        start = nl + 1;
        if (discarding) {
          discarding = false;
          buf = "";
          continue;
        }
        const line = buf + piece;
        buf = "";
        track(line);
      }
      if (discarding) return;
      buf += chunk.slice(start);
      if (buf.length > maxLine) {
        buf = "";
        discarding = true;
        emit({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Message too large" } });
      }
    });
    input.on("end", async () => {
      if (buf && !discarding) track(buf);
      buf = "";
      while (pending.size) await Promise.allSettled([...pending]);
      resolve();
    });
  });
}
