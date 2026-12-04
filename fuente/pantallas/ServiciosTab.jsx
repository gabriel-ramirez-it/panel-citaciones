// ServiciosTab
import { TIPOS_SERVICIO, fmtFecha, numerosRuta, todayISO, uid } from "../dominio/base.js";
import { sumarDias } from "../dominio/calendario.js";
import { diasHasta } from "../dominio/habilitaciones.js";
import { AVISO_SERV_DIAS, TIPO_SERV_TXT } from "../dominio/servicios.js";
import { Plus, Save } from "../marco/iconos.jsx";
import { inputCls } from "./comun.jsx";
const { useState } = React;

function ServiciosTab({ data, persist }) {
  const hoy = todayISO();
  const vacio = { fecha: sumarDias(hoy, 1), tipo: "EZE", comentario: "", equipos: 1 };
  const [f, setF] = useState(vacio);
  const [editId, setEditId] = useState("");
  const [msg, setMsg] = useState("");
  const [ver, setVer] = useState("proximos");
  const [seguro, setSeguro] = useState("");
  const [marcar, setMarcar] = useState(null); // { id, sel } para marcar a mano un servicio como "En citación"
  const rutasDe = (fecha) => {
    const c = data.citaciones.find((x) => x.fecha === fecha);
    if (!c) return [];
    const nums = numerosRuta(c.filas);
    const nom = (id) => { const p = data.personal.find((x) => x.id === id); return p ? p.nombre.trim() : ""; };
    return c.filas.map((fl, i) => ({ k: String(i), etiqueta: `Ruta ${nums[i]} · ${fl.hora}${fl.movil ? " · móvil " + fl.movil : ""}`, a: { hora: fl.hora, movil: fl.movil, chofer: nom(fl.chofer), rec: nums[i] } }));
  };
  const confirmarMarca = () => {
    const s0 = (data.servicios || []).find((x) => x.id === marcar.id);
    const r = s0 ? rutasDe(s0.fecha).find((x) => x.k === marcar.sel) : null;
    persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((s) => (s.id === marcar.id ? { ...s, estado: "citacion", asignado: r ? [r.a] : null } : s)) }));
    setMsg("Servicio marcado como \"En citación\".");
    setMarcar(null);
  };
  const lista = [...(data.servicios || [])].sort((a, b) => (a.fecha + (a.hora || "")).localeCompare(b.fecha + (b.hora || "")));
  const filtrada = lista.filter((s) => (ver === "proximos" ? s.fecha >= hoy && s.estado !== "cancelado" : ver === "pasados" ? s.fecha < hoy || s.estado === "cancelado" : true));
  if (ver === "pasados") filtrada.reverse();
  const guardar = () => {
    if (!f.fecha) return setMsg("Completá el día del servicio.");
    const eq = Math.max(1, Math.min(6, Number(f.equipos) || 1));
    const datos = { fecha: f.fecha, tipo: f.tipo, comentario: f.comentario.trim(), equipos: eq };
    if (editId) {
      persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((s) => (s.id === editId ? { ...s, ...datos } : s)) }));
      setMsg("Servicio actualizado.");
    } else {
      persist((prev) => ({ ...prev, servicios: [...(prev.servicios || []), { id: uid("srv"), ...datos, estado: "pendiente", asignado: null, creado: hoy }] }));
      const dias = diasHasta(datos.fecha, hoy);
      setMsg(`Servicio cargado como pendiente para el ${fmtFecha(datos.fecha)}.` + (dias > AVISO_SERV_DIAS ? ` Te aviso desde el ${fmtFecha(sumarDias(datos.fecha, -AVISO_SERV_DIAS))}.` : " Ya aparece en el aviso de arriba."));
    }
    setF({ ...vacio, fecha: f.fecha }); setEditId("");
  };
  const editar = (s) => { setEditId(s.id); setF({ fecha: s.fecha, tipo: s.tipo, comentario: s.comentario || "", equipos: s.equipos || 1 }); setMsg(""); };
  const cambiarEstado = (id, estado) => persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((s) => (s.id === id ? { ...s, estado, ...(estado === "pendiente" ? { asignado: null } : {}) } : s)) }));
  const eliminar = (id) => persist((prev) => ({ ...prev, servicios: (prev.servicios || []).filter((s) => s.id !== id) }));
  const chip = (s) => {
    const vencido = s.estado === "pendiente" && s.fecha < hoy;
    if (s.estado === "citacion") return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">En citación</span>;
    if (s.estado === "cancelado") return <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-600">Cancelado</span>;
    if (vencido) return <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">No se cargó</span>;
    return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${diasHasta(s.fecha, hoy) <= AVISO_SERV_DIAS ? "bg-amber-200 text-amber-900" : "bg-amber-100 text-amber-800"}`}>Pendiente</span>;
  };
  const cuandoTxt = (fe) => { const d = diasHasta(fe, hoy); return d === 0 ? "hoy" : d === 1 ? "mañana" : d === 2 ? "pasado mañana" : d > 0 ? `en ${d} días` : `hace ${-d} días`; };
  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-600">Cargá los servicios especiales que ya sabés que vienen. Quedan como pendientes, te aviso arriba de todo desde 48 hs antes y, cuando armes la citación de ese día, te pregunto si los agrego.</p>
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700">{editId ? "Editar servicio especial" : "Cargar servicio especial"}</p>
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="font-semibold text-slate-700">Día<input id="srv-fecha" type="date" value={f.fecha} min={editId ? undefined : hoy} onChange={(e) => setF({ ...f, fecha: e.target.value })} className={inputCls + " mt-0.5 block w-40"} /></label>
          <label className="font-semibold text-slate-700">Tipo
            <select id="srv-tipo" value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} className={inputCls + " mt-0.5 block w-40"}>
              {TIPOS_SERVICIO.map((t) => <option key={t} value={t}>{TIPO_SERV_TXT(t)}</option>)}
            </select>
          </label>
          <label className="font-semibold text-slate-700">Equipos<input id="srv-eq" type="number" min={1} max={6} value={f.equipos} onChange={(e) => setF({ ...f, equipos: e.target.value })} className={inputCls + " mt-0.5 block w-20"} /></label>
          <label className="min-w-0 flex-1 font-semibold text-slate-700">Comentario
            <input id="srv-com" value={f.comentario} onChange={(e) => setF({ ...f, comentario: e.target.value })} placeholder="Ej.: Vuelo AR1748 – importación / Cliente X – retiro en planta" className={inputCls + " mt-0.5 block w-full min-w-[14rem]"} />
          </label>
          <button onClick={guardar} className="flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900">{editId ? <><Save size={14} /> Guardar cambios</> : <><Plus size={14} /> Agregar</>}</button>
          {editId && <button onClick={() => { setEditId(""); setF(vacio); }} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm">Cancelar</button>}
        </div>
        <p className="mt-1 text-[11px] text-slate-500">El horario de citación lo elegís el día que armás la citación. EZE, AEP y E+A salen con unidad y personal habilitado para ese destino. "Cliente especial" no pide habilitación.</p>
        {msg && <p className="mt-1 text-xs text-emerald-700">{msg}</p>}
      </div>

      <div className="flex flex-wrap gap-1 text-xs" role="radiogroup" aria-label="Qué servicios ver">
        {[["proximos", "Próximos"], ["pasados", "Pasados y cancelados"], ["todos", "Todos"]].map(([k, l]) => (
          <button key={k} role="radio" aria-checked={ver === k} onClick={() => setVer(k)} className={`rounded-full border px-3 py-1 font-semibold ${ver === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{l}</button>
        ))}
      </div>
      {!filtrada.length ? <p className="rounded-md border border-dashed border-slate-300 bg-white/60 p-4 text-center text-xs text-slate-600">{ver === "proximos" ? "No hay servicios especiales próximos. Cargalos arriba cuando te los confirmen." : "No hay servicios para mostrar."}</p> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-600">
              <tr><th className="px-2 py-1.5">Día</th><th className="px-2 py-1.5">Tipo</th><th className="px-2 py-1.5">Equipos</th><th className="px-2 py-1.5">Comentario</th><th className="px-2 py-1.5">Estado</th><th className="px-2 py-1.5"></th></tr>
            </thead>
            <tbody>
              {filtrada.map((s) => (
                <tr key={s.id} className={`border-t border-slate-100 ${s.estado === "cancelado" ? "text-slate-400 line-through decoration-slate-300" : ""}`}>
                  <td className="whitespace-nowrap px-2 py-1.5 font-semibold">{fmtFecha(s.fecha)} <span className="font-normal text-slate-500">({cuandoTxt(s.fecha)})</span></td>
                  <td className="px-2 py-1.5"><span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-bold text-indigo-900">{TIPO_SERV_TXT(s.tipo)}</span></td>
                  <td className="px-2 py-1.5 tabular-nums">{s.equipos || 1}</td>
                  <td className="px-2 py-1.5 text-xs">{s.comentario || <span className="text-slate-400">—</span>}{s.estado === "citacion" && s.asignado && <p className="mt-0.5 text-[11px] text-emerald-800">Salió {s.asignado.map((a) => `${a.hora}${a.movil ? " · móvil " + a.movil : ""}${a.chofer ? " · " + a.chofer : ""}`).join(" / ")}</p>}</td>
                  <td className="px-2 py-1.5">{chip(s)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs">
                    {marcar && marcar.id === s.id ? (
                      <span className="flex flex-wrap items-center gap-1">
                        <span className="font-semibold text-emerald-800">¿En qué recorrido salió?</span>
                        <select value={marcar.sel} onChange={(e) => setMarcar({ ...marcar, sel: e.target.value })} className="rounded border border-slate-300 px-1 py-0.5 text-xs" aria-label="Recorrido en el que salió">
                          <option value="">Sin especificar</option>
                          {rutasDe(s.fecha).map((r) => <option key={r.k} value={r.k}>{r.etiqueta}</option>)}
                        </select>
                        <button onClick={confirmarMarca} className="rounded border border-slate-800 bg-slate-800 px-2 py-0.5 font-semibold text-white">Confirmar</button>
                        <button onClick={() => setMarcar(null)} className="rounded border border-slate-300 bg-white px-2 py-0.5">Cancelar</button>
                      </span>
                    ) : seguro === s.id ? (
                      <><span className="mr-1 font-semibold text-red-700">¿Eliminar?</span><button onClick={() => { eliminar(s.id); setSeguro(""); }} className="mr-1 rounded border border-red-600 bg-red-600 px-2 py-0.5 font-semibold text-white">Sí</button><button onClick={() => setSeguro("")} className="rounded border border-slate-300 bg-white px-2 py-0.5">No</button></>
                    ) : (
                      <>
                        {s.estado !== "cancelado" && <button onClick={() => editar(s)} className="mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50">Editar</button>}
                        {s.estado === "pendiente" && <button onClick={() => { setMarcar({ id: s.id, sel: "" }); setSeguro(""); }} className="mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold text-emerald-800 hover:bg-slate-50">Marcar en citación</button>}
                        {s.estado === "pendiente" && <button onClick={() => cambiarEstado(s.id, "cancelado")} className="mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50">Cancelar</button>}
                        {s.estado !== "pendiente" && <button onClick={() => cambiarEstado(s.id, "pendiente")} className="mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50">Volver a pendiente</button>}
                        <button onClick={() => setSeguro(s.id)} className="rounded border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-700">Eliminar</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export { ServiciosTab };
