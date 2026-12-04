// Compila el panel: fuente/app.jsx (y todo lo que importa) -> public/app.js
// Uso: npm run build            (o: node fuente/build.mjs [salida])
//
// Estructura de fuente/:
//   dominio/      lógica pura (sin React ni navegador): motor de citación, calendario, datos, indicadores...
//   exportacion/  Excel y planillas
//   pantallas/    una por solapa del panel (React)
//   marco/        sesión, usuarios, historial, Dev, guardado y API del servidor
//   app.jsx       punto de entrada
// React llega como global (public/vendor/react.min.js); cada módulo toma los hooks con `const { useState } = React`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const salida = path.resolve(process.argv[2] || path.join(aqui, "..", "public", "app.js"));

let r;
try {
  r = await build({
    entryPoints: [path.join(aqui, "app.jsx")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2020",
    charset: "utf8",
    loader: { ".js": "jsx", ".jsx": "jsx", ".ts": "ts", ".tsx": "tsx" },
    jsx: "transform",
    jsxFactory: "React.createElement",
    jsxFragment: "React.Fragment",
    legalComments: "none",
    logLevel: "silent",
  });
} catch (e) {
  const err = (e.errors || []).slice(0, 8).map((x) => `${x.location ? `${x.location.file}:${x.location.line}: ` : ""}${x.text}${x.location ? `\n    ${x.location.lineText}` : ""}`).join("\n");
  console.error("BUILD FALLÓ:\n" + (err || e.message));
  process.exit(1);
}
for (const w of r.warnings) console.warn("aviso: " + w.text + (w.location ? ` (${w.location.file}:${w.location.line})` : ""));
const codigo = r.outputFiles[0].text;
const tmp = salida + ".tmp";
fs.writeFileSync(tmp, codigo, "utf8");
fs.renameSync(tmp, salida);
console.log(`OK ${path.relative(process.cwd(), salida)} (${Math.round(codigo.length / 1024)} KB)`);
