// Datos de referencia que llegan del servidor al iniciar sesión (GET /api/semilla). Nunca en el código.

// ------------------------------------------------------------
// Datos de referencia (padrón inicial, legajos, habilitaciones, sábados...)
// No van en el código: el servidor los guarda aparte (GET /api/semilla) y se cargan al iniciar sesión.
// Sin ellos el panel funciona igual con los datos guardados; solo quedan vacíos los botones "Cargar la lista".
// ------------------------------------------------------------
let PERSONAL_INICIAL = [];

// Unidades vistas en la planilla de citación; las patentes que ya conozco quedan cargadas.
let FLOTA_INICIAL = [];

let ESPECIAL_UNIDADES = {}; // datos de referencia: llegan del servidor (cargarSemilla)

// Personal habilitado para Ezeiza / Aeroparque (por código del panel)
let ESPECIAL_PERSONAL = []; // datos de referencia: llegan del servidor (cargarSemilla)

let LEGAJO_POR_CODIGO = {}; // datos de referencia: llegan del servidor (cargarSemilla)
// Reglas fijas por legajo (se aplican una sola vez a quien todavía no las tenga; después se editan en Personal)
let VENTANA_INICIAL = {}; // datos de referencia: llegan del servidor (cargarSemilla)
let RETEN_FIJO_INICIAL = {}; // datos de referencia: llegan del servidor (cargarSemilla)
let FRANJA_FIJA_INICIAL = {}; // lunes de la semana a la que corresponden las franjas cargadas (citación del lunes 26/10)
let FRANJA_INICIAL = {}; // datos de referencia: llegan del servidor (cargarSemilla)
let AUSENTES_INICIAL = {}; // datos de referencia: llegan del servidor (cargarSemilla)
// Citación del lunes 26/10 (por código de persona) para que sirva de historial/base: [recorrido, esRetén, hora, CH, PV, CU1, CU2]
let CITACION_LUNES_SEED = []; // datos de referencia: llegan del servidor (cargarSemilla)
let MIGRACION_V2 = { bajas: [], portavalor: null }; // datos de referencia: llegan del servidor (cargarSemilla)
let LEGAJOS_PLANTA = []; // datos de referencia: llegan del servidor (cargarSemilla)
let AJUSTE_HABILITADOS = { aChofer: null, agregar: null }; // datos de referencia: llegan del servidor (cargarSemilla)

function cargarSemilla(s) {
  if (!s || typeof s !== "object") return false;
  const lista = (v) => (Array.isArray(v) ? v : []);
  const mapa = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  PERSONAL_INICIAL = lista(s.personal);
  FLOTA_INICIAL = lista(s.flota);
  ESPECIAL_UNIDADES = mapa(s.especialUnidades);
  ESPECIAL_PERSONAL = lista(s.especialPersonal);
  LEGAJO_POR_CODIGO = mapa(s.legajoPorCodigo);
  VENTANA_INICIAL = mapa(s.ventanas);
  RETEN_FIJO_INICIAL = mapa(s.retenFijo);
  FRANJA_FIJA_INICIAL = mapa(s.franjaFija);
  FRANJA_INICIAL = mapa(s.franjas);
  AUSENTES_INICIAL = mapa(s.ausentes);
  CITACION_LUNES_SEED = lista(s.citacionLunes);
  NOMBRES_EXACTOS = mapa(s.nombresExactos);
  HAB_INICIAL = mapa(s.habilitaciones);
  SABADOS_INICIAL = mapa(s.sabados);
  LISTADO_NOMBRES = mapa(s.listadoNombres);
  UNIDADES_FIJAS_INICIAL = mapa(s.unidadesFijas);
  const m = mapa(s.migracionV2);
  MIGRACION_V2 = { bajas: lista(m.bajas).map(String), portavalor: m.portavalor && m.portavalor.nombre ? m.portavalor : null };
  LEGAJOS_PLANTA = lista(s.legajosPlanta).map(String);
  const a = mapa(s.ajusteHabilitados);
  AJUSTE_HABILITADOS = { aChofer: a.aChofer && a.aChofer.nombre ? a.aChofer : null, agregar: a.agregar && a.agregar.nombre ? a.agregar : null };
  return true;
}

// nombres que se cargan EXACTAMENTE como los pasó el usuario (con espacios, comas y mayúsculas tal cual)
let NOMBRES_EXACTOS = {};

let HAB_INICIAL = {};

let SABADOS_INICIAL = {};

// ---------------- Personal ----------------
// nombres del listado de personal del 23/10/26 (por legajo), solo como referencia para corregir nombres
let LISTADO_NOMBRES = {};

let UNIDADES_FIJAS_INICIAL = {};

export { PERSONAL_INICIAL, FLOTA_INICIAL, ESPECIAL_UNIDADES, ESPECIAL_PERSONAL, LEGAJO_POR_CODIGO, VENTANA_INICIAL, RETEN_FIJO_INICIAL, FRANJA_FIJA_INICIAL, FRANJA_INICIAL, AUSENTES_INICIAL, CITACION_LUNES_SEED, MIGRACION_V2, LEGAJOS_PLANTA, AJUSTE_HABILITADOS, cargarSemilla, NOMBRES_EXACTOS, HAB_INICIAL, SABADOS_INICIAL, LISTADO_NOMBRES, UNIDADES_FIJAS_INICIAL };
