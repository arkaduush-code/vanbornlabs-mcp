// Meta tools that are always exposed, whatever toolsets are selected.

export const SEARCH_TOOL = "vbl_search_tools";
export const CALL_TOOL = "vbl_call_tool";
export const RECEIPT_TOOL = "vbl_receipt_verify";

export const LOCAL_META_TOOLS = new Set([SEARCH_TOOL, CALL_TOOL]);

export const META_TOOLS = [
  {
    name: SEARCH_TOOL,
    title: "Search Van Born Labs Tools",
    description:
      "Search the full Van Born Labs catalog by keyword when no listed tool fits. Returns a short ranked list with name, description, price in USD, parameters (* = required) and toolset. Run a result with vbl_call_tool. Free.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "Keywords, for example 'dns history' or 'solana token holders'",
        },
        category: {
          type: "string",
          maxLength: 64,
          description:
            "Optional toolset name (guards, scraping, watch, enrichment, docs, market) or tool name prefix such as crypto or se_web",
        },
        max_price_usd: {
          type: "number",
          minimum: 0,
          description: "Only return tools priced at or below this many USD per call",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 10,
          description: "Maximum results (default 10, max 50)",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: {
      title: "Search Van Born Labs Tools",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: CALL_TOOL,
    title: "Call Any Van Born Labs Tool",
    description:
      "Run any tool from the full Van Born Labs catalog by exact name, usually one found with vbl_search_tools. Returns the tool result unchanged, including x402 payment requirements when payment is needed. Paid tools are charged at their listed price.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          pattern: "^[A-Za-z0-9_.-]+$",
          description: "Exact tool name from vbl_search_tools",
        },
        arguments: {
          type: "object",
          description: "Arguments for that tool, matching its parameters",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
    annotations: {
      title: "Call Any Van Born Labs Tool",
      // It can run any catalog tool, including ones that change state, so it makes no
      // destructive or idempotent promise (MCP defaults: destructive, not idempotent).
      readOnlyHint: false,
      openWorldHint: true,
    },
  },
  {
    name: RECEIPT_TOOL,
    title: "Verify Signed Receipt",
    description:
      "Verify a signed Van Born Labs receipt: confirms what the service issued and when. Free.",
    inputSchema: {
      type: "object",
      properties: {
        receipt: {
          type: "string",
          description: "The signed receipt string returned with a paid call",
        },
      },
      required: ["receipt"],
    },
    annotations: {
      title: "Verify Signed Receipt",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];
