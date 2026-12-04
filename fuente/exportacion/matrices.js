// Planillas de exportación (Weis, Sigestión, WhatsApp).
import { fmtFecha, numerosRuta } from "../dominio/base.js";
import { LEGAJOS_PLANTA, NOMBRES_EXACTOS } from "../dominio/semilla.js";

// ------------------------------------------------------------
// ARCHIVOS PARA EXPORTAR: "Citacion Weis", "citacion Sigestion" y la planilla de citación para WhatsApp
// ------------------------------------------------------------
function matricesExportacion(data, filas, retenes, fecha) {
  const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
  const nombre = (id) => (porId[id] ? (NOMBRES_EXACTOS[String(porId[id].legajo || "").trim()] !== undefined ? porId[id].nombre : porId[id].nombre.replace(/\s+/g, " ").trim()) : "");
  const legajo = (id) => {
    const l = porId[id] ? String(porId[id].legajo || "").trim() : "";
    return /^\d+$/.test(l) ? Number(l) : l;
  };
  const ub = (m) => (/^\d+$/.test(String(m || "")) ? Number(m) : m || "");
  const vacia = (f) => !f.movil && !f.chofer && !f.portavalor && !f.cu1 && !f.cu2;
  // Weis: recorridos "Ruta N" (los agregados siguen después del más alto) y retenes "ZReten N" (siguen la numeración)
  const nums = numerosRuta(filas);
  let n = Math.max(0, ...nums.map(Number));
  const todas = [
    ...filas.map((f, i) => ({ f, etiqueta: "Ruta " + nums[i] })).filter((x) => !vacia(x.f)),
    ...retenes.filter((f) => !vacia(f)).map((f) => ({ f, etiqueta: "ZReten " + ++n })),
  ];
  const weis = [["Recorrido", "Hora", "UB", "Legajo portavalor", "Nombre de portavalor", "Legajo custodio 1", "Nombre de custodio 1", "Legajo custodio 2", "Nombre de custodio 2", "Legajo chofer", "Nombre de chofer"]];
  const sige = [["UB", "Chofer", "Portavalor", "Custodio 1", "Custodio 2", "Horario"]];
  todas.forEach(({ f, etiqueta }) => {
    weis.push([etiqueta, f.hora, ub(f.movil), legajo(f.portavalor), nombre(f.portavalor), legajo(f.cu1), nombre(f.cu1), legajo(f.cu2), nombre(f.cu2), legajo(f.chofer), nombre(f.chofer)]);
    sige.push([ub(f.movil), nombre(f.chofer), nombre(f.portavalor), nombre(f.cu1), nombre(f.cu2), f.hora]);
  });
  // planilla de citación (para WhatsApp): una fila por persona citada, en orden alfabético, con su hora de ingreso
  const ROL_PLANILLA = { chofer: "Chofer de Camión Blindado", portavalor: "Chofer con Firma", custodio: "Custodio de Unidad Blindada" };
  // LEGAJOS_PLANTA (semilla): figuran como "Custodio de Planta" en la planilla de Sigestion
  const personas = {};
  [...filas, ...retenes].forEach((f) => {
    [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => { if (porId[id] && f.hora && !personas[id]) personas[id] = f.hora; });
  });
  const wsp = [["Legajo", "CATEGORIA", "Empleado", "Fecha_Citación", "Horario"]];
  Object.keys(personas)
    .sort((x, y) => nombre(x).localeCompare(nombre(y), "es", { sensitivity: "base" }))
    .forEach((id) => {
      const p = porId[id];
      const rol = LEGAJOS_PLANTA.includes(String(p.legajo)) ? "Custodio de Planta" : ROL_PLANILLA[p.rol] || "";
      wsp.push([legajo(id), rol, nombre(id), fecha ? fmtFecha(fecha) : "", personas[id]]);
    });
  return { weis, sige, wsp };
}

export { matricesExportacion };
