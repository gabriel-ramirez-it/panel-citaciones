// Base de datos SQLite (node:sqlite, incluido en Node 22.13+): un solo archivo, datos/panel.db.
// Guarda usuarios, sesiones, intentos de ingreso, auditoría, el documento del panel con sus últimas versiones
// y el historial de cambios por registro.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

export const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
export const log = (...a) => console.log(new Date().toISOString(), ...a);
export const fechaLocal = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

let db = null;

const MIGRACIONES = [
  // 1: esquema inicial
  `CREATE TABLE usuarios (
     id INTEGER PRIMARY KEY,
     usuario TEXT NOT NULL UNIQUE,
     nombre TEXT NOT NULL,
     rol TEXT NOT NULL,
     clave_hash TEXT NOT NULL,
     debe_cambiar INTEGER NOT NULL DEFAULT 0,
     activo INTEGER NOT NULL DEFAULT 1,
     creado INTEGER NOT NULL,
     ultimo_ingreso INTEGER
   );
   CREATE TABLE sesiones (
     token_hash TEXT PRIMARY KEY,
     usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     creada INTEGER NOT NULL,
     expira INTEGER NOT NULL,
     ultima_actividad INTEGER NOT NULL,
     ip TEXT NOT NULL DEFAULT '',
     agente TEXT NOT NULL DEFAULT ''
   );
   CREATE TABLE intentos_login (
     clave TEXT PRIMARY KEY,
     cantidad INTEGER NOT NULL,
     ultimo INTEGER NOT NULL,
     bloqueado_hasta INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE auditoria (
     id INTEGER PRIMARY KEY,
     ts INTEGER NOT NULL,
     usuario TEXT NOT NULL DEFAULT '',
     accion TEXT NOT NULL,
     detalle TEXT NOT NULL DEFAULT '',
     ip TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX auditoria_ts ON auditoria(ts);
   CREATE INDEX auditoria_usuario ON auditoria(usuario, accion);
   CREATE TABLE documentos (
     clave TEXT PRIMARY KEY,
     contenido TEXT NOT NULL,
     etag TEXT NOT NULL,
     actualizado INTEGER NOT NULL,
     usuario TEXT NOT NULL DEFAULT ''
   );
   CREATE TABLE versiones (
     id INTEGER PRIMARY KEY,
     clave TEXT NOT NULL,
     etag TEXT NOT NULL,
     contenido TEXT NOT NULL,
     ts INTEGER NOT NULL,
     usuario TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX versiones_etag ON versiones(clave, etag);
   CREATE TABLE cambios (
     id INTEGER PRIMARY KEY,
     ts INTEGER NOT NULL,
     usuario TEXT NOT NULL DEFAULT '',
     ip TEXT NOT NULL DEFAULT '',
     seccion TEXT NOT NULL,
     registro TEXT NOT NULL DEFAULT '',
     etiqueta TEXT NOT NULL DEFAULT '',
     accion TEXT NOT NULL,
     detalle TEXT NOT NULL DEFAULT '',
     fusion INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX cambios_registro ON cambios(seccion, registro);
   CREATE INDEX cambios_ts ON cambios(ts);`,
  // 2: pedidos firmados ya aplicados (servidor/pedidos.js): cada uno se aplica una sola vez
  `CREATE TABLE pedidos (
     id TEXT PRIMARY KEY,
     ts INTEGER NOT NULL,
     accion TEXT NOT NULL,
     detalle TEXT NOT NULL DEFAULT '',
     ok INTEGER NOT NULL DEFAULT 0
   );`,
  // 3: errores con código (servidor/errores.js, Dev → Errores)
  `CREATE TABLE errores (
     id INTEGER PRIMARY KEY,
     ts INTEGER NOT NULL,
     codigo TEXT NOT NULL,
     nivel TEXT NOT NULL,
     origen TEXT NOT NULL,
     usuario TEXT NOT NULL DEFAULT '',
     ip TEXT NOT NULL DEFAULT '',
     ruta TEXT NOT NULL DEFAULT '',
     mensaje TEXT NOT NULL DEFAULT '',
     detalle TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX errores_ts ON errores(ts);
   CREATE INDEX errores_codigo ON errores(codigo, ts);`,
];

export function abrirDb() {
  if (db) return db;
  fs.mkdirSync(config.datosDir, { recursive: true });
  db = new DatabaseSync(path.join(config.datosDir, "panel.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const version = db.prepare("PRAGMA user_version").get().user_version;
  for (let v = version; v < MIGRACIONES.length; v += 1) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRACIONES[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return db;
}

export function cerrarDb() {
  if (db) { try { db.close(); } catch (_) {} db = null; }
}

// Ejecuta fn dentro de una transacción (todo o nada).
export function transaccion(fn) {
  const d = abrirDb();
  d.exec("BEGIN IMMEDIATE");
  try {
    const r = fn(d);
    d.exec("COMMIT");
    return r;
  } catch (e) {
    try { d.exec("ROLLBACK"); } catch (_) {}
    throw e;
  }
}

export function auditar(usuario, accion, detalle = "", ip = "") {
  try {
    abrirDb().prepare("INSERT INTO auditoria (ts, usuario, accion, detalle, ip) VALUES (?,?,?,?,?)")
      .run(Date.now(), String(usuario || ""), String(accion), String(detalle || "").slice(0, 4000), String(ip || ""));
  } catch (e) {
    log("ERROR al escribir auditoría:", e.message);
  }
}

// Copia consistente de la base (incluye usuarios y versiones). VACUUM INTO no bloquea a los demás.
export function respaldarDb(destino) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  if (fs.existsSync(destino)) return false;
  abrirDb().prepare("VACUUM INTO ?").run(destino);
  return true;
}
