// (Copiado de TallerPro, server/fusion.js.) Herramientas puras para los paquetes de fix (docs/FORMATO-PAQUETE-FIX.md):
// lectura segura de zip, diff de líneas (Myers) y fusión de tres vías.
// Sólo módulos incorporados de Node; nada de lo que viene en el zip se ejecuta.
import zlib from "node:zlib";

// ---------- Zip ----------
export class ErrorPaquete extends Error {}

const LIMITE_ENTRADAS = 40;
const LIMITE_ARCHIVO = 8 * 1024 * 1024;
const LIMITE_TOTAL = 40 * 1024 * 1024;

// Devuelve [{ nombre, datos: Buffer }] sólo para archivos (las carpetas se omiten).
export function leerZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new ErrorPaquete("El archivo no es un zip válido.");
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ErrorPaquete("El archivo no es un zip válido.");
  const cantidad = buf.readUInt16LE(eocd + 10);
  const inicioCd = buf.readUInt32LE(eocd + 16);
  if (cantidad === 0xffff || inicioCd === 0xffffffff) throw new ErrorPaquete("Zip64 no soportado.");
  if (cantidad > LIMITE_ENTRADAS * 2) throw new ErrorPaquete("El zip tiene demasiados archivos.");
  const salida = [];
  let total = 0;
  let p = inicioCd;
  for (let n = 0; n < cantidad; n += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ErrorPaquete("Directorio del zip dañado.");
    const flags = buf.readUInt16LE(p + 8);
    const metodo = buf.readUInt16LE(p + 10);
    const comprimido = buf.readUInt32LE(p + 20);
    const tamano = buf.readUInt32LE(p + 24);
    const largoNombre = buf.readUInt16LE(p + 28);
    const largoExtra = buf.readUInt16LE(p + 30);
    const largoComentario = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nombre = buf.subarray(p + 46, p + 46 + largoNombre).toString("utf8").replace(/\\/g, "/");
    p += 46 + largoNombre + largoExtra + largoComentario;
    if (nombre.endsWith("/")) continue;
    if (flags & 1) throw new ErrorPaquete("El zip está cifrado.");
    if (salida.length >= LIMITE_ENTRADAS) throw new ErrorPaquete("El zip tiene demasiados archivos.");
    if (tamano > LIMITE_ARCHIVO) throw new ErrorPaquete(`Archivo demasiado grande: ${nombre}`);
    total += tamano;
    if (total > LIMITE_TOTAL) throw new ErrorPaquete("El contenido del zip es demasiado grande.");
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new ErrorPaquete("Entrada del zip dañada.");
    const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const crudo = buf.subarray(inicio, inicio + comprimido);
    if (crudo.length !== comprimido) throw new ErrorPaquete("Entrada del zip truncada.");
    let datos;
    if (metodo === 0) datos = Buffer.from(crudo);
    else if (metodo === 8) {
      try { datos = zlib.inflateRawSync(crudo, { maxOutputLength: LIMITE_ARCHIVO }); } catch (_) { throw new ErrorPaquete(`No se pudo descomprimir ${nombre}.`); }
    } else throw new ErrorPaquete(`Método de compresión no soportado en ${nombre}.`);
    if (datos.length !== tamano) throw new ErrorPaquete(`Tamaño inesperado en ${nombre}.`);
    salida.push({ nombre, datos });
  }
  // Los zips del administrador traen todo dentro de una carpeta: se quita ese prefijo común.
  const primeras = new Set(salida.map((e) => e.nombre.split("/")[0]));
  if (primeras.size === 1 && salida.every((e) => e.nombre.includes("/"))) {
    const prefijo = [...primeras][0] + "/";
    for (const e of salida) e.nombre = e.nombre.slice(prefijo.length);
  }
  return salida;
}

// Zip mínimo sin compresión (para pruebas y para que IT arme paquetes de ejemplo).
export function crearZip(archivos) {
  const locales = [];
  const centrales = [];
  let offset = 0;
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const datos = Buffer.isBuffer(contenido) ? contenido : Buffer.from(contenido, "utf8");
    const n = Buffer.from(nombre, "utf8");
    const crc = zlib.crc32(datos);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x800, 6); l.writeUInt16LE(0, 8);
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(datos.length, 18); l.writeUInt32LE(datos.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(datos.length, 20); c.writeUInt32LE(datos.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    locales.push(l, n, datos);
    centrales.push(c, n);
    offset += 30 + n.length + datos.length;
  }
  const cd = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(Object.keys(archivos).length, 8); fin.writeUInt16LE(Object.keys(archivos).length, 10);
  fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...locales, cd, fin]);
}

// ---------- Diff de líneas (Myers) ----------
export const lineas = (texto) => {
  const t = String(texto).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const ls = t.split("\n");
  if (ls.length && ls[ls.length - 1] === "") ls.pop();
  return ls;
};
export const unirLineas = (ls) => (ls.length ? ls.join("\n") + "\n" : "");

const MAX_D = 30000;

// Devuelve los bloques distintos entre a y b: [{ aIni, aFin, bIni, bFin }] (fin exclusivo).
export function diffBloques(a, b) {
  const ids = new Map();
  const id = (s) => { let v = ids.get(s); if (v === undefined) { v = ids.size; ids.set(s, v); } return v; };
  const A0 = a.map(id);
  const B0 = b.map(id);
  let pre = 0;
  while (pre < A0.length && pre < B0.length && A0[pre] === B0[pre]) pre += 1;
  let suf = 0;
  while (suf < A0.length - pre && suf < B0.length - pre && A0[A0.length - 1 - suf] === B0[B0.length - 1 - suf]) suf += 1;
  const A = A0.slice(pre, A0.length - suf);
  const B = B0.slice(pre, B0.length - suf);
  const n = A.length;
  const m = B.length;
  const pares = []; // líneas iguales (índices en A, B), en orden inverso
  if (n && m) {
    const max = n + m;
    const off = max + 1;
    const v = new Int32Array(2 * max + 3);
    const traza = [];
    let fin = false;
    for (let d = 0; d <= max && !fin; d += 1) {
      if (d > MAX_D) throw new ErrorPaquete("Los archivos son demasiado distintos para fusionarlos automáticamente.");
      traza.push(v.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && A[x] === B[y]) { x += 1; y += 1; }
        v[off + k] = x;
        if (x >= n && y >= m) { fin = true; break; }
      }
    }
    let x = n;
    let y = m;
    for (let d = traza.length - 1; d >= 0; d -= 1) {
      const t = traza[d];
      const g = (k) => t[k + d + 1];
      const k = x - y;
      const kPrev = k === -d || (k !== d && g(k - 1) < g(k + 1)) ? k + 1 : k - 1;
      const xPrev = g(kPrev);
      const yPrev = xPrev - kPrev;
      while (x > xPrev && y > yPrev) { x -= 1; y -= 1; pares.push([x, y]); }
      if (d > 0) { x = xPrev; y = yPrev; }
    }
  }
  pares.reverse();
  const bloques = [];
  let ai = 0;
  let bi = 0;
  for (const [x, y] of [...pares, [n, m]]) {
    if (x > ai || y > bi) bloques.push({ aIni: ai + pre, aFin: x + pre, bIni: bi + pre, bFin: y + pre });
    ai = x + 1;
    bi = y + 1;
  }
  return bloques;
}

// Diff unificado legible (3 líneas de contexto), para mostrar en el panel.
export function diffUnificado(a, b, bloques = diffBloques(a, b), contexto = 3) {
  const grupos = [];
  for (const h of bloques) {
    const ult = grupos[grupos.length - 1];
    if (ult && h.aIni - ult[ult.length - 1].aFin <= contexto * 2) ult.push(h);
    else grupos.push([h]);
  }
  const out = [];
  for (const g of grupos) {
    const aIni = Math.max(0, g[0].aIni - contexto);
    const bIni = Math.max(0, g[0].bIni - contexto);
    const ult = g[g.length - 1];
    const aFin = Math.min(a.length, ult.aFin + contexto);
    const bFin = Math.min(b.length, ult.bFin + contexto);
    out.push(`@@ -${aIni + 1},${aFin - aIni} +${bIni + 1},${bFin - bIni} @@`);
    let pa = aIni;
    for (const h of g) {
      for (; pa < h.aIni; pa += 1) out.push(" " + a[pa]);
      for (let i = h.aIni; i < h.aFin; i += 1) out.push("-" + a[i]);
      for (let i = h.bIni; i < h.bFin; i += 1) out.push("+" + b[i]);
      pa = h.aFin;
    }
    for (; pa < aFin; pa += 1) out.push(" " + a[pa]);
  }
  return out.join("\n");
}

// ---------- Fusión de tres vías ----------
// base = archivo del administrador ANTES del cambio, suyo = DESPUÉS, nuestro = archivo de IT.
// Aplica sobre "nuestro" lo que el administrador cambió de base a suyo.
export function fusionar3(baseTxt, nuestroTxt, suyoTxt) {
  const base = lineas(baseTxt);
  const nuestro = lineas(nuestroTxt);
  const suyo = lineas(suyoTxt);
  const todos = [
    ...diffBloques(base, nuestro).map((h) => ({ ...h, lado: "nuestro" })),
    ...diffBloques(base, suyo).map((h) => ({ ...h, lado: "suyo" })),
  ].sort((x, y) => x.aIni - y.aIni || x.aFin - y.aFin);
  const resultado = [];
  const conflictos = [];
  const advertencias = [];
  // Para detectar cambios que IT ya integró escrito de otra forma (si se aplican, quedarían duplicados).
  const significativa = (l) => l.trim().length >= 20;
  const lineasNuestras = new Set(nuestro.filter(significativa).map((l) => l.trim()));
  let aplicados = 0;
  let yaPresentes = 0;
  let pos = 0;
  let i = 0;
  while (i < todos.length) {
    const grupo = [todos[i]];
    const ini = todos[i].aIni;
    let fin = todos[i].aFin;
    i += 1;
    while (i < todos.length && todos[i].aIni <= fin) {
      fin = Math.max(fin, todos[i].aFin);
      grupo.push(todos[i]);
      i += 1;
    }
    for (; pos < ini; pos += 1) resultado.push(base[pos]);
    const texto = (lado, arr) => {
      const hs = grupo.filter((h) => h.lado === lado);
      if (!hs.length) return null;
      const primero = hs[0];
      const ultimo = hs[hs.length - 1];
      return arr.slice(primero.bIni - (primero.aIni - ini), ultimo.bFin + (fin - ultimo.aFin));
    };
    const tNuestro = texto("nuestro", nuestro);
    const tSuyo = texto("suyo", suyo);
    if (tSuyo === null) resultado.push(...tNuestro);
    else if (tNuestro === null) {
      const agregadas = tSuyo.filter((l, j) => significativa(l) && l !== base[ini + j]);
      const repetidas = agregadas.filter((l) => lineasNuestras.has(l.trim()));
      if (repetidas.length >= 3 && repetidas.length >= agregadas.length * 0.5) {
        advertencias.push({ linea: resultado.length + 1, mensaje: `${repetidas.length} de ${agregadas.length} líneas nuevas ya existen en otra parte del archivo de IT: puede ser un cambio ya integrado de otra forma (quedaría duplicado).`, ejemplo: repetidas.slice(0, 3) });
      }
      resultado.push(...tSuyo);
      aplicados += 1;
    }
    else if (tNuestro.join("\n") === tSuyo.join("\n")) { resultado.push(...tNuestro); yaPresentes += 1; }
    else {
      conflictos.push({ linea: resultado.length + 1, base: base.slice(ini, fin), nuestro: tNuestro, suyo: tSuyo });
      resultado.push("<<<<<<< IT (nuestro)", ...tNuestro, "=======", ...tSuyo, ">>>>>>> administrador (suyo)");
    }
    pos = fin;
  }
  for (; pos < base.length; pos += 1) resultado.push(base[pos]);
  const cambiosAdmin = diffBloques(base, suyo).length;
  return { texto: unirLineas(resultado), conflictos, advertencias, aplicados, yaPresentes, cambiosAdmin };
}
