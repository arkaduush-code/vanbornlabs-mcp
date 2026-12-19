#!/usr/bin/env node
import { main } from "../src/lib/cli.mjs";

// The client closed our stdout (for example it exited): nothing left to answer.
process.stdout.on("error", (err) => {
  if (err && err.code === "EPIPE") process.exit(0);
  throw err;
});

main().then(
  (code) => {
    // Flush stdout before exiting so the last JSON-RPC line is never cut off.
    if (process.stdout.writableLength > 0) {
      process.stdout.once("drain", () => process.exit(code));
    } else {
      process.exit(code);
    }
  },
  (err) => {
    process.stderr.write(
      // Message only, never a stack trace (configuration errors must read cleanly).
      "[vanbornlabs-mcp] fatal: " + (err && err.message ? err.message : String(err)) + "\n",
    );
    process.exit(1);
  },
);
