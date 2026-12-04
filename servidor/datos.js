// Documento del panel en SQLite, con control de versiones (ETag), fusión de guardados simultáneos,
// historial de cambios por registro y respaldos (JSON legibles + copia diaria de la base).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { abrirDb, transaccion, auditar, log, fechaLocal, respaldarDb } from "./db.js";
import { config, CLAVE_PRINCIPAL, CLAVES_PERMITIDAS } from "./config.js";
import { fusionar3, iguales, diffRegistros, describirConflicto } from "./fusion-datos.js";
import { registrarError } from "./errores.js";

export const etagDe = (txt) => '"' + crypto.createHash("sha256").update(txt).digest("hex").slice(0, 20) + '"';
const RESPALDOS = () => path.join(config.datosDir, "respaldos");
const FRECUENTES = () => path.join(RESPALDOS(), "frecuentes");
const archivoViejo = (clave) => path.join(config.datosDir, String(clave).replace(/[^A-Za-z0-9_-]/g, "_") + ".json");

export function leer(clave) {
  const r = abrirDb().prepare("SELECT contenido, etag, actualizado, usuario FROM documentos WHERE clave = ?").get(clave);
  return r || null;
}

// ---------- Datos de referencia (semilla) ----------
// Padrón inicial, legajos, habilitaciones, sábados...: antes estaban escritos en el código del panel.
// Viven en la base (no en el código, ni en los paquetes de actualización, ni en Git). Se cargan una vez
// desde datos/semilla.json, que después se mueve a datos/importado-a-sqlite/.
export const CLAVE_SEMILLA = "citacion-panel:semilla";
export function importarSemilla(archivo = path.join(config.datosDir, "semilla.json")) {
  if (!fs.existsSync(archivo)) return false;
  const txt = fs.readFileSync(archivo, "utf8").replace(/^\uFEFF/, "");
  let obj;
  try { obj = JSON.parse(txt); } catch (_) { log(`AVISO: ${archivo} no es JSON válido; no se importó.`); return false; }
  if (!obj || typeof obj !== "object" || obj.formato !== 1) { log(`AVISO: ${archivo} no tiene formato 1; no se importó.`); return false; }
  const limpio = JSON.stringify(obj);
  const ts = Date.now();
  abrirDb().prepare(`INSERT INTO documentos (clave, contenido, etag, actualizado, usuario) VALUES (?,?,?,?,?)
    ON CONFLICT(clave) DO UPDATE SET contenido = excluded.contenido, etag = excluded.etag, actualizado = excluded.actualizado, usuario = excluded.usuario`)
    .run(CLAVE_SEMILLA, limpio, etagDe(limpio), ts, "(semilla)");
  const destino = path.join(config.datosDir, "importado-a-sqlite");
  fs.mkdirSync(destino, { recursive: true });
  fs.renameSync(archivo, path.join(destino, `semilla_${fechaLocal().replace(/-/g, "")}_${ts}.json`));
  log(`Datos de referencia importados (${limpio.length} bytes).`);
  auditar("(sistema)", "semilla_importada", `${Object.keys(obj).length} secciones`);
  return true;
}
export function leerSemilla() {
  const r = leer(CLAVE_SEMILLA);
  return r ? { contenido: r.contenido, etag: r.etag } : null;
}

// ---------- Migración desde la versión con archivos JSON (Fases 0 y 1) ----------
export function importarArchivosViejos() {
  const d = abrirDb();
  const destino = path.join(config.datosDir, "importado-a-sqlite");
  let movidos = 0;
  for (const clave of CLAVES_PERMITIDAS) {
    const archivo = archivoViejo(clave);
    if (!fs.existsSync(archivo)) continue;
    if (!leer(clave)) {
      const txt = fs.readFileSync(archivo, "utf8");
      try { JSON.parse(txt); } catch (_) { log(`AVISO: ${archivo} no es JSON válido; no se importó.`); continue; }
      const etag = etagDe(txt);
      const ts = Math.floor(fs.statSync(archivo).mtimeMs);
      transaccion((db) => {
        db.prepare("INSERT INTO documentos (clave, contenido, etag, actualizado, usuario) VALUES (?,?,?,?,?)").run(clave, txt, etag, ts, "(importado)");
        if (clave === CLAVE_PRINCIPAL) db.prepare("INSERT INTO versiones (clave, etag, contenido, ts, usuario) VALUES (?,?,?,?,?)").run(clave, etag, txt, ts, "(importado)");
      });
      log(`Importado a SQLite: ${path.basename(archivo)} (${txt.length} bytes)`);
      auditar("(sistema)", "datos_importados", `${clave} desde ${path.basename(archivo)}`);
    }
    fs.mkdirSync(destino, { recursive: true });
    fs.renameSync(archivo, path.join(destino, path.basename(archivo)));
    movidos += 1;
  }
  // auditoría vieja (una línea JSON por guardado) -> tabla auditoria
  const audViejo = path.join(config.datosDir, "auditoria.log");
  if (fs.existsSync(audViejo)) {
    const ins = d.prepare("INSERT INTO auditoria (ts, usuario, accion, detalle, ip) VALUES (?,?,?,?,?)");
    let n = 0;
    transaccion(() => {
      for (const linea of fs.readFileSync(audViejo, "utf8").split("\n")) {
        if (!linea.trim()) continue;
        try {
          const r = JSON.parse(linea);
          const detalle = [r.clave, r.bytes ? `${r.bytes} bytes` : "", r.secciones && r.secciones.length ? "cambios: " + r.secciones.join(",") : ""].filter(Boolean).join(" · ");
          ins.run(Date.parse(r.ts) || Date.now(), r.usuario || "", r.resultado === "conflicto" ? "conflicto" : "guardado", detalle, r.ip || "");
          n += 1;
        } catch (_) {}
      }
    });
    fs.mkdirSync(destino, { recursive: true });
    fs.renameSync(audViejo, path.join(destino, "auditoria.log"));
    log(`Importadas ${n} líneas de la auditoría anterior.`);
  }
  if (movidos) log(`Los JSON anteriores quedaron en ${destino} (ya no se usan: los datos están en panel.db).`);
}

// ---------- Respaldos ----------
const ahoraLocal = () => { const x = new Date(); return `${fechaLocal(x)}_${String(x.getHours()).padStart(2, "0")}${String(x.getMinutes()).padStart(2, "0")}`; };
let ultimoFrecuente = 0;
let ultimaLimpieza = 0;
function podar(dir, maxMs) {
  if (!fs.existsSync(dir)) return;
  const limite = Date.now() - maxMs;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    try { const s = fs.statSync(p); if (s.isFile() && s.mtimeMs < limite) fs.unlinkSync(p); } catch (_) {}
  }
}
// Copia del estado ANTERIOR antes de pisarlo: una por día (RESPALDOS_DIAS) y una cada RESPALDOS_MINUTOS (RESPALDOS_HORAS).
function respaldarAnterior(txt) {
  fs.mkdirSync(FRECUENTES(), { recursive: true });
  const diario = path.join(RESPALDOS(), `citacion-panel_data_${fechaLocal()}.json`);
  if (!fs.existsSync(diario)) {
    fs.writeFileSync(diario, txt);
    if (config.copiaDir) { try { fs.copyFileSync(diario, path.join(config.copiaDir, path.basename(diario))); } catch (e) { log(`AVISO: no se pudo copiar el respaldo a ${config.copiaDir}: ${e.message}`); } }
  }
  if (Date.now() - ultimoFrecuente >= config.respaldosMinutos * 60000) {
    fs.writeFileSync(path.join(FRECUENTES(), `citacion-panel_data_${ahoraLocal()}.json`), txt);
    ultimoFrecuente = Date.now();
  }
}
// Copia diaria de la base completa (usuarios, auditoría, versiones). Se llama al arrancar y cada hora.
export function respaldoDiarioDb() {
  try {
    const destino = path.join(RESPALDOS(), `panel-db_${fechaLocal()}.db`);
    if (respaldarDb(destino)) {
      log(`Respaldo de la base: ${destino}`);
      if (config.copiaDir) { try { fs.copyFileSync(destino, path.join(config.copiaDir, path.basename(destino))); } catch (e) { log(`AVISO: no se pudo copiar ${path.basename(destino)} a ${config.copiaDir}: ${e.message}`); } }
    }
  } catch (e) { registrarError({ codigo: "SRV-04", mensaje: `Respaldo de la base: ${e.message}`, detalle: e.stack || "" }); }
  if (Date.now() - ultimaLimpieza < 3600 * 1000) return;
  ultimaLimpieza = Date.now();
  podar(RESPALDOS(), config.respaldosDias * 86400000);
  podar(FRECUENTES(), config.respaldosHoras * 3600000);
  if (config.copiaDir) { try { podar(config.copiaDir, config.respaldosDias * 86400000); } catch (_) {} }
  const corte = Date.now() - config.versionesHoras * 3600000;
  const d = abrirDb();
  d.prepare(`DELETE FROM versiones WHERE ts < ? AND id NOT IN (SELECT id FROM versiones WHERE clave = ? ORDER BY id DESC LIMIT 20)`).run(corte, CLAVE_PRINCIPAL);
}

// ---------- Guardado ----------
function escribir(db, clave, txt, etag, usuario, ip, cambios, fusion) {
  const ahora = Date.now();
  db.prepare(`INSERT INTO documentos (clave, contenido, etag, actualizado, usuario) VALUES (?,?,?,?,?)
    ON CONFLICT(clave) DO UPDATE SET contenido = excluded.contenido, etag = excluded.etag, actualizado = excluded.actualizado, usuario = excluded.usuario`)
    .run(clave, txt, etag, ahora, usuario);
  if (clave !== CLAVE_PRINCIPAL) return;
  db.prepare("INSERT INTO versiones (clave, etag, contenido, ts, usuario) VALUES (?,?,?,?,?)").run(clave, etag, txt, ahora, usuario);
  db.prepare(`DELETE FROM versiones WHERE clave = ? AND id NOT IN (SELECT id FROM versiones WHERE clave = ? ORDER BY id DESC LIMIT ?)`).run(clave, clave, config.versionesMax);
  const ins = db.prepare("INSERT INTO cambios (ts, usuario, ip, seccion, registro, etiqueta, accion, detalle, fusion) VALUES (?,?,?,?,?,?,?,?,?)");
  for (const c of cambios) ins.run(ahora, usuario, ip, c.seccion, String(c.registro), String(c.etiqueta || "").slice(0, 200), c.accion, String(c.detalle || "").slice(0, 2000), fusion ? 1 : 0);
}

const resumen = (cambios) => {
  const porSeccion = {};
  for (const c of cambios) porSeccion[c.seccion] = (porSeccion[c.seccion] || 0) + 1;
  return Object.entries(porSeccion).map(([s, n]) => `${s}:${n}`).join(",");
};

// Guarda `txt` en `clave`. Todo es sincrónico (node:sqlite): entre leer la versión actual y escribir no se mete
// otro guardado. Devuelve { estado, etag, contenido?, conflictos? } con estado:
//   "ok"         se guardó (o no cambió nada)
//   "fusion"     llegó con una versión vieja y se combinó con lo que guardó otro: `contenido` es el resultado
//   "conflicto"  los dos cambiaron lo mismo: no se guardó nada
//   "sin-version" falta If-Match (panel viejo)
//   "config-prohibida" quien no puede configurar cambió data.config: no se guardó nada
export function guardar(clave, txt, { ifMatch = "", ifNoneMatch = "", usuario = "", ip = "", puedeConfigurar = true } = {}) {
  let nuevo;
  try { nuevo = JSON.parse(txt); } catch (_) { return { estado: "json-invalido" }; }
  const principal = clave === CLAVE_PRINCIPAL;
  if (principal && !ifMatch && ifNoneMatch !== "*") return { estado: "sin-version" };
  const actual = leer(clave);
  const etagAntes = actual ? actual.etag : null;

  // La configuración (feriados, franjas, umbrales) solo la cambian admin y dev. Se compara con la versión que
  // tenía abierta quien guarda: si la cambió otro admin mientras tanto, la fusión la conserva.
  if (principal && !puedeConfigurar && nuevo && typeof nuevo === "object") {
    let referencia = null;
    if (ifMatch && ifMatch === etagAntes) referencia = actual.contenido;
    else if (ifMatch) { const b = abrirDb().prepare("SELECT contenido FROM versiones WHERE clave = ? AND etag = ? ORDER BY id DESC LIMIT 1").get(clave, ifMatch); referencia = b ? b.contenido : actual && actual.contenido; }
    const antes = referencia ? JSON.parse(referencia).config : undefined;
    if (!iguales(antes === undefined ? null : antes, nuevo.config === undefined ? null : nuevo.config)) {
      auditar(usuario, "config_rechazada", `${clave}: intento de cambiar la configuración sin permiso`, ip);
      return { estado: "config-prohibida", etag: etagAntes };
    }
  }
  let fusion = false;
  let conflictos = [];

  if (principal && ifMatch && ifMatch !== etagAntes) {
    // versión vieja: se intenta combinar con lo que guardó el otro
    const baseFila = abrirDb().prepare("SELECT contenido FROM versiones WHERE clave = ? AND etag = ? ORDER BY id DESC LIMIT 1").get(clave, ifMatch);
    if (!baseFila || !actual) {
      auditar(usuario, "conflicto", `${clave}: la versión ${ifMatch} ya no está disponible para combinar`, ip);
      return { estado: "conflicto", etag: etagAntes, conflictos: ["la versión que tenías abierta es muy vieja"] };
    }
    const suyo = JSON.parse(actual.contenido);
    const r = fusionar3(JSON.parse(baseFila.contenido), nuevo, suyo);
    if (!r.ok) {
      conflictos = r.conflictos.slice(0, 10).map((c) => describirConflicto(c, suyo));
      log(`CONFLICTO usuario=${usuario} ip=${ip} tenia=${ifMatch} actual=${etagAntes} en: ${conflictos.join(" | ")}`);
      auditar(usuario, "conflicto", `${clave}: ${conflictos.join(" | ")}`, ip);
      return { estado: "conflicto", etag: etagAntes, conflictos };
    }
    fusion = true;
    nuevo = r.resultado;
    txt = JSON.stringify(nuevo);
    if (iguales(nuevo, suyo)) return { estado: "fusion", etag: etagAntes, contenido: actual.contenido };
  } else if (principal && !ifMatch && actual) {
    // If-None-Match: * exige que no exista
    auditar(usuario, "conflicto", `${clave}: ya había datos (If-None-Match: *)`, ip);
    return { estado: "conflicto", etag: etagAntes, conflictos: ["ya había datos guardados"] };
  }

  const etag = etagDe(txt);
  if (etag === etagAntes) return { estado: fusion ? "fusion" : "ok", etag, contenido: fusion ? txt : undefined };
  const cambios = principal ? diffRegistros(actual ? JSON.parse(actual.contenido) : {}, nuevo) : [];
  if (principal && actual) {
    try { respaldarAnterior(actual.contenido); } catch (e) { registrarError({ codigo: "SRV-04", mensaje: `Respaldo antes de guardar: ${e.message}`, usuario, ip }); }
  }
  transaccion((db) => escribir(db, clave, txt, etag, usuario, ip, cambios, fusion));
  const det = principal ? `${txt.length} bytes${cambios.length ? " · " + resumen(cambios) : ""}` : `${clave} · ${txt.length} bytes`;
  log(`${fusion ? "GUARDADO (combinado)" : "GUARDADO"} clave=${clave} usuario=${usuario} ip=${ip} version=${etag} ${det}`);
  if (principal) auditar(usuario, fusion ? "guardado_combinado" : "guardado", det, ip);
  return { estado: fusion ? "fusion" : "ok", etag, contenido: fusion ? txt : undefined };
}

// Restaurar un respaldo (CLI o Dev): reemplaza el documento sin control de versiones, con respaldo previo.
export function restaurar(txt, quien) {
  JSON.parse(txt);
  const actual = leer(CLAVE_PRINCIPAL);
  return guardar(CLAVE_PRINCIPAL, txt, { ifMatch: actual ? actual.etag : "", ifNoneMatch: actual ? "" : "*", usuario: quien.usuario, ip: quien.ip });
}

// ---------- Consultas del historial ----------
export function historial({ seccion = "", registro = "", usuario = "", buscar = "", limite = 100, desde = 0 } = {}) {
  const f = [], v = [];
  if (seccion) { f.push("seccion = ?"); v.push(seccion); }
  if (registro) { f.push("registro = ?"); v.push(String(registro)); }
  if (usuario) { f.push("usuario = ?"); v.push(usuario); }
  if (buscar) { f.push("(instr(lower(etiqueta), lower(?)) > 0 OR instr(lower(detalle), lower(?)) > 0)"); v.push(buscar, buscar); }
  const where = f.length ? " WHERE " + f.join(" AND ") : "";
  const d = abrirDb();
  return {
    registros: d.prepare(`SELECT id, ts, usuario, ip, seccion, registro, etiqueta, accion, detalle, fusion FROM cambios${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...v, Math.min(Number(limite) || 100, 500), Number(desde) || 0).map((r) => ({ ...r, id: Number(r.id), fusion: !!r.fusion })),
    total: Number(d.prepare(`SELECT COUNT(*) AS n FROM cambios${where}`).get(...v).n),
  };
}
