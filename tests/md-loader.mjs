// Mirrors wrangler.toml's [[rules]] Text loader for plain `node --test` runs:
// drafting.js does `import RULES from "../reply_rules.md"`, which only
// esbuild (via Wrangler's build) understands natively. This makes the same
// import work under plain Node so app/drafting.js doesn't need a test-only
// code path.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export async function load(url, context, nextLoad) {
  if (url.endsWith(".md")) {
    const source = await readFile(fileURLToPath(url), "utf-8");
    return {
      format: "module",
      source: `export default ${JSON.stringify(source)};`,
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
