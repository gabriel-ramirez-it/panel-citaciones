// Feriados, días hábiles, franjas, vencimientos y presentismo por fecha.
import { FERIADOS, FRANJA_FIN_1, FRANJA_FIN_2 } from "./config.js"; // configurables (solapa Configuración)
import { aMin, inicioSemana, isoDe } from "./base.js";

// ------------------------------------------------------------
// FRANJAS, RECORRIDOS Y HABILITACIONES
// ------------------------------------------------------------
function franjaDeHora(h) {
  const m = aMin(h);
  if (m === null) return 0;
  if (m <= FRANJA_FIN_1) return 1;
  if (m <= FRANJA_FIN_2) return 2;
  return 3;
}

// día hábil anterior (lunes a viernes) en formato ISO
function diaHabilAnterior(iso) {
  const d = new Date(iso + "T00:00:00");
  do {
    d.setDate(d.getDate() - 1);
  } while (d.getDay() === 0 || d.getDay() === 6);
  return isoDe(d);
}

// Ausencias con fechas: "desde" (primer día fuera) y "hasta" (último día fuera). Fuera de ese rango la persona/unidad cuenta como disponible.
function estadoEfectivo(x, fecha, ok) {
  if (x.estado === ok) return ok;
  if (x.desde && fecha < x.desde) return ok;
  if (x.hasta && fecha > x.hasta) return ok;
  return x.estado;
}

const presenteEn = (p, fecha) => estadoEfectivo(p, fecha, "Presente") === "Presente" && !(p.vacs || []).some((v) => fecha >= v.desde && fecha <= v.hasta);

const operativaEn = (u, fecha) => estadoEfectivo(u, fecha, "Operativa") === "Operativa";

const diaSiguiente = (iso) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + 1); return isoDe(d); };

// Feriados y no laborables: se editan en la solapa Configuración (dominio/config.js).

const esHabil = (iso) => { const g = new Date(iso + "T00:00:00").getDay(); return g !== 0 && g !== 6 && !FERIADOS[iso]; };

const sumarDias = (iso, n) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return isoDe(d); };

// Alerta: día con un feriado en los días previos (lunes, martes o el que sea). Lista a quienes terminaron su ausencia/vacaciones y su regreso cae ese día.
function regresantesPorFeriado(data, fecha) {
  if (!esHabil(fecha)) return { feriados: [], personas: [] };
  const feriados = [];
  for (let k = 1; k <= 4; k++) { const f = sumarDias(fecha, -k); if (FERIADOS[f]) feriados.push({ fecha: f, nombre: FERIADOS[f] }); }
  if (!feriados.length) return { feriados, personas: [] };
  const personas = [];
  data.personal.forEach((p) => {
    const h = p.estado !== "Presente" && p.hasta ? p.hasta : p.ultimoHasta;
    if (!h || h >= fecha || h < sumarDias(fecha, -10)) return;
    for (let d = sumarDias(h, 1); d < fecha; d = sumarDias(d, 1)) if (esHabil(d)) return; // ya tendría que haber vuelto antes
    if (p.estado !== "Presente" && p.hasta && fecha <= p.hasta) return;
    personas.push({ p, hasta: h, estado: p.estadoUlt || p.estado });
  });
  return { feriados, personas };
}

// al pasar el último día ("hasta"), vuelve solo a Presente / Operativa
/**
 * @param {import("./tipos").Documento} d
 * @param {import("./tipos").FechaISO} hoy
 * @returns {import("./tipos").Documento} el mismo objeto si no venció nada
 */
function aplicarVencimientos(d, hoy) {
  let cambio = false;
  const personal = d.personal.map((p0) => {
    let p = p0;
    if (p.estado !== "Presente" && p.hasta && hoy > p.hasta) { cambio = true; p = { ...p, estadoUlt: p.estado, ultimoHasta: p.hasta, estado: "Presente", nota: "", desde: "", hasta: "" }; }
    // vacaciones programadas: los períodos futuros esperan en la cola (la persona sigue Presente); se descartan los vencidos
    // y el período que ya empezó pasa a "Vacaciones" con su Desde / Hasta
    let vs = (p.vacs || []).filter((v) => v.hasta >= hoy);
    if (p.estado === "Vacaciones" && p.nota === "Vacaciones programadas" && p.desde && p.desde > hoy) { // versión anterior: período futuro ya activado -> volver a la cola
      vs = [...vs, { desde: p.desde, hasta: p.hasta }]; p = { ...p, estado: "Presente", nota: "", desde: "", hasta: "" };
    }
    vs.sort((x, y) => x.desde.localeCompare(y.desde));
    const vi = p.estado === "Presente" || (p.estado === "Vacaciones" && !p.hasta) ? vs.findIndex((v) => v.desde <= hoy) : -1;
    if (vi >= 0) { const v = vs[vi]; vs = vs.filter((_, k) => k !== vi); p = { ...p, estado: "Vacaciones", desde: v.desde, hasta: v.hasta, nota: "Vacaciones programadas" }; }
    if (vs.length !== (p0.vacs || []).length || p !== p0) { cambio = true; p = { ...p, vacs: vs }; }
    return p;
  });
  const flota = d.flota.map((u) => {
    if (u.estado !== "Operativa" && u.hasta && hoy > u.hasta) { cambio = true; return { ...u, estado: /** @type {const} */ ("Operativa"), nota: "", desde: "", hasta: "" }; }
    return u;
  });
  return cambio ? { ...d, personal, flota } : d;
}

function semanasEntre(a, b) {
  return Math.round((new Date(b + "T00:00:00").getTime() - new Date(a + "T00:00:00").getTime()) / (7 * 86400000));
}

// la franja rota cada lunes: 1 pasa a 2, 2 a 3 y 3 a 1. p.franja es la de la semana de franjaRef.
function franjaEfectiva(p, data, fecha) {
  if (!p || !p.franja) return 0;
  if (p.franjaFija) return p.franja; // franja fija: no rota (el Team A sí rota de franja, como todos)
  const k = semanasEntre(data.franjaRef || inicioSemana(fecha), inicioSemana(fecha));
  return ((((p.franja - 1 + k) % 3) + 3) % 3) + 1;
}

function franjaBaseDesdeEfectiva(f, data, fecha) {
  const k = semanasEntre(data.franjaRef || inicioSemana(fecha), inicioSemana(fecha));
  return ((((f - 1 - k) % 3) + 3) % 3) + 1;
}

// ¿alguien (o una unidad) habilitado con `valor` sirve para un servicio de tipo `tipo`?
function habilita(valor, tipo) {
  if (!tipo || tipo === "Otro") return true;
  if (!valor) return false;
  return valor === "E+A" || valor === tipo;
}

export { franjaDeHora, diaHabilAnterior, estadoEfectivo, presenteEn, operativaEn, diaSiguiente, FERIADOS, esHabil, sumarDias, regresantesPorFeriado, aplicarVencimientos, semanasEntre, franjaEfectiva, franjaBaseDesdeEfectiva, habilita };
