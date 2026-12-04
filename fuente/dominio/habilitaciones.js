// Habilitaciones (credencial, Ezeiza, Aeroparque) y servicios especiales.
import { HAB_AVISO_DIAS } from "./config.js"; // configurables (solapa Configuración) // logo provisto por el usuario

 // datos de referencia: llegan del servidor (cargarSemilla)
const diasHasta = (iso, desde) => Math.round((new Date(iso + "T00:00:00").getTime() - new Date(desde + "T00:00:00").getTime()) / 86400000);

// fechas que cuentan para cada persona: la credencial de todos y, solo en los choferes, el manejo en pista de EZE y de AEP
function habFechas(p) {
  const h = p.hab || {};
  const l = [{ clave: "cred", etiqueta: "credencial", fecha: h.cred || "" }];
  if (p.rol === "chofer") { l.push({ clave: "eze", etiqueta: "manejo en pista EZE", fecha: h.eze || "" }); l.push({ clave: "aep", etiqueta: "manejo en pista AEP", fecha: h.aep || "" }); }
  return l;
}

// ¿puede operar en EZE / AEP ese día? (fecha vacía = vencida). Portavalores y custodios: solo cuenta la credencial.
function habEstado(p, fecha) {
  if (!p.hab) return { cargada: false, eze: false, aep: false };
  const h = p.hab;
  const vig = (d) => !!d && fecha <= d;
  const cred = vig(h.cred);
  const chofer = p.rol === "chofer";
  return { cargada: true, eze: cred && (!chofer || vig(h.eze)), aep: cred && (!chofer || vig(h.aep)) };
}

// habilitación efectiva: si la persona está en la solapa Habilitaciones se calcula con las fechas; si no, vale lo cargado a mano
function especialDe(p, fecha) {
  const e = habEstado(p, fecha);
  if (!e.cargada) return p.especial || "";
  return e.eze && e.aep ? "E+A" : e.eze ? "EZE" : e.aep ? "AEP" : "";
}

// vencimientos que llegan en los próximos 15 días (solo de quien todavía tiene la credencial vigente)
function habPorVencer(personal, hoy) {
  const res = [];
  personal.forEach((p) => {
    if (!p.hab || !p.hab.cred || p.hab.cred < hoy) return;
    habFechas(p).forEach((f) => {
      if (!f.fecha) return;
      const d = diasHasta(f.fecha, hoy);
      if (d >= 0 && d <= HAB_AVISO_DIAS) res.push({ p, etiqueta: f.etiqueta, fecha: f.fecha, dias: d });
    });
  });
  return res.sort((a, b) => a.dias - b.dias || a.p.nombre.localeCompare(b.p.nombre));
}

export { HAB_AVISO_DIAS, diasHasta, habFechas, habEstado, especialDe, habPorVencer };
