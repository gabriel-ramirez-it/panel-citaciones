// Constantes y utilidades básicas (fechas, horarios, normalización).
import { MAX_REPETIDOS, MAX_DIF_MIN } from "./config.js"; // configurables (solapa Configuración)

// ============================================================
// PANEL DE CITACIÓN. Archivo independiente de TallerPro.
// Guarda sus propios datos en "citacion-panel:data".
// ============================================================

const STORAGE_KEY = "citacion-panel:data";

const BK_KEY = "citacion-panel:bk1";

const CONFLICTO_KEY = "citacion-panel:conflicto"; // lo que no se pudo guardar porque otro guardó antes

const ESTADOS_PERSONA = ["Presente", "Ausente", "Vacaciones", "ART", "Enfermo", "Licencia", "Franco", "Otro"];

const ESTADOS_UNIDAD = ["Operativa", "En taller", "Rota"];

const ROLES = [
  { key: "chofer", label: "Choferes", corto: "CH", uno: "Chofer" },
  { key: "portavalor", label: "Portavalores", corto: "PV", uno: "Portavalor" },
  { key: "custodio", label: "Custodios", corto: "CU", uno: "Custodio" },
];

// Horarios base de la citación (se pueden editar a mano en la planilla).
const HORARIOS_BASE = [
  "06:00", "06:15", "06:30", "06:45", "07:00", "07:15", "07:30", "07:30", "08:00", "08:00",
  "08:30", "08:30", "09:00", "09:00", "09:00", "09:15", "09:30", "10:00", "10:00",
];

const HORARIOS_RETEN = ["06:00", "07:00", "08:00", "09:00", "09:30"];

// Recorridos base con 19 recorridos (el 13 no existe): [número, horario]
/** @type {[number, string][]} */
const RECORRIDOS_BASE = [
  [1, "06:00"], [2, "06:15"], [3, "06:30"], [4, "06:45"], [5, "07:00"], [6, "07:15"], [7, "07:30"], [8, "08:00"], [9, "08:30"], [10, "08:45"],
  [11, "09:00"], [12, "09:00"], [14, "09:15"], [15, "09:15"], [16, "09:30"], [17, "09:30"], [18, "10:00"], [19, "10:00"], [20, "10:00"],
];

// Horarios de retén por franja (el retén respeta la franja)
const HORARIOS_RETEN_F = { 1: ["06:00", "07:00"], 2: ["08:00", "09:00"], 3: ["09:30"] };

const TIPOS_SERVICIO = ["EZE", "AEP", "E+A", "Otro"]; // Otro = cliente en especial (sin habilitación)

const uid = (p) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const pad = (n) => String(n).padStart(2, "0");

// horarios de salida temprana (cada 30 minutos, de 06:00 a 20:00)
const HORAS_SALIDA = Array.from({ length: 29 }, (_, i) => { const m = 6 * 60 + i * 30; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; });

const etiquetaPermiso = (pm, nombre) => `${pm.tipo === "ingreso" ? "Ingresa" : "Sale temprano"} ${nombre ? nombre + " " : ""}${pm.hora}`;

const RECORRIDO_OPCIONES = () => RECORRIDOS_BASE.map(([n, h]) => ({ key: "r" + n, rec: String(n), hora: h }));

// opciones de horario para los desplegables (cada 15 minutos, de 05:00 a 12:00)
const HORAS_OPCIONES = Array.from({ length: 29 }, (_, i) => { const m = 5 * 60 + i * 15; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; });

const isoDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const todayISO = () => isoDe(new Date());

const fmtFecha = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

function proximoDiaHabil() {
  const d = new Date();
  do {
    d.setDate(d.getDate() + 1);
  } while (d.getDay() === 0 || d.getDay() === 6);
  return isoDe(d);
}

function aMin(h) {
  const m = String(h || "").match(/^(\d{1,2}):(\d{2})$/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

function inicioSemana(iso) {
  const d = new Date(iso + "T00:00:00");
  const dow = (d.getDay() + 6) % 7; // lunes = 0
  d.setDate(d.getDate() - dow);
  return isoDe(d);
}

function normalizar(s) {
  return (s || "")
    .toString()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function normFila(f) {
  return {
    movil: f.movil || "", hora: f.hora || "", chofer: f.chofer || "", portavalor: f.portavalor || "",
    cu1: f.cu1 || "", cu2: f.cu2 || "", detalle: f.detalle || "", rec: f.rec ? String(f.rec) : "", esp: f.esp || "",
  };
}

// padrón base: compara por apellido + primer nombre para detectar choferes (u otros) que faltan o están con otro rol
const claveNombre = (n) => {
  const [ap, ...resto] = normalizar(n).replace(/,/g, " ").split(" ").filter(Boolean);
  return (ap || "") + "|" + ((resto[0] || "").slice(0, 3));
};

// Número de ruta de cada fila: las que tienen recorrido base lo conservan; las agregadas (adicionales,
// servicios especiales, filas a mano) siguen después del número más alto: 21, 22…
/** @param {{ rec?: string }[]} filas @returns {string[]} */
const numerosRuta = (filas) => {
  let n = Math.max(0, ...filas.map((f) => parseInt(f.rec, 10) || 0));
  return filas.map((f) => (parseInt(f.rec, 10) ? String(parseInt(f.rec, 10)) : String(++n)));
};

export { STORAGE_KEY, BK_KEY, CONFLICTO_KEY, ESTADOS_PERSONA, ESTADOS_UNIDAD, ROLES, HORARIOS_BASE, HORARIOS_RETEN, RECORRIDOS_BASE, HORARIOS_RETEN_F, TIPOS_SERVICIO, MAX_REPETIDOS, MAX_DIF_MIN, uid, pad, HORAS_SALIDA, etiquetaPermiso, RECORRIDO_OPCIONES, HORAS_OPCIONES, isoDe, todayISO, fmtFecha, proximoDiaHabil, aMin, inicioSemana, normalizar, normFila, claveNombre, numerosRuta };
