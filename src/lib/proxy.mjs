// Transparent bridge mode (--proxy or VBL_PROXY=1), compatible with the 1.0.0 behavior:
// every JSON-RPC message is forwarded unchanged to the remote and its reply is returned.
// The remote then lists its full catalog, which many clients handle poorly.
//
// Credentials are attached per message and only to tools/call, with the same precedence as
// curated mode: a payment in params._meta wins over VBL_PAYMENT_SIGNATURE / X_PAYMENT.

import { ERR_HTTP, ERR_TRANSPORT, RemoteError } from "./remote.mjs";
import { isJsonRpcResponse, negotiateVersion } from "./protocol.mjs";
import { redactDeep, secretList } from "./redact.mjs";
import {
  RpcError,
  buildCallHeaders,
  headerSecrets,
  paymentFromMeta,
  safeRpcError,
  toolsCallParamsProblem,
} from "./server.mjs";

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function validId(id) {
  return typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}

/** A JSON-RPC request or notification sent by the remote (it has a string method). */
function isRemoteMessage(m) {
  return isPlainObject(m) && m.jsonrpc === "2.0" && typeof m.method === "string";
}

/**
 * Local checks for tools/call, run before any credential is attached. Returns a JSON-RPC
 * error object, or null when the request may be forwarded.
 */
function checkToolsCall(msg) {
  if (!("id" in msg) || !validId(msg.id)) {
    return { code: -32600, message: "Invalid Request: tools/call needs a string or number id" };
  }
  const p = msg.params;
  if (!isPlainObject(p))
    return { code: -32602, message: "Invalid params: params must be an object" };
  const problem = toolsCallParamsProblem(p);
  if (problem) return { code: -32602, message: problem };
  return null;
}

/**
 * Build the proxy handler. `session.protocolVersion` is set from the remote's initialize
 * reply. `session.requestedVersion` is set as soon as the client's initialize is sent, to the
 * version that request negotiates (an unknown or unsupported one negotiates the latest), so
 * stdio can apply version-dependent rules such as batch rejection.
 */
export function createProxyHandler({ client, payment, log = () => {}, session = {} }) {
  const urlSecrets = (client && client.urlSecrets) || [];
  const envSecrets = secretList(headerSecrets(buildCallHeaders(payment)), urlSecrets);
  return async (msg, { signal, emit }) => {
    const hasId = isPlainObject(msg) && "id" in msg;
    const id = hasId ? msg.id : null;
    let secrets = envSecrets;
    const isMethod = isPlainObject(msg) && typeof msg.method === "string";
    // Only a request (a method and an id) is owed an answer. Notifications and the client's
    // responses to server-initiated requests never get one, whatever the remote says.
    const isRequest = isMethod && hasId;
    const isResponse =
      hasId && !("method" in msg) && "result" in msg !== "error" in msg && validId(id);
    const fail = (error) => (isRequest ? { jsonrpc: "2.0", id, error } : null);
    try {
      if (!isPlainObject(msg) || msg.jsonrpc !== "2.0" || (!isMethod && !isResponse)) {
        return {
          jsonrpc: "2.0",
          id: validId(id) ? id : null,
          error: { code: -32600, message: "Invalid Request" },
        };
      }
      let headers = {};
      if (msg.method === "tools/call") {
        const bad = checkToolsCall(msg);
        if (bad) {
          // A tools/call notification gets no reply and is never forwarded.
          if (!hasId) return null;
          return { jsonrpc: "2.0", id: validId(id) ? id : null, error: bad };
        }
        headers = buildCallHeaders(payment, paymentFromMeta(msg.params._meta));
        secrets = secretList(headerSecrets(headers), urlSecrets);
      }
      if (msg.method === "initialize" && isRequest) {
        const v = isPlainObject(msg.params) ? msg.params.protocolVersion : undefined;
        session.requestedVersion = negotiateVersion(v);
      }
      const { status, messages } = await client.post(msg, { headers, signal });
      let reply = null;
      for (const m of messages) {
        if (isRequest && !reply && isJsonRpcResponse(m, id)) reply = m;
        // Server requests and notifications are forwarded with credentials masked. Anything
        // else (arbitrary JSON bodies, replies to other ids) is dropped: it could reflect
        // credentials.
        else if (isRemoteMessage(m)) emit(redactDeep(m, secrets));
      }
      if (reply) {
        if (msg.method === "initialize" && isPlainObject(reply.result)) {
          const v = reply.result.protocolVersion;
          client.setProtocolVersion(v);
          if (typeof v === "string") session.protocolVersion = v;
        }
        if ("error" in reply) {
          const e = reply.error;
          const message = typeof e.message === "string" ? e.message : "Remote error";
          const code = Number.isInteger(e.code) ? e.code : -32603;
          return { jsonrpc: "2.0", id, error: safeRpcError(code, message, e.data, secrets) };
        }
        return { jsonrpc: "2.0", id, result: reply.result };
      }
      if (!isRequest) return null;
      // Never copy the raw response body into the error: it could reflect credentials.
      if (status < 200 || status >= 300) {
        return fail({
          code: ERR_HTTP,
          message: `Van Born Labs remote returned HTTP ${status}`,
          data: { status },
        });
      }
      // 202/204, an empty body or no valid JSON-RPC reply for a request that needs an answer:
      // do not leave the client waiting forever.
      return fail({
        code: ERR_TRANSPORT,
        message: "Van Born Labs remote returned no JSON-RPC response",
        data: { status },
      });
    } catch (err) {
      if (err instanceof RpcError || err instanceof RemoteError) {
        log("proxy error: " + safeRpcError(err.code, err.message, undefined, secrets).message);
        return fail(safeRpcError(err.code, err.message, err.data, secrets));
      }
      log("proxy error: internal");
      return fail({ code: -32603, message: "Internal error" });
    }
  };
}
