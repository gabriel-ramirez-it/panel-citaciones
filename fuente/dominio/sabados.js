// Rotación de sábados.
import { ROLES, claveNombre, fmtFecha, normFila, todayISO } from "./base.js";
import { FERIADOS, estadoEfectivo, presenteEn, sumarDias } from "./calendario.js";
import { LEGAJO_POR_CODIGO, SABADOS_INICIAL } from "./semilla.js";
import { leerZip } from "../exportacion/leer-xlsx.js";

// ---------------- Permisos con salida temprana ----------------

// ------------------------------------------------------------
// SÁBADOS Y FERIADOS: citación con los anotados de cada sábado o feriado (historial común)
// Criterio: 1) el que hace más sábados/feriados que no sale · 2) Team A · 3) el que se anotó más veces
// Sin retenes ni reglas de la semana (franja, 2 hs, rotación).
// ------------------------------------------------------------
const legajoDe = (p) => String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || (/^\d{3,5}$/.test(String(p.codigo || "").trim()) ? p.codigo : "") || "").trim();

function normSabados(raw) {
  const ok = (l) => (Array.isArray(l) ? l.map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x)) : []);
  const src = raw && typeof raw === "object" && raw.hist ? raw : null;
  const hist = {};
  Object.entries(src ? src.hist : SABADOS_INICIAL).forEach(([f, v]) => { if (/^\d{4}-\d{2}-\d{2}$/.test(f) && v) hist[f] = { t: ok(v.t), a: ok(v.a), ...(v.tipo === "feriado" ? { tipo: "feriado" } : {}), ...(Array.isArray(v.na) ? { na: ok(v.na) } : {}) }; });
  const anot = {};
  if (src && src.anot) Object.entries(src.anot).forEach(([f, l]) => { if (/^\d{4}-\d{2}-\d{2}$/.test(f)) anot[f] = ok(l); });
  const cits = {};
  if (src && src.cits) Object.entries(src.cits).forEach(([f, c]) => { if (/^\d{4}-\d{2}-\d{2}$/.test(f) && c && Array.isArray(c.filas)) cits[f] = { filas: c.filas.map(normFila) }; });
  return { hist, anot, cits };
}

function proximoSabado(desde) {
  let d = sumarDias(desde || todayISO(), 1);
  while (new Date(d + "T00:00:00").getDay() !== 6 && !FERIADOS[d]) d = sumarDias(d, 1);
  return d;
}

// estadísticas de cada legajo con el historial anterior a `fecha`
function statsSabados(hist, fecha) {
  const st = {};
  Object.keys(hist).filter((f) => f < fecha).sort().forEach((f) => {
    const { t, a } = hist[f];
    t.forEach((l) => { const s = (st[l] = st[l] || { ultimo: "", veces: 0, anotado: 0 }); s.ultimo = f; s.veces++; s.anotado++; });
    a.forEach((l) => { if (t.includes(l)) return; const s = (st[l] = st[l] || { ultimo: "", veces: 0, anotado: 0 }); s.anotado++; });
  });
  return st;
}

function armarSabado(data, fecha, anotados, horas) {
  const sab = data.sabados || normSabados(null);
  const st = statsSabados(sab.hist, fecha);
  const porLeg = {};
  data.personal.forEach((p) => { const l = legajoDe(p); if (l) porLeg[l] = p; });
  const avisos = [];
  const n = horas.length;
  const necesita = { chofer: n, portavalor: n, custodio: 2 * n };
  // cuántos sábados/feriados del historial pasaron desde que salió por última vez (nunca salió = primero)
  const diasHist = Object.keys(sab.hist).filter((f) => f < fecha);
  const semanas = (l) => { const u = st[l] && st[l].ultimo; return u ? diasHist.filter((f) => f > u).length : Infinity; };
  const ranking = [];
  const elegidos = { chofer: [], portavalor: [], custodio: [] };
  ROLES.forEach((r) => {
    const lista = anotados.map((l) => porLeg[l]).filter((p) => p && p.rol === r.key);
    const cands = lista.map((p) => {
      const l = legajoDe(p);
      return { p, l, semanas: semanas(l), ultimo: (st[l] && st[l].ultimo) || "", anotado: (st[l] && st[l].anotado) || 0, presente: presenteEn(p, fecha) };
    });
    cands.sort((a, b) => (b.presente ? 1 : 0) - (a.presente ? 1 : 0) || (a.ultimo === b.ultimo ? 0 : a.ultimo < b.ultimo ? -1 : 1) || (b.p.prioridad ? 1 : 0) - (a.p.prioridad ? 1 : 0) || b.anotado - a.anotado || a.p.nombre.localeCompare(b.p.nombre));
    cands.forEach((c, i) => {
      const sale = c.presente && elegidos[r.key].length < necesita[r.key];
      if (sale) elegidos[r.key].push(c.p);
      // desempate: qué criterio decidió frente al siguiente
      const sig = cands[i + 1];
      let por = "";
      if (sig && sig.presente && c.presente) por = c.semanas !== sig.semanas ? "sábados sin salir" : !!c.p.prioridad !== !!sig.p.prioridad ? "Team A" : c.anotado !== sig.anotado ? "veces anotado" : "orden alfabético";
      ranking.push({ ...c, rol: r.key, orden: i + 1, sale, por });
      if (!c.presente) avisos.push(`${c.p.nombre.trim()} se anotó pero el ${fmtFecha(fecha)} figura ${estadoEfectivo(c.p, fecha, "Presente") !== "Presente" ? estadoEfectivo(c.p, fecha, "Presente").toLowerCase() : "de vacaciones"}: no se lo cita.`);
    });
    const faltan = necesita[r.key] - elegidos[r.key].length;
    if (faltan > 0) avisos.push(`Faltan ${faltan} ${faltan > 1 ? r.label.toLowerCase() : r.uno.toLowerCase()} anotados para completar ${n} recorrido${n > 1 ? "s" : ""}: completalo a mano.`);
  });
  const noEncontrados = anotados.filter((l) => !porLeg[l]);
  if (noEncontrados.length) avisos.push(`Legajos anotados que no están en Personal: ${noEncontrados.join(", ")}.`);
  const filas = horas.map((h, i) => ({
    movil: "", hora: h, rec: String(i + 1), esp: "", detalle: "",
    chofer: (elegidos.chofer[i] || {}).id || "", portavalor: (elegidos.portavalor[i] || {}).id || "",
    cu1: (elegidos.custodio[2 * i] || {}).id || "", cu2: (elegidos.custodio[2 * i + 1] || {}).id || "",
  }));
  return { filas, ranking, avisos };
}

async function leerHojaXlsx(file, reHoja) {
  const zip = await leerZip(await file.arrayBuffer());
  if (!zip.nombres.includes("xl/workbook.xml")) throw new Error("El archivo no es un Excel (.xlsx) legible. Si tiene contraseña, guardalo sin contraseña.");
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const wb = xml(await zip.leer("xl/workbook.xml"));
  const rels = xml(await zip.leer("xl/_rels/workbook.xml.rels"));
  const hojas = [...wb.getElementsByTagName("sheet")].map((h) => ({ nombre: h.getAttribute("name") || "", rid: h.getAttribute("r:id") || h.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") }));
  const relMap = Object.fromEntries([...rels.getElementsByTagName("Relationship")].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  const hoja = hojas.find((h) => reHoja.test(h.nombre)) || hojas[0];
  if (!hoja) throw new Error("El Excel no tiene hojas.");
  const t = relMap[hoja.rid] || "";
  const ruta = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
  const ssTxt = zip.nombres.includes("xl/sharedStrings.xml") ? await zip.leer("xl/sharedStrings.xml") : "";
  const ss = ssTxt ? [...xml(ssTxt).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((x) => x.textContent).join("")) : [];
  const letraAIdx = (l) => l.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const filas = [];
  [...xml(await zip.leer(ruta)).getElementsByTagName("c")].forEach((c) => {
    const m = (c.getAttribute("r") || "").match(/^([A-Z]+)(\d+)$/); if (!m) return;
    const tipo = c.getAttribute("t");
    const v = c.getElementsByTagName("v")[0];
    let val = null;
    if (tipo === "inlineStr") val = [...c.getElementsByTagName("t")].map((x) => x.textContent).join("");
    else if (v) val = tipo === "s" ? ss[Number(v.textContent)] : v.textContent;
    if (val === null || val === "") return;
    (filas[Number(m[2]) - 1] = filas[Number(m[2]) - 1] || [])[letraAIdx(m[1])] = val;
  });
  return { hoja: hoja.nombre, matriz: Array.from(filas, (f) => f || []) };
}

// de líneas de texto o filas de Excel saca legajos: un número de 3 a 5 cifras, o si no hay, el nombre
function legajosDeFilas(filas, personal) {
  const porNombre = {};
  personal.forEach((p) => { const k = claveNombre(p.nombre); (porNombre[k] = porNombre[k] || []).push(p); });
  const legs = [], noReconocidos = [];
  filas.forEach((cel) => {
    const txt = cel.filter((x) => x !== undefined && x !== null).map(String).join(" ").trim();
    if (!txt || /legajo|nombre/i.test(txt) && !/\d{3,5}/.test(txt)) return;
    const m = txt.match(/\b(\d{3,5})\b/);
    if (m) { legs.push(m[1]); return; }
    const c = porNombre[claveNombre(txt)];
    if (c && c.length === 1 && legajoDe(c[0])) legs.push(legajoDe(c[0])); else noReconocidos.push(txt);
  });
  return { legs: [...new Set(legs)], noReconocidos };
}

export { legajoDe, normSabados, proximoSabado, statsSabados, armarSabado, leerHojaXlsx, legajosDeFilas };
