// Importar una citación armada a mano (Excel con el formato de Sigestion o de Weis).
// Devuelve filas y retenes con los ids del Personal, más los nombres que no se encontraron.
import { RECORRIDOS_BASE, aMin, normalizar, pad } from "./base.js";

/**
 * @param {{ personal: any[], flota: any[] }} data
 * @param {{ nombre: string, matriz: any[][] }[]} hojas
 * @returns {{ filas: any[], retenes: any[], faltan: string[], hoja: string } | null}
 */
function importarCitacion(data, hojas) {
  const claveNom = (s) => normalizar(String(s || "")).replace(/\s*,\s*/g, ", ").replace(/[.]/g, "").trim();
  const sinComa = (s) => claveNom(s).replace(/,/g, "").replace(/\s+/g, " ");
  const porNom = {}, porSinComa = {}, porLeg = {};
  data.personal.forEach((p) => { porNom[claveNom(p.nombre)] = p; porSinComa[sinComa(p.nombre)] = p; if (p.legajo) porLeg[String(p.legajo).trim()] = p; });
  const horaTxt = (v) => {
    if (typeof v === "number") { const m = Math.round((v % 1) * 1440); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; }
    const m = String(v || "").match(/(\d{1,2})[:.](\d{2})/);
    return m ? `${pad(Number(m[1]))}:${m[2]}` : "";
  };
  for (const h of hojas) {
    const M = h.matriz;
    for (let i = 0; i < Math.min(M.length, 10); i++) {
      const cab = (M[i] || []).map((x) => normalizar(String(x === undefined || x === null ? "" : x)));
      const ix = (re) => cab.findIndex((x) => re.test(x));
      const col = {
        rec: ix(/^recorrido|^ord/), hora: ix(/^hora/), ub: ix(/^(ub|movil|unidad)$/),
        ch: ix(/^(nombre de )?chofer$/), pv: ix(/^(nombre de )?portavalor$/), c1: ix(/^(nombre de )?custodio ?1$/), c2: ix(/^(nombre de )?custodio ?2$/),
        lch: ix(/^legajo chofer/), lpv: ix(/^legajo portavalor/), lc1: ix(/^legajo custodio ?1/), lc2: ix(/^legajo custodio ?2/),
      };
      if (col.ch < 0 || col.pv < 0 || col.hora < 0) continue;
      const faltan = [];
      const persona = (fila, cn, cl, donde) => {
        const nom = cn >= 0 ? fila[cn] : "";
        const leg = cl >= 0 && fila[cl] !== undefined && fila[cl] !== null ? String(fila[cl]).trim() : "";
        if (!String(nom || "").trim() && !leg) return "";
        const p = (leg && porLeg[leg]) || porNom[claveNom(nom)] || porSinComa[sinComa(nom)];
        if (!p) { faltan.push(`${String(nom || leg).trim()} (${donde})`); return ""; }
        return p.id;
      };
      const filas = [], retenes = [];
      let ultima = -1, enRetenes = false;
      const usadosBase = new Set();
      M.slice(i + 1).forEach((fila) => {
        if (!fila || !fila.some((x) => x !== undefined && x !== null && String(x).trim() !== "")) return;
        const hora = horaTxt(fila[col.hora]);
        const etiqueta = col.rec >= 0 ? String(fila[col.rec] ?? "").trim() : "";
        const mins = aMin(hora);
        // los retenes: filas marcadas con Z, o (sin columna de recorrido) desde que el horario vuelve a empezar
        if (/^z/i.test(etiqueta)) enRetenes = true;
        else if (col.rec < 0 && mins !== null && ultima >= 0 && mins < ultima) enRetenes = true;
        if (mins !== null) ultima = mins;
        const donde = `${hora || "sin hora"}${fila[col.ub] ? " UB " + fila[col.ub] : ""}`;
        const f = {
          movil: col.ub >= 0 && fila[col.ub] !== undefined && fila[col.ub] !== null ? String(fila[col.ub]).trim() : "",
          hora, chofer: persona(fila, col.ch, col.lch, donde), portavalor: persona(fila, col.pv, col.lpv, donde),
          cu1: persona(fila, col.c1, col.lc1, donde), cu2: persona(fila, col.c2, col.lc2, donde), detalle: enRetenes ? "RETEN" : "", rec: "", esp: "",
        };
        if (enRetenes) { retenes.push(f); return; }
        const nRuta = (etiqueta.match(/^(?:ruta\s*)?(\d+)$/i) || [])[1];
        if (nRuta && RECORRIDOS_BASE.some(([n]) => String(n) === nRuta)) f.rec = nRuta;
        else { const b = RECORRIDOS_BASE.find(([n, hh]) => hh === hora && !usadosBase.has(n)); if (b) f.rec = String(b[0]); }
        if (f.rec) usadosBase.add(Number(f.rec));
        f.esp = (data.flota.find((u) => u.numero === f.movil) || {}).especial || "";
        filas.push(f);
      });
      if (filas.length || retenes.length) return { filas, retenes, faltan, hoja: h.nombre };
    }
  }
  return null;
}

/** Fecha (AAAA-MM-DD) que figura en el nombre del archivo, por ejemplo "citacion_Sigestion_18-11-2026.xlsx". */
const fechaDeNombreArchivo = (n) => {
  const m = String(n || "").match(/(\d{1,2})[-_.](\d{1,2})[-_.](\d{2,4})/);
  if (!m) return "";
  const a = m[3].length === 2 ? "20" + m[3] : m[3];
  return `${a}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
};

export { importarCitacion, fechaDeNombreArchivo };
