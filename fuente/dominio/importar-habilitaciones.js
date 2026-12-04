// Lectura de planillas de habilitaciones (pegadas o desde Excel).
import { claveNombre, normalizar } from "./base.js";
import { leerZip } from "../exportacion/leer-xlsx.js";

const serialAISO = (n) => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10);

async function leerExcelVacaciones(file) {
  const zip = await leerZip(await file.arrayBuffer());
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const ss = [...xml(await zip.leer("xl/sharedStrings.xml")).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((t) => t.textContent).join(""));
  const hoja = zip.nombres.includes("xl/worksheets/sheet1.xml") ? "xl/worksheets/sheet1.xml" : zip.nombres.filter((x) => /^xl\/worksheets\/[^/]+\.xml$/.test(x)).sort()[0];
  const filas = {};
  [...xml(await zip.leer(hoja)).getElementsByTagName("c")].forEach((c) => {
    const ref = c.getAttribute("r") || ""; const m = ref.match(/^([A-Z]+)(\d+)$/); if (!m) return;
    const v = c.getElementsByTagName("v")[0], f = c.getElementsByTagName("f")[0];
    let val = v ? v.textContent : null;
    if (val !== null && c.getAttribute("t") === "s") val = ss[Number(val)];
    (filas[m[2]] = filas[m[2]] || {})[m[1]] = { v: val, f: f ? f.textContent : "" };
  });
  const cab = filas["1"] || {};
  const col = (re) => Object.keys(cab).find((k) => re.test(String(cab[k].v || "").toLowerCase()));
  const cL = col(/legajo/), cN = col(/nombre/), cD = col(/inicio/), cH = col(/fin/);
  if (!cL || !cD || !cH) throw new Error("No encuentro las columnas Legajo, Fecha Inicio y Fecha Fin");
  const num = (c, fila) => {
    if (!c) return null;
    if (c.v !== null && c.v !== "" && !isNaN(Number(c.v))) return Number(c.v);
    const mm = (c.f || "").match(/^\+?([A-Z]+)(\d+)\+(\d+)$/); // fórmula tipo =+E8+34 sin valor guardado
    if (mm && filas[mm[2]] && filas[mm[2]][mm[1]] && !isNaN(Number(filas[mm[2]][mm[1]].v))) return Number(filas[mm[2]][mm[1]].v) + Number(mm[3]);
    return null;
  };
  const res = [];
  Object.keys(filas).map(Number).filter((n) => n > 1).sort((a, b) => a - b).forEach((n) => {
    const r = filas[String(n)];
    const d = num(r[cD], n), h = num(r[cH], n);
    if (!r[cL] || !r[cL].v) return;
    res.push({ fila: n, legajo: String(r[cL].v).trim(), nombre: cN && r[cN] ? r[cN].v : "", desde: d === null ? "" : serialAISO(d), hasta: h === null ? "" : serialAISO(h) });
  });
  return res;
}

// ------------------------------------------------------------
// SOLAPA HABILITACIONES (EZE / AEP) DEL PERSONAL
// ------------------------------------------------------------
async function leerHojaHab(file) {
  const zip = await leerZip(await file.arrayBuffer());
  if (!zip.nombres.includes("xl/workbook.xml")) throw new Error("El archivo no es un Excel (.xlsx) legible. Si tiene contraseña, guardalo sin contraseña.");
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const wb = xml(await zip.leer("xl/workbook.xml"));
  const rels = xml(await zip.leer("xl/_rels/workbook.xml.rels"));
  const hojas = [...wb.getElementsByTagName("sheet")].map((h) => ({ nombre: h.getAttribute("name") || "", rid: h.getAttribute("r:id") || h.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") }));
  const relMap = Object.fromEntries([...rels.getElementsByTagName("Relationship")].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  const hoja = hojas.find((h) => /eze.*aep|aep.*eze/i.test(h.nombre)) || hojas[0];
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
    else if (v) val = tipo === "s" ? ss[Number(v.textContent)] : tipo === "str" || tipo === "b" || tipo === "e" ? v.textContent : isNaN(Number(v.textContent)) ? v.textContent : Number(v.textContent);
    if (val === null || val === "") return;
    const fi = Number(m[2]) - 1;
    (filas[fi] = filas[fi] || [])[letraAIdx(m[1])] = val;
  });
  return { hoja: hoja.nombre, matriz: Array.from(filas, (f) => f || []) };
}

function fechaDeCelda(v) {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v === "number") return v > 20000 && v < 80000 ? serialAISO(v) : "";
  const t = String(v).trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}

// de una matriz (Excel o texto pegado) saca {nombre, cargo, cred, eze, aep, nota} por persona, buscando la fila de títulos
function registrosHab(matriz) {
  const idx = (cel, re) => cel.findIndex((c) => c !== undefined && re.test(normalizar(c)));
  let cab = -1, col = null;
  for (let i = 0; i < matriz.length && i < 15; i++) {
    const c = { nombre: idx(matriz[i], /apellido|nombre/), cred: idx(matriz[i], /vencimiento.*credencial/), eze: idx(matriz[i], /pista.*eze|eze.*pista/), aep: idx(matriz[i], /pista.*aep|aep.*pista/), obs: idx(matriz[i], /observ/) };
    if (c.nombre >= 0 && c.cred >= 0) { cab = i; col = c; break; }
  }
  if (cab < 0) throw new Error("No encuentro la fila de títulos (Apellido y nombre / Vencimiento credencial / Manejo En Pista EZE / Manejo En Pista AEP).");
  const res = [];
  matriz.slice(cab + 1).forEach((r) => {
    const nombre = r[col.nombre];
    if (!nombre || !String(nombre).trim()) return;
    const notas = [];
    const f = (k) => { const v = k >= 0 ? r[k] : ""; const d = fechaDeCelda(v); if (!d && v !== undefined && v !== "" && typeof v === "string" && isNaN(Number(v))) notas.push(v.trim()); return d; };
    const cred = f(col.cred), eze = f(col.eze), aep = f(col.aep);
    if (col.obs >= 0 && typeof r[col.obs] === "string" && r[col.obs].trim() && isNaN(Number(r[col.obs]))) notas.push(r[col.obs].trim());
    res.push({ nombre: String(nombre), cred, eze, aep, nota: notas.join(" · ") });
  });
  return res;
}

function aplicarHabilitaciones(personal, registros) {
  const completo = (n) => normalizar(n).replace(/,/g, " ").split(" ").filter(Boolean).join(" ");
  const porNombre = {}, porClave = {};
  personal.forEach((p) => { (porNombre[completo(p.nombre)] = porNombre[completo(p.nombre)] || []).push(p); (porClave[claveNombre(p.nombre)] = porClave[claveNombre(p.nombre)] || []).push(p); });
  const cambios = {}, noEncontrados = [];
  registros.forEach((r) => {
    const a = porNombre[completo(r.nombre)];
    const b = porClave[claveNombre(r.nombre)];
    const p = a && a.length === 1 ? a[0] : b && b.length === 1 ? b[0] : null;
    if (!p) { noEncontrados.push(r.nombre.trim()); return; }
    cambios[p.id] = { cred: r.cred, eze: r.eze, aep: r.aep, nota: r.nota };
  });
  return { cambios, noEncontrados };
}

export { serialAISO, leerExcelVacaciones, leerHojaHab, fechaDeCelda, registrosHab, aplicarHabilitaciones };
