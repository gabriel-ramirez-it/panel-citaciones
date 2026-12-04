// Configuración editable del motor (solapa Configuración, solo admin y dev).
// Se guarda dentro del documento del panel (data.config): viaja con los datos, queda en el historial y en los respaldos.
// Los módulos importan estos `let`: los imports de ES son enlaces vivos, así que ven el valor que deje aplicarConfig().

// Feriados y no laborables (días sin actividad) que trae el panel si nadie cargó otros.
export const FERIADOS_DEFECTO = {
  "2026-10-12": "Diversidad Cultural", "2026-11-23": "Soberanía Nacional", "2026-12-07": "Puente turístico (no laborable)", "2026-12-08": "Inmaculada Concepción", "2026-12-25": "Navidad",
  "2027-01-01": "Año Nuevo", "2027-02-08": "Carnaval", "2027-02-09": "Carnaval", "2027-03-24": "Memoria, Verdad y Justicia", "2027-03-25": "Jueves Santo (no laborable)", "2027-03-26": "Viernes Santo",
  "2027-04-02": "Malvinas", "2027-05-25": "Revolución de Mayo", "2027-06-21": "Güemes (trasladado)", "2027-07-09": "Independencia", "2027-08-16": "San Martín (trasladado)",
  "2027-10-11": "Diversidad Cultural (trasladado)", "2027-12-08": "Inmaculada Concepción",
};

// Cada umbral: valor por defecto, mínimo, máximo y para qué sirve (lo muestra la pantalla).
export const UMBRALES = {
  maxRepetidos: { defecto: 2, min: 0, max: 4, texto: "Personas que un equipo puede repetir de un equipo del día anterior (rotan al menos las demás)." },
  maxDifMin: { defecto: 120, min: 30, max: 480, texto: "Minutos que puede variar la hora de citación de una persona respecto del día hábil anterior." },
  habAvisoDias: { defecto: 15, min: 1, max: 90, texto: "Días de anticipación para avisar que vence una habilitación." },
  avisoServDias: { defecto: 2, min: 0, max: 30, texto: "Días de anticipación para avisar de un servicio especial." },
  umbralFaltas: { defecto: 3, min: 1, max: 30, texto: "Faltas en el período a partir de las cuales se marca a una persona en Indicadores." },
  dotacionRef: { defecto: 96, min: 1, max: 1000, texto: "Dotación de referencia (personas) para los indicadores." },
  flotaRef: { defecto: 27, min: 1, max: 500, texto: "Flota de referencia (unidades) para los indicadores." },
};
// Ventanas de franja: hasta qué hora (inclusive) se es franja 1 y franja 2; después, franja 3.
export const FRANJAS_DEFECTO = { fin1: "07:15", fin2: "09:00" };

/** @type {Record<string, string>} */
let FERIADOS = { ...FERIADOS_DEFECTO };
let MAX_REPETIDOS = UMBRALES.maxRepetidos.defecto;
let MAX_DIF_MIN = UMBRALES.maxDifMin.defecto;
let HAB_AVISO_DIAS = UMBRALES.habAvisoDias.defecto;
let AVISO_SERV_DIAS = UMBRALES.avisoServDias.defecto;
let UMBRAL_FALTAS = UMBRALES.umbralFaltas.defecto;
let DOTACION_REF = UMBRALES.dotacionRef.defecto;
let FLOTA_REF = UMBRALES.flotaRef.defecto;
let FRANJA_FIN_1 = 7 * 60 + 15; // minutos
let FRANJA_FIN_2 = 9 * 60;

// fecha ISO que existe en el calendario (no "2027-13-01" ni "2027-02-30")
const ISO = { test: (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && (() => { const [a, m, d] = s.split("-").map(Number); const x = new Date(Date.UTC(a, m - 1, d)); return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d; })() };
const HORA = /^([01]?\d|2[0-3]):[0-5]\d$/;
const aMinutos = (h) => { const [a, b] = String(h).split(":").map(Number); return a * 60 + b; };

/**
 * Deja la configuración válida y completa: lo que falte o esté mal toma el valor por defecto.
 * @param {unknown} raw
 * @returns {import("./tipos").Config}
 */
export function normConfig(raw) {
  const c = /** @type {any} */ (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {});
  /** @type {Record<string, string>} */
  const feriados = {};
  if (c.feriados && typeof c.feriados === "object") {
    for (const [f, n] of Object.entries(c.feriados)) if (ISO.test(f) && typeof n === "string" && n.trim()) feriados[f] = n.trim().slice(0, 80);
  }
  const umbrales = /** @type {import("./tipos").Config["umbrales"]} */ ({});
  for (const [k, u] of Object.entries(UMBRALES)) {
    const v = Number(c.umbrales && c.umbrales[k]);
    umbrales[k] = Number.isInteger(v) && v >= u.min && v <= u.max ? v : u.defecto;
  }
  const fr = c.franjas || {};
  let franjas = { fin1: HORA.test(fr.fin1 || "") ? fr.fin1.padStart(5, "0") : FRANJAS_DEFECTO.fin1, fin2: HORA.test(fr.fin2 || "") ? fr.fin2.padStart(5, "0") : FRANJAS_DEFECTO.fin2 };
  if (aMinutos(franjas.fin1) >= aMinutos(franjas.fin2)) franjas = { ...FRANJAS_DEFECTO };
  return { feriados: c.feriados && typeof c.feriados === "object" ? feriados : { ...FERIADOS_DEFECTO }, umbrales, franjas };
}

/**
 * Aplica la configuración del documento (o la de fábrica si no hay). Devuelve la configuración normalizada.
 * @param {unknown} raw
 * @returns {import("./tipos").Config}
 */
export function aplicarConfig(raw) {
  const c = normConfig(raw);
  FERIADOS = c.feriados;
  MAX_REPETIDOS = c.umbrales.maxRepetidos;
  MAX_DIF_MIN = c.umbrales.maxDifMin;
  HAB_AVISO_DIAS = c.umbrales.habAvisoDias;
  AVISO_SERV_DIAS = c.umbrales.avisoServDias;
  UMBRAL_FALTAS = c.umbrales.umbralFaltas;
  DOTACION_REF = c.umbrales.dotacionRef;
  FLOTA_REF = c.umbrales.flotaRef;
  FRANJA_FIN_1 = aMinutos(c.franjas.fin1);
  FRANJA_FIN_2 = aMinutos(c.franjas.fin2);
  return c;
}

export { FERIADOS, MAX_REPETIDOS, MAX_DIF_MIN, HAB_AVISO_DIAS, AVISO_SERV_DIAS, UMBRAL_FALTAS, DOTACION_REF, FLOTA_REF, FRANJA_FIN_1, FRANJA_FIN_2 };
