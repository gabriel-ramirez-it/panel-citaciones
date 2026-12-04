// leer-xlsx

// ---------------- Fuera de servicio ----------------
// Lee un .xlsx (zip) en el navegador, sin librerías: devuelve filas { fila, legajo, nombre, desde, hasta } del Excel de vacaciones.
async function inflarEntrada(buf, off, comp, tam) {
  const dv = new DataView(buf);
  const n = dv.getUint16(off + 26, true), m = dv.getUint16(off + 28, true);
  const datos = new Uint8Array(buf, off + 30 + n + m, tam);
  if (comp === 0) return datos;
  const ds = new DecompressionStream("deflate-raw");
  const w = ds.writable.getWriter(); w.write(datos); w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

async function leerZip(buf) {
  const dv = new DataView(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("No parece un archivo .xlsx");
  const total = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const dec = new TextDecoder();
  const out = {};
  for (let i = 0; i < total; i++) {
    const comp = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const nombre = dec.decode(new Uint8Array(buf, p + 46, nl));
    out[nombre] = { comp, tam, off };
    p += 46 + nl + el + cl;
  }
  const leer = async (nombre) => (out[nombre] ? dec.decode(await inflarEntrada(buf, out[nombre].off, out[nombre].comp, out[nombre].tam)) : "");
  return { leer, nombres: Object.keys(out) };
}

export { inflarEntrada, leerZip };
