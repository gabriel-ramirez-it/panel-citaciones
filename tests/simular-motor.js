// Simulación del motor de citación sobre los datos anónimos (tests/fixtures/datos-anonimos.json):
// arma día por día las citaciones de seis semanas (con feriados), las va guardando como historial,
// controla cada una, arma la exportación, los sábados y el resumen del período.
// La usan las pruebas (tests/motor.test.js) y sirve para comparar dos versiones del motor.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "datos-anonimos.json");
export const DESDE = "2026-11-09";
export const HASTA = "2026-12-18";

// Math.random y la fecha "de hoy" fijos: el motor genera ids y algunas funciones miran el día actual
export function conAzarFijo(fn, semilla = 12345, ahora = Date.UTC(2026, 10, 9, 12)) {
  const R = Math.random;
  const D = globalThis.Date;
  let s = semilla >>> 0;
  Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  class Fija extends D {
    constructor(...a) { if (a.length) super(...a); else super(ahora); }
    static now() { return ahora; }
  }
  globalThis.Date = Fija;
  try { return fn(); } finally { Math.random = R; globalThis.Date = D; }
}

const semillaDe = (doc) => ({
  formato: 1,
  personal: doc.personal.map((p) => [p.codigo, p.nombre]),
  legajoPorCodigo: Object.fromEntries(doc.personal.filter((p) => p.codigo && p.legajo).map((p) => [p.codigo, Number(p.legajo)])),
  legajosPlanta: doc.personal.filter((p) => p.rol === "custodio").slice(0, 2).map((p) => p.legajo),
});

// api: { cargarSemilla, normalizarDatos, aplicarVencimientos, esHabil, planificar, armarCitacion, controlar,
//        matricesExportacion, regresantesPorFeriado, resumenPeriodo, armarSabado, sumarDias }
export function simular(api, { doc = JSON.parse(fs.readFileSync(FIXTURE, "utf8")), semilla } = {}) {
  return conAzarFijo(() => {
    api.cargarSemilla(semilla || semillaDe(doc));
    // sin documento guardado el panel arranca con datosIniciales() (usa toda la semilla)
    let data = doc === null ? api.datosIniciales() : api.normalizarDatos(doc);
    const dias = [];
    for (let d = DESDE; d <= HASTA; d = api.sumarDias(d, 1)) {
      data = api.aplicarVencimientos(data, d);
      const dow = new Date(d + "T00:00:00").getDay();
      if (api.esHabil(d)) {
        const plan = api.planificar(data, d);
        const feriado = api.regresantesPorFeriado(data, d);
        // variantes del asistente: los miércoles un horario extra, los viernes un servicio especial
        const opts = dow === 3 ? { extras: ["10:30"] } : dow === 5 ? { especiales: [{ hora: "08:00", tipo: "EZE", reemplaza: "ninguno" }] } : {};
        const r = api.armarCitacion(data, d, opts);
        const problemas = api.controlar(data, d, r.filas, r.retenes, { ids: new Set(), filas: new Set() });
        const exportacion = api.matricesExportacion(data, r.filas, r.retenes, d);
        dias.push({ fecha: d, plan, feriado: { personas: feriado.personas.map((x) => x.p.id), ...Object.fromEntries(Object.entries(feriado).filter(([k]) => k !== "personas")) }, filas: r.filas, retenes: r.retenes, avisos: r.avisos, problemas, exportacion });
        data = { ...data, citaciones: [...data.citaciones, { id: "cit_" + d, fecha: d, filas: r.filas, retenes: r.retenes }] };
      } else if (dow === 6) {
        const anot = ["chofer", "portavalor", "custodio"].flatMap((rol) => data.personal.filter((p) => p.rol === rol && p.legajo).slice(0, rol === "custodio" ? 8 : 4).map((p) => p.legajo));
        const r = api.armarSabado(data, d, anot, ["07:00", "08:00"]);
        dias.push({ fecha: d, sabado: { filas: r.filas, avisos: r.avisos, ranking: r.ranking } });
      }
    }
    const resumen = api.resumenPeriodo(data, "2026-11-01", "2026-11-30", HASTA);
    return { dias, resumen, personal: data.personal.map((p) => ({ id: p.id, estado: p.estado, desde: p.desde, hasta: p.hasta })) };
  });
}
