// Servicios especiales próximos.
import { AVISO_SERV_DIAS } from "./config.js"; // configurables (solapa Configuración)
import { sumarDias } from "./calendario.js";

// ------------------------------------------------------------
// SERVICIOS ESPECIALES PENDIENTES: se cargan con anticipación, avisan 48 hs antes y se ofrecen al armar la citación del día
// ------------------------------------------------------------
const TIPO_SERV_TXT = (t) => (t === "Otro" ? "Cliente especial" : t);


function serviciosProximos(data, hoy) {
  const hasta = sumarDias(hoy, AVISO_SERV_DIAS);
  return (data.servicios || []).filter((s) => s.estado === "pendiente" && s.fecha >= hoy && s.fecha <= hasta).sort((a, b) => (a.fecha + (a.hora || "")).localeCompare(b.fecha + (b.hora || "")));
}

export { TIPO_SERV_TXT, AVISO_SERV_DIAS, serviciosProximos };
