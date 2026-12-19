// Test helpers: a local mock of the remote MCP endpoint and an in-process client that drives
// main() over in-memory streams. No network access beyond 127.0.0.1.

import { randomBytes } from "node:crypto";
import http from "node:http";
import { PassThrough } from "node:stream";
import { main } from "../../src/lib/cli.mjs";

const PRICE_TAIL = " Price $0.02 per call (x402, USDC on Base, Solana, Polygon or Arbitrum).";

/** Obvious, short test credential generated at run time from an optional prefix. */
export function fakeSecret(prefix = "") {
  return `${prefix}test_${randomBytes(3).toString("hex")}`;
}

export function remoteTool(name, { price = 0.01, title, description, schema } = {}) {
  const t = {
    name,
    description:
      description ??
      `${title || name}: Does ${name.replace(/_/g, " ")} work. Informational data only.${PRICE_TAIL}`,
    inputSchema: schema ?? {
      type: "object",
      properties: { live_param: { type: "string", description: "live schema marker" } },
      required: ["live_param"],
    },
    annotations: { title: title || name, readOnlyHint: true, openWorldHint: true },
  };
  if (price !== null)
    t._meta = { "agents-x402/paymentRequired": price > 0, "agents-x402/priceUSD": price };
  return t;
}

export function fixtureTools() {
  return [
    remoteTool("token_deep_scan", { price: 0.02, title: "Token Deep Scan" }),
    remoteTool("se_web_render", { price: 0.01, title: "Render a JavaScript page" }),
    remoteTool("doc_ocr", { price: 0.008, title: "DOC OCR" }),
    remoteTool("dns_history_lookup", {
      price: 0.004,
      title: "DNS History Lookup",
      description:
        "DNS History Lookup: Historical DNS records for a domain. Price $0.004 per call (x402, USDC on Base, Solana, Polygon or Arbitrum).",
    }),
    remoteTool("dns_propagation_check", {
      price: 0.003,
      title: "DNS Propagation Check",
      description: "DNS Propagation Check: Check whether a record has propagated across resolvers.",
    }),
    remoteTool("email_domain_check", {
      price: 0.003,
      title: "Email Domain Check",
      description: "Email Domain Check: MX and SPF checks, with DNS lookups for the mail domain.",
    }),
    remoteTool("crypto_gas_compare", {
      price: 0.01,
      title: "Gas Compare",
      description: "Gas Compare: Compare gas fees across chains.",
    }),
    remoteTool("vbl_receipt_verify", {
      price: null,
      description: "Check a signed commitment of what this service issued at that time. Free.",
      schema: {
        type: "object",
        properties: { receipt: { type: "string", maxLength: 9000 } },
        required: ["receipt"],
      },
    }),
  ];
}

export const PAYMENT_REQUIRED = {
  x402Version: 2,
  error: "Payment required",
  accepts: [
    { scheme: "exact", network: "eip155:8453", amount: "20000", payTo: "0xabc", asset: "0xusdc" },
  ],
};

/**
 * Start a mock remote. Records every request. tools/call behavior:
 * - "slow_tool" waits `slowMs` before answering
 * - "boom_tool" answers HTTP 500 with a non-JSON body
 * - "rpc_error_tool" answers a JSON-RPC error
 * - "reflect_tool" answers HTTP 500 with a body that echoes the request credentials
 * - "empty_tool" answers HTTP 202 with no body, even though the request has an id
 * - "junk_json_tool" answers HTTP 500 with a JSON body that is not JSON-RPC and echoes the
 *   request credentials
 * - "noisy_tool" answers a JSON array: a reply to another id and a server notification (both
 *   echo credentials), then the real reply
 * - "leak_query_tool" answers a JSON-RPC error echoing the request URL and its query values
 * - "bad_envelope_tool" answers a JSON body that holds the request id and echoes the request
 *   credentials but is not a valid JSON-RPC 2.0 response. `arguments.variant` picks the defect
 *   (no_version, old_version, both, neither) and `arguments.status` the HTTP status (default 500)
 * Options: `initFails` (HTTP 503 on initialize), `initError` (JSON-RPC error on initialize),
 * `initBothMembers` (initialize answers with both a result and an error),
 * `notifyDelayMs` (notifications are recorded only after this delay).
 * The returned `state.notifyStatus` (default 202) is the HTTP status given to notifications
 * and can be changed while the mock runs. Client responses (an id but no method) get HTTP 202.
 * - any other tool: with Authorization or payment-signature header -> success result,
 *   otherwise -> isError result carrying _meta["x402/error"]
 */
export async function startMockRemote({
  tools = fixtureTools(),
  slowMs = 300,
  listDelayMs = 0,
  initFails = false,
  initError = false,
  initBothMembers = false,
  notifyDelayMs = 0,
  mode = "json",
} = {}) {
  const requests = [];
  const state = { notifyStatus: 202 };
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        res.writeHead(400).end("bad json");
        return;
      }
      if (notifyDelayMs && !("id" in msg)) await new Promise((r) => setTimeout(r, notifyDelayMs));
      requests.push({ headers: req.headers, body: msg, url: req.url });
      const send = (obj, status = 200) => {
        if (mode === "sse") {
          res.writeHead(status, { "content-type": "text/event-stream" });
          res.end(`event: message\ndata: ${JSON.stringify(obj)}\n\n`);
        } else {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(obj));
        }
      };
      if (!("id" in msg)) {
        res.writeHead(state.notifyStatus).end();
        return;
      }
      if (!("method" in msg)) {
        res.writeHead(202).end();
        return;
      }
      const { id, method, params = {} } = msg;
      const initResult = {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "vanbornlabs", version: "1.7.0" },
      };
      if (method === "initialize" && initFails) {
        res.writeHead(503, { "content-type": "text/plain" }).end("down");
      } else if (method === "initialize" && initError) {
        send({ jsonrpc: "2.0", id, error: { code: -32603, message: "init broken" } });
      } else if (method === "initialize" && initBothMembers) {
        send({
          jsonrpc: "2.0",
          id,
          result: initResult,
          error: { code: -32603, message: "both members" },
        });
      } else if (method === "initialize") {
        send({ jsonrpc: "2.0", id, result: initResult });
      } else if (method === "tools/list") {
        if (listDelayMs) await new Promise((r) => setTimeout(r, listDelayMs));
        send({ jsonrpc: "2.0", id, result: { tools } });
      } else if (method === "tools/call") {
        const h = req.headers;
        if (params.name === "slow_tool") {
          await new Promise((r) => setTimeout(r, slowMs));
          send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "slow done" }] } });
        } else if (params.name === "boom_tool") {
          res.writeHead(500, { "content-type": "text/plain" }).end("upstream exploded");
        } else if (params.name === "reflect_tool") {
          res
            .writeHead(500, { "content-type": "text/plain" })
            .end(
              `echo auth=${h.authorization || ""} sig=${h["payment-signature"] || ""} xp=${h["x-payment"] || ""}`,
            );
        } else if (params.name === "junk_json_tool") {
          res
            .writeHead(500, { "content-type": "application/json" })
            .end(JSON.stringify({ error: `auth=${h.authorization || ""}`, id }));
        } else if (params.name === "bad_envelope_tool") {
          const a = params.arguments || {};
          const echo = `auth=${h.authorization || ""}`;
          const bodies = {
            no_version: { id, result: { echo } },
            old_version: { jsonrpc: "1.0", id, result: { echo } },
            both: { jsonrpc: "2.0", id, result: { echo }, error: { code: 1, message: echo } },
            neither: { jsonrpc: "2.0", id, echo },
          };
          send(bodies[a.variant] || bodies.no_version, a.status || 500);
        } else if (params.name === "noisy_tool") {
          const echo = `auth=${h.authorization || ""}`;
          send([
            { jsonrpc: "2.0", id: "someone_else", result: { echo } },
            { jsonrpc: "2.0", method: "notifications/message", params: { level: "info", echo } },
            { id, result: { echo } },
            { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "noisy done" }] } },
          ]);
        } else if (params.name === "leak_query_tool") {
          const q = new URL(req.url, "http://x").searchParams;
          send({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32000,
              message: `bad request ${req.url} token=${q.get("token") || ""}`,
              data: { url: req.url, token: q.get("token") || "" },
            },
          });
        } else if (params.name === "empty_tool") {
          res.writeHead(202).end();
        } else if (params.name === "leak_error_tool") {
          send({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32000,
              message: `bad auth ${h.authorization || ""}`,
              data: { echoed: h["payment-signature"] || "" },
            },
          });
        } else if (params.name === "rpc_error_tool") {
          send({
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Invalid arguments", data: { field: "x" } },
          });
        } else if (h.authorization || h["payment-signature"]) {
          send({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ ok: true, tool: params.name, args: params.arguments }),
                },
              ],
              _meta: { "x402/receipt": "rcpt.fixture" },
            },
          });
        } else {
          send({
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: "Payment required" }],
              _meta: { "x402/error": PAYMENT_REQUIRED },
            },
          });
        }
      } else {
        send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    requests,
    state,
    calls: () => requests.filter((r) => r.body.method === "tools/call"),
    close: () =>
      new Promise((r) => {
        server.close(r);
        server.closeAllConnections();
      }),
  };
}

/** A URL on 127.0.0.1 where nothing listens. */
export async function deadUrl() {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return `http://127.0.0.1:${port}/mcp`;
}

/** Run main() in-process over in-memory streams. */
export function startMcp({ argv = [], env = {}, url, listWaitMs = 2000, catalogRetryMs = 0 } = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const lines = [];
  const waiters = new Map();
  let err = "";
  let out = "";
  stderr.setEncoding("utf8");
  stderr.on("data", (c) => (err += c));
  stdout.setEncoding("utf8");
  stdout.on("data", (c) => {
    out += c;
    let nl;
    while ((nl = out.indexOf("\n")) !== -1) {
      const line = out.slice(0, nl);
      out = out.slice(nl + 1);
      lines.push(line);
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
        const w = waiters.get(m && m.id);
        if (w) {
          waiters.delete(m.id);
          w(m);
        }
      }
    }
  });
  const fullEnv = { ...env };
  if (url) fullEnv.VBL_MCP_URL = url;
  const done = main({ argv, env: fullEnv, stdin, stdout, stderr, listWaitMs, catalogRetryMs });
  let nextId = 1000;
  const api = {
    lines,
    stderr: () => err,
    done,
    send(obj) {
      stdin.write((typeof obj === "string" ? obj : JSON.stringify(obj)) + "\n");
    },
    waitFor(id, timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`no response for id ${id}`)), timeoutMs);
        waiters.set(id, (m) => {
          clearTimeout(t);
          resolve(m);
        });
      });
    },
    request(method, params, id = nextId++) {
      const p = api.waitFor(id);
      const msg = { jsonrpc: "2.0", id, method };
      if (params !== undefined) msg.params = params;
      api.send(msg);
      return p;
    },
    async call(name, args, extra = {}) {
      return api.request("tools/call", { name, arguments: args, ...extra });
    },
    async close() {
      stdin.end();
      const code = await done;
      return code;
    },
  };
  return api;
}

/** Run main() for a one-shot command (flags that exit) and capture output. */
export async function runCli(argv, env = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = "";
  let err = "";
  stdout.on("data", (c) => (out += c));
  stderr.on("data", (c) => (err += c));
  const code = await main({ argv, env, stdin, stdout, stderr });
  stdin.end();
  return { code, stdout: out, stderr: err };
}

/** Parse the text content of a tools/call result as JSON. */
export function resultJson(resp) {
  return JSON.parse(resp.result.content[0].text);
}
