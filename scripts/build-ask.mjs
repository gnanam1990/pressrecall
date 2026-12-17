// Bundles the OpenUI Ask island (web-src/ask/main.tsx) into web/ask/ask.js.
// The workspace stays plain JS; only the Ask page loads React and OpenUI.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

await build({
  absWorkingDir: root,
  entryPoints: ["web-src/ask/main.tsx"],
  outfile: "web/ask/ask.js",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  jsx: "automatic",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
});
