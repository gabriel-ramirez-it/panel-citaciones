// Administración de usuarios (admin y dev) y apartado Dev: actividad, sesiones abiertas, IPs y auditoría.
import { abrirDb, auditar } from "./db.js";
import { config, ROLES, NOMBRE_ROL } from "./config.js";
import {
  ErrorUsuario, crearUsuario, actualizarUsuario, blanquearClave, eliminarUsuario, usuarioPorLogin,
  listarUsuarios, devsActivos, claveTemporal, desbloquear,
} from "./auth.js";

// ---------- Usuarios ----------
// Un admin no puede ver/crear/tocar usuarios dev ni dar el rol dev; un dev puede todo.
const puedeTocar = (quien, rolObjetivo) => quien.rol === "dev" || rolObjetivo !== "dev";

export function usuariosVisibles(quien) {
  return listarUsuarios().filter((u) => puedeTocar(quien, u.rol));
}

const cuerpoUsuario = (c, nuevo) => {
  if (!c || typeof c !== "object" || Array.isArray(c)) throw new ErrorUsuario("Datos inválidos.");
  const permitidos = nuevo ? ["usuario", "nombre", "rol"] : ["nombre", "rol", "activo"];
  for (const k of Object.keys(c)) if (!permitidos.includes(k)) throw new ErrorUsuario(`Campo no permitido: ${k}`);
  if (c.nombre !== undefined && typeof c.nombre !== "string") throw new ErrorUsuario("Nombre inválido.");
  if (c.rol !== undefined && !ROLES.includes(c.rol)) throw new ErrorUsuario("Rol inválido.");
  if (c.activo !== undefined && typeof c.activo !== "boolean") throw new ErrorUsuario("Estado inválido.");
  return c;
};

// Alta: se genera una contraseña temporal que se muestra UNA vez a quien crea el usuario; al entrar la tiene que cambiar.
export async function altaUsuario(cuerpo, quien) {
  const c = cuerpoUsuario(cuerpo, true);
  if (!puedeTocar(quien, c.rol)) throw new ErrorUsuario("Solo un dev puede crear usuarios dev.", 403);
  const clave = claveTemporal();
  const u = await crearUsuario({ usuario: c.usuario, nombre: c.nombre, rol: c.rol, clave, debeCambiar: true }, quien);
  return { usuario: u, claveTemporal: clave };
}

export function modificarUsuario(login, cuerpo, quien) {
  const c = cuerpoUsuario(cuerpo, false);
  const u = usuarioPorLogin(login);
  if (!u || !puedeTocar(quien, u.rol)) throw new ErrorUsuario("No existe ese usuario.", 404);
  if (c.rol !== undefined && !puedeTocar(quien, c.rol)) throw new ErrorUsuario("Solo un dev puede dar el rol dev.", 403);
  if (u.usuario === quien.usuario && ((c.rol !== undefined && c.rol !== u.rol) || c.activo === false)) {
    throw new ErrorUsuario("No podés cambiarte el rol ni desactivarte a vos mismo.");
  }
  if (u.rol === "dev" && ((c.rol !== undefined && c.rol !== "dev") || c.activo === false) && !devsActivos(u.usuario)) {
    throw new ErrorUsuario("Tiene que quedar al menos un usuario dev activo.");
  }
  return actualizarUsuario(u.usuario, c, quien);
}

export async function blanquear(login, quien) {
  const u = usuarioPorLogin(login);
  if (!u || !puedeTocar(quien, u.rol)) throw new ErrorUsuario("No existe ese usuario.", 404);
  if (u.usuario === quien.usuario) throw new ErrorUsuario("Para cambiar tu propia contraseña usá «Cambiar contraseña».");
  const clave = claveTemporal();
  await blanquearClave(u.usuario, clave, quien, true);
  return { claveTemporal: clave };
}

export function baja(login, quien) {
  const u = usuarioPorLogin(login);
  if (!u || !puedeTocar(quien, u.rol)) throw new ErrorUsuario("No existe ese usuario.", 404);
  if (u.usuario === quien.usuario) throw new ErrorUsuario("No podés eliminar tu propio usuario.");
  if (u.rol === "dev" && u.activo && !devsActivos(u.usuario)) throw new ErrorUsuario("Tiene que quedar al menos un usuario dev activo.");
  eliminarUsuario(u.usuario, quien);
}

export const opciones = (quien) => ({
  roles: ROLES.filter((r) => puedeTocar(quien, r)).map((r) => ({ id: r, nombre: NOMBRE_ROL[r] })),
  minClave: config.minClave,
});

// ---------- Dev: actividad ----------
const corteActivas = () => Date.now() - config.sesionInactividadMinutos * 60 * 1000;

export function resumenUsuarios() {
  const d = abrirDb();
  const ahora = Date.now();
  const ses = new Map(d.prepare(`SELECT usuario_id, COUNT(*) AS n, MAX(ultima_actividad) AS ultima FROM sesiones
    WHERE expira > ? AND ultima_actividad > ? GROUP BY usuario_id`).all(ahora, corteActivas()).map((s) => [Number(s.usuario_id), s]));
  const ultIng = d.prepare("SELECT ip, ts FROM auditoria WHERE usuario = ? AND accion = 'ingreso' ORDER BY id DESC LIMIT 1");
  const ips = d.prepare("SELECT COUNT(DISTINCT ip) AS n FROM auditoria WHERE usuario = ? AND accion = 'ingreso' AND ip <> ''");
  const fallos = d.prepare("SELECT COUNT(*) AS n FROM auditoria WHERE usuario = ? AND accion = 'ingreso_fallido' AND ts > ?");
  const guardados = d.prepare("SELECT COUNT(*) AS n, MAX(ts) AS ultimo FROM auditoria WHERE usuario = ? AND accion IN ('guardado','guardado_combinado') AND ts > ?");
  return listarUsuarios().map((u) => {
    const s = ses.get(u.id);
    const ing = ultIng.get(u.usuario);
    const g = guardados.get(u.usuario, ahora - 7 * 86400000);
    return {
      ...u,
      ultimaIp: ing ? ing.ip : "",
      ipsDistintas: Number(ips.get(u.usuario).n),
      fallidos24h: Number(fallos.get(u.usuario, ahora - 86400000).n),
      sesionesAbiertas: s ? Number(s.n) : 0,
      ultimaActividad: s ? s.ultima : null,
      guardados7d: Number(g.n),
      ultimoGuardado: g.ultimo || null,
    };
  });
}

export function sesionesAbiertas(tokenHashPropio) {
  return abrirDb().prepare(`SELECT s.rowid AS id, s.token_hash, u.usuario, u.nombre, u.rol, s.ip, s.agente, s.creada, s.expira, s.ultima_actividad AS ultima
    FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.expira > ? AND s.ultima_actividad > ? ORDER BY s.ultima_actividad DESC`)
    .all(Date.now(), corteActivas())
    .map(({ token_hash: h, ...s }) => ({ ...s, id: Number(s.id), propia: h === tokenHashPropio }));
}

export function cerrarSesionAjena(id, quien) {
  const d = abrirDb();
  const s = d.prepare("SELECT s.rowid AS id, s.token_hash, s.ip, u.usuario FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.rowid = ?").get(Number(id));
  if (!s) throw new ErrorUsuario("Esa sesión ya no existe.", 404);
  if (s.token_hash === quien.tokenHash) throw new ErrorUsuario("Para cerrar tu propia sesión usá Salir.");
  d.prepare("DELETE FROM sesiones WHERE rowid = ?").run(Number(id));
  auditar(quien.usuario, "sesion_cerrada", `${s.usuario} (${s.ip || "sin IP"})`, quien.ip);
}

export function actividad({ usuario = "", accion = "", ip = "", buscar = "", limite = 100, desde = 0 } = {}) {
  const d = abrirDb();
  const f = [], v = [];
  if (usuario) { f.push("usuario = ?"); v.push(usuario); }
  if (accion) { f.push("accion = ?"); v.push(accion); }
  if (ip) { f.push("ip = ?"); v.push(ip); }
  if (buscar) { f.push("instr(lower(detalle), lower(?)) > 0"); v.push(buscar); }
  const where = f.length ? " WHERE " + f.join(" AND ") : "";
  return {
    registros: d.prepare(`SELECT id, ts, usuario, accion, detalle, ip FROM auditoria${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...v, Math.min(Number(limite) || 100, 500), Number(desde) || 0).map((r) => ({ ...r, id: Number(r.id) })),
    total: Number(d.prepare(`SELECT COUNT(*) AS n FROM auditoria${where}`).get(...v).n),
    usuarios: d.prepare("SELECT DISTINCT usuario FROM auditoria WHERE usuario <> '' ORDER BY usuario").all().map((r) => r.usuario),
    acciones: d.prepare("SELECT DISTINCT accion FROM auditoria ORDER BY accion").all().map((r) => r.accion),
    ips: d.prepare("SELECT DISTINCT ip FROM auditoria WHERE ip <> '' ORDER BY ip").all().map((r) => r.ip),
  };
}

// Por IP: qué usuarios entraron desde ahí, cuántas veces y cuándo fue la última; y fallos recientes.
export function resumenIps() {
  const d = abrirDb();
  return d.prepare(`SELECT ip, usuario, SUM(accion = 'ingreso') AS ingresos, SUM(accion = 'ingreso_fallido') AS fallidos, MAX(ts) AS ultimo
    FROM auditoria WHERE accion IN ('ingreso','ingreso_fallido') AND ip <> '' GROUP BY ip, usuario ORDER BY ultimo DESC LIMIT 500`).all()
    .map((r) => ({ ...r, ingresos: Number(r.ingresos), fallidos: Number(r.fallidos) }));
}

export function desbloquearIngreso(cuerpo, quien) {
  const usuario = typeof cuerpo?.usuario === "string" ? cuerpo.usuario.trim().slice(0, 40) : "";
  const ip = typeof cuerpo?.ip === "string" ? cuerpo.ip.trim().slice(0, 64) : "";
  desbloquear({ usuario, ip }, quien);
}
