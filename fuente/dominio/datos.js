// Estructura del documento: datos iniciales, normalización y migraciones.
import { ESTADOS_PERSONA, ESTADOS_UNIDAD, TIPOS_SERVICIO, normFila, normalizar, uid } from "./base.js";
import { normSabados } from "./sabados.js";
import { normConfig } from "./config.js";
import { AUSENTES_INICIAL, CITACION_LUNES_SEED, ESPECIAL_PERSONAL, ESPECIAL_UNIDADES, FLOTA_INICIAL, FRANJA_FIJA_INICIAL, FRANJA_INICIAL, HAB_INICIAL, LEGAJO_POR_CODIGO, MIGRACION_V2, NOMBRES_EXACTOS, PERSONAL_INICIAL, RETEN_FIJO_INICIAL, UNIDADES_FIJAS_INICIAL, VENTANA_INICIAL } from "./semilla.js"; // datos de referencia: llegan del servidor (cargarSemilla)
const rolDeCodigo = (cod) => {
  const p = String(cod).toUpperCase();
  if (p.startsWith("CH")) return "chofer";
  if (p.startsWith("PV")) return "portavalor";
  if (p.startsWith("CU")) return "custodio";
  return "";
}; // datos de referencia: llegan del servidor (cargarSemilla)

// Unidades habilitadas para servicios especiales: EZE = Ezeiza, AEP = Aeroparque, E+A = ambos
const DESTINOS_ESP = ["EZE", "AEP", "E+A"]; // datos de referencia: llegan del servidor (cargarSemilla)
const FRANJA_REF = "2026-10-26";

function datosIniciales() {
  const personal = PERSONAL_INICIAL.map(([codigo, nombre]) => {
    const aus = AUSENTES_INICIAL[codigo];
    return {
      id: uid("per"), codigo, nombre: NOMBRES_EXACTOS[String(LEGAJO_POR_CODIGO[codigo] || "")] ?? nombre, rol: rolDeCodigo(codigo), estado: aus ? aus[0] : "Presente", nota: aus ? aus[1] : "",
      prioridad: false, especial: ESPECIAL_PERSONAL.includes(codigo) ? "E+A" : "", legajo: String(LEGAJO_POR_CODIGO[codigo] || ""),
      franja: FRANJA_FIJA_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] || FRANJA_INICIAL[codigo] || 0,
      franjaFija: !!FRANJA_FIJA_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")],
      retenFijo: RETEN_FIJO_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] || "",
      hab: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] ? { cred: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][0], eze: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][1], aep: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][2], nota: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][3] } : null,
      ventana: VENTANA_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] ? { desde: VENTANA_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][0], hasta: VENTANA_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][1] } : null,
    };
  });
  return {
    version: 3, nombresExactosV2: true, habV1: true,
    franjaRef: FRANJA_REF,
    personal,
    flota: FLOTA_INICIAL.map(([numero, patente]) => ({
      id: uid("uni"), numero, patente, estado: "Operativa", nota: "", especial: ESPECIAL_UNIDADES[numero] || "", hora: "", choferId: "",
    })),
    citaciones: [citacionLunesSeed(personal)],
    permisos: [],
    sabados: normSabados(null),
  };
}

function citacionLunesSeed(personal) {
  const idDe = (cod) => (personal.find((p) => p.codigo === cod) || {}).id || "";
  const filas = [];
  const retenes = [];
  CITACION_LUNES_SEED.forEach(([rec, reten, hora, ch, pv, c1, c2]) => {
    const f = { movil: "", hora, chofer: idDe(ch), portavalor: idDe(pv), cu1: idDe(c1), cu2: idDe(c2), detalle: reten ? "RETEN" : "", rec: String(rec), esp: "" };
    (reten ? retenes : filas).push(f);
  });
  return { id: uid("cit"), fecha: FRANJA_REF, filas, retenes };
}

function normEsp(v) {
  return v === true ? "E+A" : DESTINOS_ESP.includes(v) ? v : "";
} // datos de referencia: llegan del servidor (cargarSemilla)

/**
 * Valida y completa un documento leído (de la base, de un respaldo o de otra versión del panel) y aplica las migraciones.
 * @param {any} raw
 * @returns {import("./tipos").Documento}
 */
function normalizarDatos(raw) {
  const base = { version: 3, franjaRef: "", personal: [], flota: [], citaciones: [], permisos: [], teamADest: {}, nombresExactosV2: false };
  if (!raw || typeof raw !== "object") return base;
  base.version = raw.version || 1;
  base.franjaRef = /^\d{4}-\d{2}-\d{2}$/.test(raw.franjaRef || "") ? raw.franjaRef : "";
  base.teamADest = {};
  ["F1", "F2", "F3"].forEach((k) => { if (raw.teamADest && typeof raw.teamADest[k] === "string" && raw.teamADest[k]) base.teamADest[k] = raw.teamADest[k]; });
  base.personal = (raw.personal || []).map((p) => ({
    id: p.id || uid("per"), codigo: p.codigo || "", nombre: p.nombre || "",
    rol: ["chofer", "portavalor", "custodio"].includes(p.rol) ? p.rol : rolDeCodigo(p.codigo) || "custodio",
    estado: ESTADOS_PERSONA.includes(p.estado) ? p.estado : "Presente",
    nota: p.nota || "", prioridad: p.prioridad === true, especial: normEsp(p.especial),
    hab: p.hab && typeof p.hab === "object" ? { cred: /^\d{4}-\d{2}-\d{2}$/.test(p.hab.cred || "") ? p.hab.cred : "", eze: /^\d{4}-\d{2}-\d{2}$/.test(p.hab.eze || "") ? p.hab.eze : "", aep: /^\d{4}-\d{2}-\d{2}$/.test(p.hab.aep || "") ? p.hab.aep : "", nota: String(p.hab.nota || "") } : null,
    franja: typeof p.franjaFija !== "boolean" && FRANJA_FIJA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] ? FRANJA_FIJA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] : [1, 2, 3].includes(p.franja) ? p.franja : 0,
    legajo: String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || ""),
    desde: /^\d{4}-\d{2}-\d{2}$/.test(p.desde || "") ? p.desde : "",
    hasta: /^\d{4}-\d{2}-\d{2}$/.test(p.hasta || "") ? p.hasta : "",
    ultimoHasta: /^\d{4}-\d{2}-\d{2}$/.test(p.ultimoHasta || "") ? p.ultimoHasta : "",
    estadoUlt: ESTADOS_PERSONA.includes(p.estadoUlt) ? p.estadoUlt : "",
    franjaFija: typeof p.franjaFija === "boolean" ? p.franjaFija : !!FRANJA_FIJA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")],
    retenFijo: p.retenFijo === undefined ? RETEN_FIJO_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] || "" : /^\d{1,2}:\d{2}$/.test(p.retenFijo || "") ? String(p.retenFijo).padStart(5, "0") : "",
    ventana: p.ventana === undefined
      ? (VENTANA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] ? { desde: VENTANA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")][0], hasta: VENTANA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")][1] } : null)
      : p.ventana && /^\d{1,2}:\d{2}$/.test(p.ventana.desde || "") && /^\d{1,2}:\d{2}$/.test(p.ventana.hasta || "") ? { desde: p.ventana.desde, hasta: p.ventana.hasta } : null,
    vacs: (Array.isArray(p.vacs) ? p.vacs : []).filter((v) => v && /^\d{4}-\d{2}-\d{2}$/.test(v.desde || "") && /^\d{4}-\d{2}-\d{2}$/.test(v.hasta || "") && v.hasta >= v.desde).map((v) => ({ desde: v.desde, hasta: v.hasta })),
  }));
  base.habV1 = raw.habV1 === true;
  if (!base.habV1 && base.personal.length) {
    base.personal = base.personal.map((p) => (!p.hab && HAB_INICIAL[p.legajo] ? { ...p, hab: { cred: HAB_INICIAL[p.legajo][0], eze: HAB_INICIAL[p.legajo][1], aep: HAB_INICIAL[p.legajo][2], nota: HAB_INICIAL[p.legajo][3] } } : p));
    base.habV1 = true;
  }
  base.nombresExactosV2 = raw.nombresExactosV2 === true;
  if (!base.nombresExactosV2 && base.personal.length) {
    base.personal = base.personal.map((p) => (NOMBRES_EXACTOS[p.legajo] !== undefined ? { ...p, nombre: NOMBRES_EXACTOS[p.legajo] } : p));
    base.nombresExactosV2 = true;
  }
  base.flota = (raw.flota || []).map((u) => ({
    id: u.id || uid("uni"), numero: String(u.numero || ""), patente: u.patente || "",
    estado: ESTADOS_UNIDAD.includes(u.estado) ? u.estado : "Operativa", nota: u.nota || "", especial: normEsp(u.especial),
    hora: /^\d{1,2}:\d{2}$/.test(u.hora || "") ? u.hora : "",
    choferId: typeof u.choferId === "string" ? u.choferId : "",
    desde: /^\d{4}-\d{2}-\d{2}$/.test(u.desde || "") ? u.desde : "",
    hasta: /^\d{4}-\d{2}-\d{2}$/.test(u.hasta || "") ? u.hasta : "",
  }));
  base.permisos = (raw.permisos || [])
    .filter((x) => x && x.personaId && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha || ""))
    .map((x) => ({ id: x.id || uid("perm"), personaId: x.personaId, fecha: x.fecha, hora: /^\d{1,2}:\d{2}$/.test(x.hora || "") ? x.hora : "", nota: x.nota || "", tipo: x.tipo === "ingreso" ? "ingreso" : "salida", slot: /^r\d+$|^reten$/.test(x.slot || "") ? x.slot : "" }));
  base.sabados = normSabados(raw.sabados);
  // unidades que no salen a recorridos por una asignación fija (ej. "Planta Herrera")
  base.unidadesFijas = {};
  const ufSrc = raw.unidadesFijas && typeof raw.unidadesFijas === "object" ? raw.unidadesFijas : UNIDADES_FIJAS_INICIAL;
  Object.entries(ufSrc).forEach(([u, m]) => { if (String(u).trim() && typeof m === "string") base.unidadesFijas[String(u).trim()] = m; });
  base.servicios = (Array.isArray(raw.servicios) ? raw.servicios : []).filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha || "")).map((x) => ({
    id: x.id || uid("srv"), fecha: x.fecha, hora: /^\d{1,2}:\d{2}$/.test(x.hora || "") ? x.hora : "", tipo: TIPOS_SERVICIO.includes(x.tipo) ? x.tipo : "Otro",
    comentario: x.comentario || "", equipos: Math.max(1, Number(x.equipos) || 1), estado: ["pendiente", "citacion", "cancelado"].includes(x.estado) ? x.estado : "pendiente",
    asignado: Array.isArray(x.asignado) ? x.asignado : null, creado: x.creado || "",
  }));
  base.partes = {};
  if (raw.partes && typeof raw.partes === "object") Object.entries(raw.partes).forEach(([f, l]) => { if (/^\d{4}-\d{2}-\d{2}$/.test(f) && Array.isArray(l)) base.partes[f] = l.filter((x) => Array.isArray(x) && x[3]).map((x) => x.slice(0, 5).map((v) => (v === null || v === undefined ? "" : String(v)))); });
  base.citaciones = (raw.citaciones || []).map((c) => ({
    id: c.id || uid("cit"), fecha: c.fecha || "",
    filas: (c.filas || []).map(normFila),
    retenes: (c.retenes || []).map(normFila),
    ...(c.snap && c.snap.dot && c.snap.aus ? { snap: c.snap } : {}),
  }));
  // configuración editable (feriados, franjas, umbrales): solo si el documento la tiene; si no, rige la de fábrica
  if (raw.config && typeof raw.config === "object") base.config = normConfig(raw.config);
  return migrar(base);
}

// Migraciones únicas. v2: franjas, bajas del padrón, un cambio de rol a portavalor, ausentes y citación del lunes 26/10 como historial
// (los nombres concretos vienen en la semilla: MIGRACION_V2).
// v3: las franjas cargadas corresponden a la semana del lunes 26/10 (en v2 se habían tomado como las del 19/10).
function migrar(d) {
  if (d.version >= 3) return d;
  if (d.version === 2) {
    const citaciones = d.citaciones.filter((c) => !(c.fecha === "2026-10-19" && c.filas.every((f) => !f.movil)));
    const con = citaciones.some((c) => c.fecha === FRANJA_REF) ? citaciones : [...citaciones, citacionLunesSeed(d.personal)].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    return { ...d, version: 3, franjaRef: FRANJA_REF, citaciones: con };
  }
  const bajas = MIGRACION_V2.bajas.map((b) => normalizar(b) + ",");
  const pv = MIGRACION_V2.portavalor;
  const sinBajas = d.personal.filter((p) => !bajas.some((b) => normalizar(p.nombre).startsWith(b)));
  const personal = sinBajas.map((p) => {
    let q = { ...p };
    if (pv && new RegExp(pv.nombre, "i").test(normalizar(p.nombre))) q = { ...q, rol: "portavalor", codigo: q.codigo === pv.codigoViejo ? pv.codigoNuevo : q.codigo };
    if (!q.franja && FRANJA_INICIAL[q.codigo]) q.franja = FRANJA_INICIAL[q.codigo];
    if (q.estado === "Presente" && AUSENTES_INICIAL[q.codigo]) q = { ...q, estado: AUSENTES_INICIAL[q.codigo][0], nota: q.nota || AUSENTES_INICIAL[q.codigo][1] };
    return q;
  });
  const citaciones = d.citaciones.some((c) => c.fecha === FRANJA_REF) ? d.citaciones : [...d.citaciones, citacionLunesSeed(personal)].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  return { ...d, version: 3, franjaRef: FRANJA_REF, personal, citaciones };
}

export { rolDeCodigo, DESTINOS_ESP, FRANJA_REF, datosIniciales, citacionLunesSeed, normEsp, normalizarDatos, migrar };
