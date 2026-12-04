// Panel de Citación - servidor (Node.js 22.13 o superior, sin dependencias en producción).
// Sirve public/, maneja usuarios con sesión y guarda los datos en SQLite (datos/panel.db).
//   node --env-file=panel.env server.js        (o: powershell -File servicio\iniciar-panel.ps1)
// Variables de entorno: ver LEEME.md y servidor/config.js.
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { config, RAIZ, PUEDE, NOMBRE_ROL, CLAVES_PERMITIDAS, CLAVE_PRINCIPAL } from "./servidor/config.js";
import { abrirDb, cerrarDb, auditar, log } from "./servidor/db.js";
import {
  ErrorUsuario, ingresar, sesionDeToken, cerrarSesion, cambiarClavePropia, cantidadUsuarios, crearUsuario,
  limpiarSesionesVencidas, limpiarIntentosViejos,
} from "./servidor/auth.js";
import { leer, guardar, importarArchivosViejos, importarSemilla, leerSemilla, respaldoDiarioDb, historial } from "./servidor/datos.js";
import * as admin from "./servidor/admin.js";
import * as act from "./servidor/actualizaciones.js";
import { procesarPedidos } from "./servidor/pedidos.js";
import { registrarError, conCodigo, listarErrores, leerLog, limpiarErroresViejos, CODIGOS } from "./servidor/errores.js";

const PUBLIC = path.join(RAIZ, "public");
// Versión publicada por el canal (PANEL-RELEASE.json). /salud la informa: el actualizador del servidor
// solo da por buena una actualización si responde la versión NUEVA (no un proceso viejo que quedó vivo).
let VERSION = "";
try { VERSION = String(JSON.parse(fs.readFileSync(path.join(RAIZ, "PANEL-RELEASE.json"), "utf8")).id || ""); } catch (_) {}
// Archivos que se pueden pedir sin sesión (la pantalla de ingreso). Todo lo demás exige sesión.
const PUBLICOS = new Set(["/login.html", "/login.js", "/vendor/panel.css", "/favicon.ico"]);

// ---------- Chequeos de arranque ----------
if (process.env.PANEL_SIN_CLAVE === "1") {
  console.error("ERROR: PANEL_SIN_CLAVE ya no existe: el panel tiene usuarios propios. Sacalo de panel.env.");
  process.exit(2); // 2 = error de configuración (el lanzador no reintenta)
}
if (!config.hostsDefinidos && !["127.0.0.1", "localhost", "::1"].includes(config.host)) {
  console.error(`ERROR: HOST=${config.host} expone el panel en la red. Definí PANEL_HOSTS con los nombres o IPs con los que se entra (p. ej. 192.0.2.10).`);
  process.exit(2);
}
let opcionesTls = null;
if (config.https) {
  try {
    opcionesTls = config.httpsPfx
      ? { pfx: fs.readFileSync(config.httpsPfx), passphrase: config.httpsPfxClave || undefined }
      : { cert: fs.readFileSync(config.httpsCert), key: fs.readFileSync(config.httpsKey) };
  } catch (e) {
    console.error(`ERROR: no se pudo leer el certificado HTTPS: ${e.message}`);
    process.exit(2);
  }
}
if (config.copiaDir) {
  try { fs.mkdirSync(config.copiaDir, { recursive: true }); log(`Respaldos copiados también a ${config.copiaDir}`); }
  catch (e) { log(`AVISO: no se pudo usar RESPALDOS_COPIA_DIR=${config.copiaDir}: ${e.message}`); }
}

abrirDb();
importarArchivosViejos();
importarSemilla();
act.recuperarInterrumpidas();

// Primer usuario: si la base no tiene ninguno, se crea desde ADMIN_USUARIO/ADMIN_CLAVE o, para no dejar
// afuera a nadie al migrar, desde el PANEL_USUARIO/PANEL_CLAVE que se usaba con la autenticación básica.
if (cantidadUsuarios() === 0) {
  const u = process.env.ADMIN_USUARIO || process.env.PANEL_USUARIO;
  const c = process.env.ADMIN_CLAVE || process.env.PANEL_CLAVE;
  const rol = process.env.ADMIN_USUARIO ? (process.env.ADMIN_ROL || "dev") : "admin";
  if (u && c) {
    try {
      await crearUsuario({ usuario: u, nombre: u, rol, clave: c, debeCambiar: false }, { usuario: "(arranque)", ip: "" });
      log(`Se creó el usuario "${u}" (${rol}) desde panel.env. Conviene borrar esa clave del archivo.`);
    } catch (e) { log(`AVISO: no se pudo crear el primer usuario desde panel.env: ${e.message}`); }
  } else {
    log('AVISO: no hay usuarios. Creá el primero con:  npm run usuarios -- crear <usuario> dev');
  }
}

// ---------- Utilidades HTTP ----------
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json; charset=utf-8" };
const SEGURIDAD = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  // HSTS vale para todo el servidor (todos los puertos): en 192.0.2.10 rompería el TallerPro por HTTP (:3000) si se
  // entra por nombre. Solo con PANEL_HSTS=1, cuando todo el servidor sea HTTPS.
  ...(config.https && config.hsts ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
};
const decodificar = (s) => { try { return decodeURIComponent(s); } catch (_) { return null; } };
const ipDe = (req) => {
  const ip = (config.proxy && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "?";
  return ip.replace(/^::ffff:/, "");
};

function responder(res, codigo, cuerpo, encabezados) {
  if (res.headersSent) { try { res.end(); } catch (_) {} return; }
  res.writeHead(codigo, { ...SEGURIDAD, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...(encabezados || {}) });
  res.end(cuerpo);
}
const json = (res, codigo, obj, enc) => responder(res, codigo, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8", ...(enc || {}) });
const error = (res, codigo, mensaje, extra) => json(res, codigo, { error: mensaje, ...(extra || {}) });

class ErrorHttp extends Error { constructor(estado, mensaje) { super(mensaje); this.estado = estado; } }

function leerCuerpo(req, max) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"]) > max) { reject(new ErrorHttp(413, "Demasiado grande")); req.resume(); return; }
    const partes = []; let total = 0; let cortado = false;
    req.on("data", (c) => {
      if (cortado) return;
      total += c.length;
      if (total > max) { cortado = true; reject(new ErrorHttp(413, "Demasiado grande")); req.destroy(); } else partes.push(c);
    });
    req.on("error", (e) => { if (!cortado) reject(e); });
    req.on("end", () => { if (!cortado) resolve(Buffer.concat(partes)); });
  });
}
async function leerJson(req, max = 64 * 1024) {
  if (!String(req.headers["content-type"] || "").startsWith("application/json")) throw new ErrorHttp(415, "Se espera application/json");
  const buf = await leerCuerpo(req, max);
  try { return JSON.parse(buf.toString("utf8") || "null"); } catch (_) { throw new ErrorHttp(400, "JSON inválido"); }
}

const cookies = (req) => {
  const out = {};
  for (const p of String(req.headers.cookie || "").split(";")) {
    const i = p.indexOf("=");
    if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return out;
};
const cookieSesion = (token, maxAgeSeg) =>
  `${config.cookieNombre}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeg}${config.https || config.cookieSegura ? "; Secure" : ""}`;

// Protección CSRF: las escrituras tienen que venir de una página de este mismo sitio (además de la cookie SameSite=Strict).
function origenValido(req) {
  const origen = req.headers.origin;
  if (!origen) return req.headers["sec-fetch-site"] ? req.headers["sec-fetch-site"] === "same-origin" : true;
  try { return new URL(origen).host.toLowerCase() === String(req.headers.host || "").toLowerCase(); } catch (_) { return false; }
}

const infoSesion = (s) => ({
  usuario: s.usuario, nombre: s.nombre, rol: s.rol, nombreRol: NOMBRE_ROL[s.rol] || s.rol, debeCambiar: s.debeCambiar,
  permisos: { escribir: PUEDE.escribir(s.rol), usuarios: PUEDE.usuarios(s.rol), historial: PUEDE.historial(s.rol), configurar: PUEDE.configurar(s.rol), dev: PUEDE.dev(s.rol) },
  minClave: config.minClave, expira: s.expira,
});

// ---------- Estáticos ----------
function estatico(req, res, rel) {
  if (rel === "/" || rel === "") rel = "/index.html";
  if (rel === "/login") rel = "/login.html";
  const archivo = path.join(PUBLIC, path.normalize(rel));
  if (!archivo.startsWith(PUBLIC + path.sep)) return responder(res, 403, "");
  fs.stat(archivo, (err, st) => {
    if (err || !st.isFile()) return responder(res, 404, "No encontrado");
    // no-cache + ETag: el navegador siempre pregunta, así una versión nueva del panel llega enseguida
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const enc = { ...SEGURIDAD, "Content-Type": TIPOS[path.extname(archivo)] || "application/octet-stream", "Cache-Control": "no-cache", ETag: etag };
    if (req.headers["if-none-match"] === etag) { res.writeHead(304, enc); return res.end(); }
    fs.readFile(archivo, (err2, buf) => {
      if (err2) return responder(res, 404, "No encontrado");
      res.writeHead(200, enc);
      res.end(req.method === "HEAD" ? undefined : buf);
    });
  });
}

// ---------- API de datos ----------
async function apiKv(req, res, clave, s, ip) {
  if (!CLAVES_PERMITIDAS.has(clave)) return error(res, 404, "Clave desconocida");
  if (req.method === "GET") {
    const doc = leer(clave);
    if (!doc) return responder(res, 404, "not found");
    const enc = { "Content-Type": "application/json; charset=utf-8", ETag: doc.etag };
    if (req.headers["if-none-match"] === doc.etag) return responder(res, 304, undefined, enc);
    return responder(res, 200, doc.contenido, enc);
  }
  if (req.method !== "PUT") return responder(res, 405, "", { Allow: "GET, PUT" });
  // todo guardado rechazado queda registrado con su código (Dev → Errores) y la respuesta lleva código y referencia
  const falla = (estado, codigo, mensaje, extra = {}, detalle = "", enc = undefined) => {
    const ref = registrarError({ codigo, mensaje, detalle, usuario: s.usuario, ip, ruta: `PUT /api/kv/${clave}` });
    return json(res, estado, { error: mensaje, ...extra, ...conCodigo(codigo, ref) }, enc);
  };
  if (!PUEDE.escribir(s.rol)) return falla(403, "GUA-02", "Tu usuario es de consulta: no puede guardar cambios.");
  if (!String(req.headers["content-type"] || "").startsWith("application/json")) return falla(415, "GUA-07", "Se espera application/json");
  let buf;
  try { buf = await leerCuerpo(req, config.maxBytes); } catch (e) {
    if (e instanceof ErrorHttp && e.estado === 413) return falla(413, "GUA-06", `Los datos superan el máximo de ${Math.round(config.maxBytes / 1048576)} MB y no se guardaron.`, {}, `content-length=${req.headers["content-length"] || "?"}`);
    throw e;
  }
  const r = guardar(clave, buf.toString("utf8"), {
    ifMatch: req.headers["if-match"] || "", ifNoneMatch: req.headers["if-none-match"] || "", usuario: s.usuario, ip,
    puedeConfigurar: PUEDE.configurar(s.rol),
  });
  if (r.estado === "json-invalido") return falla(400, "GUA-01", "JSON inválido", {}, `${buf.length} bytes`);
  if (r.estado === "config-prohibida") return falla(403, "GUA-03", "Solo un administrador puede cambiar la configuración (feriados, franjas y umbrales).", { config: true });
  if (r.estado === "sin-version") return falla(428, "GUA-04", "Falta If-Match: recargá la página (Ctrl+F5) para usar la versión nueva del panel.");
  if (r.estado === "conflicto") {
    const conflictos = r.conflictos || [];
    return falla(409, "GUA-05", "Otra persona cambió lo mismo antes. Recargá para ver la versión actual.", { conflictos },
      JSON.stringify(conflictos).slice(0, 8000), r.etag ? { ETag: r.etag } : {});
  }
  if (r.estado === "fusion") {
    // se guardó combinado con lo que había guardado otro: se devuelve el resultado para que la pantalla lo tome
    return responder(res, 200, r.contenido, { "Content-Type": "application/json; charset=utf-8", ETag: r.etag, "X-Panel-Fusion": "1" });
  }
  return responder(res, 204, undefined, { ETag: r.etag });
}

// ---------- Rutas ----------
async function manejar(req, res) {
  const ip = ipDe(req);
  // DNS rebinding: solo se atiende con un Host conocido
  const host = String(req.headers.host || "").toLowerCase().replace(/:\d+$/, "");
  if (!config.hosts.has(host)) { registrarError({ codigo: "SEG-01", mensaje: `Host no permitido: ${host.slice(0, 100)}`, ip, ruta: `${req.method} ${String(req.url).slice(0, 200)}` }); return responder(res, 421, "Host no permitido"); }
  let url;
  try { url = new URL(req.url, "http://x"); } catch (_) { return responder(res, 400, "URL inválida"); }
  const ruta = decodificar(url.pathname);
  if (ruta === null || ruta.includes("\0")) return responder(res, 400, "URL inválida");
  const metodo = req.method;
  if (ruta === "/salud") return responder(res, 200, "ok", VERSION ? { "X-Panel-Version": VERSION } : {});
  if (metodo !== "GET" && metodo !== "HEAD" && !origenValido(req)) {
    const ref = registrarError({ codigo: "SEG-02", mensaje: `Origen no permitido: ${String(req.headers.origin || "-").slice(0, 200)}`, ip, ruta: `${metodo} ${ruta}` });
    return error(res, 403, "Origen no permitido", conCodigo("SEG-02", ref));
  }

  // --- ingreso (sin sesión) ---
  if (ruta === "/api/sesion" && metodo === "POST") {
    const c = await leerJson(req, 16 * 1024);
    if (!c || typeof c.usuario !== "string" || typeof c.clave !== "string" || Object.keys(c).some((k) => k !== "usuario" && k !== "clave")) {
      return error(res, 400, "Datos inválidos");
    }
    const { token, sesion } = await ingresar(c.usuario, c.clave, ip, req.headers["user-agent"]);
    log(`INGRESO usuario=${sesion.usuario} ip=${ip}`);
    return json(res, 200, infoSesion(sesion), { "Set-Cookie": cookieSesion(token, config.sesionHoras * 3600) });
  }

  const token = cookies(req)[config.cookieNombre] || "";
  // el chequeo de cambios cada 30 s (GET con If-None-Match) no cuenta como actividad: una pestaña olvidada vence igual
  const automatico = metodo === "GET" && ruta.startsWith("/api/kv/") && !!req.headers["if-none-match"];
  const s = sesionDeToken(token, !automatico);

  if (!s) {
    if ((metodo === "GET" || metodo === "HEAD") && PUBLICOS.has(ruta === "/login" ? "/login.html" : ruta)) return estatico(req, res, ruta);
    if (metodo === "PUT" && ruta.startsWith("/api/kv/")) {
      const ref = registrarError({ codigo: "GUA-08", mensaje: "Guardado con la sesión vencida", ip, ruta: `PUT ${ruta}` });
      return error(res, 401, "Tu sesión venció o no ingresaste.", { sesion: false, ...conCodigo("GUA-08", ref) });
    }
    if (ruta.startsWith("/api/")) return error(res, 401, "Tu sesión venció o no ingresaste.", { sesion: false });
    if (metodo === "GET" && (ruta === "/" || ruta === "/index.html")) return responder(res, 302, "", { Location: "/login" });
    return responder(res, 401, "Se necesita ingresar.");
  }
  const quien = { usuario: s.usuario, rol: s.rol, ip, tokenHash: s.tokenHash };

  // --- sesión propia ---
  if (ruta === "/api/sesion") {
    if (metodo === "GET") return json(res, 200, infoSesion(s));
    if (metodo === "DELETE") {
      cerrarSesion(token);
      auditar(s.usuario, "salida", "", ip);
      return json(res, 200, { ok: true }, { "Set-Cookie": cookieSesion("", 0) });
    }
    return responder(res, 405, "");
  }
  if (ruta === "/api/sesion/clave" && metodo === "POST") {
    const c = await leerJson(req, 16 * 1024);
    if (!c || typeof c.actual !== "string" || typeof c.nueva !== "string") return error(res, 400, "Datos inválidos");
    await cambiarClavePropia(s.id, c.actual, c.nueva, s.tokenHash, ip);
    return json(res, 200, { ok: true });
  }
  if (ruta === "/login" || ruta === "/login.html") return responder(res, 302, "", { Location: "/" });

  // errores del navegador (cualquier usuario con sesión; solo códigos NAV-*, con límite por sesión)
  if (ruta === "/api/errores" && metodo === "POST") {
    const c = await leerJson(req, 16 * 1024);
    if (!c || typeof c.codigo !== "string" || !c.codigo.startsWith("NAV-") || !CODIGOS[c.codigo]) return error(res, 400, "Código inválido");
    if (!cupoErroresNavegador(s.tokenHash)) return json(res, 202, { ok: false, limite: true });
    const ref = registrarError({ codigo: c.codigo, origen: "navegador", usuario: s.usuario, ip,
      mensaje: String(c.mensaje || ""), detalle: String(c.detalle || ""), ruta: String(c.ruta || "") });
    return json(res, 201, { ok: true, ...conCodigo(c.codigo, ref) });
  }

  // Con la contraseña temporal solo se puede cambiarla (y cargar la página que lo permite)
  if (s.debeCambiar && ruta.startsWith("/api/")) return error(res, 403, "Tenés que cambiar tu contraseña temporal antes de seguir.", { debeCambiar: true });

  // --- datos ---
  const mKv = ruta.match(/^\/api\/kv\/([^/]+)$/);
  if (mKv) return apiKv(req, res, mKv[1], s, ip);

  // --- datos de referencia (solo lectura, cualquier rol con sesión) ---
  if (ruta === "/api/semilla" && metodo === "GET") {
    const sem = leerSemilla();
    return json(res, 200, sem ? JSON.parse(sem.contenido) : {});
  }

  // --- historial de cambios por registro (admin, dev) ---
  if (ruta === "/api/historial" && metodo === "GET") {
    if (!PUEDE.historial(s.rol)) return error(res, 403, "Sin permiso.");
    const q = Object.fromEntries(url.searchParams);
    return json(res, 200, historial(q));
  }

  // --- usuarios (admin, dev) ---
  if (ruta.startsWith("/api/usuarios")) {
    if (!PUEDE.usuarios(s.rol)) return error(res, 403, "Sin permiso.");
    if (ruta === "/api/usuarios" && metodo === "GET") return json(res, 200, { usuarios: admin.usuariosVisibles(quien), ...admin.opciones(quien) });
    if (ruta === "/api/usuarios" && metodo === "POST") return json(res, 201, await admin.altaUsuario(await leerJson(req), quien));
    const m = ruta.match(/^\/api\/usuarios\/([a-z0-9._-]{1,40})(\/blanquear)?$/);
    if (m && !m[2] && metodo === "PATCH") return json(res, 200, { cambio: admin.modificarUsuario(m[1], await leerJson(req), quien) });
    if (m && !m[2] && metodo === "DELETE") { admin.baja(m[1], quien); return json(res, 200, { ok: true }); }
    if (m && m[2] && metodo === "POST") return json(res, 200, await admin.blanquear(m[1], quien));
    return error(res, 404, "No encontrado");
  }

  // --- apartado Dev ---
  if (ruta.startsWith("/api/dev/")) {
    if (!PUEDE.dev(s.rol)) return error(res, 403, "Solo para usuarios dev.");
    const q = Object.fromEntries(url.searchParams);
    if (ruta === "/api/dev/usuarios" && metodo === "GET") return json(res, 200, { usuarios: admin.resumenUsuarios() });
    if (ruta === "/api/dev/sesiones" && metodo === "GET") return json(res, 200, { sesiones: admin.sesionesAbiertas(s.tokenHash) });
    const mS = ruta.match(/^\/api\/dev\/sesiones\/(\d+)$/);
    if (mS && metodo === "DELETE") { admin.cerrarSesionAjena(mS[1], quien); return json(res, 200, { ok: true }); }
    if (ruta === "/api/dev/actividad" && metodo === "GET") return json(res, 200, admin.actividad(q));
    if (ruta === "/api/dev/ips" && metodo === "GET") return json(res, 200, { ips: admin.resumenIps() });
    if (ruta === "/api/dev/errores" && metodo === "GET") return json(res, 200, listarErrores(q));
    if (ruta === "/api/dev/logs" && metodo === "GET") {
      try { return json(res, 200, leerLog({ archivo: q.archivo, lineas: q.lineas, buscar: q.buscar, soloProblemas: q.problemas === "1" })); }
      catch (e) { return error(res, e.estado || 500, e.message); }
    }
    if (ruta === "/api/dev/desbloquear" && metodo === "POST") { admin.desbloquearIngreso(await leerJson(req), quien); return json(res, 200, { ok: true }); }
    // actualizaciones (hotfixes)
    if (ruta === "/api/dev/actualizaciones" && metodo === "GET") return json(res, 200, { disponibilidad: act.disponibilidad(), paquetes: act.listarPaquetes(), lotes: act.listarLotes(), canal: await act.estadoCanal() });
    // lotes: varios paquetes instalados en orden
    const mL = ruta.match(/^\/api\/dev\/lotes\/(lote-\d{8}T\d{6}Z(?:-\d+)?)(?:\/(reintentar|publicar|deshacer))?$/);
    if (mL) {
      if (!act.disponibilidad().habilitado) return error(res, 409, "Las actualizaciones están deshabilitadas en esta instalación.");
      if (!mL[2] && metodo === "GET") { const d = act.detalleLote(mL[1]); return d ? json(res, 200, d) : error(res, 404, "No existe ese lote."); }
      const acciones = { reintentar: act.reintentarLote, publicar: act.publicarLote, deshacer: act.deshacerLote };
      if (mL[2] && metodo === "POST") return json(res, 200, acciones[mL[2]](mL[1], quien));
    }
    if (ruta === "/api/dev/actualizaciones" && metodo === "POST") {
      if (!act.disponibilidad().habilitado) return error(res, 409, "Las actualizaciones están deshabilitadas en esta instalación.");
      const tipo = String(req.headers["content-type"] || "");
      if (!/^application\/(zip|x-zip-compressed|octet-stream)/.test(tipo)) return error(res, 415, "Se espera un archivo .zip");
      const zip = await leerCuerpo(req, 20 * 1024 * 1024);
      const nombre = decodificar(String(req.headers["x-nombre-archivo"] || "")) || "";
      return json(res, 201, act.recibir(zip, nombre, quien));
    }
    const mA = ruta.match(/^\/api\/dev\/actualizaciones\/([0-9TZ]{16}-[a-z0-9-]{1,40})(?:\/(verificar|aplicar|deshacer|publicar))?$/);
    if (mA) {
      if (!act.disponibilidad().habilitado) return error(res, 409, "Las actualizaciones están deshabilitadas en esta instalación.");
      if (!mA[2] && metodo === "GET") { const d = act.detallePaquete(mA[1]); return d ? json(res, 200, d) : error(res, 404, "No existe ese paquete."); }
      if (!mA[2] && metodo === "DELETE") { act.descartar(mA[1], quien); return json(res, 200, { ok: true }); }
      if (mA[2] && metodo === "POST") return json(res, 200, { verificar: act.verificar, aplicar: act.aplicar, deshacer: act.deshacer, publicar: act.publicar }[mA[2]](mA[1], quien));
    }
    return error(res, 404, "No encontrado");
  }

  if (ruta.startsWith("/api/")) return error(res, 404, "No encontrado");
  if (metodo !== "GET" && metodo !== "HEAD") return responder(res, 405, "", { Allow: "GET, HEAD" });
  return estatico(req, res, ruta);
}

const atender = (req, res) => {
  manejar(req, res).catch((e) => {
    if (e instanceof ErrorHttp || e instanceof ErrorUsuario || e instanceof act.ErrorPaquete) {
      return error(res, e.estado || 400, e.message);
    }
    const s = (() => { try { return sesionDeToken(cookies(req)[config.cookieNombre] || "", false); } catch (_) { return null; } })();
    const ref = registrarError({ codigo: "SRV-01", mensaje: e && e.message ? e.message : String(e), detalle: (e && e.stack) || "",
      usuario: s ? s.usuario : "", ip: ipDe(req), ruta: `${req.method} ${String(req.url).slice(0, 200)}` });
    error(res, 500, `Error interno del servidor${ref ? ` (referencia #${ref})` : ""}.`, conCodigo("SRV-01", ref));
  });
};

// límite de errores que puede mandar cada sesión desde el navegador: 30 cada 10 minutos
const cupos = new Map();
function cupoErroresNavegador(tokenHash) {
  const ahora = Date.now();
  if (cupos.size > 500) for (const [k, v] of cupos) if (ahora - v.desde > 600000) cupos.delete(k);
  const c = cupos.get(tokenHash);
  if (!c || ahora - c.desde > 600000) { cupos.set(tokenHash, { desde: ahora, n: 1 }); return true; }
  c.n += 1;
  return c.n <= 30;
}
const server = opcionesTls ? https.createServer(opcionesTls, atender) : http.createServer(atender);
server.requestTimeout = 60000;
server.headersTimeout = 15000;
server.on("clientError", (err, socket) => {
  // Conexiones keep-alive que se cierran o vencen: se cortan SIN responder. Si se les escribiera un 400, el navegador
  // lo tomaría como respuesta a su próximo pedido por esa conexión.
  if (err.code === "ECONNRESET" || err.code === "ERR_HTTP_REQUEST_TIMEOUT" || !socket.writable) { socket.destroy(); return; }
  log(`PEDIDO INVÁLIDO ${err.code || ""} ${err.message}`);
  try { socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"); } catch (_) {}
});

const tareas = () => {
  try { limpiarSesionesVencidas(); limpiarIntentosViejos(); limpiarErroresViejos(); }
  catch (e) { registrarError({ codigo: "SRV-04", mensaje: `Limpieza: ${e.message}`, detalle: e.stack || "" }); }
  respaldoDiarioDb();
};
tareas();
setInterval(tareas, 3600 * 1000).unref();
if (config.pedidosDir) {
  log(`Pedidos firmados: se revisa ${config.pedidosDir} cada 15 s.`);
  procesarPedidos();
  setInterval(procesarPedidos, 15000).unref();
}

process.on("uncaughtException", (e) => { // el servicio lo reinicia
  registrarError({ codigo: "SRV-03", mensaje: (e && e.message) || String(e), detalle: (e && e.stack) || "" });
  try { cerrarDb(); } catch (_) {}
  process.exit(1);
});
process.on("unhandledRejection", (e) => { registrarError({ codigo: "SRV-02", mensaje: (e && e.message) || String(e), detalle: (e && e.stack) || "" }); });
const cerrar = (sig) => {
  log(`${sig}: cerrando...`);
  server.close(() => { cerrarDb(); process.exit(0); });
  setTimeout(() => { cerrarDb(); process.exit(0); }, 5000).unref();
};
process.on("SIGTERM", () => cerrar("SIGTERM"));
process.on("SIGINT", () => cerrar("SIGINT"));

server.listen(config.puerto, config.host, () => {
  const h = config.host.includes(":") ? `[${config.host}]` : config.host;
  log(`Panel de Citación en ${config.https ? "https" : "http"}://${h}:${config.puerto}  (datos en ${path.join(config.datosDir, "panel.db")}; hosts: ${[...config.hosts].join(", ")})`);
  if (!config.https && !config.cookieSegura && config.host !== "127.0.0.1" && config.host !== "localhost") {
    log("AVISO: el panel está en la red sin HTTPS. Las contraseñas viajan sin cifrar: configurá HTTPS_PFX (certificado de la CA interna).");
  }
});
