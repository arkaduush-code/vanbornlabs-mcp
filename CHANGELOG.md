# Changelog

## 1.1.0

- New: curated local MCP server. Instead of forwarding the full remote tool list, the server
  presents a small set of hero tools grouped into toolsets: `core` (default), `guards`,
  `scraping`, `watch`, `enrichment`, `docs`, `market` and `all`.
- New: `--toolsets` flag (also `--toolsets=a,b` and repeated flags) and `VBL_TOOLSETS` env var.
  Unknown toolset names exit with code 2.
- New: meta tools `vbl_search_tools` (ranked keyword search over the full Van Born Labs catalog)
  and `vbl_call_tool` (run any catalog tool by name). `vbl_receipt_verify` is always listed too.
- New: payment can be passed per call in `params._meta["x402/payment"]` or
  `params._meta["x402/paymentSignature"]`.
- New: bundled fallback tool definitions, so startup and `tools/list` work while the remote is
  unreachable.
- New: `--list-toolsets`, `VBL_TIMEOUT_MS`, `VBL_DEBUG`.
- Changed: requests are handled concurrently. JSON-RPC batches are supported for protocol
  versions 2024-11-05 and 2025-03-26 and rejected from 2025-06-18 on.
- Security: credentials go only with `tools/call`, in proxy mode too. Remote error bodies are
  never echoed, credential values are redacted from errors and logs, and logs show the endpoint
  without its query string.
- Changed: one lazy MCP initialize with the remote, then `MCP-Protocol-Version` on requests.
  Stricter JSON-RPC request validation.
- Changed: tool descriptions keep safety and advice warnings. `vbl_call_tool` no longer claims
  to be non-destructive.
- Security: `VBL_MCP_URL` must use https; plain http is accepted only for localhost,
  127.0.0.1 and ::1. Endpoint query values are redacted like credentials. Proxy mode forwards
  only valid JSON-RPC from the remote and validates `tools/call` before attaching credentials.
  A batch holding an initialize for 2025-06-18 or later is rejected.
- Security: a reply from the remote is accepted only as a valid JSON-RPC 2.0 response (matching
  id and exactly one of result or error). On `tools/call`, `arguments` and `_meta` must be
  objects when present. Batches are allowed only when the negotiated version is 2024-11-05 or
  2025-03-26; an unsupported requested version negotiates the latest, which has no batches.
- Fixed: proxy mode no longer answers a client response or a notification, and a failed
  `notifications/initialized` to the remote is retried after the usual pause.
- Kept: `--proxy` (or `VBL_PROXY=1`) restores the 1.0.0 transparent bridge.
- Still zero runtime dependencies.

## 1.0.0

- Initial stdio to Streamable HTTP bridge for `https://vanbornlabs.com/mcp`.
