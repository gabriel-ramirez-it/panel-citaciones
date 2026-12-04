import { compile } from "/opt/npm-tools/node_modules/tailwindcss/dist/lib.mjs";
import fs from "node:fs";
const TW = "/opt/npm-tools/node_modules/tailwindcss/";
const [,, jsPath, outPath] = process.argv;
const input = `@layer theme, base, components, utilities;
@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/preflight.css" layer(base);
@import "tailwindcss/utilities.css" layer(utilities);
@theme { --radius-sm: 0.125rem; --shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05); }
@layer base {
  *, ::after, ::before, ::backdrop, ::file-selector-button { border-color: var(--color-gray-200, currentColor); }
  input::placeholder, textarea::placeholder { color: var(--color-gray-400); }
  button:not(:disabled), [role="button"]:not(:disabled) { cursor: pointer; }
}`;
const files = { "tailwindcss/theme.css": "theme.css", "tailwindcss/preflight.css": "preflight.css", "tailwindcss/utilities.css": "utilities.css" };
const c = await compile(input, { base: TW, loadStylesheet: async (id, base) => ({ path: TW + files[id], base: TW, content: fs.readFileSync(TW + files[id], "utf8") }) });
const src = fs.readFileSync(jsPath, "utf8");
const cand = new Set(src.match(/[A-Za-z0-9_\-:\/\.\[\]\(\)%#,!+*'@&>=~]+/g).flatMap((t) => [t, t.replace(/[,'"]+$/, "")]));
fs.writeFileSync(outPath, c.build([...cand]));
console.log("candidatos", cand.size, "css bytes", fs.statSync(outPath).size);
