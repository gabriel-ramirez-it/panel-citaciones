// Pruebas de punta a punta del servidor: arranca server.js en un puerto libre con una carpeta de datos temporal
// y datos SINTÉTICOS (nunca toca datos/ ni panel.env).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "panel-prueba-"));
const CLAVE_DEV = "prueba-dev-" + Math.random().toString(36).slice(2) + "-X9";
let BASE = "";
let proc = null;
let salida = "";

const puertoLibre = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
});

before(async () => {
  const puerto = await puertoLibre();
  BASE = `http://127.0.0.1:${puerto}`;
  const env = { ...process.env, PORT: String(puerto), HOST: "127.0.0.1", DATOS_DIR: DIR, ADMIN_USUARIO: "dev1", ADMIN_CLAVE: CLAVE_DEV, ADMIN_ROL: "dev", MAX_INTENTOS: "5", CANAL_DIR: path.join(DIR, "canal") };
  for (const k of ["PANEL_USUARIO", "PANEL_CLAVE", "PANEL_HOSTS", "HTTPS_PFX", "PANEL_SIN_CLAVE"]) delete env[k];
  // datos de referencia sintéticos: el servidor los importa al arrancar y mueve el archivo
  fs.writeFileSync(path.join(DIR, "semilla.json"), JSON.stringify({ formato: 1, personal: [["CH1", "Persona A"]], legajoPorCodigo: { CH1: 1001 } }));
  proc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.js"], { cwd: RAIZ, env, windowsHide: true });
  proc.stdout.on("data", (c) => { salida += c; });
  proc.stderr.on("data", (c) => { salida += c; });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(BASE + "/salud")).ok) return; } catch (_) {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("El servidor no arrancó:\n" + salida);
});
after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) {}
});

// Cliente mínimo con cookie de sesión
function cliente() {
  let cookie = "";
  const pedir = async (ruta, { method = "GET", body, headers = {}, json = true } = {}) => {
    const h = { ...headers };
    if (cookie) h.Cookie = cookie;
    if (body !== undefined && json && !h["Content-Type"]) h["Content-Type"] = "application/json";
    if (method !== "GET" && !("Origin" in h)) h.Origin = BASE;
    const r = await fetch(BASE + ruta, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), redirect: "manual" });
    const sc = r.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0].endsWith("=") ? "" : sc.split(";")[0];
    const txt = await r.text();
    let datos = null;
    try { datos = txt ? JSON.parse(txt) : null; } catch (_) {}
    return { status: r.status, headers: r.headers, txt, datos };
  };
  return { pedir, ingresar: (usuario, clave) => pedir("/api/sesion", { method: "POST", body: { usuario, clave } }) };
}

const docInicial = {
  version: 3,
  personal: [
    { id: 1, codigo: "CH1", nombre: "Persona A", estado: "Presente", nota: "" },
    { id: 2, codigo: "CH2", nombre: "Persona B", estado: "Presente", nota: "" },
  ],
  flota: [],
  citaciones: [],
};
const KV = "/api/kv/citacion-panel%3Adata";

const dev = cliente();
let etag0 = "";

test("salud, host y acceso sin sesión", async () => {
  assert.equal((await fetch(BASE + "/salud")).status, 200);
  assert.equal((await fetch(BASE + "/", { redirect: "manual" })).headers.get("location"), "/login");
  assert.equal((await fetch(BASE + "/login")).status, 200);
  assert.equal((await fetch(BASE + "/app.js")).status, 401);
  assert.equal((await fetch(BASE + KV)).status, 401);
  // fetch no deja cambiar Host: se usa node:http (DNS rebinding)
  const conHost = await new Promise((resolve, reject) => {
    http.get(BASE + "/", { headers: { Host: "malo.example" } }, (r) => { r.resume(); resolve(r.statusCode); }).on("error", reject);
  });
  assert.equal(conHost, 421);
});

test("ingreso: clave incorrecta y correcta", async () => {
  const c = cliente();
  assert.equal((await c.ingresar("dev1", "incorrecta-123456")).status, 401);
  assert.equal((await c.ingresar("nadie", "incorrecta-123456")).status, 401);
  const r = await dev.ingresar("dev1", CLAVE_DEV);
  assert.equal(r.status, 200);
  assert.equal(r.datos.rol, "dev");
  assert.equal(r.datos.permisos.dev, true);
  assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  assert.equal((await dev.pedir("/")).status, 200);
});

test("datos de referencia: importados al arrancar, solo con sesión y de solo lectura", async () => {
  assert.equal(fs.existsSync(path.join(DIR, "semilla.json")), false);
  assert.ok(fs.readdirSync(path.join(DIR, "importado-a-sqlite")).some((n) => n.startsWith("semilla_")));
  assert.equal((await fetch(BASE + "/api/semilla")).status, 401);
  const r = await dev.pedir("/api/semilla");
  assert.equal(r.status, 200);
  assert.deepEqual(r.datos.personal, [["CH1", "Persona A"]]);
  assert.equal(r.datos.legajoPorCodigo.CH1, 1001);
  // no se puede escribir por la API de datos
  assert.equal((await dev.pedir("/api/kv/citacion-panel%3Asemilla", { method: "PUT", body: {}, headers: { "If-None-Match": "*" } })).status, 404);
  assert.equal((await dev.pedir("/api/semilla", { method: "PUT", body: {} })).status, 404);
});

test("guardar: primer guardado, If-Match obligatorio, ETag y 304", async () => {
  assert.equal((await dev.pedir(KV)).status, 404);
  const r = await dev.pedir(KV, { method: "PUT", body: docInicial, headers: { "If-None-Match": "*" } });
  assert.equal(r.status, 204);
  etag0 = r.headers.get("etag");
  assert.ok(etag0);
  assert.equal((await dev.pedir(KV, { method: "PUT", body: docInicial })).status, 428);
  const g = await dev.pedir(KV);
  assert.equal(g.status, 200);
  assert.equal(g.headers.get("etag"), etag0);
  assert.equal((await dev.pedir(KV, { headers: { "If-None-Match": etag0 } })).status, 304);
});

test("dos personas guardan a la vez cosas distintas: se combinan", async () => {
  const a = structuredClone(docInicial); a.personal[0].nota = "nota de A";
  const b = structuredClone(docInicial); b.personal[1].estado = "Vacaciones";
  const ra = await dev.pedir(KV, { method: "PUT", body: a, headers: { "If-Match": etag0 } });
  assert.equal(ra.status, 204);
  const rb = await dev.pedir(KV, { method: "PUT", body: b, headers: { "If-Match": etag0 } }); // B todavía tenía la versión 0
  assert.equal(rb.status, 200);
  assert.equal(rb.headers.get("x-panel-fusion"), "1");
  assert.equal(rb.datos.personal[0].nota, "nota de A");
  assert.equal(rb.datos.personal[1].estado, "Vacaciones");
  const g = await dev.pedir(KV);
  assert.deepEqual(g.datos, rb.datos);
});

test("si cambian el mismo campo, es conflicto y no se pisa nada", async () => {
  const g = await dev.pedir(KV);
  const et = g.headers.get("etag");
  const a = structuredClone(g.datos); a.personal[0].estado = "Licencia";
  const b = structuredClone(g.datos); b.personal[0].estado = "Enfermo";
  assert.equal((await dev.pedir(KV, { method: "PUT", body: a, headers: { "If-Match": et } })).status, 204);
  const rb = await dev.pedir(KV, { method: "PUT", body: b, headers: { "If-Match": et } });
  assert.equal(rb.status, 409);
  assert.match(rb.datos.conflictos[0], /Personal › CH1 Persona A › estado/);
  assert.equal((await dev.pedir(KV)).datos.personal[0].estado, "Licencia");
});

test("historial por registro", async () => {
  const h = await dev.pedir("/api/historial?seccion=personal&registro=2");
  assert.equal(h.status, 200);
  assert.ok(h.datos.registros.some((r) => /estado: Presente → Vacaciones/.test(r.detalle) && r.fusion && r.usuario === "dev1"));
});

test("CSRF: escritura desde otro origen se rechaza", async () => {
  const r = await dev.pedir(KV, { method: "PUT", body: docInicial, headers: { Origin: "http://malo.example", "If-Match": etag0 } });
  assert.equal(r.status, 403);
});

let claveConsulta = "";
test("alta de usuario con contraseña temporal; consulta no puede guardar", async () => {
  const r = await dev.pedir("/api/usuarios", { method: "POST", body: { usuario: "lectora", nombre: "Lectora", rol: "consulta" } });
  assert.equal(r.status, 201);
  claveConsulta = r.datos.claveTemporal;
  const c = cliente();
  const ing = await c.ingresar("lectora", claveConsulta);
  assert.equal(ing.status, 200);
  assert.equal(ing.datos.debeCambiar, true);
  assert.equal((await c.pedir(KV)).status, 403); // primero tiene que cambiar la contraseña
  assert.equal((await c.pedir("/api/sesion/clave", { method: "POST", body: { actual: claveConsulta, nueva: "corta" } })).status, 400);
  for (const mala of ["abc123", "Abcdef1", "abcde-1", "ABCDE-x"]) { // falta símbolo / símbolo / mayúscula / número
    assert.equal((await c.pedir("/api/sesion/clave", { method: "POST", body: { actual: claveConsulta, nueva: mala } })).status, 400, mala);
  }
  const nueva = "Ab1-xy"; // 6 caracteres con mayúscula, número y símbolo alcanza
  assert.equal((await c.pedir("/api/sesion/clave", { method: "POST", body: { actual: claveConsulta, nueva } })).status, 200);
  assert.equal((await c.pedir(KV)).status, 200);
  const g = await c.pedir(KV);
  assert.equal((await c.pedir(KV, { method: "PUT", body: g.datos, headers: { "If-Match": g.headers.get("etag") } })).status, 403);
  assert.equal((await c.pedir("/api/usuarios")).status, 403);
  assert.equal((await c.pedir("/api/dev/actividad")).status, 403);
  assert.equal((await c.pedir("/api/historial")).status, 403);
});

test("Usuarios e Historial son solo del dev: un admin no los ve ni los usa", async () => {
  const r = await dev.pedir("/api/usuarios", { method: "POST", body: { usuario: "jefa", nombre: "Jefa", rol: "admin" } });
  assert.equal(r.status, 201);
  const c = cliente();
  await c.ingresar("jefa", r.datos.claveTemporal);
  assert.equal((await c.pedir("/api/sesion/clave", { method: "POST", body: { actual: r.datos.claveTemporal, nueva: "Clave-de-jefa-2026" } })).status, 400); // contiene el usuario
  assert.equal((await c.pedir("/api/sesion/clave", { method: "POST", body: { actual: r.datos.claveTemporal, nueva: "Clave-administradora-2026" } })).status, 200);
  const ses = (await c.pedir("/api/sesion")).datos;
  assert.equal(ses.permisos.usuarios, false);
  assert.equal(ses.permisos.historial, false);
  assert.equal(ses.permisos.escribir, true);
  assert.equal((await c.pedir("/api/usuarios")).status, 403);
  assert.equal((await c.pedir("/api/usuarios", { method: "POST", body: { usuario: "otro", rol: "consulta" } })).status, 403);
  assert.equal((await c.pedir("/api/usuarios/dev1", { method: "PATCH", body: { activo: false } })).status, 403);
  assert.equal((await c.pedir("/api/historial")).status, 403);
  assert.equal((await c.pedir("/api/dev/usuarios")).status, 403);
  const p = (await dev.pedir("/api/sesion")).datos.permisos;
  assert.equal(p.usuarios && p.historial, true);
});

test("configuración: solo admin y dev la cambian; un supervisor guarda lo suyo sin tocarla", async () => {
  const r = await dev.pedir("/api/usuarios", { method: "POST", body: { usuario: "supervisora", nombre: "Supervisora", rol: "supervisor" } });
  assert.equal(r.status, 201);
  const sup = cliente();
  await sup.ingresar("supervisora", r.datos.claveTemporal);
  assert.equal((await sup.pedir("/api/sesion/clave", { method: "POST", body: { actual: r.datos.claveTemporal, nueva: "Clave-supervision-2026" } })).status, 200);
  const ses = await sup.pedir("/api/sesion");
  assert.equal(ses.datos.permisos.configurar, false);
  assert.equal((await dev.pedir("/api/sesion")).datos.permisos.configurar, true);

  // el supervisor no puede agregar ni cambiar la configuración
  let g = await sup.pedir(KV);
  const conConfig = { ...g.datos, config: { umbrales: { maxDifMin: 60 } } };
  const r1 = await sup.pedir(KV, { method: "PUT", body: conConfig, headers: { "If-Match": g.headers.get("etag") } });
  assert.equal(r1.status, 403);
  assert.equal(r1.datos.config, true);
  // el dev sí
  const r2 = await dev.pedir(KV, { method: "PUT", body: conConfig, headers: { "If-Match": g.headers.get("etag") } });
  assert.equal(r2.status, 204);
  const etagConConfig = r2.headers.get("etag");
  // el supervisor guarda otra cosa con la versión que tiene la configuración: se acepta
  g = await sup.pedir(KV);
  const otro = structuredClone(g.datos); otro.personal[1].nota = "de la supervisora";
  assert.equal((await sup.pedir(KV, { method: "PUT", body: otro, headers: { "If-Match": etagConConfig } })).status, 204);
  // mientras el supervisor tiene una versión abierta, el dev cambia la configuración: al guardar se combina y no se pierde
  g = await sup.pedir(KV);
  const etagSup = g.headers.get("etag");
  const cfgNueva = { ...g.datos, config: { umbrales: { maxDifMin: 90 } } };
  assert.equal((await dev.pedir(KV, { method: "PUT", body: cfgNueva, headers: { "If-Match": etagSup } })).status, 204);
  const suyo = structuredClone(g.datos); suyo.personal[0].nota = "otra nota";
  const r3 = await sup.pedir(KV, { method: "PUT", body: suyo, headers: { "If-Match": etagSup } });
  assert.equal(r3.status, 200);
  assert.equal(r3.datos.config.umbrales.maxDifMin, 90);
  assert.equal(r3.datos.personal[0].nota, "otra nota");
  // y queda en el historial como Configuración
  const h = await dev.pedir("/api/historial?seccion=config");
  assert.equal(h.status, 200);
  assert.ok(h.datos.registros.length >= 1);
});

test("apartado dev: usuarios, sesiones, IPs y actividad", async () => {
  const u = await dev.pedir("/api/dev/usuarios");
  assert.equal(u.status, 200);
  assert.ok(u.datos.usuarios.find((x) => x.usuario === "dev1").sesionesAbiertas >= 1);
  const s = await dev.pedir("/api/dev/sesiones");
  assert.ok(s.datos.sesiones.some((x) => x.propia && x.ip === "127.0.0.1"));
  const ips = await dev.pedir("/api/dev/ips");
  assert.ok(ips.datos.ips.some((x) => x.ip === "127.0.0.1" && x.usuario === "dev1" && x.ingresos >= 1));
  const a = await dev.pedir("/api/dev/actividad?accion=ingreso_fallido");
  assert.ok(a.datos.total >= 2);
  const act = await dev.pedir("/api/dev/actualizaciones");
  assert.equal(act.status, 200);
  assert.equal(typeof act.datos.disponibilidad.habilitado, "boolean");
});

test("no se puede dejar el panel sin dev ni desactivarse a uno mismo", async () => {
  assert.equal((await dev.pedir("/api/usuarios/dev1", { method: "PATCH", body: { rol: "admin" } })).status, 400);
  assert.equal((await dev.pedir("/api/usuarios/dev1", { method: "DELETE" })).status, 400);
});

test("bloqueo por intentos fallidos", async () => {
  const c = cliente();
  for (let i = 0; i < 5; i += 1) await c.ingresar("lectora", "mal-" + i + "-xxxxxxxx");
  const r = await c.ingresar("lectora", "Ab1-xy"); // incluso con la buena
  assert.equal(r.status, 429);
  assert.equal((await dev.pedir("/api/dev/desbloquear", { method: "POST", body: { usuario: "lectora" } })).status, 200);
  assert.equal((await c.ingresar("lectora", "Ab1-xy")).status, 200);
});

test("desactivar un usuario cierra sus sesiones", async () => {
  const c = cliente();
  await c.ingresar("lectora", "Ab1-xy");
  assert.equal((await c.pedir(KV)).status, 200);
  assert.equal((await dev.pedir("/api/usuarios/lectora", { method: "PATCH", body: { activo: false } })).status, 200);
  assert.equal((await c.pedir(KV)).status, 401);
  assert.equal((await c.ingresar("lectora", "Ab1-xy")).status, 401);
});

test("errores con código: guardados rechazados, navegador y Dev → Errores", async () => {
  // guardado con una versión vieja que choca: 409 con código GUA-05 y referencia
  const g = await dev.pedir(KV);
  const doc = g.datos;
  const v1 = g.headers.get("etag");
  const a = structuredClone(doc); a.personal[0].nota = "nota A " + Date.now();
  assert.equal((await dev.pedir(KV, { method: "PUT", body: a, headers: { "If-Match": v1 } })).status, 204);
  const b = structuredClone(doc); b.personal[0].nota = "nota B " + Date.now();
  const r = await dev.pedir(KV, { method: "PUT", body: b, headers: { "If-Match": v1 } });
  assert.equal(r.status, 409);
  assert.equal(r.datos.codigo, "GUA-05");
  assert.ok(r.datos.ref > 0);
  // sin versión: GUA-04
  const sv = await dev.pedir(KV, { method: "PUT", body: b });
  assert.equal(sv.status, 428);
  assert.equal(sv.datos.codigo, "GUA-04");
  // error del navegador: solo códigos NAV-*
  assert.equal((await dev.pedir("/api/errores", { method: "POST", body: { codigo: "SRV-01", mensaje: "x" } })).status, 400);
  const n = await dev.pedir("/api/errores", { method: "POST", body: { codigo: "NAV-01", mensaje: "TypeError de prueba", detalle: "pila", ruta: "/" } });
  assert.equal(n.status, 201);
  // Dev → Errores: lista, filtro por referencia y resumen
  const l = await dev.pedir("/api/dev/errores?dias=1");
  assert.equal(l.status, 200);
  assert.ok(l.datos.registros.some((e) => e.codigo === "GUA-05" && e.usuario === "dev1" && e.id === r.datos.ref));
  assert.ok(l.datos.registros.some((e) => e.codigo === "NAV-01" && e.origen === "navegador"));
  assert.ok(l.datos.resumen.some((x) => x.codigo === "GUA-05"));
  const porRef = await dev.pedir(`/api/dev/errores?ref=${r.datos.ref}`);
  assert.equal(porRef.datos.total, 1);
  assert.equal((await dev.pedir("/api/dev/logs")).status, 200);
  // un usuario que no es dev no los ve
  const lect = cliente();
  await lect.ingresar("supervisora", "Clave-supervision-2026");
  assert.equal((await lect.pedir("/api/dev/errores")).status, 403);
  assert.equal((await lect.pedir("/api/dev/logs")).status, 403);
});

test("salir cierra la sesión", async () => {
  assert.equal((await dev.pedir("/api/sesion", { method: "DELETE" })).status, 200);
  assert.equal((await dev.pedir(KV)).status, 401);
});
