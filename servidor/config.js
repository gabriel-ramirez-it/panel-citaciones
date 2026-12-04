// Configuración del servidor (variables de entorno, normalmente en panel.env). Ver LEEME.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const num = (v, def, min = 0) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? n : def;
};
const env = process.env;

// Roles, de más a menos permisos:
//   dev        todo + Usuarios, Historial y apartado Dev (actividad, sesiones, IPs, actualizaciones)
//   admin      edita y cambia la configuración del motor
//   supervisor arma citaciones y carga novedades
//   consulta   solo mira y exporta
export const ROLES = ["dev", "admin", "supervisor", "consulta"];
export const NOMBRE_ROL = { dev: "Dev", admin: "Administrador", supervisor: "Supervisor", consulta: "Consulta" };
export const PUEDE = {
  escribir: (rol) => rol === "dev" || rol === "admin" || rol === "supervisor",
  // Usuarios e Historial: solo dev (pedido del 12/11/2026)
  usuarios: (rol) => rol === "dev",
  historial: (rol) => rol === "dev",
  // feriados, ventanas de franja y umbrales del motor (data.config)
  configurar: (rol) => rol === "dev" || rol === "admin",
  dev: (rol) => rol === "dev",
};

export const config = {
  puerto: num(env.PORT, 8080, 1),
  host: env.HOST || "127.0.0.1",
  hosts: new Set((env.PANEL_HOSTS || "localhost,127.0.0.1,[::1]").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)),
  hostsDefinidos: !!env.PANEL_HOSTS,
  proxy: env.PANEL_PROXY === "1",
  datosDir: path.resolve(env.DATOS_DIR || path.join(RAIZ, "datos")),
  respaldosDias: num(env.RESPALDOS_DIAS, 90, 1),
  respaldosMinutos: num(env.RESPALDOS_MINUTOS, 15, 1),
  respaldosHoras: num(env.RESPALDOS_HORAS, 48, 1),
  copiaDir: env.RESPALDOS_COPIA_DIR ? path.resolve(env.RESPALDOS_COPIA_DIR) : "",
  maxBytes: num(env.MAX_MB, 5, 1) * 1024 * 1024,
  // versiones completas que se guardan para poder combinar guardados simultáneos
  versionesMax: num(env.VERSIONES_MAX, 300, 20),
  versionesHoras: num(env.VERSIONES_HORAS, 48, 1),
  // sesiones e ingreso
  sesionHoras: num(env.SESION_HORAS, 12, 1),
  sesionInactividadMinutos: num(env.SESION_INACTIVIDAD_MINUTOS, 120, 5),
  // mínimo de caracteres; además siempre se exige mayúscula, número y símbolo (auth.js)
  minClave: num(env.MIN_CLAVE, 6, 6),
  maxIntentos: num(env.MAX_INTENTOS, 5, 3),
  bloqueoMinutos: num(env.BLOQUEO_MINUTOS, 15, 1),
  // HTTPS nativo (certificado de la CA interna). Sin esto, HTTP (detrás de un proxy HTTPS o solo en la red interna).
  httpsPfx: env.HTTPS_PFX || "",
  httpsPfxClave: env.HTTPS_PFX_CLAVE || "",
  httpsCert: env.HTTPS_CERT || "",
  httpsKey: env.HTTPS_KEY || "",
  cookieSegura: env.COOKIE_SEGURA === "1",
  // Strict-Transport-Security: apagado salvo PANEL_HSTS=1 (afecta a todos los puertos del servidor, también TallerPro)
  hsts: env.PANEL_HSTS === "1",
  // apartado Dev > Actualizaciones: solo en la copia de desarrollo (con node_modules/esbuild); 0 = apagado, 1 = forzado
  actualizaciones: env.ACTUALIZACIONES || "",
  canalDir: path.resolve(env.CANAL_DIR || path.join(RAIZ, "canal")),
  // pedidos firmados (altas/blanqueos de usuarios por el canal, servidor/pedidos.js). En producción los datos vienen de
  // servidor/canal-pedidos.json, que agrega canal/publicar.mjs al paquete; sin eso (copia de desarrollo) está apagado.
  ...(() => {
    let f = {};
    try { f = JSON.parse(fs.readFileSync(path.join(RAIZ, "servidor", "canal-pedidos.json"), "utf8")); } catch (_) {}
    return { pedidosDir: env.PEDIDOS_DIR || f.carpeta || "", pedidosClave: env.PEDIDOS_CLAVE || f.clavePublica || "" };
  })(),
};
config.https = !!(config.httpsPfx || (config.httpsCert && config.httpsKey));
config.cookieNombre = config.https || config.cookieSegura ? "__Host-panel_sesion" : "panel_sesion";

// Claves de datos que usa el panel. ":data" es el documento principal (con versiones y fusión).
export const CLAVE_PRINCIPAL = "citacion-panel:data";
export const CLAVES_PERMITIDAS = new Set([CLAVE_PRINCIPAL, "citacion-panel:bk1", "citacion-panel:pre-v3", "citacion-panel:conflicto"]);
