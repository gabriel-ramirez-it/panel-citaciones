// Configuración del motor: feriados, ventanas de franja y umbrales (solo admin y dev; el servidor lo controla).
import { HORAS_OPCIONES, fmtFecha, todayISO } from "../dominio/base.js";
import { FERIADOS_DEFECTO, FRANJAS_DEFECTO, UMBRALES, normConfig } from "../dominio/config.js";
import { Check, Plus, Trash2 } from "../marco/iconos.jsx";
import { inputCls } from "./comun.jsx";
const { useState, useMemo } = React;

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const diaDe = (iso) => DIAS[new Date(iso + "T00:00:00").getDay()];
const titulo = "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700";
const caja = "mb-4 rounded-lg border border-slate-200 bg-white p-3";
const boton = "flex items-center gap-1 rounded-md bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800";
const botonSec = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50";
const NOMBRE_UMBRAL = {
  maxRepetidos: "Personas que se pueden repetir de un equipo de ayer",
  maxDifMin: "Variación máxima de horario respecto de ayer (minutos)",
  habAvisoDias: "Aviso de habilitaciones por vencer (días antes)",
  avisoServDias: "Aviso de servicios especiales (días antes)",
  umbralFaltas: "Faltas para marcar a una persona en Indicadores",
  dotacionRef: "Dotación de referencia (personas)",
  flotaRef: "Flota de referencia (unidades)",
};

function ConfiguracionTab({ data, persist }) {
  const actual = useMemo(() => normConfig(data.config), [data.config]);
  const [borrador, setBorrador] = useState(actual);
  const [nuevoF, setNuevoF] = useState({ fecha: "", nombre: "" });
  const [msg, setMsg] = useState("");
  const hoy = todayISO();
  const cambiado = JSON.stringify(normConfig(borrador)) !== JSON.stringify(actual);
  const set = (campos) => { setBorrador((b) => ({ ...b, ...campos })); setMsg(""); };
  const feriados = Object.entries(borrador.feriados).sort(([a], [b]) => a.localeCompare(b));
  const proximos = feriados.filter(([f]) => f >= hoy);
  const pasados = feriados.filter(([f]) => f < hoy);
  const ultimoAnio = feriados.length ? feriados[feriados.length - 1][0].slice(0, 4) : "";
  const faltaAnio = !feriados.some(([f]) => f.startsWith(String(Number(hoy.slice(0, 4)) + 1)));
  const franjaMal = borrador.franjas.fin1 >= borrador.franjas.fin2;

  const agregarFeriado = () => {
    const nombre = nuevoF.nombre.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nuevoF.fecha) || !nombre) return setMsg("Elegí la fecha y escribí el nombre del feriado.");
    set({ feriados: { ...borrador.feriados, [nuevoF.fecha]: nombre.slice(0, 80) } });
    setNuevoF({ fecha: "", nombre: "" });
  };
  const quitarFeriado = (f) => { const c = { ...borrador.feriados }; delete c[f]; set({ feriados: c }); };
  const guardar = () => {
    if (franjaMal) return setMsg("La franja 1 tiene que terminar antes que la franja 2.");
    const c = normConfig(borrador);
    persist((prev) => ({ ...prev, config: c }));
    setBorrador(c);
    setMsg("Listo: la configuración quedó guardada y ya rige para todos.");
  };

  const filaFeriado = ([f, n], pasado) => (
    <tr key={f} className={`border-b border-slate-100 last:border-0 ${pasado ? "text-slate-500" : ""}`}>
      <td className="whitespace-nowrap px-2 py-1 font-semibold">{fmtFecha(f)}</td>
      <td className="px-2 py-1 text-xs">{diaDe(f)}</td>
      <td className="px-2 py-1">{n}</td>
      <td className="px-2 py-1 text-right"><button onClick={() => quitarFeriado(f)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Quitar feriado"><Trash2 size={14} /></button></td>
    </tr>
  );

  return (
    <div className="p-4">
      <p className="mb-4 text-xs text-slate-600">Estos valores usa el armado de la citación, los avisos y los indicadores. Los cambios rigen para todos apenas se guardan y quedan en el Historial.</p>

      <div className={caja}>
        <p className={titulo}>Feriados y días no laborables</p>
        {faltaAnio && <p className="mb-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">Todavía no hay feriados cargados para {Number(hoy.slice(0, 4)) + 1}{ultimoAnio ? ` (el último es de ${ultimoAnio})` : ""}. Cargalos cuando salga el calendario oficial.</p>}
        <div className="mb-2 flex flex-wrap gap-2">
          <input type="date" value={nuevoF.fecha} onChange={(e) => setNuevoF({ ...nuevoF, fecha: e.target.value })} className={inputCls + " w-36"} />
          <input value={nuevoF.nombre} onChange={(e) => setNuevoF({ ...nuevoF, nombre: e.target.value })} onKeyDown={(e) => e.key === "Enter" && agregarFeriado()} placeholder="Nombre (ej. Navidad)" className={inputCls + " flex-1"} />
          <button onClick={agregarFeriado} className={boton}><Plus size={14} /> Agregar</button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <tbody>
              {proximos.map((x) => filaFeriado(x, false))}
              {!proximos.length && <tr><td className="px-2 py-2 text-xs text-slate-600">No hay feriados próximos cargados.</td></tr>}
            </tbody>
          </table>
        </div>
        {pasados.length > 0 && (
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer text-slate-600">Feriados pasados ({pasados.length}): los usan el historial y los sábados</summary>
            <table className="mt-1 w-full text-sm"><tbody>{pasados.map((x) => filaFeriado(x, true))}</tbody></table>
          </details>
        )}
        <button onClick={() => { if (confirm("¿Reemplazar la lista por los feriados que trae el panel? Se pierden los que hayas agregado.")) set({ feriados: { ...FERIADOS_DEFECTO } }); }} className={botonSec + " mt-2"}>Volver a los feriados de fábrica</button>
      </div>

      <div className={caja}>
        <p className={titulo}>Ventanas de franja</p>
        <p className="mb-2 text-xs text-slate-600">La franja de cada recorrido sale de su horario: hasta la primera hora es franja 1, hasta la segunda es franja 2 y después, franja 3.</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Franja 1 hasta</span>
          <select value={borrador.franjas.fin1} onChange={(e) => set({ franjas: { ...borrador.franjas, fin1: e.target.value } })} className={inputCls + " w-28"}>
            {[...new Set([...HORAS_OPCIONES, borrador.franjas.fin1])].sort().map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
          <span>· Franja 2 hasta</span>
          <select value={borrador.franjas.fin2} onChange={(e) => set({ franjas: { ...borrador.franjas, fin2: e.target.value } })} className={inputCls + " w-28"}>
            {[...new Set([...HORAS_OPCIONES, borrador.franjas.fin2])].sort().map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
          <span className="text-xs text-slate-600">(de fábrica: {FRANJAS_DEFECTO.fin1} y {FRANJAS_DEFECTO.fin2})</span>
        </div>
        {franjaMal && <p className="mt-2 text-xs font-semibold text-red-700">La franja 1 tiene que terminar antes que la franja 2.</p>}
      </div>

      <div className={caja}>
        <p className={titulo}>Umbrales</p>
        <table className="w-full text-sm">
          <tbody>
            {Object.entries(UMBRALES).map(([k, u]) => (
              <tr key={k} className="border-b border-slate-100 last:border-0">
                <td className="px-2 py-1.5">
                  <div className="font-medium">{NOMBRE_UMBRAL[k]}</div>
                  <div className="text-xs text-slate-600">{u.texto} De fábrica: {u.defecto}.</div>
                </td>
                <td className="w-28 px-2 py-1.5">
                  <input type="number" min={u.min} max={u.max} value={borrador.umbrales[k]} onChange={(e) => set({ umbrales: { ...borrador.umbrales, [k]: e.target.value === "" ? "" : Number(e.target.value) } })} className={inputCls + " w-full"} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-xs text-slate-600">Un valor fuera de rango vuelve al de fábrica al guardar.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button onClick={guardar} disabled={!cambiado || franjaMal} className={boton + (!cambiado || franjaMal ? " opacity-50" : "")}><Check size={14} /> Guardar configuración</button>
        {cambiado && <button onClick={() => { setBorrador(actual); setMsg(""); }} className={botonSec}>Descartar cambios</button>}
        {msg && <span className="text-xs text-slate-700">{msg}</span>}
      </div>
    </div>
  );
}

export { ConfiguracionTab };
