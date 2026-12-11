// Build: bundles everything into dist/winamp.js
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
mkdirSync(resolve(here, "dist"), { recursive: true });
const minify = !process.argv.includes("--dev");
await build({
  entryPoints: [resolve(here, "src/index.ts")],
  outfile: resolve(here, "dist/winamp.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120"],
  minify,
  sourcemap: false,
  legalComments: "eof",
  alias: {
    "webamp-lazy": resolve(here, "node_modules/webamp/built/webamp.lazy-bundle.min.js"),
  },
  banner: {
    js: "/* Winamp for Spotify - Spicetify extension. Includes Webamp (MIT, github.com/captbaritone/webamp) and JSZip (MIT). */",
  },
  logLevel: "info",
});
