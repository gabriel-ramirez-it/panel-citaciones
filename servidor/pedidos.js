// Pedidos firmados de administración: altas y blanqueos de usuarios enviados desde la PC de desarrollo por el canal,
// sin entrar al servidor. Los firma la misma clave RSA que las actualizaciones (canal/claves/private-key.pem): quien
// tiene esa clave ya puede publicar código, así que esto no agrega ningún permiso nuevo.
//
// Formato (en la carpeta de pedidos, normalmente a locally configured orders directory):
//   <id>.json   el pedido (ver validarPedido)            <id>.sig  firma RSA-SHA256 de los bytes exactos de <id>.json
//   <id>.listo  se crea al final: recién ahí se procesa   <id>.resultado.json  lo deja el panel (ok + mensaje)
// La contraseña NUNCA viaja: el pedido trae solo el hash scrypt. La temporal queda en la PC de desarrollo.
// Cada pedido se aplica una sola vez (tabla pedidos) y vence a las 24 h de creado.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { abrirDb, auditar, log } from "./db.js";
import { config, ROLES } from "./config.js";
import { crearUsuarioConHash, blanquearConHash, desbloquear, usuarioPorLogin } from "./auth.js";
import { registrarError } from "./errores.js";

export const ID_PEDIDO = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;
export const ACCIONES = ["crear-usuario", "blanquear-clave"];
const VIGENCIA_MS = 24 * 3600 * 1000;
const TOLERANCIA_MS = 10 * 60 * 1000; // diferencia de reloj aceptada entre la PC de desarrollo y el servidor
const QUIEN = { usuario: "(canal firmado)", ip: "" };

export function validarPedido(p, ahora = Date.now()) {
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("El pedido no es un objeto.");
  if (p.formato !== 1 || p.producto !== "panel-citacion" || p.tipo !== "pedido") throw new Error("Pedido de otro producto o formato.");
  if (!ID_PEDIDO.test(String(p.id || ""))) throw new Error("Identificador de pedido inválido.");
  const creado = Date.parse(p.creado);
  if (!Number.isFinite(creado)) throw new Error("Fecha de creación inválida.");
  if (creado > ahora + TOLERANCIA_MS) throw new Error("El pedido tiene fecha futura.");
  if (ahora - creado > VIGENCIA_MS) throw new Error("El pedido venció (más de 24 h).");
  if (!ACCIONES.includes(p.accion)) throw new Error(`Acción no admitida: ${p.accion}`);
  if (typeof p.usuario !== "string" || !p.usuario) throw new Error("Falta el usuario.");
  if (!/^scrypt\$16384\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/.test(String(p.claveHash || ""))) throw new Error("Hash de contraseña inválido.");
  if (p.accion === "crear-usuario" && !ROLES.includes(p.rol)) throw new Error(`Rol inválido: ${p.rol}`);
}

// Aplica un pedido ya verificado. Devuelve el mensaje para el resultado.
async function aplicar(p) {
  if (p.accion === "crear-usuario") {
    const u = await crearUsuarioConHash({ usuario: p.usuario, nombre: p.nombre, rol: p.rol, claveHash: p.claveHash }, QUIEN);
    return `Usuario "${u.usuario}" (${u.rol}) creado. Al entrar la primera vez tiene que cambiar la contraseña.`;
  }
  await blanquearConHash(p.usuario, p.claveHash, QUIEN);
  desbloquear({ usuario: p.usuario }, QUIEN);
  return `Contraseña de "${usuarioPorLogin(p.usuario).usuario}" blanqueada y usuario desbloqueado. Se cerraron sus sesiones.`;
}

const escribirResultado = (dir, id, obj) => {
  const destino = path.join(dir, `${id}.resultado.json`);
  const tmp = destino + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ id, fecha: new Date().toISOString(), ...obj }, null, 2), "utf8");
  fs.renameSync(tmp, destino);
};

let clavePublicaCache = null;
const clavePublica = () => {
  if (clavePublicaCache) return clavePublicaCache;
  if (!config.pedidosClave) return null;
  const pem = config.pedidosClave.includes("BEGIN PUBLIC KEY") ? config.pedidosClave : fs.readFileSync(config.pedidosClave, "utf8");
  clavePublicaCache = crypto.createPublicKey(pem);
  return clavePublicaCache;
};

let procesando = false;
export async function procesarPedidos() {
  const dir = config.pedidosDir;
  if (procesando || !dir || !fs.existsSync(dir)) return;
  const clave = clavePublica();
  if (!clave) return;
  procesando = true;
  try {
    for (const marca of fs.readdirSync(dir).filter((n) => n.endsWith(".listo")).sort()) {
      const id = marca.slice(0, -".listo".length);
      const archivos = ["json", "sig", "listo"].map((e) => path.join(dir, `${id}.${e}`));
      let resultado;
      try {
        if (!ID_PEDIDO.test(id)) throw new Error("Nombre de pedido inválido.");
        const bytes = fs.readFileSync(archivos[0]);
        if (bytes.length > 8192) throw new Error("Pedido demasiado grande.");
        if (!crypto.verify("sha256", bytes, clave, fs.readFileSync(archivos[1]))) throw new Error("Firma RSA inválida: pedido rechazado.");
        const p = JSON.parse(bytes.toString("utf8"));
        validarPedido(p);
        if (p.id !== id) throw new Error("El identificador no coincide con el nombre del archivo.");
        const d = abrirDb();
        if (d.prepare("SELECT 1 FROM pedidos WHERE id = ?").get(id)) throw new Error("Este pedido ya se aplicó.");
        // se registra ANTES de aplicar: si algo falla a mitad, el mismo pedido no se puede reintentar
        d.prepare("INSERT INTO pedidos (id, ts, accion, detalle, ok) VALUES (?,?,?,?,0)").run(id, Date.now(), p.accion, `${p.usuario} ${p.rol || ""}`.trim());
        const mensaje = await aplicar(p);
        d.prepare("UPDATE pedidos SET ok = 1 WHERE id = ?").run(id);
        resultado = { ok: true, mensaje };
        log(`Pedido firmado ${id} aplicado: ${p.accion} ${p.usuario}`);
      } catch (e) {
        resultado = { ok: false, mensaje: e.message };
        registrarError({ codigo: "PED-01", mensaje: `Pedido ${id}: ${e.message}`, usuario: QUIEN.usuario });
        auditar(QUIEN.usuario, "pedido_rechazado", `${id}: ${e.message}`);
      }
      // el pedido (con el hash) no se deja en la carpeta compartida
      for (const f of archivos) { try { fs.rmSync(f, { force: true }); } catch (_) {} }
      try { escribirResultado(dir, id, resultado); } catch (e) { log(`ERROR al escribir el resultado del pedido ${id}:`, e.message); }
    }
  } catch (e) {
    log("ERROR al revisar los pedidos firmados:", e.message);
  } finally {
    procesando = false;
  }
}
