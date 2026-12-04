// Indicadores: fotos diarias, partes, presentismo y cierre de período.
import { DOTACION_REF, FLOTA_REF, UMBRAL_FALTAS } from "./config.js"; // configurables (solapa Configuración)
import { RECORRIDOS_BASE, fmtFecha, normalizar } from "./base.js";
import { estadoEfectivo, operativaEn, presenteEn } from "./calendario.js";
import { fechaDeCelda, serialAISO } from "./importar-habilitaciones.js";
import { legajoDe, normSabados } from "./sabados.js";
import { leerZip } from "../exportacion/leer-xlsx.js";

// ------------------------------------------------------------
// INDICADORES: ausentismo, flota, recorridos vs base y equidad de sábados/feriados
// ------------------------------------------------------------ // datos de referencia: llegan del servidor (cargarSemilla)

// foto del día de la citación: quién falta y por qué, y qué unidades están fuera de servicio
function tomarFoto(data, fecha) {
  const dot = { chofer: 0, portavalor: 0, custodio: 0 };
  const aus = { chofer: {}, portavalor: {}, custodio: {} };
  const quienes = []; // [id, nombre, rol, motivo]
  data.personal.forEach((p) => {
    if (!Object.prototype.hasOwnProperty.call(dot, p.rol)) return;
    dot[p.rol]++;
    if (presenteEn(p, fecha)) return;
    const enVac = (p.vacs || []).some((v) => fecha >= v.desde && fecha <= v.hasta);
    const m = enVac ? "Vacaciones" : estadoEfectivo(p, fecha, "Presente");
    aus[p.rol][m] = (aus[p.rol][m] || 0) + 1;
    quienes.push([p.id, p.nombre.trim(), p.rol, m]);
  });
  const noOp = {};
  data.flota.forEach((u) => { if (!operativaEn(u, fecha)) noOp[u.numero] = estadoEfectivo(u, fecha, "Operativa"); });
  const perm = (data.permisos || []).filter((x) => x.fecha === fecha).length;
  return { dot, aus, noOp, flota: data.flota.length, perm, quienes };
}

// para citaciones viejas sin foto: se estima con quién figura en la planilla (sin motivo)
function fotoEstimada(data, c) {
  const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
  const dot = { chofer: 0, portavalor: 0, custodio: 0 };
  data.personal.forEach((p) => { if (Object.prototype.hasOwnProperty.call(dot, p.rol)) dot[p.rol]++; });
  const citados = new Set([...c.filas, ...c.retenes].flatMap((f) => [f.chofer, f.portavalor, f.cu1, f.cu2]).filter((id) => id && porId[id]));
  const pres = { chofer: 0, portavalor: 0, custodio: 0 };
  citados.forEach((id) => { const r = porId[id].rol; if (Object.prototype.hasOwnProperty.call(pres, r)) pres[r]++; });
  // quien no figura en la planilla: si el panel tiene cargado por qué no estaba ese día (vacaciones, ausencia con fechas), se usa ese motivo
  const motivoPanel = (p) => {
    if ((p.vacs || []).some((v) => c.fecha >= v.desde && c.fecha <= v.hasta)) return "Vacaciones";
    if (p.estado !== "Presente" && p.desde && p.hasta && c.fecha >= p.desde && c.fecha <= p.hasta) return p.estado;
    if (p.estado !== "Presente" && !p.desde && !p.hasta) return p.estado;
    return "Sin dato";
  };
  const aus = { chofer: {}, portavalor: {}, custodio: {} };
  const quienes = data.personal.filter((p) => Object.prototype.hasOwnProperty.call(dot, p.rol) && !citados.has(p.id)).map((p) => [p.id, p.nombre.trim(), p.rol, motivoPanel(p)]);
  quienes.forEach(([, , r, m]) => { aus[r][m] = (aus[r][m] || 0) + 1; });
  const usadas = new Set([...c.filas, ...c.retenes].map((f) => f.movil).filter(Boolean));
  // si esa planilla no tiene móviles cargados no se puede estimar la flota
  const noOp = usadas.size ? {} : null;
  // la unidad que no figura en la planilla se toma como en taller (o el estado cargado en el panel para ese día, si lo tiene)
  if (noOp) data.flota.forEach((u) => { if (!usadas.has(u.numero)) { const e = u.estado !== "Operativa" && (!u.desde || c.fecha >= u.desde) && (!u.hasta || c.fecha <= u.hasta) ? u.estado : "En taller"; noOp[u.numero] = e; } });
  return { dot, aus, noOp, flota: data.flota.length, perm: (data.permisos || []).filter((x) => x.fecha === c.fecha).length, estimada: true, quienes };
}

function recorridosDia(c) {
  const base = RECORRIDOS_BASE.map(([n]) => String(n));
  const recs = c.filas.map((f) => String(f.rec || ""));
  const quitados = base.filter((n) => !recs.includes(n));
  const agregados = c.filas.filter((f) => !f.rec || !base.includes(String(f.rec))).length;
  const especiales = c.filas.filter((f) => f.esp || /SERV/i.test(f.detalle || "")).length;
  return { total: c.filas.length, quitados, agregados, especiales };
}

function rangoPeriodo(modo, clave) {
  const [a, m] = clave.split("-").map(Number);
  const iso = (y, mm, d) => `${y}-${String(mm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (modo === "mes") return [iso(a, m, 1), iso(a, m, new Date(a, m, 0).getDate())];
  const pa = m === 1 ? a - 1 : a, pm = m === 1 ? 12 : m - 1;
  return [iso(pa, pm, 19), iso(a, m, 20)]; // corte del 19 al 20 (el 19 y el 20 quedan en los dos períodos)
}

const MOTIVOS_PARTE = ["Ausente Sin Aviso", "Ausente con Aviso", "Enfermedad", "ART", "Vacaciones", "Médico", "Llegada Tarde", "Suspensión", "Registro", "Donación de Sangre", "Sin Portación", "Servicio en La Plata", "Citación ART"];

const MOTIVOS_ORDEN = [...MOTIVOS_PARTE, "Ausente", "Enfermo", "Licencia", "Franco", "Otro", "Sin dato"];

const motivoCanon = (m) => { const k = normalizar(String(m || "").trim()).replace(/ò/g, "o"); return MOTIVOS_ORDEN.find((x) => normalizar(x) === k) || String(m || "").trim(); };

const ROL_DE_SERVICIO = (s) => { const k = normalizar(s || ""); return /custodio/.test(k) ? "custodio" : /firma/.test(k) ? "portavalor" : /chofer/.test(k) ? "chofer" : ""; };

async function leerLibroXlsx(file) {
  const zip = await leerZip(await file.arrayBuffer());
  if (!zip.nombres.includes("xl/workbook.xml")) throw new Error("El archivo no es un Excel (.xlsx) legible. Si tiene contraseña, guardalo sin contraseña.");
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const wb = xml(await zip.leer("xl/workbook.xml"));
  const rels = xml(await zip.leer("xl/_rels/workbook.xml.rels"));
  const relMap = Object.fromEntries([...rels.getElementsByTagName("Relationship")].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  const ssTxt = zip.nombres.includes("xl/sharedStrings.xml") ? await zip.leer("xl/sharedStrings.xml") : "";
  const ss = ssTxt ? [...xml(ssTxt).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((x) => x.textContent).join("")) : [];
  const letraAIdx = (l) => l.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const hojas = [];
  for (const h of [...wb.getElementsByTagName("sheet")]) {
    const rid = h.getAttribute("r:id") || h.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const t = relMap[rid] || "";
    const ruta = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
    if (!zip.nombres.includes(ruta)) continue;
    const filas = [];
    [...xml(await zip.leer(ruta)).getElementsByTagName("c")].forEach((c) => {
      const m = (c.getAttribute("r") || "").match(/^([A-Z]+)(\d+)$/); if (!m) return;
      const tipo = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0];
      let val = null;
      if (tipo === "inlineStr") val = [...c.getElementsByTagName("t")].map((x) => x.textContent).join("");
      else if (v) val = tipo === "s" ? ss[Number(v.textContent)] : tipo === "str" || tipo === "e" ? v.textContent : isNaN(Number(v.textContent)) ? v.textContent : Number(v.textContent);
      if (val === null || val === "") return;
      (filas[Number(m[2]) - 1] = filas[Number(m[2]) - 1] || [])[letraAIdx(m[1])] = val;
    });
    hojas.push({ nombre: (h.getAttribute("name") || "").trim(), matriz: Array.from(filas, (f) => f || []) });
  }
  return hojas;
}

// Parte de Ausentismo: una hoja por día (DD-MM) con Legajo, Nombre, Servicio, Motivo, Código, Fecha, Observaciones
function leerPartes(hojas) {
  const dias = {}, avisos = [];
  const anios = {};
  const porHoja = [];
  hojas.forEach((h) => {
    if (/datos/i.test(h.nombre)) return;
    const M = h.matriz;
    let cab = -1, col = null;
    for (let i = 0; i < M.length && i < 10; i++) {
      const fila = (M[i] || []).map((x) => normalizar(String(x === undefined ? "" : x)));
      const ix = (re) => fila.findIndex((x) => re.test(x));
      const c = { leg: ix(/^legajo/), nom: ix(/^nombre/), serv: ix(/^servicio|categoria/), mot: ix(/^motivo/), fec: ix(/^fecha/), obs: ix(/^observ/) };
      if (c.leg >= 0 && c.mot >= 0) { cab = i; col = c; break; }
    }
    if (cab < 0) return;
    const filas = [];
    const fechas = {};
    M.slice(cab + 1).forEach((r) => {
      const leg = String(r[col.leg] === undefined ? "" : r[col.leg]).trim();
      const mot = col.mot >= 0 ? String(r[col.mot] || "").trim() : "";
      if (!/^\d{3,5}$/.test(leg) || !mot) return;
      const fv = col.fec >= 0 ? r[col.fec] : undefined;
      const f = typeof fv === "number" ? serialAISO(fv) : fechaDeCelda(fv);
      if (f) { fechas[f] = (fechas[f] || 0) + 1; anios[f.slice(0, 4)] = (anios[f.slice(0, 4)] || 0) + 1; }
      filas.push([leg, String(r[col.nom] || "").trim(), col.serv >= 0 ? String(r[col.serv] || "").trim() : "", motivoCanon(mot), col.obs >= 0 ? String(r[col.obs] || "").trim() : ""]);
    });
    const fHoja = Object.entries(fechas).sort((a, b) => b[1] - a[1])[0];
    porHoja.push({ nombre: h.nombre, filas, fecha: fHoja ? fHoja[0] : "" });
  });
  const anio = (Object.entries(anios).sort((a, b) => b[1] - a[1])[0] || [String(new Date().getFullYear())])[0];
  porHoja.forEach((h) => {
    let f = h.fecha;
    if (!f) { const m = h.nombre.match(/^(\d{1,2})[-\/.](\d{1,2})/); if (m) f = `${anio}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
    if (!f) { if (h.filas.length) avisos.push(`No pude saber la fecha de la hoja "${h.nombre}": no se cargó.`); return; }
    const vistos = new Set();
    dias[f] = [...(dias[f] || []), ...h.filas].filter((x) => (vistos.has(x[0]) ? false : (vistos.add(x[0]), true)));
  });
  return { dias, avisos };
}

const CODIGO_MOTIVO = { "Ausente Sin Aviso": 101, "Ausente con Aviso": 102, "Enfermedad": 103, "ART": 104, "Vacaciones": 105, "Médico": 106, "Llegada Tarde": 107, "Suspensión": 108, "Registro": 1, "Donación de Sangre": 2, "Sin Portación": 3, "Servicio en La Plata": 4, "Citación ART": 5 };

const SERVICIO_DE_ROL = { chofer: "Chofer de Camión Blindado", portavalor: "Chofer con Firma", custodio: "Custodio de Unidad Blindada" };

const MOTIVO_PARTE_DE_ESTADO = { Enfermo: "Enfermedad", Ausente: "Ausente con Aviso" }; // Vacaciones y ART coinciden; Licencia, Franco y Otro quedan con su nombre y sin código
// hoja de un día con el formato del "Parte de Ausentismo"
function hojaParteDia(fecha, filas) {
  const orden = { "Chofer con Firma": 0, "Chofer de Camión Blindado": 1, "Custodio de Unidad Blindada": 2 };
  const servicios = ["Chofer con Firma", "Chofer de Camión Blindado", "Custodio de Unidad Blindada"];
  const cuenta = (sv) => filas.filter((f) => f.servicio === sv).length;
  const resumen = [[{ t: "RESUMEN DIARIO", b: true }, ""], ...servicios.map((sv) => [sv, cuenta(sv)]), [{ t: "TOTAL", b: true }, { t: filas.length, b: true }]];
  const m = [["Legajo", "Nombre", "Servicio", "Motivo", "Codigo", "Fecha", "Observaciones", resumen[0][0], resumen[0][1]]];
  filas.forEach((f, i) => {
    const r = [/^\d+$/.test(f.legajo) ? Number(f.legajo) : f.legajo, f.nombre, f.servicio, f.motivo, CODIGO_MOTIVO[f.motivo] !== undefined ? CODIGO_MOTIVO[f.motivo] : "", { fecha }, f.obs || ""];
    m.push(r);
  });
  for (let i = 1; i < resumen.length; i++) { while (m.length <= i) m.push([]); while (m[i].length < 7) m[i].push(""); m[i][7] = resumen[i][0]; m[i][8] = resumen[i][1]; }
  const pie = Math.max(29, m.length + 2);
  while (m.length < pie) m.push([]);
  m.push(["I.6.7 Anexo 1 R2 - Parte de Ausentismo"]);
  return m;
}

function fotoDesdeParte(data, fecha, filasParte, base) {
  const porLeg = {};
  data.personal.forEach((p) => { const l = legajoDe(p); if (l) porLeg[l] = p; });
  const dot = base ? { ...base.dot } : { chofer: 0, portavalor: 0, custodio: 0 };
  if (!base) data.personal.forEach((p) => { if (Object.prototype.hasOwnProperty.call(dot, p.rol)) dot[p.rol]++; });
  const aus = { chofer: {}, portavalor: {}, custodio: {} };
  const quienes = [];
  filasParte.forEach(([l, nombre, serv, m, obs]) => {
    const p = porLeg[l];
    const rol = p ? p.rol : ROL_DE_SERVICIO(serv);
    if (!aus[rol]) return;
    aus[rol][m] = (aus[rol][m] || 0) + 1;
    quienes.push([p ? p.id : "leg" + l, p ? p.nombre.trim() : nombre, rol, m, obs]);
  });
  return { dot, aus, quienes, noOp: base ? base.noOp : null, flota: base ? base.flota : data.flota.length, perm: base ? base.perm : (data.permisos || []).filter((x) => x.fecha === fecha).length, fuente: "parte" };
}

const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);

// ------------------------------------------------------------
// CIERRE DEL PERÍODO: resumen escrito con los datos del período elegido (sin contar vacaciones como ausencia)
// ------------------------------------------------------------

function resumenPeriodo(data, desde, hasta, hoy) {
  const partes = data.partes || {};
  const fijas = data.unidadesFijas || {};
  const fechas = [...new Set([...data.citaciones.map((c) => c.fecha), ...Object.keys(partes)])].filter((f) => f >= desde && f <= hasta && f <= hoy).sort();
  const dias = fechas.map((f) => {
    const cit = data.citaciones.find((c) => c.fecha === f);
    const base = cit ? cit.snap || fotoEstimada(data, cit) : null;
    const pd = parteDelDia(data, f);
    return { fecha: f, foto: pd ? fotoDesdeParte(data, f, pd, base) : base, rec: cit ? recorridosDia(cit) : null };
  });
  const roles = ["chofer", "portavalor", "custodio"];
  // fuera del análisis: personas con una situación larga cargada (ej. Procesado, Licencia psiquiatrica) y unidades con asignación fija (ej. Planta Herrera)
  const excluidos = data.personal.filter((p) => !presenteEn(p, hoy) && p.estado !== "Vacaciones" && p.nota && estadoEfectivo(p, hoy, "Presente") !== "Presente").map((p) => ({ id: p.id, nombre: p.nombre.trim(), nota: p.nota.trim(), rol: p.rol }));
  const excl = new Set(excluidos.map((x) => x.id));
  const exclRol = { chofer: 0, portavalor: 0, custodio: 0 };
  excluidos.forEach((x) => { if (Object.prototype.hasOwnProperty.call(exclRol, x.rol)) exclRol[x.rol]++; });
  const porRol = {};
  roles.forEach((r) => {
    let dot = 0, aus = 0; const mot = {};
    porRol[r] = { mot };
    dias.forEach((d) => {
      dot += Math.max(0, (d.foto.dot[r] || 0) - exclRol[r]);
      if (d.foto.quienes) d.foto.quienes.forEach(([id, , rol, m]) => { if (rol !== r || m === "Vacaciones" || excl.has(id)) return; aus++; mot[m] = (mot[m] || 0) + 1; });
      else Object.entries(d.foto.aus[r] || {}).forEach(([m, n]) => { if (m === "Vacaciones") return; aus += n; mot[m] = (mot[m] || 0) + n; });
    });
    const principal = Object.entries(mot).sort((a, b) => b[1] - a[1])[0];
    porRol[r] = { dot, aus, pct: pct(aus, dot), principal: principal ? principal[0] : "", principalN: principal ? principal[1] : 0, mot };
  });
  const dotT = roles.reduce((a, r) => a + porRol[r].dot, 0), ausT = roles.reduce((a, r) => a + porRol[r].aus, 0);
  // series para la presentación
  const serie = dias.map((d) => {
    const dot = roles.reduce((a, r) => a + Math.max(0, (d.foto.dot[r] || 0) - exclRol[r]), 0);
    const aus = d.foto.quienes ? d.foto.quienes.filter(([id, , , m]) => m !== "Vacaciones" && !excl.has(id)).length : roles.reduce((a, r) => a + Object.entries(d.foto.aus[r] || {}).reduce((t, [m, n]) => t + (m === "Vacaciones" ? 0 : n), 0), 0);
    return { f: d.fecha, v: Math.round(pct(dot - aus, dot) * 10) / 10 };
  });
  const motTot = {};
  roles.forEach((r) => Object.entries(porRol[r].mot).forEach(([m, n]) => { motTot[m] = (motTot[m] || 0) + n; }));
  const motivos = Object.entries(motTot).sort((a, b) => b[1] - a[1]);
  const peor = [...roles].sort((a, b) => porRol[b].pct - porRol[a].pct)[0];
  // personas
  const pers = {};
  dias.forEach((d) => (d.foto.quienes || []).forEach(([id, nombre, rol, m]) => { if (m === "Vacaciones" || excl.has(id)) return; const x = (pers[id] = pers[id] || { id, nombre, rol, veces: 0, mot: {} }); x.veces++; x.mot[m] = (x.mot[m] || 0) + 1; }));
  const top10 = Object.values(pers).sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre)).slice(0, 10).map((x) => ({ ...x, principal: Object.entries(x.mot).sort((a, b) => b[1] - a[1])[0][0] }));
  const muchas = Object.values(pers).filter((x) => x.veces >= UMBRAL_FALTAS).sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre))
    .map((x) => ({ ...x, principal: Object.entries(x.mot).sort((a, b) => b[1] - a[1])[0][0] }));
  const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
  // flota (sin las unidades con asignación fija)
  const nFijas = data.flota.filter((u) => fijas[u.numero]).length;
  const diasFlota = dias.filter((d) => d.foto.noOp);
  const flotaPct = pct(diasFlota.reduce((a, d) => a + d.foto.flota - nFijas - Object.keys(d.foto.noOp).filter((u) => !fijas[u]).length, 0), diasFlota.reduce((a, d) => a + d.foto.flota - nFijas, 0));
  const fuera = {};
  diasFlota.forEach((d) => Object.keys(d.foto.noOp).forEach((u) => { if (!fijas[u]) fuera[u] = (fuera[u] || 0) + 1; }));
  const unidadesFuera = Object.entries(fuera).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true })).map(([u, n]) => ({ u, n }));
  const unidadesLargas = Object.entries(fuera).filter(([u, n]) => !fijas[u] && diasFlota.length && n / diasFlota.length > 0.5).sort((a, b) => b[1] - a[1]).map(([u, n]) => ({ u, n }));
  // recorridos
  const diasRec = dias.filter((d) => d.rec);
  const base = RECORRIDOS_BASE.length;
  const completos = diasRec.filter((d) => d.rec.total >= base && !d.rec.quitados.length).length;
  const conMenos = diasRec.filter((d) => d.rec.total < base || d.rec.quitados.length).map((d) => ({ fecha: d.fecha, total: d.rec.total, quitados: d.rec.quitados }));
  // sábados y feriados
  const sab = data.sabados || normSabados(null);
  const diasExtra = Object.keys(sab.hist).filter((f) => f >= desde && f <= hasta);
  const anot = new Set(diasExtra.flatMap((f) => [...sab.hist[f].t, ...sab.hist[f].a]));
  const cuentas = [...anot].map((l) => diasExtra.filter((f) => sab.hist[f].t.includes(l)).length);
  return {
    nDias: dias.length, conParte: dias.filter((d) => d.foto.fuente === "parte").length, estimados: dias.filter((d) => d.foto.estimada && d.foto.fuente !== "parte").map((d) => d.fecha),
    presPct: pct(dotT - ausT, dotT), porRol, peor, muchas, excluidos: excluidos.map(({ nombre, nota }) => ({ nombre, nota })),
    serie, motivos, top10, unidadesFuera,
    flotaPct, diasFlota: diasFlota.length, unidadesLargas, fijas: Object.entries(fijas), flotaTotal: data.flota.length - nFijas,
    diasRec: diasRec.length, completos, conMenos, base,
    sabados: diasExtra.length, difReparto: cuentas.length ? Math.max(...cuentas) - Math.min(...cuentas) : null,
  };
}

const ROL_TXT = { chofer: "Choferes", portavalor: "Portavalores", custodio: "Custodios" };

const n1 = (x) => (Math.round(x * 10) / 10).toLocaleString("es-AR");

function textoCierre(r, prev, periodoTxt) {
  const sec = [];
  if (!r.nDias) return [{ titulo: "Cierre", lineas: [`No hay días con datos en el período ${periodoTxt}.`] }];
  sec.push({ titulo: "Datos del período", lineas: [
    `Período ${periodoTxt}: ${r.nDias} día${r.nDias > 1 ? "s" : ""} hábil${r.nDias > 1 ? "es" : ""} con datos (${r.conParte} con parte de ausentismo${r.estimados.length ? `, ${r.estimados.length} estimado${r.estimados.length > 1 ? "s" : ""}` : ""}).`,
    ...(r.excluidos.length || r.fijas.length ? [`Fuera del análisis: ${[...r.excluidos.map((x) => `${x.nombre} (${x.nota})`), ...(r.fijas.length ? [`unidades ${r.fijas.map(([u]) => u).join(" y ")} (${[...new Set(r.fijas.map(([, m]) => m))].join(", ")})`] : [])].join("; ")}. No cuentan en el ausentismo, la dotación ni la flota.`] : []),
  ] });
  const res = [];
  res.push(`El presentismo fue del ${n1(r.presPct)}% (sin contar vacaciones).`);
  const pr = r.porRol[r.peor];
  res.push(`La categoría más afectada fue ${ROL_TXT[r.peor]}, con ${n1(pr.pct)}% de ausentismo${pr.principal ? `; el motivo principal fue ${pr.principal} (${pr.principalN} persona${pr.principalN > 1 ? "s" : ""}-día)` : ""}.`);
  res.push(`Ausentismo por categoría: ${["chofer", "portavalor", "custodio"].map((k) => `${ROL_TXT[k]} ${n1(r.porRol[k].pct)}%`).join(" · ")}.`);
  if (r.diasRec) res.push(`Se cubrieron los ${r.base} recorridos en ${r.completos} de ${r.diasRec} días con citación guardada.`);
  if (r.diasFlota) res.push(`La flota operativa promedio fue del ${n1(r.flotaPct)}% (sobre ${r.flotaTotal} unidades).` + (r.unidadesLargas.length ? ` ${r.unidadesLargas.length > 1 ? "Las unidades" : "La unidad"} ${r.unidadesLargas.map((x) => x.u).join(", ").replace(/, ([^,]*)$/, " y $1")} ${r.unidadesLargas.length > 1 ? "estuvieron" : "estuvo"} fuera de servicio más de la mitad del período.` : ""));
  if (r.sabados) res.push(`Sábados y feriados: ${r.sabados} trabajado${r.sabados > 1 ? "s" : ""}${r.difReparto !== null ? `; la diferencia de reparto entre anotados es de ${r.difReparto}` : ""}.`);
  sec.push({ titulo: "Resultados principales", lineas: res });
  if (prev && prev.nDias) {
    const comp = [];
    const dif = (a, b) => Math.round((a - b) * 10) / 10;
    const d0 = dif(r.presPct, prev.presPct);
    comp.push(d0 === 0 ? "El presentismo se mantuvo igual que en el período anterior." : `El presentismo ${d0 > 0 ? "subió" : "bajó"} ${n1(Math.abs(d0))} puntos respecto del período anterior (${n1(prev.presPct)}%).`);
    ["chofer", "portavalor", "custodio"].forEach((k) => { const d = dif(r.porRol[k].pct, prev.porRol[k].pct); if (Math.abs(d) >= 1) comp.push(`El ausentismo de ${ROL_TXT[k].toLowerCase()} ${d > 0 ? "subió" : "bajó"} ${n1(Math.abs(d))} puntos (de ${n1(prev.porRol[k].pct)}% a ${n1(r.porRol[k].pct)}%).`); });
    if (r.diasFlota && prev.diasFlota) { const d = dif(r.flotaPct, prev.flotaPct); if (Math.abs(d) >= 1) comp.push(`La flota operativa ${d > 0 ? "mejoró" : "empeoró"} ${n1(Math.abs(d))} puntos.`); }
    sec.push({ titulo: "Comparación con el período anterior", lineas: comp });
  }
  const al = [];
  if (r.muchas.length) al.push(`Personas con ${UMBRAL_FALTAS} faltas o más (sin vacaciones): ${r.muchas.map((x) => `${x.nombre} (${x.veces}, ${x.principal})`).join("; ")}.`);
  r.unidadesLargas.forEach((x) => al.push(`Móvil ${x.u}: fuera de servicio ${x.n} de ${r.diasFlota} días.`));
  if (r.conMenos.length) al.push(`Días con menos recorridos: ${r.conMenos.map((d) => `${fmtFecha(d.fecha).slice(0, 5)} (${d.total}${d.quitados.length ? `, se sacó ${d.quitados.join(", ")}` : ""})`).join("; ")}.`);
  if (r.estimados.length) al.push(`Días estimados, sin parte de ausentismo: ${r.estimados.map((f) => fmtFecha(f).slice(0, 5)).join(", ")}. Conviene subir el parte para tener los motivos reales.`);
  sec.push({ titulo: "Alertas", lineas: al.length ? al : ["Sin alertas en el período."] });
  return sec;
}

// ------------------------------------------------------------
// AUSENCIAS DEL DÍA: parte de ausentismo cargado en el panel (solo alimenta indicadores y el parte exportado)
// Se guarda en data.partes[fecha] (mismo lugar que el parte que se sube en Excel). Las vacaciones del panel se suman solas.
// ------------------------------------------------------------
const MOTIVOS_LARGOS = ["Enfermedad", "ART", "Suspensión", "Vacaciones"];

// ausencias que el panel ya tiene cargadas para ese día (Vacaciones y Fuera de servicio), como filas del parte
function vacacionesComoParte(data, fecha) {
  const res = [];
  data.personal.forEach((p) => {
    if (!SERVICIO_DE_ROL[p.rol]) return;
    const enVac = (p.vacs || []).some((v) => fecha >= v.desde && fecha <= v.hasta) || (p.estado === "Vacaciones" && estadoEfectivo(p, fecha, "Presente") === "Vacaciones");
    if (enVac) return void res.push([legajoDe(p), p.nombre.trim(), SERVICIO_DE_ROL[p.rol], "Vacaciones", "", "vac"]);
    const e = estadoEfectivo(p, fecha, "Presente");
    if (e === "Presente") return;
    res.push([legajoDe(p), p.nombre.trim(), SERVICIO_DE_ROL[p.rol], MOTIVO_PARTE_DE_ESTADO[e] || e, (p.nota || "").trim(), "fs"]);
  });
  return res;
}

// parte efectivo del día: lo cargado (a mano o por Excel) + las vacaciones del panel que no estén ya; null si no hay parte ese día
function parteDelDia(data, fecha) {
  const rows = (data.partes || {})[fecha];
  if (!rows) return null;
  const ya = new Set(rows.map((r) => String(r[0])));
  return [...rows, ...vacacionesComoParte(data, fecha).filter((r) => r[0] && !ya.has(String(r[0])))];
}

export { DOTACION_REF, FLOTA_REF, tomarFoto, fotoEstimada, recorridosDia, rangoPeriodo, MOTIVOS_PARTE, MOTIVOS_ORDEN, motivoCanon, ROL_DE_SERVICIO, leerLibroXlsx, leerPartes, CODIGO_MOTIVO, SERVICIO_DE_ROL, MOTIVO_PARTE_DE_ESTADO, hojaParteDia, fotoDesdeParte, pct, UMBRAL_FALTAS, resumenPeriodo, ROL_TXT, n1, textoCierre, MOTIVOS_LARGOS, vacacionesComoParte, parteDelDia };
