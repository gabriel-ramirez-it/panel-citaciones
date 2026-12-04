// Genera los datos ANÓNIMOS para las pruebas del motor a partir de los datos reales (datos/panel.db).
//   node --disable-warning=ExperimentalWarning herramientas/anonimizar-datos.mjs [salida]
// Se reemplazan nombres, legajos, patentes y toda nota o comentario de texto libre. Se descartan los partes
// (traen nombre y legajo) y las fotos de indicadores (snap). Queda la estructura real: roles, estados, franjas,
// habilitaciones, vacaciones, flota, citaciones, permisos, servicios y sábados, para que el motor se pruebe
// con casos reales sin que se pueda identificar a nadie.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const raiz = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const salida = path.resolve(process.argv[2] || path.join(raiz, "tests", "fixtures", "datos-anonimos.json"));
const db = new DatabaseSync(path.join(raiz, "datos", "panel.db"), { readOnly: true });
const doc = JSON.parse(db.prepare("SELECT contenido FROM documentos WHERE clave = 'citacion-panel:data'").get().contenido);
db.close();

const legajos = new Map(); // real -> ficticio
const legajoFicticio = (l) => {
  const k = String(l ?? "").trim();
  if (!k) return k;
  if (!legajos.has(k)) legajos.set(k, String(9001 + legajos.size));
  return legajos.get(k);
};
const n = doc.personal.length;
const orden = doc.personal.map((p, i) => i).sort((a, b) => (doc.personal[a].codigo || "").localeCompare(doc.personal[b].codigo || "", "es", { numeric: true }));
const alias = new Map(orden.map((i, k) => [doc.personal[i].id, `Apellido${String(k + 1).padStart(3, "0")}, Nombre${String(k + 1).padStart(3, "0")}`]));
// los legajos se asignan en el orden de los códigos (no en el del archivo)
for (const i of orden) legajoFicticio(doc.personal[i].legajo);

const personal = doc.personal.map((p) => ({
  ...p,
  nombre: alias.get(p.id),
  legajo: legajoFicticio(p.legajo),
  nota: p.nota ? "nota" : "",
  hab: p.hab ? { ...p.hab, nota: "" } : p.hab,
}));
const flota = doc.flota.map((u) => ({ ...u, patente: u.patente ? `TST${String(u.numero).padStart(3, "0")}` : "", nota: u.nota ? "nota" : "" }));
// sábados: los legajos aparecen como número o texto en listas y claves
const mapearLegajos = (v) => {
  if (Array.isArray(v)) return v.map(mapearLegajos);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [legajos.has(k) ? legajos.get(k) : k, mapearLegajos(x)]));
  if ((typeof v === "number" || typeof v === "string") && legajos.has(String(v))) return typeof v === "number" ? Number(legajos.get(String(v))) : legajos.get(String(v));
  return v;
};
const claveN = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[\s,]+/g, " ").trim();
const aliasPorNombre = new Map(doc.personal.map((p) => [claveN(p.nombre), alias.get(p.id)]));
const reemplazarNombres = (v) => {
  if (Array.isArray(v)) return v.map(reemplazarNombres);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reemplazarNombres(x)]));
  if (typeof v === "string" && aliasPorNombre.has(claveN(v))) return aliasPorNombre.get(claveN(v));
  return v;
};
const anon = {
  ...doc,
  personal,
  flota,
  citaciones: doc.citaciones.map(({ snap, ...c }) => ({ ...c, filas: c.filas.map((f) => ({ ...f, detalle: /^RETEN$/i.test(f.detalle || "") ? f.detalle : f.detalle ? "detalle" : "" })), retenes: c.retenes.map((f) => ({ ...f, detalle: /^RETEN$/i.test(f.detalle || "") ? f.detalle : f.detalle ? "detalle" : "" })) })),
  permisos: (doc.permisos || []).map((x) => ({ ...x, nota: x.nota ? "nota" : "" })),
  // en lo asignado a un servicio queda el nombre del chofer (texto): se cambia por el alias
  servicios: (doc.servicios || []).map((x) => ({ ...x, comentario: x.comentario ? "comentario" : "", asignado: x.asignado ? reemplazarNombres(x.asignado) : x.asignado })),
  sabados: mapearLegajos(doc.sabados),
  partes: {},
};
// control final: no puede quedar ningún nombre ni legajo real
const texto = JSON.stringify(anon);
const quitar = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const tq = quitar(texto);
const apellidos = new Set(doc.personal.flatMap((p) => quitar(p.nombre).split(/[ ,]+/).filter((w) => w.length >= 4)));
const restos = [...apellidos].filter((w) => new RegExp(`\\b${w}\\b`).test(tq));
const legRestos = [...legajos.keys()].filter((l) => new RegExp(`(^|[^0-9])${l}([^0-9]|$)`).test(texto));
const patRestos = doc.flota.map((u) => u.patente).filter((p) => p && texto.includes(p));
if (restos.length || legRestos.length || patRestos.length) {
  console.error(`Quedaron datos reales: ${restos.length} palabra(s) de nombres, ${legRestos.length} legajo(s), ${patRestos.length} patente(s). No se guardó nada.`);
  process.exit(1);
}
fs.mkdirSync(path.dirname(salida), { recursive: true });
fs.writeFileSync(salida, JSON.stringify(anon) + "\n", "utf8");
console.log(`OK ${path.relative(process.cwd(), salida)}: ${n} personas, ${flota.length} unidades, ${anon.citaciones.length} citaciones, ${anon.permisos.length} permisos.`);
