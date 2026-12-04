// Modelo de datos del Panel de Citación (el documento "citacion-panel:data").
// Primer paso de la migración a TypeScript: los módulos de fuente/dominio lo usan con JSDoc
// (/** @param {import("./tipos").Documento} data */) y `npm run tipos` lo revisa.

/** Fecha ISO "AAAA-MM-DD" */
export type FechaISO = string;
/** Hora "HH:MM" */
export type Hora = string;
export type Rol = "chofer" | "portavalor" | "custodio";
export type EstadoPersona = "Presente" | "Ausente" | "Vacaciones" | "ART" | "Enfermo" | "Licencia" | "Franco" | "Otro";
export type EstadoUnidad = "Operativa" | "En taller" | "Rota";
/** Habilitación para servicios especiales: Ezeiza, Aeroparque, ambos o ninguna */
export type Especial = "" | "EZE" | "AEP" | "E+A";
export type TipoServicio = "EZE" | "AEP" | "E+A" | "Otro";

export interface Habilitacion { cred: FechaISO | ""; eze: FechaISO | ""; aep: FechaISO | ""; nota: string }
export interface Periodo { desde: FechaISO; hasta: FechaISO }

export interface Persona {
  id: string;
  codigo: string;
  nombre: string;
  rol: Rol;
  estado: EstadoPersona;
  nota: string;
  /** Team A */
  prioridad: boolean;
  especial: Especial;
  hab: Habilitacion | null;
  /** franja (1, 2 o 3) en la semana de Documento.franjaRef; 0 = sin cargar */
  franja: 0 | 1 | 2 | 3;
  franjaFija: boolean;
  legajo: string;
  /** ausencia con fechas: primer y último día fuera */
  desde: FechaISO | "";
  hasta: FechaISO | "";
  ultimoHasta: FechaISO | "";
  estadoUlt: EstadoPersona | "";
  /** siempre de retén a esa hora */
  retenFijo: Hora | "";
  /** siempre citado entre esas horas */
  ventana: { desde: Hora; hasta: Hora } | null;
  /** vacaciones programadas */
  vacs: Periodo[];
}

export interface Unidad {
  id: string;
  numero: string;
  patente: string;
  estado: EstadoUnidad;
  nota: string;
  especial: Especial;
  hora: Hora | "";
  choferId: string;
  desde: FechaISO | "";
  hasta: FechaISO | "";
}

/** Una fila de la planilla (recorrido o retén): ids de Persona */
export interface Fila {
  movil: string;
  hora: Hora | "";
  chofer: string;
  portavalor: string;
  cu1: string;
  cu2: string;
  detalle: string;
  rec: string;
  /** servicio especial de la fila (TipoServicio o "") */
  esp: string;
  exFranja?: string[];
  servId?: string;
}

export interface Citacion { id: string; fecha: FechaISO; filas: Fila[]; retenes: Fila[]; snap?: unknown }

export interface Permiso { id: string; personaId: string; fecha: FechaISO; hora: Hora | ""; nota: string; tipo: "ingreso" | "salida"; slot: string }

export interface Servicio {
  id: string; fecha: FechaISO; hora: Hora | ""; tipo: TipoServicio; comentario: string; equipos: number;
  estado: "pendiente" | "citacion" | "cancelado"; asignado: unknown[] | null; creado: string;
}

export interface Sabados {
  /** por fecha: legajos que salieron (t), anotados (a), no anotados (na) */
  hist: Record<FechaISO, { t: string[]; a: string[]; na?: string[]; tipo?: "feriado" }>;
  anot: Record<FechaISO, string[]>;
  cits: Record<FechaISO, { filas: Fila[] }>;
}

export interface Config {
  feriados: Record<FechaISO, string>;
  umbrales: {
    maxRepetidos: number; maxDifMin: number; habAvisoDias: number; avisoServDias: number;
    umbralFaltas: number; dotacionRef: number; flotaRef: number;
  };
  franjas: { fin1: Hora; fin2: Hora };
}

export interface Documento {
  version: number;
  franjaRef: FechaISO | "";
  personal: Persona[];
  flota: Unidad[];
  citaciones: Citacion[];
  permisos: Permiso[];
  teamADest: Partial<Record<"F1" | "F2" | "F3", string>>;
  nombresExactosV2: boolean;
  habV1?: boolean;
  sabados?: Sabados;
  unidadesFijas?: Record<string, string>;
  servicios?: Servicio[];
  /** partes diarios importados: por fecha, filas [legajo, nombre, ...] */
  partes?: Record<FechaISO, string[][]>;
  /** configuración editable (solapa Configuración); si falta, rige la de fábrica */
  config?: Config;
}

/** Lugar de la planilla a completar al armar */
export interface Slot { key: string; rec: string; hora: Hora; tipoEsp: TipoServicio | ""; detalle: string; servId?: string; franja?: number }

export interface OpcionesArmado {
  quitar?: string[];
  extras?: Hora[];
  especiales?: { hora: Hora; tipo: TipoServicio; reemplaza?: string; detalle?: string; servId?: string }[];
  prioridades?: Record<string, unknown>;
  retiros?: { id: string; slot: string; nota?: string }[];
  retenForzado?: { id: string; slot: string; nota?: string; desde?: Hora | "" }[];
  sinQuitar?: boolean;
  permisoSlots?: Record<string, string>;
}

export interface ResultadoArmado { filas: Fila[]; retenes: Fila[]; avisos: string[]; base: unknown }
