// Busca en archivos de texto apellidos (de 5+ letras, salvo nombres de pila comunes) y legajos del padrón real,
// tomados de la base local (datos/panel.db: documento y semilla). Lo usan git.mjs (antes de cada commit) y
// canal/armar-kit.mjs (antes de entregar el kit de desarrollo). Sin base local no hay contra qué comparar.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// archivos: rutas relativas a `base`. Devuelve las que tienen algún dato personal.
export async function buscarDatosPersonales(archivos, base = raiz) {
  const db = path.join(raiz, "datos", "panel.db");
  if (!fs.existsSync(db)) return [];
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(db, { readOnly: true });
  const leerDoc = (k) => { const r = d.prepare("SELECT contenido FROM documentos WHERE clave = ?").get(k); return r ? JSON.parse(r.contenido) : null; };
  const doc = leerDoc("citacion-panel:data") || {};
  const sem = leerDoc("citacion-panel:semilla") || {};
  d.close();
  const quitar = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const comunes = new Set("carlos oscar javier diego adrian daniel miguel angel walter claudio fernando gonzalo cristian sergio marcelo alberto eduardo antonio gustavo alejandro martin maximiliano sebastian damian victor manuel jorge franco andres fabian hector hernan mario ramon rodrigo nicolas david jesus francisco alfredo horacio ezequiel emiliano lautaro matias enrique ruben dario julio osvaldo alexis ariel rosario gaston fermin eliseo abraham salvador guillermo marino cesar garcia gomez lopez perez fernandez rodriguez gimenez rojas alvarez martinez nombre apellido".split(" "));
  const nombres = [...(doc.personal || []).map((p) => p.nombre), ...(sem.personal || []).map((x) => x[1]), ...Object.values(sem.listadoNombres || {})];
  const apellidos = [...new Set(nombres.flatMap((n) => quitar(n).split(/[ ,]+/)).filter((w) => w.length >= 5 && !comunes.has(w)))];
  const legajos = [...new Set([...(doc.personal || []).map((p) => String(p.legajo || "")), ...Object.values(sem.legajoPorCodigo || {}).map(String)].filter((l) => /^\d{4,}$/.test(l)))];
  if (!apellidos.length && !legajos.length) return [];
  const reAp = new RegExp(`\\b(${apellidos.join("|")})\\b`);
  const reLeg = legajos.length ? new RegExp(`(^|[^0-9])(${legajos.join("|")})([^0-9]|$)`) : null;
  const malos = [];
  for (const f of archivos) {
    if (/\.(png|jpg|ico|pem|zip)$/i.test(f) || f === "package-lock.json" || f.startsWith("public/vendor/")) continue;
    let t;
    try { t = fs.readFileSync(path.join(base, f), "utf8"); } catch (_) { continue; }
    if (reAp.test(quitar(t)) || (reLeg && reLeg.test(t))) malos.push(f);
  }
  return malos;
}
