// HistorialTab
import { fmtFecha, numerosRuta } from "../dominio/base.js";
import { Trash2 } from "../marco/iconos.jsx";
const { useState } = React;

// ---------------- Historial ----------------
function HistorialTab({ data, persist }) {
  const [abierta, setAbierta] = useState(null);
  const nombre = (id) => (data.personal.find((p) => p.id === id) || {}).nombre || "";
  const lista = [...data.citaciones].sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  const [confirmarId, setConfirmarId] = useState(null);
  const quitar = (c) => {
    if (confirmarId !== c.id) return setConfirmarId(c.id);
    setConfirmarId(null);
    persist((prev) => ({ ...prev, citaciones: prev.citaciones.filter((x) => x.id !== c.id) }));
  };
  if (lista.length === 0)
    return <p className="rounded-md border border-dashed border-slate-300 bg-white/60 p-6 text-center text-sm text-slate-700">Todavía no hay citaciones guardadas.</p>;
  return (
    <div className="space-y-2">
      {lista.map((c) => (
        <div key={c.id} className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between px-3 py-2">
            <button onClick={() => setAbierta(abierta === c.id ? null : c.id)} className="text-sm font-semibold">
              {fmtFecha(c.fecha)} — {c.filas.length} equipos{c.retenes.length ? `, ${c.retenes.length} retén(es)` : ""}
            </button>
            <button onClick={() => quitar(c)} className={confirmarId === c.id ? "rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white" : "rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600"}>{confirmarId === c.id ? "¿Seguro?" : <Trash2 size={14} />}</button>
          </div>
          {abierta === c.id && (
            <div className="overflow-x-auto border-t border-slate-100">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left font-bold uppercase text-slate-600">
                    <th className="px-2 py-1">Ord</th><th className="px-2 py-1">Móvil</th><th className="px-2 py-1">Hora</th>
                    <th className="px-2 py-1">Chofer</th><th className="px-2 py-1">Portavalor</th><th className="px-2 py-1">Custodio 1</th><th className="px-2 py-1">Custodio 2</th><th className="px-2 py-1">Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {[...c.filas, ...c.retenes].map((f, i) => (
                    <tr key={i} className={`border-t border-slate-100 ${i >= c.filas.length ? "bg-yellow-50" : ""}`}>
                      <td className="whitespace-nowrap px-2 py-1">{i >= c.filas.length ? "Z" + (i - c.filas.length + 1) : "Ruta " + numerosRuta(c.filas)[i]}</td><td className="px-2 py-1">{f.movil}</td><td className="px-2 py-1">{f.hora}</td>
                      <td className="px-2 py-1">{nombre(f.chofer)}</td><td className="px-2 py-1">{nombre(f.portavalor)}</td>
                      <td className="px-2 py-1">{nombre(f.cu1)}</td><td className="px-2 py-1">{nombre(f.cu2)}</td><td className="px-2 py-1">{f.detalle}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export { HistorialTab };
