// Fusión de tres vías del documento del panel y diff por registro (para el historial de cambios).
//
// Cuando dos personas guardan casi a la vez, el segundo guardado llega con una versión vieja (If-Match).
// En vez de rechazarlo, se combina: base = la versión que leyó, mio = lo que manda, suyo = lo que hay ahora.
//  - Objetos: campo por campo.
//  - Listas de registros con "id" (personal, flota, citaciones, permisos, servicios): registro por registro
//    y, dentro de cada uno, campo por campo. Altas y bajas de los dos lados se respetan.
//  - Cualquier otra cosa (textos, números, listas sin id): si cambiaron los dos lados y distinto, es conflicto.
// Solo hay conflicto real si los dos cambiaron EL MISMO campo del MISMO registro con valores distintos.
// Funciones puras: no tocan la base ni el disco.

// JSON canónico (claves ordenadas) para comparar sin depender del orden de las claves
function canon(v) {
  if (v === undefined) return "~u";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
}
export const iguales = (a, b) => a === b || canon(a) === canon(b);

const esObjeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const tieneId = (x) => esObjeto(x) && (typeof x.id === "string" || typeof x.id === "number");
function esListaConIds(a) {
  if (!Array.isArray(a) || !a.every(tieneId)) return false;
  return new Set(a.map((x) => String(x.id))).size === a.length;
}
const porId = (a) => new Map((a || []).map((x) => [String(x.id), x]));

function mismoOrden(a, b) {
  // ¿los ids que están en las dos listas aparecen en el mismo orden?
  const enB = new Set(b.map((x) => String(x.id)));
  const enA = new Set(a.map((x) => String(x.id)));
  const sa = a.map((x) => String(x.id)).filter((i) => enB.has(i));
  const sb = b.map((x) => String(x.id)).filter((i) => enA.has(i));
  return sa.join("\u0000") === sb.join("\u0000");
}

function fusionarValor(base, mio, suyo, ruta, conflictos) {
  if (iguales(mio, suyo)) return mio;
  if (iguales(base, mio)) return suyo;
  if (iguales(base, suyo)) return mio;
  if (esObjeto(mio) && esObjeto(suyo) && (base === undefined || esObjeto(base))) {
    const b = base || {};
    const salida = {};
    const claves = [...Object.keys(suyo), ...Object.keys(mio).filter((k) => !(k in suyo)), ...Object.keys(b).filter((k) => !(k in suyo) && !(k in mio))];
    for (const k of claves) {
      const r = fusionarValor(b[k], mio[k], suyo[k], [...ruta, k], conflictos);
      if (r !== undefined) salida[k] = r;
    }
    return salida;
  }
  const listas = [base, mio, suyo].filter((x) => x !== undefined);
  if (listas.length >= 2 && Array.isArray(mio) && Array.isArray(suyo) && listas.every(esListaConIds)) {
    return fusionarLista(base || [], mio, suyo, ruta, conflictos);
  }
  conflictos.push({ ruta, base, mio, suyo });
  return suyo;
}

function fusionarLista(base, mio, suyo, ruta, conflictos) {
  const B = porId(base), M = porId(mio), S = porId(suyo);
  // orden: si yo no reordené, vale el orden del otro (y al revés)
  const primero = mismoOrden(base, mio) ? suyo : mio;
  const segundo = primero === suyo ? mio : suyo;
  const ids = [...primero.map((x) => String(x.id))];
  const vistos = new Set(ids);
  for (const x of segundo) { const i = String(x.id); if (!vistos.has(i)) { ids.push(i); vistos.add(i); } }
  for (const x of base) { const i = String(x.id); if (!vistos.has(i)) { ids.push(i); vistos.add(i); } }
  const salida = [];
  for (const i of ids) {
    const r = fusionarValor(B.get(i), M.get(i), S.get(i), [...ruta, (S.get(i) || M.get(i) || B.get(i)).id], conflictos);
    if (r !== undefined) salida.push(r);
  }
  return salida;
}

// Devuelve { ok, resultado, conflictos: [{ ruta, ... }] }
export function fusionar3(base, mio, suyo) {
  const conflictos = [];
  const resultado = fusionarValor(base, mio, suyo, [], conflictos);
  return { ok: conflictos.length === 0, resultado, conflictos };
}

// ---------- Diff por registro (historial de cambios) ----------
const NOMBRE_SECCION = {
  personal: "Personal", flota: "Flota", citaciones: "Citación", permisos: "Permiso", servicios: "Servicio especial",
  sabados: "Sábados", partes: "Partes", unidadesFijas: "Unidades fijas", teamADest: "Team A", franjaRef: "Franjas", config: "Configuración",
};
export const nombreSeccion = (s) => NOMBRE_SECCION[s] || s;

function etiquetaDe(seccion, r, doc) {
  if (!esObjeto(r)) return "";
  if (seccion === "personal") return [r.codigo, r.nombre].filter(Boolean).join(" ");
  if (seccion === "flota") return [r.numero, r.patente].filter(Boolean).join(" ");
  if (seccion === "citaciones") return r.fecha || "";
  if (seccion === "permisos") {
    const p = doc && Array.isArray(doc.personal) ? doc.personal.find((x) => x.id === r.personaId) : null;
    return [r.fecha, p ? p.nombre : "", r.tipo].filter(Boolean).join(" ");
  }
  if (seccion === "servicios") return [r.fecha, r.hora, r.tipo].filter(Boolean).join(" ");
  return r.nombre || r.codigo || r.numero || r.fecha || "";
}

const corto = (v) => {
  if (v === undefined || v === null || v === "") return "—";
  if (typeof v === "object") return Array.isArray(v) ? `[${v.length}]` : "{…}";
  const s = String(v);
  return s.length > 60 ? s.slice(0, 57) + "…" : s;
};

// Lista de cambios entre dos versiones del documento: [{ seccion, registro, etiqueta, accion, detalle }]
export function diffRegistros(antes, despues, limite = 400) {
  const a = esObjeto(antes) ? antes : {};
  const d = esObjeto(despues) ? despues : {};
  const salida = [];
  const secciones = [...new Set([...Object.keys(a), ...Object.keys(d)])];
  for (const s of secciones) {
    const va = a[s], vd = d[s];
    if (iguales(va, vd)) continue;
    if ((va === undefined || esListaConIds(va)) && (vd === undefined || esListaConIds(vd))) {
      const A = porId(va), D = porId(vd);
      for (const [i, r] of D) {
        const ra = A.get(i);
        if (!ra) salida.push({ seccion: s, registro: i, etiqueta: etiquetaDe(s, r, d), accion: "alta", detalle: "" });
        else if (!iguales(ra, r)) {
          const campos = [...new Set([...Object.keys(ra), ...Object.keys(r)])].filter((k) => !iguales(ra[k], r[k]));
          const detalle = campos.map((k) => `${k}: ${corto(ra[k])} → ${corto(r[k])}`).join("; ");
          salida.push({ seccion: s, registro: i, etiqueta: etiquetaDe(s, r, d), accion: "cambio", detalle });
        }
      }
      for (const [i, r] of A) if (!D.has(i)) salida.push({ seccion: s, registro: i, etiqueta: etiquetaDe(s, r, a), accion: "baja", detalle: "" });
    } else if (esObjeto(va) && esObjeto(vd)) {
      const claves = [...new Set([...Object.keys(va), ...Object.keys(vd)])].filter((k) => !iguales(va[k], vd[k]));
      for (const k of claves) salida.push({ seccion: s, registro: k, etiqueta: k, accion: va[k] === undefined ? "alta" : vd[k] === undefined ? "baja" : "cambio", detalle: "" });
    } else {
      salida.push({ seccion: s, registro: "", etiqueta: "", accion: "cambio", detalle: `${corto(va)} → ${corto(vd)}` });
    }
    if (salida.length > limite) {
      salida.length = limite;
      salida.push({ seccion: "*", registro: "", etiqueta: "", accion: "cambio", detalle: "(demasiados cambios en un solo guardado: se muestran los primeros)" });
      break;
    }
  }
  return salida;
}

// Texto legible de un conflicto, para el aviso al usuario
export function describirConflicto(c, doc) {
  const [s, id, campo] = c.ruta;
  if (!s) return "todo el documento";
  const lista = doc && Array.isArray(doc[s]) ? doc[s] : null;
  const reg = lista ? lista.find((x) => String(x.id) === String(id)) : null;
  const etiqueta = reg ? etiquetaDe(s, reg, doc) : id;
  return [nombreSeccion(s), etiqueta, campo].filter((x) => x !== undefined && x !== "").join(" › ");
}
