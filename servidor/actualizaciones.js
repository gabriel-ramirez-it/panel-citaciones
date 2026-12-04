// Apartado Dev > Actualizaciones (mismo circuito que TallerPro):
//   1. recibe un paquete de fix (zip con manifest.json + antes/ y despues/ de los archivos de fuente/; ver docs/FORMATO-PAQUETE-FIX.md)
//   2. lo fusiona en tres vías sobre el código de esta copia
//   3. verifica: compila y corre las pruebas en una copia aparte (.verificacion/)
//   4. aplica en esta copia (con respaldo para deshacer)
//   5. publica a producción por el canal firmado (canal/publicar.mjs -> \\servidor\...\inbox; el actualizador
//      del servidor verifica la firma RSA, aplica y vuelve atrás si el panel no responde)
// Solo funciona en la copia de desarrollo (con node_modules/esbuild). En producción queda deshabilitado.
// Nada de lo que trae el zip se ejecuta con permisos completos: esbuild solo lo compila, y las pruebas del motor
// (que sí lo ejecutan) corren con el modelo de permisos de Node, sin poder escribir archivos ni lanzar procesos.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { config, RAIZ } from "./config.js";
import { auditar } from "./db.js";
import { leerZip, fusionar3, lineas, diffUnificado, ErrorPaquete } from "./fusion-texto.js";

export { ErrorPaquete };

const DIR = () => path.join(config.datosDir, "actualizaciones");
const VERIFICACION = path.join(RAIZ, ".verificacion");
// código del panel (navegador) y del motor: fuente/app.jsx y fuente/{dominio,exportacion,pantallas,marco}/*.js(x),
// más la huella del motor (tests/fixtures/motor-esperado.json, solo datos) cuando un cambio del motor es a propósito.
// Nunca fuente/build.mjs (se ejecuta al compilar) ni nada más fuera de fuente/.
const HUELLA = "tests/fixtures/motor-esperado.json";
const RUTA_PERMITIDA = /^(fuente\/(app\.jsx|(dominio|exportacion|pantallas|marco)\/[A-Za-z0-9_-]+\.(js|jsx))|tests\/fixtures\/motor-esperado\.json)$/;
const SHA = /^[0-9a-f]{64}$/;
const ID = /^\d{8}T\d{6}Z-[a-z0-9-]{1,40}$/;
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function disponibilidad() {
  const faltas = [];
  if (config.actualizaciones === "0") faltas.push("deshabilitadas con ACTUALIZACIONES=0");
  else if (config.actualizaciones !== "1" && !fs.existsSync(path.join(RAIZ, "node_modules", "esbuild"))) {
    faltas.push("esta instalación no tiene las herramientas de compilación (node_modules): es la de producción. Los fixes se reciben en la copia de desarrollo y se publican por el canal firmado");
  }
  return {
    habilitado: !faltas.length,
    motivo: faltas.join("; "),
    canal: fs.existsSync(path.join(config.canalDir, "publicar.mjs")) && fs.existsSync(path.join(config.canalDir, "claves", "private-key.pem")),
  };
}

// Último estado informado por el actualizador del servidor (status.json junto al inbox). Asíncrono y con tiempo
// límite: si el servidor no responde (carpeta de red caída) no se traba nada.
export async function estadoCanal() {
  let destino = "";
  try { destino = JSON.parse(fs.readFileSync(path.join(config.canalDir, "canal.json"), "utf8")).inbox || ""; } catch (_) {}
  if (!destino) return { configurado: false };
  const archivo = path.join(path.dirname(destino), "status.json");
  const leerlo = fs.promises.readFile(archivo, "utf8").then((t) => ({ configurado: true, destino, estado: JSON.parse(t) }));
  const tarde = new Promise((r) => setTimeout(() => r({ configurado: true, destino, error: "el servidor no respondió (carpeta de red)" }), 2500).unref());
  try { return await Promise.race([leerlo, tarde]); } catch (e) { return { configurado: true, destino, error: e.code === "ENOENT" ? "todavía no hay estado (¿está instalado el actualizador?)" : e.message }; }
}

// Kits de desarrollo entregados (canal/armar-kit.mjs los anota en canal/kits/registro.json)
export function kitsEmitidos() {
  try { return JSON.parse(fs.readFileSync(path.join(config.canalDir, "kits", "registro.json"), "utf8")).kits || []; } catch (_) { return []; }
}

// ---------- Estado de cada paquete ----------
const dirPaquete = (id) => { if (!ID.test(id)) throw new ErrorPaquete("Paquete inválido."); return path.join(DIR(), id); };
const leerEstado = (id) => { try { return JSON.parse(fs.readFileSync(path.join(dirPaquete(id), "estado.json"), "utf8")); } catch (_) { return null; } };
const guardarEstado = (e) => {
  const tmp = path.join(dirPaquete(e.id), "estado.json.tmp");
  fs.writeFileSync(tmp, JSON.stringify(e, null, 2), "utf8");
  fs.renameSync(tmp, path.join(dirPaquete(e.id), "estado.json"));
};
const evento = (e, quien, accion, detalle = "") => {
  e.historial.push({ ts: Date.now(), usuario: quien.usuario, accion, detalle });
  auditar(quien.usuario, `actualizacion_${accion}`, `${e.id}${detalle ? ": " + detalle : ""}`, quien.ip);
};
const archivoNuestro = (ruta) => path.join(RAIZ, ...ruta.split("/"));
const leerNuestro = (ruta) => { try { return fs.readFileSync(archivoNuestro(ruta)); } catch (_) { return null; } };
const enPaquete = (id, ...partes) => path.join(dirPaquete(id), ...partes.flatMap((p) => p.split("/")));

let enCurso = null; // { id, accion, desde }
let ultimaOperacion = Promise.resolve(); // la última operación en segundo plano (el lote la espera)
let loteActivo = null; // id del lote que se está instalando: mientras tanto no se aceptan acciones sueltas
const libre = (interno) => {
  if (loteActivo && !interno) throw new ErrorPaquete(`Se está instalando un lote de paquetes (${loteActivo}). Esperá a que termine.`);
};

const resumen = (e) => ({
  id: e.id, titulo: e.manifest.titulo, fecha: e.manifest.fecha, tipo: e.manifest.tipo, estado: e.estado, recibido: e.recibido,
  conflictos: e.archivos.reduce((s, a) => s + a.conflictos.length, 0),
  advertencias: e.archivos.reduce((s, a) => s + a.advertencias.length, 0) + e.alertas.length,
});
export function listarPaquetes() {
  if (!fs.existsSync(DIR())) return [];
  return fs.readdirSync(DIR()).filter((n) => ID.test(n)).sort().reverse().map(leerEstado).filter(Boolean).map(resumen);
}

// ---------- Recepción y validación ----------
const textoValido = (buf) => !buf.includes(0) && Buffer.from(buf.toString("utf8"), "utf8").equals(buf);

function validarManifest(m) {
  const err = (t) => { throw new ErrorPaquete(`manifest.json: ${t}`); };
  if (!m || typeof m !== "object" || Array.isArray(m)) err("no es un objeto.");
  if (m.formato !== "citacion-fix/1") err('"formato" tiene que ser "citacion-fix/1".');
  if (typeof m.titulo !== "string" || !m.titulo.trim() || m.titulo.length > 200) err('"titulo" inválido.');
  if (typeof m.fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(m.fecha)) err('"fecha" tiene que ser AAAA-MM-DD.');
  if (!["fix", "mejora"].includes(m.tipo)) err('"tipo" tiene que ser "fix" o "mejora".');
  if (m.descripcion !== undefined && (typeof m.descripcion !== "string" || m.descripcion.length > 5000)) err('"descripcion" inválida.');
  if (m.comoProbar !== undefined && (!Array.isArray(m.comoProbar) || m.comoProbar.length > 30 || m.comoProbar.some((x) => typeof x !== "string" || x.length > 500))) err('"comoProbar" tiene que ser una lista de textos.');
  if (!Array.isArray(m.archivos) || !m.archivos.length || m.archivos.length > 10) err('"archivos" tiene que tener entre 1 y 10 elementos.');
  const vistos = new Set();
  for (const a of m.archivos) {
    if (!a || typeof a.ruta !== "string" || !RUTA_PERMITIDA.test(a.ruta)) err(`ruta no permitida: ${a && a.ruta}. Solo se aceptan fuente/app.jsx, archivos .js/.jsx de fuente/dominio, exportacion, pantallas y marco, y ${HUELLA}.`);
    if (vistos.has(a.ruta)) err(`ruta repetida: ${a.ruta}`);
    vistos.add(a.ruta);
    if (!SHA.test(String(a.despuesSha256 || ""))) err(`despuesSha256 inválido en ${a.ruta}.`);
    if (a.antesSha256 !== null && !SHA.test(String(a.antesSha256 || ""))) err(`antesSha256 inválido en ${a.ruta} (usar null si el archivo es nuevo).`);
  }
  if (m.archivos.every((a) => a.ruta === HUELLA)) err("el paquete solo trae la huella del motor, sin código.");
  // kit de desarrollo del que salió (canal/armar-kit.mjs); opcional
  if (m.base !== undefined && (typeof m.base !== "string" || !/^[A-Za-z0-9._-]{1,60}$/.test(m.base))) err('"base" inválida.');
  return {
    base: m.base || "",
    formato: m.formato, titulo: m.titulo.trim(), fecha: m.fecha, tipo: m.tipo, descripcion: m.descripcion || "",
    comoProbar: m.comoProbar || [], archivos: m.archivos.map((a) => ({ ruta: a.ruta, antesSha256: a.antesSha256, despuesSha256: a.despuesSha256 })),
  };
}

// Un zip que agrupa varios paquetes (zips adentro, más un LEEME opcional) se instala como lote; uno suelto, como paquete.
export function recibir(zip, nombreZip, quien) {
  const entradas = leerZip(zip);
  const internos = entradas.filter((e) => /\.zip$/i.test(e.nombre));
  if (internos.length && !entradas.some((e) => e.nombre === "manifest.json")) return { lote: recibirLote(entradas, nombreZip, quien) };
  return recibirPaquete(zip, nombreZip, quien);
}

export function recibirPaquete(zip, nombreZip, quien, { interno = false } = {}) {
  libre(interno);
  if (enCurso) throw new ErrorPaquete(`Hay una operación en curso (${enCurso.accion} de ${enCurso.id}). Esperá a que termine.`);
  const entradas = leerZip(zip);
  const porNombre = new Map(entradas.map((e) => [e.nombre, e.datos]));
  if (porNombre.size !== entradas.length) throw new ErrorPaquete("El zip tiene archivos repetidos.");
  const mBuf = porNombre.get("manifest.json");
  if (!mBuf) {
    // un zip que agrupa varios paquetes (como los manda el desarrollador): se cargan de a uno, en orden
    const internos = entradas.map((e) => e.nombre.split("/").pop()).filter((n) => /\.zip$/i.test(n)).sort();
    if (internos.length) throw new ErrorPaquete(`Este zip agrupa ${internos.length} paquete${internos.length > 1 ? "s" : ""} (${internos.join(", ")}). Descomprimilo y subí cada uno por separado, en orden: cada paquete parte del anterior, así que verificá y aplicá uno antes de subir el siguiente.`);
    throw new ErrorPaquete("Falta manifest.json. El paquete tiene que seguir docs/FORMATO-PAQUETE-FIX.md.");
  }
  let manifest;
  try { manifest = validarManifest(JSON.parse(mBuf.toString("utf8").replace(/^\uFEFF/, ""))); } catch (e) {
    throw e instanceof ErrorPaquete ? e : new ErrorPaquete("manifest.json no es JSON válido.");
  }
  const permitidos = new Set(["manifest.json", "CAMBIOS.txt"]);
  for (const a of manifest.archivos) { permitidos.add(`despues/${a.ruta}`); if (a.antesSha256) permitidos.add(`antes/${a.ruta}`); }
  const sobrantes = entradas.map((e) => e.nombre).filter((n) => !permitidos.has(n));
  if (sobrantes.length) throw new ErrorPaquete(`El paquete trae archivos no permitidos: ${sobrantes.slice(0, 8).join(", ")}${sobrantes.length > 8 ? "…" : ""}. Solo manifest.json, CAMBIOS.txt, antes/ y despues/ de los archivos declarados.`);
  for (const a of manifest.archivos) {
    const despues = porNombre.get(`despues/${a.ruta}`);
    if (!despues) throw new ErrorPaquete(`Falta despues/${a.ruta}.`);
    if (sha256(despues) !== a.despuesSha256) throw new ErrorPaquete(`El SHA-256 de despues/${a.ruta} no coincide con el manifiesto (archivo alterado o incompleto).`);
    if (!textoValido(despues)) throw new ErrorPaquete(`despues/${a.ruta} no es texto UTF-8.`);
    if (a.antesSha256) {
      const antes = porNombre.get(`antes/${a.ruta}`);
      if (!antes) throw new ErrorPaquete(`Falta antes/${a.ruta}.`);
      if (sha256(antes) !== a.antesSha256) throw new ErrorPaquete(`El SHA-256 de antes/${a.ruta} no coincide con el manifiesto.`);
      if (!textoValido(antes)) throw new ErrorPaquete(`antes/${a.ruta} no es texto UTF-8.`);
    } else if (leerNuestro(a.ruta)) {
      throw new ErrorPaquete(`${a.ruta} figura como archivo nuevo pero ya existe.`);
    }
  }
  const cambios = porNombre.get("CAMBIOS.txt");
  if (cambios && !textoValido(cambios)) throw new ErrorPaquete("CAMBIOS.txt no es texto UTF-8.");

  const ts = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const slug = manifest.titulo.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36) || "paquete";
  let id = `${ts}-${slug}`;
  for (let n = 2; fs.existsSync(path.join(DIR(), id)); n += 1) id = `${ts}-${slug}-${n}`;
  fs.mkdirSync(dirPaquete(id), { recursive: true });
  fs.writeFileSync(enPaquete(id, "paquete.zip"), zip);
  for (const e of entradas) {
    if (e.nombre === "manifest.json") continue;
    const destino = enPaquete(id, "contenido", e.nombre);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, e.datos);
  }
  const alertas = [];
  if (/\bDATOS\b/.test(manifest.descripcion)) alertas.push("El paquete avisa que toca el formato de los DATOS guardados: revisalo a mano antes de aplicarlo.");
  // avisos: no bloquean, pero se muestran arriba del paquete
  const avisos = [];
  if (manifest.archivos.some((a) => a.ruta === HUELLA)) avisos.push("El paquete cambia a propósito el resultado del motor (trae una huella nueva): mirá en el diff de motor-esperado.json qué días cambian y confirmá que es lo esperado.");
  const kit = manifest.base ? kitsEmitidos().find((k) => k.id === manifest.base) : null;
  if (!manifest.base) avisos.push("El paquete no dice de qué kit de desarrollo salió: se armó a mano. La fusión de tres vías lo aplica igual si el \"antes\" es correcto.");
  else if (!kit) avisos.push(`El paquete dice venir del kit "${manifest.base}", que no figura entre los kits armados en esta PC (canal/kits/).`);
  else avisos.push(`Armado sobre el kit ${kit.id} (versión de producción ${kit.produccion || "?"}, entregado el ${new Date(kit.creado).toLocaleDateString("es-AR")}).`);
  const est = {
    id, recibido: Date.now(), nombreZip: String(nombreZip || "").slice(0, 200), manifest,
    cambiosTxt: cambios ? cambios.toString("utf8").slice(0, 20000) : "",
    estado: "recibido", alertas, avisos, archivos: [], historial: [], verificacion: null, aplicado: null, publicado: null,
  };
  evento(est, quien, "recibida", manifest.titulo);
  fusionarPaquete(est);
  guardarEstado(est);
  return est;
}

function fusionarPaquete(est) {
  est.archivos = est.manifest.archivos.map((a) => {
    const despues = fs.readFileSync(enPaquete(est.id, "contenido", "despues", a.ruta), "utf8");
    const nuestroBuf = leerNuestro(a.ruta);
    let r;
    if (!a.antesSha256) r = { texto: despues.replace(/\r\n?/g, "\n"), conflictos: [], advertencias: [], aplicados: 1, yaPresentes: 0, cambiosAdmin: 1 };
    else r = fusionar3(fs.readFileSync(enPaquete(est.id, "contenido", "antes", a.ruta), "utf8"), nuestroBuf ? nuestroBuf.toString("utf8") : "", despues);
    const destino = enPaquete(est.id, "resultado", a.ruta);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, r.texto, "utf8");
    return {
      ruta: a.ruta, nuevo: !a.antesSha256, nuestroSha: nuestroBuf ? sha256(nuestroBuf) : null, resultadoSha: sha256(Buffer.from(r.texto, "utf8")),
      conflictos: r.conflictos, advertencias: r.advertencias, aplicados: r.aplicados, yaPresentes: r.yaPresentes, cambiosAdmin: r.cambiosAdmin,
      sinCambios: nuestroBuf ? nuestroBuf.toString("utf8").replace(/\r\n?/g, "\n") === r.texto : false,
    };
  });
  const conflictos = est.archivos.some((a) => a.conflictos.length);
  est.estado = conflictos || est.alertas.length ? "requiere_revision" : est.archivos.every((a) => a.sinCambios) ? "ya_integrado" : "fusionado";
  est.verificacion = null;
}

// Si el código local cambió desde la última fusión, se vuelve a fusionar (y hay que verificar de nuevo).
function refrescar(est) {
  if (!["recibido", "fusionado", "verificado", "fallo_verificacion", "requiere_revision", "ya_integrado"].includes(est.estado)) return false;
  const cambio = est.archivos.some((a) => { const b = leerNuestro(a.ruta); return (b ? sha256(b) : null) !== a.nuestroSha; });
  if (!cambio) return false;
  fusionarPaquete(est);
  est.historial.push({ ts: Date.now(), usuario: "(sistema)", accion: "refusionado", detalle: "el código local cambió desde la fusión anterior" });
  guardarEstado(est);
  return true;
}

const cola = (archivo, max = 40000) => { try { const b = fs.readFileSync(archivo, "utf8"); return b.length > max ? "…\n" + b.slice(-max) : b; } catch (_) { return ""; } };
const recortar = (t, max = 300000) => (t.length > max ? t.slice(0, max) + "\n… (recortado)" : t);

export function detallePaquete(id) {
  const est = leerEstado(id);
  if (!est) return null;
  refrescar(est);
  const archivos = est.archivos.map((a) => {
    const despues = lineas(fs.readFileSync(enPaquete(id, "contenido", "despues", a.ruta), "utf8"));
    const antes = a.nuevo ? [] : lineas(fs.readFileSync(enPaquete(id, "contenido", "antes", a.ruta), "utf8"));
    const nuestro = lineas((leerNuestro(a.ruta) || Buffer.alloc(0)).toString("utf8"));
    const resultado = lineas(fs.readFileSync(enPaquete(id, "resultado", a.ruta), "utf8"));
    return { ...a, diffPaquete: recortar(diffUnificado(antes, despues)), diffResultado: recortar(diffUnificado(nuestro, resultado)) };
  });
  return { ...est, archivos, log: cola(enPaquete(id, "operacion.log")), enCurso: enCurso && enCurso.id === id ? enCurso : null };
}

// ---------- Ejecución de comandos ----------
// El entorno de los procesos hijos no lleva la configuración del servidor (puertos, carpeta de datos, claves).
const ENTORNO_EXCLUIDO = /^(PORT|HOST|PANEL_|DATOS_DIR|RESPALDOS_|HTTPS_|COOKIE_|ADMIN_|SESION_|MIN_CLAVE|MAX_|BLOQUEO_|VERSIONES_|ACTUALIZACIONES|CANAL_|NODE_OPTIONS)/i;
function entornoLimpio(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!ENTORNO_EXCLUIDO.test(k)) env[k] = v;
  const clavePath = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  env[clavePath] = [path.dirname(process.execPath), env[clavePath] || ""].join(path.delimiter);
  return { ...env, ...extra };
}

function correr(log, args, { cwd = RAIZ, timeoutMs = 15 * 60 * 1000, env = {} } = {}) {
  return new Promise((resolve) => {
    fs.appendFileSync(log, `\n$ node ${args.join(" ")}\n`);
    let hijo;
    try { hijo = spawn(process.execPath, args, { cwd, env: entornoLimpio(env), windowsHide: true }); } catch (e) {
      fs.appendFileSync(log, `No se pudo iniciar: ${e.message}\n`); resolve(1); return;
    }
    const escribir = (c) => { try { fs.appendFileSync(log, c); } catch (_) {} };
    hijo.stdout.on("data", escribir);
    hijo.stderr.on("data", escribir);
    const t = setTimeout(() => { escribir(`\n[tiempo agotado: ${Math.round(timeoutMs / 60000)} min]\n`); hijo.kill(); }, timeoutMs);
    hijo.on("error", (e) => escribir(`\n[error: ${e.message}]\n`));
    hijo.on("close", (codigo) => { clearTimeout(t); escribir(`[código de salida ${codigo}]\n`); resolve(codigo ?? 1); });
  });
}

function enSegundoPlano(est, accion, quien, trabajo) {
  if (enCurso) throw new ErrorPaquete(`Hay una operación en curso (${enCurso.accion} de ${enCurso.id}). Esperá a que termine.`);
  enCurso = { id: est.id, accion, desde: Date.now() };
  const log = enPaquete(est.id, "operacion.log");
  fs.appendFileSync(log, `\n===== ${accion} — ${new Date().toLocaleString("es-AR")} — ${quien.usuario} =====\n`);
  ultimaOperacion = Promise.resolve()
    .then(() => trabajo(log))
    .catch((e) => {
      fs.appendFileSync(log, `\nERROR: ${e && e.message ? e.message : e}\n`);
      const actual = leerEstado(est.id);
      if (actual) { evento(actual, quien, `${accion}_error`, String(e && e.message ? e.message : e).slice(0, 300)); guardarEstado(actual); }
    })
    .finally(() => { enCurso = null; });
}

// ---------- Verificar: compilar y correr las pruebas en una copia aparte ----------
const EXCLUIR_COPIA = new Set(["datos", "logs", "node_modules", ".verificacion", "original", "canal", ".git", ".claude"]);

export function verificar(id, quien, { interno = false } = {}) {
  libre(interno);
  const est = leerEstado(id);
  if (!est) throw new ErrorPaquete("No existe ese paquete.");
  refrescar(est);
  if (!["fusionado", "fallo_verificacion", "verificado"].includes(est.estado)) throw new ErrorPaquete(`No se puede verificar un paquete en estado "${est.estado}".`);
  const shas = est.archivos.map((a) => a.resultadoSha);
  evento(est, quien, "verificacion_iniciada");
  est.estado = "verificando";
  guardarEstado(est);
  enSegundoPlano(est, "verificar", quien, async (log) => {
    const copia = path.join(VERIFICACION, id);
    fs.rmSync(copia, { recursive: true, force: true });
    fs.mkdirSync(copia, { recursive: true });
    // la copia vive dentro del proyecto para que Node encuentre node_modules subiendo de carpeta
    for (const n of fs.readdirSync(RAIZ)) {
      if (EXCLUIR_COPIA.has(n) || n.endsWith(".env")) continue;
      fs.cpSync(path.join(RAIZ, n), path.join(copia, n), { recursive: true });
    }
    // canal/: los scripts sí (las pruebas de pedidos firmados los usan), nunca las claves, versiones ni kits
    const canalRaiz = path.join(RAIZ, "canal");
    if (fs.existsSync(canalRaiz)) {
      fs.cpSync(canalRaiz, path.join(copia, "canal"), {
        recursive: true,
        filter: (o) => !/[\\/]canal[\\/](claves|versiones|kits)([\\/]|$)/.test(o) && !/\.pem$/i.test(o) || /[\\/]canal[\\/]servidor[\\/]public-key\.pem$/.test(o),
      });
    }
    for (const a of est.archivos) {
      const destino = path.join(copia, ...a.ruta.split("/"));
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.copyFileSync(enPaquete(id, "resultado", a.ruta), destino);
    }
    fs.appendFileSync(log, `Copia de verificación: ${copia}\n`);
    let ok = (await correr(log, ["fuente/build.mjs"], { cwd: copia })) === 0;
    // revisión de estilo (eslint): los errores frenan, los avisos no. Solo lee el código, no lo ejecuta.
    const eslint = path.join(RAIZ, "node_modules", "eslint", "bin", "eslint.js");
    if (ok && fs.existsSync(eslint)) ok = (await correr(log, [eslint, "fuente"], { cwd: copia })) === 0;
    else if (ok) fs.appendFileSync(log, "\n(eslint no está instalado en esta copia: se saltea la revisión de estilo)\n");
    if (ok && fs.existsSync(path.join(copia, "tests"))) {
      const todas = fs.readdirSync(path.join(copia, "tests")).filter((n) => n.endsWith(".test.js")).map((n) => `tests/${n}`);
      // Las pruebas que importan código de fuente/ EJECUTAN lo que trajo el fix: corren con el modelo de permisos
      // de Node (solo leer la copia; sin escribir archivos ni lanzar procesos). Las demás (servidor) no lo importan.
      const usaFuente = (f) => /from\s+["']\.\.\/fuente\//.test(fs.readFileSync(path.join(copia, f), "utf8"));
      const aisladas = todas.filter(usaFuente);
      const normales = todas.filter((f) => !usaFuente(f));
      for (const f of aisladas) {
        if (!ok) break;
        ok = (await correr(log, ["--experimental-permission", `--allow-fs-read=${copia}`, "--disable-warning=ExperimentalWarning", f], { cwd: copia })) === 0;
      }
      if (ok && normales.length) ok = (await correr(log, ["--disable-warning=ExperimentalWarning", "--test", "--test-concurrency=1", ...normales], { cwd: copia })) === 0;
    }
    try { fs.rmSync(copia, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (_) {}
    const actual = leerEstado(id);
    actual.estado = ok ? "verificado" : "fallo_verificacion";
    actual.verificacion = { ok, ts: Date.now(), shas };
    evento(actual, quien, ok ? "verificada" : "verificacion_fallida");
    guardarEstado(actual);
  });
  return leerEstado(id);
}

// ---------- Aplicar en esta copia ----------
const compilar = (log) => correr(log, ["fuente/build.mjs"]);

function restaurarRespaldo(est) {
  for (const a of est.archivos) {
    const respaldo = enPaquete(est.id, "respaldo", a.ruta);
    if (fs.existsSync(respaldo)) fs.copyFileSync(respaldo, archivoNuestro(a.ruta));
    else fs.rmSync(archivoNuestro(a.ruta), { force: true });
  }
}

export function aplicar(id, quien, { interno = false } = {}) {
  libre(interno);
  const est = leerEstado(id);
  if (!est) throw new ErrorPaquete("No existe ese paquete.");
  refrescar(est);
  if (est.estado !== "verificado" || !est.verificacion?.ok || est.verificacion.shas.join() !== est.archivos.map((a) => a.resultadoSha).join()) {
    throw new ErrorPaquete("Primero hay que verificarlo (compilar y probar) sobre el código actual.");
  }
  est.estado = "aplicando";
  guardarEstado(est);
  enSegundoPlano(est, "aplicar", quien, async (log) => {
    for (const a of est.archivos) {
      const original = leerNuestro(a.ruta);
      if (original) {
        const respaldo = enPaquete(id, "respaldo", a.ruta);
        fs.mkdirSync(path.dirname(respaldo), { recursive: true });
        fs.writeFileSync(respaldo, original);
      }
      fs.mkdirSync(path.dirname(archivoNuestro(a.ruta)), { recursive: true });
      fs.copyFileSync(enPaquete(id, "resultado", a.ruta), archivoNuestro(a.ruta));
    }
    const actual = leerEstado(id);
    if ((await compilar(log)) !== 0) {
      restaurarRespaldo(actual);
      await compilar(log);
      actual.estado = "fallo_verificacion";
      evento(actual, quien, "aplicacion_fallida", "falló la compilación; se restauró la versión anterior");
      guardarEstado(actual);
      return;
    }
    actual.estado = "aplicado";
    actual.aplicado = { ts: Date.now(), usuario: quien.usuario };
    evento(actual, quien, "aplicada", "compilado en public/app.js (recargá el panel para verlo)");
    guardarEstado(actual);
  });
  return leerEstado(id);
}

export function deshacer(id, quien, { interno = false } = {}) {
  libre(interno);
  const est = leerEstado(id);
  if (!est) throw new ErrorPaquete("No existe ese paquete.");
  if (!["aplicado", "publicado", "fallo_publicacion"].includes(est.estado)) throw new ErrorPaquete("Solo se puede deshacer un paquete aplicado.");
  for (const a of est.archivos) {
    const b = leerNuestro(a.ruta);
    if (!b || sha256(Buffer.from(b.toString("utf8").replace(/\r\n?/g, "\n"), "utf8")) !== a.resultadoSha) {
      throw new ErrorPaquete(`${a.ruta} cambió después de aplicar este paquete: no se puede deshacer automáticamente.`);
    }
  }
  est.estado = "deshaciendo";
  guardarEstado(est);
  enSegundoPlano(est, "deshacer", quien, async (log) => {
    restaurarRespaldo(est);
    const ok = (await compilar(log)) === 0;
    const actual = leerEstado(id);
    actual.estado = ok ? "deshecho" : "aplicado";
    evento(actual, quien, ok ? "deshecha" : "deshacer_fallido", ok && est.publicado?.ok ? "ojo: en producción sigue publicado; publicá de nuevo para revertirlo allá" : "");
    guardarEstado(actual);
  });
  return leerEstado(id);
}

// ---------- Publicar a producción por el canal firmado ----------
export function publicar(id, quien, { interno = false } = {}) {
  libre(interno);
  const est = leerEstado(id);
  if (!est) throw new ErrorPaquete("No existe ese paquete.");
  if (!["aplicado", "fallo_publicacion"].includes(est.estado)) throw new ErrorPaquete("Primero hay que aplicarlo y probarlo en esta copia.");
  if (!disponibilidad().canal) throw new ErrorPaquete(`El canal de publicación no está configurado (falta ${path.join(config.canalDir, "publicar.mjs")} o la clave privada). Ver canal/LEEME.md.`);
  est.estado = "publicando";
  guardarEstado(est);
  enSegundoPlano(est, "publicar", quien, async (log) => {
    const mensaje = `${est.manifest.tipo === "fix" ? "Fix" : "Mejora"}: ${est.manifest.titulo} (${id}, por ${quien.usuario})`.slice(0, 480);
    const codigo = await correr(log, [path.join(config.canalDir, "publicar.mjs"), mensaje], { cwd: config.canalDir, timeoutMs: 10 * 60 * 1000, env: { PANEL_CONFIRMAR_PRODUCCION: "1" } });
    const actual = leerEstado(id);
    actual.estado = codigo === 0 ? "publicado" : "fallo_publicacion";
    actual.publicado = { ts: Date.now(), ok: codigo === 0, usuario: quien.usuario };
    evento(actual, quien, codigo === 0 ? "publicada" : "publicacion_fallida");
    guardarEstado(actual);
  });
  return leerEstado(id);
}

export function descartar(id, quien) {
  libre(false);
  const est = leerEstado(id);
  if (!est) throw new ErrorPaquete("No existe ese paquete.");
  if (["aplicado", "aplicando", "publicando", "deshaciendo", "verificando", "publicado"].includes(est.estado)) {
    throw new ErrorPaquete("No se puede descartar un paquete aplicado o en curso (si está aplicado, primero deshacelo).");
  }
  auditar(quien.usuario, "actualizacion_descartada", `${id}: ${est.manifest.titulo}`, quien.ip);
  fs.rmSync(dirPaquete(id), { recursive: true, force: true });
}

// ---------- Lotes: varios paquetes que se instalan en orden, sin intervención ----------
// El desarrollador manda un zip con varios paquetes numerados (1-…zip, 2-…zip) que parten uno del otro. El lote los
// instala en ese orden: recibe (fusiona), verifica y aplica cada uno antes de pasar al siguiente, y se frena en el
// primero que falla. Al final se publica todo junto (una sola publicación) o se deshace todo (en orden inverso).
const DIR_LOTES = () => path.join(DIR(), "lotes");
const ID_LOTE = /^lote-\d{8}T\d{6}Z(-\d+)?$/;
const dirLote = (id) => { if (!ID_LOTE.test(id)) throw new ErrorPaquete("Lote inválido."); return path.join(DIR_LOTES(), id); };
const leerLote = (id) => { try { return JSON.parse(fs.readFileSync(path.join(dirLote(id), "lote.json"), "utf8")); } catch (_) { return null; } };
const guardarLote = (l) => {
  const tmp = path.join(dirLote(l.id), "lote.json.tmp");
  fs.writeFileSync(tmp, JSON.stringify(l, null, 2), "utf8");
  fs.renameSync(tmp, path.join(dirLote(l.id), "lote.json"));
};
const logLote = (l, texto) => { try { fs.appendFileSync(path.join(dirLote(l.id), "lote.log"), `${new Date().toLocaleString("es-AR")}  ${texto}\n`); } catch (_) {} };

function recibirLote(entradas, nombreZip, quien) {
  libre(false);
  if (enCurso) throw new ErrorPaquete(`Hay una operación en curso (${enCurso.accion} de ${enCurso.id}). Esperá a que termine.`);
  const base = (n) => n.split("/").pop();
  const zips = entradas.filter((e) => /\.zip$/i.test(e.nombre)).sort((a, b) => base(a.nombre).localeCompare(base(b.nombre), "es", { numeric: true }));
  const otros = entradas.filter((e) => !/\.zip$/i.test(e.nombre));
  const raros = otros.filter((e) => !/\.(txt|md)$/i.test(e.nombre));
  if (raros.length) throw new ErrorPaquete(`El lote trae archivos que no son paquetes: ${raros.map((e) => e.nombre).slice(0, 5).join(", ")}. Solo zips de paquetes y un LEEME.`);
  if (zips.length > 20) throw new ErrorPaquete("El lote tiene más de 20 paquetes.");
  if (new Set(zips.map((z) => base(z.nombre))).size !== zips.length) throw new ErrorPaquete("El lote tiene dos paquetes con el mismo nombre.");
  // se valida todo antes de instalar nada: un lote con un paquete roto no arranca
  const pasos = zips.map((z, i) => {
    let m;
    try {
      const ents = leerZip(z.datos);
      const mb = ents.find((e) => e.nombre === "manifest.json");
      if (!mb) throw new ErrorPaquete("falta manifest.json");
      m = validarManifest(JSON.parse(mb.datos.toString("utf8").replace(/^\\uFEFF/, "")));
    } catch (e) { throw new ErrorPaquete(`${base(z.nombre)}: ${e instanceof ErrorPaquete ? e.message : "no es un paquete válido"}`); }
    return { orden: i + 1, archivo: base(z.nombre), titulo: m.titulo, tipo: m.tipo, paquete: null, estado: "pendiente", detalle: "" };
  });
  const ts = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  let id = `lote-${ts}`;
  for (let n = 2; fs.existsSync(path.join(DIR_LOTES(), id)); n += 1) id = `lote-${ts}-${n}`;
  fs.mkdirSync(path.join(dirLote(id), "paquetes"), { recursive: true });
  zips.forEach((z, i) => fs.writeFileSync(path.join(dirLote(id), "paquetes", pasos[i].archivo), z.datos));
  const leeme = otros.find((e) => /leeme|readme/i.test(e.nombre));
  const lote = {
    id, recibido: Date.now(), nombreZip: String(nombreZip || "").slice(0, 200), usuario: quien.usuario,
    leeme: leeme ? leeme.datos.toString("utf8").slice(0, 20000) : "", estado: "instalando", detalle: "", pasos, fin: null, publicado: null,
  };
  guardarLote(lote);
  auditar(quien.usuario, "actualizacion_lote_recibido", `${id}: ${pasos.length} paquetes`, quien.ip);
  trabajarLote(lote, "instalar", quien, () => instalarLote(id, quien));
  return lote;
}

function trabajarLote(lote, accion, quien, fn) {
  loteActivo = lote.id;
  logLote(lote, `----- ${accion} (${quien.usuario}) -----`);
  Promise.resolve().then(fn).catch((e) => {
    const l = leerLote(lote.id);
    if (l) { l.estado = "fallo"; l.detalle = `Error inesperado: ${e && e.message ? e.message : e}`; guardarLote(l); logLote(l, l.detalle); }
  }).finally(() => { loteActivo = null; });
}

async function instalarLote(id, quien) {
  const l = leerLote(id);
  const paso = (p, estado, detalle = "") => { p.estado = estado; p.detalle = detalle; guardarLote(l); logLote(l, `${p.orden}. ${p.archivo}: ${estado}${detalle ? " — " + detalle : ""}`); };
  const fallo = (p, detalle) => { paso(p, "fallo", detalle); l.estado = "fallo"; l.detalle = `Se frenó en el paquete ${p.orden} (${p.archivo}). Los anteriores quedaron aplicados.`; l.fin = Date.now(); guardarLote(l); };
  for (const p of l.pasos) {
    if (["aplicado", "ya_integrado"].includes(p.estado)) continue;
    paso(p, "recibiendo");
    let est;
    try { est = recibirPaquete(fs.readFileSync(path.join(dirLote(id), "paquetes", p.archivo)), p.archivo, quien, { interno: true }); }
    catch (e) { return fallo(p, e.message); }
    p.paquete = est.id;
    if (est.estado === "ya_integrado") { paso(p, "ya_integrado", "estos cambios ya estaban en el código"); continue; }
    if (est.estado !== "fusionado") {
      const conf = est.archivos.filter((a) => a.conflictos.length).map((a) => a.ruta);
      return fallo(p, conf.length ? `conflictos al fusionar en ${conf.join(", ")}` : est.alertas.join(" ") || `quedó en "${est.estado}"`);
    }
    paso(p, "verificando", "compila, eslint y pruebas");
    verificar(est.id, quien, { interno: true });
    await ultimaOperacion;
    if (leerEstado(est.id).estado !== "verificado") return fallo(p, "falló la verificación (compilación, eslint o pruebas): abrí el paquete para ver el registro");
    paso(p, "aplicando");
    aplicar(est.id, quien, { interno: true });
    await ultimaOperacion;
    if (leerEstado(est.id).estado !== "aplicado") return fallo(p, "falló al aplicar; se restauró la versión anterior de ese paquete");
    paso(p, "aplicado");
  }
  l.estado = "instalado";
  l.detalle = "Todos los paquetes quedaron aplicados en esta copia. Recargá la página una vez y probalos.";
  l.fin = Date.now();
  guardarLote(l);
  auditar(quien.usuario, "actualizacion_lote_instalado", id, quien.ip);
}

export function listarLotes() {
  if (!fs.existsSync(DIR_LOTES())) return [];
  return fs.readdirSync(DIR_LOTES()).filter((n) => ID_LOTE.test(n)).sort().reverse().slice(0, 20).map(leerLote).filter(Boolean)
    .map((l) => ({ ...l, enCurso: loteActivo === l.id, log: undefined }));
}
export function detalleLote(id) {
  const l = leerLote(id);
  if (!l) return null;
  return { ...l, enCurso: loteActivo === id, log: cola(path.join(dirLote(id), "lote.log"), 20000) };
}

// Reintentar: sigue desde el paquete que falló (por ejemplo, después de corregir el código local)
export function reintentarLote(id, quien) {
  libre(false);
  if (enCurso) throw new ErrorPaquete("Hay una operación en curso. Esperá a que termine.");
  const l = leerLote(id);
  if (!l) throw new ErrorPaquete("No existe ese lote.");
  if (l.estado !== "fallo") throw new ErrorPaquete("Solo se puede reintentar un lote que falló.");
  for (const p of l.pasos) {
    if (["aplicado", "ya_integrado"].includes(p.estado)) continue;
    if (p.paquete && leerEstado(p.paquete) && !["aplicado"].includes(leerEstado(p.paquete).estado)) {
      try { fs.rmSync(dirPaquete(p.paquete), { recursive: true, force: true }); } catch (_) {}
    }
    p.paquete = null; p.estado = "pendiente"; p.detalle = "";
  }
  l.estado = "instalando"; l.detalle = ""; l.fin = null;
  guardarLote(l);
  trabajarLote(l, "reintentar", quien, () => instalarLote(id, quien));
  return detalleLote(id);
}

// Publicar todo el lote en producción con una sola publicación firmada
export function publicarLote(id, quien) {
  libre(false);
  if (enCurso) throw new ErrorPaquete("Hay una operación en curso. Esperá a que termine.");
  const l = leerLote(id);
  if (!l) throw new ErrorPaquete("No existe ese lote.");
  if (!["instalado", "fallo_publicacion"].includes(l.estado)) throw new ErrorPaquete("Primero tiene que quedar instalado completo en esta copia.");
  if (!disponibilidad().canal) throw new ErrorPaquete("El canal de publicación no está configurado (falta canal/publicar.mjs o la clave privada).");
  l.estado = "publicando"; l.detalle = ""; guardarLote(l);
  trabajarLote(l, "publicar", quien, async () => {
    const titulos = l.pasos.filter((p) => p.estado === "aplicado").map((p) => `${p.orden}) ${p.titulo}`);
    const mensaje = `Lote ${l.id}: ${titulos.join("; ")} (por ${quien.usuario})`.slice(0, 480);
    const log = path.join(dirLote(id), "lote.log");
    enCurso = { id, accion: "publicar lote", desde: Date.now() };
    let codigo;
    try { codigo = await correr(log, [path.join(config.canalDir, "publicar.mjs"), mensaje], { cwd: config.canalDir, timeoutMs: 10 * 60 * 1000, env: { PANEL_CONFIRMAR_PRODUCCION: "1" } }); }
    finally { enCurso = null; }
    const actual = leerLote(id);
    actual.estado = codigo === 0 ? "publicado" : "fallo_publicacion";
    actual.detalle = codigo === 0 ? "Enviado a producción. El servidor lo aplica en unos 15 segundos (ver el estado de Producción arriba)." : "Falló la publicación: mirá el registro.";
    actual.publicado = { ts: Date.now(), ok: codigo === 0, usuario: quien.usuario };
    guardarLote(actual);
    if (codigo === 0) {
      for (const p of actual.pasos) {
        const est = p.paquete && leerEstado(p.paquete);
        if (est && est.estado === "aplicado") { est.estado = "publicado"; est.publicado = actual.publicado; evento(est, quien, "publicada", `con el lote ${id}`); guardarEstado(est); }
      }
    }
    auditar(quien.usuario, codigo === 0 ? "actualizacion_lote_publicado" : "actualizacion_lote_publicacion_fallida", id, quien.ip);
  });
  return detalleLote(id);
}

// Deshacer en esta copia todo lo que el lote aplicó, del último al primero
export function deshacerLote(id, quien) {
  libre(false);
  if (enCurso) throw new ErrorPaquete("Hay una operación en curso. Esperá a que termine.");
  const l = leerLote(id);
  if (!l) throw new ErrorPaquete("No existe ese lote.");
  if (!["instalado", "fallo", "fallo_publicacion", "publicado"].includes(l.estado)) throw new ErrorPaquete(`No se puede deshacer un lote en estado "${l.estado}".`);
  l.estado = "deshaciendo"; guardarLote(l);
  trabajarLote(l, "deshacer", quien, async () => {
    const actual = leerLote(id);
    for (const p of [...actual.pasos].reverse()) {
      const est = p.paquete && leerEstado(p.paquete);
      if (!est || !["aplicado", "publicado", "fallo_publicacion"].includes(est.estado)) continue;
      try { deshacer(p.paquete, quien, { interno: true }); } catch (e) {
        actual.estado = "fallo"; actual.detalle = `No se pudo deshacer el paquete ${p.orden}: ${e.message}`; guardarLote(actual); return;
      }
      await ultimaOperacion;
      if (leerEstado(p.paquete).estado !== "deshecho") { actual.estado = "fallo"; actual.detalle = `Falló al deshacer el paquete ${p.orden}.`; guardarLote(actual); return; }
      p.estado = "deshecho"; p.detalle = ""; guardarLote(actual); logLote(actual, `${p.orden}. ${p.archivo}: deshecho`);
    }
    actual.estado = "deshecho";
    actual.detalle = l.publicado?.ok ? "Deshecho en esta copia. En producción sigue publicado: publicá de nuevo para revertirlo allá." : "Deshecho en esta copia. Recargá la página.";
    guardarLote(actual);
    auditar(quien.usuario, "actualizacion_lote_deshecho", id, quien.ip);
  });
  return detalleLote(id);
}

// Al arrancar, una operación que quedó a medias (servidor reiniciado) se marca para revisar.
export function recuperarInterrumpidas() {
  if (fs.existsSync(DIR_LOTES())) {
    for (const n of fs.readdirSync(DIR_LOTES()).filter((x) => ID_LOTE.test(x))) {
      const l = leerLote(n);
      if (l && ["instalando", "publicando", "deshaciendo"].includes(l.estado)) {
        l.estado = l.estado === "publicando" ? "fallo_publicacion" : "fallo";
        l.detalle = "El servidor se reinició en medio de la operación: revisá el estado y reintentá.";
        guardarLote(l);
      }
    }
  }
  const intermedios = { verificando: "fusionado", aplicando: "requiere_revision", deshaciendo: "requiere_revision", publicando: "fallo_publicacion" };
  for (const p of listarPaquetes()) {
    if (!intermedios[p.estado]) continue;
    const est = leerEstado(p.id);
    est.estado = intermedios[p.estado];
    est.historial.push({ ts: Date.now(), usuario: "(sistema)", accion: "interrumpida", detalle: `el servidor se reinició durante "${p.estado}"` });
    guardarEstado(est);
  }
}
