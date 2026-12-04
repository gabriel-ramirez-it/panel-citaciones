// Llamadas a la API del servidor y formatos de fecha del marco.

// ---------- Fase 2: sesión, usuarios, historial y apartado Dev ----------
// (Se compila entre head.jsx y src.jsx; ver fuente/build.mjs. Estilos en public/vendor/extras.css, clases pc-*.)

async function apiPanel(ruta, { method = "GET", body, tipo, encabezados } = {}) {
  const headers = { ...(encabezados || {}) };
  let cuerpo = body;
  if (tipo) headers["Content-Type"] = tipo;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; cuerpo = JSON.stringify(body); }
  const r = await fetch(ruta, { method, headers, body: cuerpo, credentials: "same-origin", cache: "no-store" });
  let d = null;
  try { d = await r.json(); } catch (e) {}
  if (r.status === 401 && ruta !== "api/sesion") { try { window.dispatchEvent(new CustomEvent("panel:sesion", { detail: { motivo: "vencida" } })); } catch (e) {} }
  if (!r.ok) {
    const e = new Error(((d && d.error) || `El servidor respondió ${r.status}.`) + textoCodigo(d));
    e.status = r.status; e.datos = d; e.codigo = d && d.codigo; e.ref = d && d.ref;
    throw e;
  }
  return d;
}

// " (código GUA-05 · ref #123)": lo que el usuario le pasa al dev para encontrarlo en Dev → Errores
const textoCodigo = (d) => (d && d.codigo ? ` (código ${d.codigo}${d.ref ? ` · ref #${d.ref}` : ""})` : "");

// Manda un error del navegador al servidor (Dev → Errores). Nunca lanza; el mismo mensaje se manda una vez por minuto.
const enviados = {};
function reportarError(codigo, mensaje, detalle) {
  try {
    if (window.claude && window.claude.use) return; // dentro de Claude no hay servidor propio
    const clave = codigo + "|" + mensaje;
    if (enviados[clave] && Date.now() - enviados[clave] < 60000) return;
    enviados[clave] = Date.now();
    fetch("api/errores", {
      method: "POST", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codigo, mensaje: String(mensaje || "").slice(0, 1000), detalle: String(detalle || "").slice(0, 6000), ruta: String(location.pathname + location.hash).slice(0, 300) }),
    }).catch(() => {});
  } catch (e) {}
}

const fmtFechaHora = (ms) => {
  if (!ms) return "—";
  const d = new Date(ms);
  return d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit" }) + " " + d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
};

const hace = (ms) => {
  if (!ms) return "—";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "recién";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} d`;
};

export { apiPanel, fmtFechaHora, hace, reportarError, textoCodigo };
