// PantallaHistorial
import { apiPanel, fmtFechaHora } from "./api.js";
import { Mensaje } from "./sesion.jsx";
const { useState, useEffect, useCallback } = React;

// ---------- Historial de cambios por registro (admin y dev) ----------
const SECCIONES_HIST = [["", "Todas"], ["personal", "Personal"], ["flota", "Flota"], ["citaciones", "Citaciones"], ["permisos", "Permisos"], ["servicios", "Servicios especiales"], ["partes", "Partes"], ["sabados", "Sábados"], ["unidadesFijas", "Unidades fijas"], ["config", "Configuración"]];

const NOMBRE_SECCION_HIST = Object.fromEntries(SECCIONES_HIST.filter((s) => s[0]));

const ACCION_HIST = { alta: ["Alta", "pc-chip-ok"], baja: ["Baja", "pc-chip-mal"], cambio: ["Cambio", "pc-chip-info"] };

function PantallaHistorial() {
  const [f, setF] = useState({ seccion: "", buscar: "", usuario: "" });
  const [datos, setDatos] = useState({ registros: [], total: 0 });
  const [msg, setMsg] = useState(null);
  const [cargando, setCargando] = useState(false);
  const consultar = useCallback(async (filtros, desde = 0) => {
    setCargando(true);
    try {
      const q = new URLSearchParams({ ...filtros, limite: "100", desde: String(desde) });
      const d = await apiPanel("api/historial?" + q);
      setDatos((prev) => (desde ? { registros: [...prev.registros, ...d.registros], total: d.total } : d));
      setMsg(null);
    } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
    setCargando(false);
  }, []);
  useEffect(() => { consultar(f); }, []);  
  const buscar = (ev) => { ev.preventDefault(); consultar(f); };
  return (
    <div className="pc-pagina">
      <h2>Historial de cambios</h2>
      <p className="pc-tenue" style={{ marginTop: -6, fontSize: 13 }}>Quién cambió qué y cuándo, registro por registro. «Combinado» = se guardó junto con cambios de otra persona.</p>
      <form className="pc-tarjeta pc-fila" onSubmit={buscar}>
        <label className="pc-campo">Sección
          <select className="pc-select" value={f.seccion} onChange={(e) => setF({ ...f, seccion: e.target.value })}>
            {SECCIONES_HIST.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </select>
        </label>
        <label className="pc-campo">Buscar (nombre, código, patente, fecha, texto)
          <input className="pc-input" value={f.buscar} onChange={(e) => setF({ ...f, buscar: e.target.value })} placeholder="p. ej. CH12, Vacaciones, 2026-11-10" style={{ width: 280 }} />
        </label>
        <label className="pc-campo">Usuario
          <input className="pc-input" value={f.usuario} onChange={(e) => setF({ ...f, usuario: e.target.value.toLowerCase() })} style={{ width: 150 }} />
        </label>
        <button className="pc-btn pc-btn-pri" disabled={cargando}>Buscar</button>
        <span className="pc-tenue" style={{ fontSize: 12 }}>{datos.total} cambio{datos.total === 1 ? "" : "s"}</span>
      </form>
      <Mensaje m={msg} />
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>Cuándo</th><th>Quién</th><th>Sección</th><th>Registro</th><th>Qué</th><th>Detalle</th></tr></thead>
          <tbody>
            {datos.registros.map((r) => (
              <tr key={r.id}>
                <td className="pc-nowrap">{fmtFechaHora(r.ts)}</td>
                <td className="pc-nowrap">{r.usuario}<div className="pc-tenue pc-mono">{r.ip}</div></td>
                <td className="pc-nowrap">{NOMBRE_SECCION_HIST[r.seccion] || r.seccion}</td>
                <td>{r.etiqueta || r.registro}</td>
                <td className="pc-nowrap"><span className={`pc-chip ${(ACCION_HIST[r.accion] || [])[1] || ""}`}>{(ACCION_HIST[r.accion] || [r.accion])[0]}</span>{r.fusion && <> <span className="pc-chip">Combinado</span></>}</td>
                <td style={{ maxWidth: 520, overflowWrap: "anywhere" }}>{r.detalle}</td>
              </tr>
            ))}
            {!datos.registros.length && <tr><td colSpan={6} className="pc-tenue">{cargando ? "Cargando…" : "No hay cambios con esos filtros. (El historial empieza con la Fase 2: lo anterior no tiene detalle por registro.)"}</td></tr>}
          </tbody>
        </table>
      </div>
      {datos.registros.length < datos.total && <p><button className="pc-btn" disabled={cargando} onClick={() => consultar(f, datos.registros.length)}>Ver más</button></p>}
    </div>
  );
}

export { SECCIONES_HIST, NOMBRE_SECCION_HIST, ACCION_HIST, PantallaHistorial };
