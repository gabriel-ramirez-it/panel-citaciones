// Usuarios, contraseñas (scrypt asíncrono), sesiones con cookie y límite persistente de intentos de ingreso.
// (Mismo diseño que TallerPro: docs/AUTENTICACION-SEGURA.md de ese proyecto.)
import crypto from "node:crypto";
import { abrirDb, sha256, auditar } from "./db.js";
import { config, ROLES } from "./config.js";

export class ErrorUsuario extends Error {
  constructor(mensaje, estado = 400) { super(mensaje); this.estado = estado; }
}

// ---------- Contraseñas ----------
const SCRYPT_N = 16384;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
// Hash de relleno: si el usuario no existe se calcula igual, así el tiempo de respuesta no revela qué usuarios existen.
export const HASH_FALSO = "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const scrypt = (clave, sal, largo, opciones) =>
  new Promise((resolve, reject) => crypto.scrypt(clave, sal, largo, opciones, (e, r) => (e ? reject(e) : resolve(r))));

// al menos una mayúscula, un número y un símbolo (cualquier cosa que no sea letra ni número)
export const cumpleComplejidad = (clave) => /\p{Lu}/u.test(clave) && /\p{N}/u.test(clave) && /[^\p{L}\p{N}]/u.test(clave);

export function validarClaveNueva(clave, usuario = "") {
  if (typeof clave !== "string" || clave.length < config.minClave) throw new ErrorUsuario(`La contraseña tiene que tener al menos ${config.minClave} caracteres.`);
  if (clave.length > 200) throw new ErrorUsuario("La contraseña es demasiado larga.");
  if (!cumpleComplejidad(clave)) throw new ErrorUsuario("La contraseña tiene que tener al menos una mayúscula, un número y un símbolo.");
  if (usuario && clave.toLowerCase().includes(String(usuario).toLowerCase())) throw new ErrorUsuario("La contraseña no puede contener el nombre de usuario.");
}

export async function hashClave(clave) {
  const sal = crypto.randomBytes(16);
  const h = await scrypt(clave, sal, 32, { N: SCRYPT_N, r: 8, p: 1, maxmem: SCRYPT_MAXMEM });
  return `scrypt$${SCRYPT_N}$${sal.toString("base64")}$${h.toString("base64")}`;
}

export async function verificarClave(clave, guardado) {
  try {
    const [alg, N, sal, hash] = String(guardado).split("$");
    if (alg !== "scrypt") return false;
    const costo = Number(N);
    if (!Number.isInteger(costo) || costo < 16384 || costo > 1048576 || (costo & (costo - 1)) !== 0) return false;
    const bSal = Buffer.from(sal, "base64");
    const esperado = Buffer.from(hash, "base64");
    if (bSal.length < 16 || esperado.length < 16 || esperado.length > 64) return false;
    const h = await scrypt(String(clave), bSal, esperado.length, { N: costo, r: 8, p: 1, maxmem: Math.max(SCRYPT_MAXMEM, 128 * costo * 8 + 1024 * 1024) });
    return crypto.timingSafeEqual(h, esperado);
  } catch (_) {
    return false;
  }
}

// Contraseña temporal legible (sin caracteres que se confunden), para altas y blanqueos.
export function claveTemporal(largo = 16) {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  // los guiones cuentan como símbolo; se repite hasta que tenga mayúscula y número (así cumple la regla)
  for (;;) {
    let s = "";
    for (let i = 0; i < largo; i += 1) s += abc[crypto.randomInt(abc.length)];
    s = s.replace(/(.{4})(?=.)/g, "$1-");
    if (cumpleComplejidad(s)) return s;
  }
}

// ---------- Usuarios ----------
export const filaPublica = (u) => ({
  id: Number(u.id), usuario: u.usuario, nombre: u.nombre, rol: u.rol, activo: !!u.activo,
  debeCambiar: !!u.debe_cambiar, creado: u.creado, ultimoIngreso: u.ultimo_ingreso || null,
});

export const usuarioPorLogin = (usuario) =>
  abrirDb().prepare("SELECT * FROM usuarios WHERE usuario = ?").get(String(usuario || "").trim().toLowerCase()) || null;

export const cantidadUsuarios = () => Number(abrirDb().prepare("SELECT COUNT(*) AS n FROM usuarios").get().n);

const validarLogin = (usuario) => {
  usuario = String(usuario || "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,40}$/.test(usuario)) throw new ErrorUsuario("El usuario tiene que tener de 2 a 40 caracteres: letras, números, punto, guion o guion bajo.");
  return usuario;
};
const validarNombre = (nombre, usuario) => {
  nombre = String(nombre ?? "").trim() || usuario;
  if (nombre.length > 80) throw new ErrorUsuario("El nombre no puede superar 80 caracteres.");
  return nombre;
};
const validarRol = (rol) => {
  if (!ROLES.includes(rol)) throw new ErrorUsuario(`El rol tiene que ser: ${ROLES.join(", ")}.`);
  return rol;
};

// quien = { usuario, ip } de quien hace el cambio (para la auditoría). "(consola)" desde la línea de comandos.
export const CONSOLA = { usuario: "(consola)", ip: "" };

export async function crearUsuario({ usuario, nombre, rol, clave, debeCambiar = true }, quien = CONSOLA) {
  usuario = validarLogin(usuario);
  validarRol(rol);
  nombre = validarNombre(nombre, usuario);
  validarClaveNueva(clave, usuario);
  if (usuarioPorLogin(usuario)) throw new ErrorUsuario("Ya existe un usuario con ese nombre.");
  return insertarUsuario(usuario, nombre, rol, await hashClave(clave), debeCambiar, quien);
}

function insertarUsuario(usuario, nombre, rol, h, debeCambiar, quien) {
  abrirDb().prepare("INSERT INTO usuarios (usuario, nombre, rol, clave_hash, debe_cambiar, activo, creado) VALUES (?,?,?,?,?,1,?)")
    .run(usuario, nombre, rol, h, debeCambiar ? 1 : 0, Date.now());
  auditar(quien.usuario, "usuario_creado", `${usuario} (${rol})`, quien.ip);
  return filaPublica(usuarioPorLogin(usuario));
}

// Pedidos firmados (servidor/pedidos.js): la contraseña llega ya hasheada y siempre como temporal.
export function crearUsuarioConHash({ usuario, nombre, rol, claveHash }, quien) {
  usuario = validarLogin(usuario);
  validarRol(rol);
  nombre = validarNombre(nombre, usuario);
  if (usuarioPorLogin(usuario)) throw new ErrorUsuario("Ya existe un usuario con ese nombre.");
  return insertarUsuario(usuario, nombre, rol, claveHash, true, quien);
}
export function blanquearConHash(usuario, claveHash, quien) {
  const u = usuarioPorLogin(usuario);
  if (!u) throw new ErrorUsuario("No existe ese usuario.", 404);
  abrirDb().prepare("UPDATE usuarios SET clave_hash = ?, debe_cambiar = 1 WHERE id = ?").run(claveHash, u.id);
  abrirDb().prepare("DELETE FROM sesiones WHERE usuario_id = ?").run(u.id);
  auditar(quien.usuario, "clave_blanqueada", u.usuario, quien.ip);
}

// Cambia nombre, rol o estado. Si cambia el rol o se desactiva, se cierran sus sesiones (el permiso nuevo rige ya).
export function actualizarUsuario(usuario, cambios, quien = CONSOLA) {
  const u = usuarioPorLogin(usuario);
  if (!u) throw new ErrorUsuario("No existe ese usuario.", 404);
  const rol = cambios.rol === undefined ? u.rol : validarRol(cambios.rol);
  const nombre = cambios.nombre === undefined ? u.nombre : validarNombre(cambios.nombre, u.usuario);
  const activo = cambios.activo === undefined ? !!u.activo : !!cambios.activo;
  const detalle = [];
  if (nombre !== u.nombre) detalle.push(`nombre: ${u.nombre} → ${nombre}`);
  if (rol !== u.rol) detalle.push(`rol: ${u.rol} → ${rol}`);
  if (activo !== !!u.activo) detalle.push(activo ? "activado" : "desactivado");
  if (!detalle.length) return false;
  abrirDb().prepare("UPDATE usuarios SET nombre = ?, rol = ?, activo = ? WHERE id = ?").run(nombre, rol, activo ? 1 : 0, u.id);
  if (rol !== u.rol || !activo) abrirDb().prepare("DELETE FROM sesiones WHERE usuario_id = ?").run(u.id);
  auditar(quien.usuario, "usuario_modificado", `${u.usuario}: ${detalle.join("; ")}`, quien.ip);
  return true;
}

// Blanqueo por un admin/dev (o la consola): contraseña nueva, cierra sus sesiones y le pide cambiarla al entrar.
export async function blanquearClave(usuario, clave, quien = CONSOLA, debeCambiar = true) {
  const u = usuarioPorLogin(usuario);
  if (!u) throw new ErrorUsuario("No existe ese usuario.", 404);
  validarClaveNueva(clave, u.usuario);
  const h = await hashClave(clave);
  abrirDb().prepare("UPDATE usuarios SET clave_hash = ?, debe_cambiar = ? WHERE id = ?").run(h, debeCambiar ? 1 : 0, u.id);
  abrirDb().prepare("DELETE FROM sesiones WHERE usuario_id = ?").run(u.id);
  auditar(quien.usuario, "clave_blanqueada", u.usuario, quien.ip);
}

// Cambio de la propia contraseña (pide la actual). Cierra las otras sesiones de ese usuario.
export async function cambiarClavePropia(usuarioId, actual, nueva, tokenHashPropio, ip) {
  const u = abrirDb().prepare("SELECT * FROM usuarios WHERE id = ?").get(usuarioId);
  if (!u) throw new ErrorUsuario("No existe ese usuario.", 404);
  if (!(await verificarClave(actual, u.clave_hash))) throw new ErrorUsuario("La contraseña actual no es correcta.", 403);
  validarClaveNueva(nueva, u.usuario);
  if (await verificarClave(nueva, u.clave_hash)) throw new ErrorUsuario("La contraseña nueva tiene que ser distinta de la actual.");
  const h = await hashClave(nueva);
  abrirDb().prepare("UPDATE usuarios SET clave_hash = ?, debe_cambiar = 0 WHERE id = ?").run(h, u.id);
  abrirDb().prepare("DELETE FROM sesiones WHERE usuario_id = ? AND token_hash <> ?").run(u.id, tokenHashPropio);
  auditar(u.usuario, "clave_cambiada", "", ip);
}

export function eliminarUsuario(usuario, quien = CONSOLA) {
  const u = usuarioPorLogin(usuario);
  if (!u) throw new ErrorUsuario("No existe ese usuario.", 404);
  abrirDb().prepare("DELETE FROM usuarios WHERE id = ?").run(u.id);
  auditar(quien.usuario, "usuario_eliminado", `${u.usuario} (${u.nombre}; ${u.rol})`, quien.ip);
}

export function listarUsuarios() {
  return abrirDb().prepare("SELECT * FROM usuarios ORDER BY CASE rol WHEN 'dev' THEN 0 WHEN 'admin' THEN 1 WHEN 'supervisor' THEN 2 ELSE 3 END, nombre").all().map(filaPublica);
}

export const devsActivos = (excepto = "") =>
  Number(abrirDb().prepare("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'dev' AND activo = 1 AND usuario <> ?").get(excepto).n);

// ---------- Sesiones ----------
export function crearSesion(usuarioId, ip, agente) {
  const token = crypto.randomBytes(32).toString("base64url");
  const ahora = Date.now();
  abrirDb().prepare("INSERT INTO sesiones (token_hash, usuario_id, creada, expira, ultima_actividad, ip, agente) VALUES (?,?,?,?,?,?,?)")
    .run(sha256(token), usuarioId, ahora, ahora + config.sesionHoras * 3600 * 1000, ahora, ip || "", String(agente || "").slice(0, 200));
  abrirDb().prepare("UPDATE usuarios SET ultimo_ingreso = ? WHERE id = ?").run(ahora, usuarioId);
  return token;
}

// Devuelve la sesión (con el usuario) o null si no existe, venció o el usuario está desactivado.
// `actividad` = false para pedidos automáticos (el chequeo de cambios cada 30 s), que no deben mantener viva la sesión.
export function sesionDeToken(token, actividad = true) {
  if (!token) return null;
  const d = abrirDb();
  const h = sha256(token);
  const s = d.prepare("SELECT s.token_hash, s.creada, s.expira, s.ultima_actividad, s.ip AS sesion_ip, u.* FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ?").get(h);
  if (!s) return null;
  const ahora = Date.now();
  const inactiva = ahora - s.ultima_actividad > config.sesionInactividadMinutos * 60 * 1000;
  if (s.expira <= ahora || inactiva || !s.activo) {
    d.prepare("DELETE FROM sesiones WHERE token_hash = ?").run(h);
    return null;
  }
  // la actividad se registra como mucho una vez por minuto; el vencimiento absoluto nunca se extiende
  if (actividad && ahora - s.ultima_actividad >= 60 * 1000) d.prepare("UPDATE sesiones SET ultima_actividad = ? WHERE token_hash = ?").run(ahora, h);
  return {
    id: Number(s.id), usuario: s.usuario, nombre: s.nombre, rol: s.rol, debeCambiar: !!s.debe_cambiar,
    tokenHash: h, expira: s.expira,
  };
}

export const cerrarSesion = (token) => { if (token) abrirDb().prepare("DELETE FROM sesiones WHERE token_hash = ?").run(sha256(token)); };

export function limpiarSesionesVencidas() {
  const ahora = Date.now();
  abrirDb().prepare("DELETE FROM sesiones WHERE expira <= ? OR ultima_actividad <= ?").run(ahora, ahora - config.sesionInactividadMinutos * 60 * 1000);
}

// ---------- Intentos de ingreso (persisten en SQLite: reiniciar no borra un bloqueo) ----------
const ventana = () => config.bloqueoMinutos * 60 * 1000;
const claveIntento = (tipo, valor) => `${tipo}:${sha256(String(valor || "").trim().toLowerCase())}`;

function registrarEnClave(clave, maximo, ahora) {
  const d = abrirDb();
  const a = d.prepare("SELECT cantidad, ultimo, bloqueado_hasta FROM intentos_login WHERE clave = ?").get(clave);
  const terminado = a && a.bloqueado_hasta > 0 && a.bloqueado_hasta <= ahora;
  const vencido = !a || terminado || ahora - a.ultimo > ventana();
  const cantidad = (vencido ? 0 : a.cantidad) + 1;
  const hasta = cantidad >= maximo ? ahora + ventana() : vencido ? 0 : a.bloqueado_hasta;
  d.prepare(`INSERT INTO intentos_login (clave, cantidad, ultimo, bloqueado_hasta) VALUES (?,?,?,?)
    ON CONFLICT(clave) DO UPDATE SET cantidad = excluded.cantidad, ultimo = excluded.ultimo, bloqueado_hasta = excluded.bloqueado_hasta`)
    .run(clave, cantidad, ahora, hasta);
}

// minutos que faltan si el usuario o la IP están bloqueados; 0 si no
export function estaBloqueado(ip, usuario) {
  const ahora = Date.now();
  for (const clave of [claveIntento("usuario", usuario), claveIntento("ip", ip)]) {
    const r = abrirDb().prepare("SELECT bloqueado_hasta FROM intentos_login WHERE clave = ?").get(clave);
    if (r && r.bloqueado_hasta > ahora) return Math.ceil((r.bloqueado_hasta - ahora) / 60000);
  }
  return 0;
}

export function registrarFallo(ip, usuario) {
  const ahora = Date.now();
  registrarEnClave(claveIntento("usuario", usuario), config.maxIntentos, ahora);
  registrarEnClave(claveIntento("ip", ip), config.maxIntentos * 4, ahora);
}

export const registrarExito = (ip, usuario) =>
  abrirDb().prepare("DELETE FROM intentos_login WHERE clave IN (?,?)").run(claveIntento("usuario", usuario), claveIntento("ip", ip));

export function desbloquear({ usuario, ip }, quien = CONSOLA) {
  const claves = [];
  if (usuario) claves.push(claveIntento("usuario", usuario));
  if (ip) claves.push(claveIntento("ip", ip));
  if (!claves.length) throw new ErrorUsuario("Indicá un usuario o una IP.");
  for (const c of claves) abrirDb().prepare("DELETE FROM intentos_login WHERE clave = ?").run(c);
  auditar(quien.usuario, "ingreso_desbloqueado", [usuario && `usuario=${usuario}`, ip && `ip=${ip}`].filter(Boolean).join(" "), quien.ip);
}

export function limpiarIntentosViejos() {
  const ahora = Date.now();
  abrirDb().prepare("DELETE FROM intentos_login WHERE bloqueado_hasta <= ? AND ultimo <= ?").run(ahora, ahora - ventana() * 2);
}

// Ingreso: valida usuario/clave con límite de intentos. Devuelve { token, sesion } o lanza ErrorUsuario.
export async function ingresar(usuario, clave, ip, agente) {
  usuario = String(usuario || "").trim().toLowerCase();
  const min = estaBloqueado(ip, usuario);
  if (min) {
    auditar(usuario, "ingreso_bloqueado", `faltan ${min} min`, ip);
    throw new ErrorUsuario(`Demasiados intentos fallidos. Probá de nuevo en ${min} minuto${min === 1 ? "" : "s"}.`, 429);
  }
  const u = usuario ? usuarioPorLogin(usuario) : null;
  const ok = await verificarClave(String(clave || ""), u ? u.clave_hash : HASH_FALSO);
  if (!u || !ok || !u.activo) {
    registrarFallo(ip, usuario);
    auditar(usuario, "ingreso_fallido", !u ? "usuario inexistente" : !ok ? "contraseña incorrecta" : "usuario desactivado", ip);
    throw new ErrorUsuario("Usuario o contraseña incorrectos.", 401);
  }
  registrarExito(ip, usuario);
  const token = crearSesion(u.id, ip, agente);
  auditar(u.usuario, "ingreso", String(agente || "").slice(0, 160), ip);
  return { token, sesion: sesionDeToken(token) };
}
