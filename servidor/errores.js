// Registro de errores con código (tabla errores) y lectura de los logs del servidor, para Dev → Errores.
// Cada error queda con un número de referencia (#id) que la pantalla le muestra al usuario: con ese número se lo
// encuentra acá. Lo del navegador llega por POST /api/errores (solo códigos NAV-*).
import fs from "node:fs";
import path from "node:path";
import { abrirDb, log } from "./db.js";
import { RAIZ } from "./config.js";

// Catálogo: código -> [nivel, descripción]. "error" = algo falló; "aviso" = rechazo esperable (conflicto, permiso).
export const CODIGOS = {
  "GUA-01": ["error", "Guardado rechazado: el contenido no es JSON válido"],
  "GUA-02": ["aviso", "Guardado rechazado: usuario de consulta (solo lectura)"],
  "GUA-03": ["aviso", "Guardado rechazado: cambio de configuración sin permiso"],
  "GUA-04": ["error", "Guardado rechazado: falta la versión (If-Match); pantalla con una versión vieja del panel"],
  "GUA-05": ["aviso", "Guardado rechazado: conflicto, otra persona cambió lo mismo antes"],
  "GUA-06": ["error", "Guardado rechazado: los datos superan el tamaño máximo (MAX_MB)"],
  "GUA-07": ["error", "Guardado rechazado: tipo de contenido incorrecto"],
  "GUA-08": ["aviso", "Guardado rechazado: la sesión había vencido (se reintenta al volver a entrar)"],
  "SEG-01": ["aviso", "Pedido rechazado: nombre de host no permitido (PANEL_HOSTS)"],
  "SEG-02": ["aviso", "Escritura rechazada: origen no permitido (CSRF)"],
  "SRV-01": ["error", "Error interno al atender un pedido"],
  "SRV-02": ["error", "Error no controlado en el servidor (promesa)"],
  "SRV-03": ["error", "Error fatal: el servidor se reinició"],
  "SRV-04": ["error", "Falló una tarea automática (limpieza o respaldo)"],
  "PED-01": ["aviso", "Pedido firmado rechazado"],
  "NAV-01": ["error", "Error de JavaScript en el navegador"],
  "NAV-02": ["error", "Error no controlado en el navegador (promesa)"],
  "NAV-03": ["error", "Sin conexión con el servidor al guardar"],
  "NAV-04": ["error", "Error al guardar en el navegador"],
};
const corto = (s, n) => String(s ?? "").slice(0, n);

// El mismo error repetido (mismo código, IP, usuario y mensaje) dentro de 10 s se registra una sola vez y se
// devuelve la referencia del primero: así un navegador o un escaneo que insiste no llena la tabla.
const recientes = new Map(); // clave -> { ts, ref }
const repetido = (clave) => {
  const ahora = Date.now();
  if (recientes.size > 2000) for (const [k, v] of recientes) if (ahora - v.ts > 10000) recientes.delete(k);
  const antes = recientes.get(clave);
  return antes && ahora - antes.ts < 10000 ? antes : null;
};

// Registra un error y devuelve su número de referencia (o 0 si no se pudo). Nunca lanza.
export function registrarError({ codigo, mensaje = "", detalle = "", usuario = "", ip = "", ruta = "", origen = "servidor" }) {
  const [nivel, descripcion] = CODIGOS[codigo] || ["error", "Código desconocido"];
  const clave = `${codigo}|${ip}|${usuario}|${mensaje}`;
  const previo = repetido(clave);
  if (previo) return previo.ref;
  log(`${nivel === "error" ? "ERROR" : "AVISO"} [${codigo}] ${mensaje || descripcion}${usuario ? ` usuario=${usuario}` : ""}${ip ? ` ip=${ip}` : ""}${ruta ? ` ruta=${ruta}` : ""}`);
  try {
    const r = abrirDb().prepare("INSERT INTO errores (ts, codigo, nivel, origen, usuario, ip, ruta, mensaje, detalle) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(Date.now(), codigo, nivel, origen, corto(usuario, 60), corto(ip, 60), corto(ruta, 300), corto(mensaje || descripcion, 1000), corto(detalle, 8000));
    const ref = Number(r.lastInsertRowid);
    recientes.set(clave, { ts: Date.now(), ref });
    return ref;
  } catch (e) {
    log("ERROR al registrar un error:", e.message);
    return 0;
  }
}

// Lo que se le contesta al navegador junto con el mensaje: código y referencia para buscarlo en Dev → Errores.
export const conCodigo = (codigo, ref) => ({ codigo, ...(ref ? { ref } : {}) });

export function listarErrores(q = {}) {
  const filtros = [];
  const args = [];
  if (q.codigo) { filtros.push("codigo = ?"); args.push(String(q.codigo)); }
  if (q.nivel) { filtros.push("nivel = ?"); args.push(String(q.nivel)); }
  if (q.origen) { filtros.push("origen = ?"); args.push(String(q.origen)); }
  if (q.usuario) { filtros.push("usuario = ?"); args.push(String(q.usuario)); }
  if (q.ref) { filtros.push("id = ?"); args.push(Number(q.ref) || 0); }
  if (q.dias) { filtros.push("ts >= ?"); args.push(Date.now() - Math.max(1, Number(q.dias) || 1) * 86400000); }
  if (q.buscar) { filtros.push("(mensaje LIKE ? OR detalle LIKE ? OR ruta LIKE ?)"); const b = `%${String(q.buscar).slice(0, 100)}%`; args.push(b, b, b); }
  const donde = filtros.length ? `WHERE ${filtros.join(" AND ")}` : "";
  const limite = Math.min(500, Math.max(1, Number(q.limite) || 150));
  const desde = Math.max(0, Number(q.desde) || 0);
  const d = abrirDb();
  const total = Number(d.prepare(`SELECT COUNT(*) AS n FROM errores ${donde}`).get(...args).n);
  const registros = d.prepare(`SELECT * FROM errores ${donde} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, limite, desde)
    .map((r) => ({ ...r, id: Number(r.id), ts: Number(r.ts) }));
  const ahora = Date.now();
  const resumen = d.prepare("SELECT codigo, SUM(ts >= ?) AS h24, COUNT(*) AS d7, MAX(ts) AS ultimo FROM errores WHERE ts >= ? GROUP BY codigo ORDER BY d7 DESC")
    .all(ahora - 86400000, ahora - 7 * 86400000).map((r) => ({ codigo: r.codigo, h24: Number(r.h24), d7: Number(r.d7), ultimo: Number(r.ultimo) }));
  const usuarios = d.prepare("SELECT DISTINCT usuario FROM errores WHERE usuario <> '' ORDER BY usuario").all().map((r) => r.usuario);
  return { total, registros, resumen, usuarios, catalogo: Object.entries(CODIGOS).map(([codigo, [nivel, descripcion]]) => ({ codigo, nivel, descripcion })) };
}

export function limpiarErroresViejos(dias = 180) {
  abrirDb().prepare("DELETE FROM errores WHERE ts < ?").run(Date.now() - dias * 86400000);
}

// ---------- Logs del servidor (logs/panel-AAAA-MM-DD.log, los escribe servicio/iniciar-panel.ps1) ----------
const DIR_LOGS = path.join(RAIZ, "logs");
const NOMBRE_LOG = /^panel-\d{4}-\d{2}-\d{2}\.log$/;

export function listarLogs() {
  if (!fs.existsSync(DIR_LOGS)) return [];
  return fs.readdirSync(DIR_LOGS).filter((n) => NOMBRE_LOG.test(n)).sort().reverse()
    .map((n) => { const st = fs.statSync(path.join(DIR_LOGS, n)); return { archivo: n, bytes: st.size, modificado: st.mtimeMs }; });
}

// Últimas líneas de un log (se leen como mucho los últimos 2 MB). soloProblemas: líneas con ERROR, AVISO o RECHAZADO.
export function leerLog({ archivo, lineas = 300, buscar = "", soloProblemas = false } = {}) {
  const lista = listarLogs();
  const nombre = archivo || lista[0]?.archivo;
  if (!nombre) return { archivo: "", lineas: [], logs: lista };
  if (!NOMBRE_LOG.test(nombre) || !lista.some((l) => l.archivo === nombre)) throw Object.assign(new Error("No existe ese log."), { estado: 404 });
  const ruta = path.join(DIR_LOGS, nombre);
  const tam = fs.statSync(ruta).size;
  const leer = Math.min(tam, 2 * 1024 * 1024);
  const buf = Buffer.alloc(leer);
  const fd = fs.openSync(ruta, "r");
  try { fs.readSync(fd, buf, 0, leer, tam - leer); } finally { fs.closeSync(fd); }
  let ls = buf.toString("utf8").split(/\r?\n/).filter(Boolean);
  if (leer < tam) ls = ls.slice(1); // la primera puede estar cortada
  if (soloProblemas) ls = ls.filter((l) => /ERROR|AVISO|RECHAZAD|FATAL|terminó con código/.test(l));
  if (buscar) { const b = String(buscar).toLowerCase(); ls = ls.filter((l) => l.toLowerCase().includes(b)); }
  const n = Math.min(5000, Math.max(10, Number(lineas) || 300));
  return { archivo: nombre, total: ls.length, lineas: ls.slice(-n), logs: lista };
}
