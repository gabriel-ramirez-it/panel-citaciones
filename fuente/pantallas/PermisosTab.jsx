// PermisosTab
import { HORAS_SALIDA, RECORRIDO_OPCIONES, ROLES, aMin, fmtFecha, todayISO, uid } from "../dominio/base.js";
import { Plus, Trash2 } from "../marco/iconos.jsx";
import { inputCls } from "./comun.jsx";
const { useState } = React;

function PermisosTab({ data, persist }) {
  const hoy = todayISO();
  const [f, setF] = useState({ personaId: "", fecha: "", hora: "", nota: "", tipo: "salida", slot: "" });
  const recOpc = RECORRIDO_OPCIONES();
  const recLabel = (k) => { if (k === "reten") return "Retén"; const r = recOpc.find((x) => x.key === k); return r ? `Rec. ${r.rec} · ${r.hora}` : ""; };
  const antesDeIngreso = (tipo, hora, r) => tipo === "ingreso" && hora && aMin(r.hora) < aMin(hora);
  const cambiarSlot = (id, slot) => persist((prev) => ({ ...prev, permisos: (prev.permisos || []).map((x) => (x.id === id ? { ...x, slot } : x)) }));
  const [msg, setMsg] = useState("");
  const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
  const permisos = [...(data.permisos || [])].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.hora < b.hora ? -1 : 1));
  const proximos = permisos.filter((x) => x.fecha >= hoy);
  const pasados = permisos.filter((x) => x.fecha < hoy).reverse().slice(0, 15);

  const agregar = () => {
    if (!f.personaId || !f.fecha || !f.hora) return setMsg(`Elegí la persona, el día y el horario de ${f.tipo === "ingreso" ? "ingreso" : "salida"}.`);
    persist((prev) => ({ ...prev, permisos: [...(prev.permisos || []), { id: uid("perm"), personaId: f.personaId, fecha: f.fecha, hora: f.hora, nota: f.nota.trim(), tipo: f.tipo, slot: f.slot }] }));
    const quien = porId[f.personaId] ? porId[f.personaId].nombre.trim() : "";
    setMsg(`Permiso cargado: ${quien} el ${fmtFecha(f.fecha)} ${f.tipo === "ingreso" ? "ingresa" : "sale"} a las ${f.hora}. ` + (f.slot === "reten" ? "Queda de retén ese día (lo podés cambiar al armar)." : f.slot ? `Va en el ${recLabel(f.slot)} (lo podés cambiar al armar).` : "Al armar la citación de ese día te pregunto en qué recorrido lo pongo."));
    setF({ ...f, personaId: "", nota: "", slot: "" });
  };
  const quitar = (id) => persist((prev) => ({ ...prev, permisos: (prev.permisos || []).filter((x) => x.id !== id) }));

  const fila = (x, pasado) => {
    const p = porId[x.personaId];
    return (
      <tr key={x.id} className={`border-b border-slate-100 last:border-0 ${pasado ? "text-slate-500" : ""}`}>
        <td className="px-2 py-1 font-semibold">{fmtFecha(x.fecha)}</td>
        <td className="px-2 py-1 font-medium">{p ? p.nombre : "(persona eliminada)"}</td>
        <td className="px-2 py-1 text-xs">{p ? (ROLES.find((r) => r.key === p.rol) || {}).uno : ""}</td>
        <td className="whitespace-nowrap px-2 py-1"><span className={`mr-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${x.tipo === "ingreso" ? "bg-sky-100 text-sky-800" : "bg-rose-100 text-rose-800"}`}>{x.tipo === "ingreso" ? "INGRESA" : "SALE"}</span><b>{x.hora}</b></td>
        <td className="px-2 py-1 text-xs">
          {pasado ? (recLabel(x.slot) || "—") : (
            <select value={x.slot || ""} onChange={(e) => cambiarSlot(x.id, e.target.value)} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs">
              <option value="">Lo elijo al armar</option>
              <option value="reten">Retén</option>
              {recOpc.map((r) => <option key={r.key} value={r.key}>Rec. {r.rec} · {r.hora}{antesDeIngreso(x.tipo, x.hora, r) ? " (antes de su ingreso)" : ""}</option>)}
            </select>
          )}
        </td>
        <td className="px-2 py-1 text-xs">{x.nota}</td>
        <td className="px-2 py-1 text-right"><button onClick={() => quitar(x.id)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Quitar permiso"><Trash2 size={14} /></button></td>
      </tr>
    );
  };
  const tabla = (lista, pasado) => (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
            <th className="px-2 py-1.5">Día</th><th className="px-2 py-1.5">Persona</th><th className="px-2 py-1.5">Rol</th><th className="px-2 py-1.5">Horario</th><th className="px-2 py-1.5">Recorrido</th><th className="px-2 py-1.5">Nota</th><th className="px-2 py-1.5"></th>
          </tr>
        </thead>
        <tbody>{lista.map((x) => fila(x, pasado))}</tbody>
      </table>
    </div>
  );

  return (
    <div>
      <p className="mb-3 text-xs text-slate-600">
        Personas con permiso para retirarse antes o para ingresar más tarde un día. Siguen citadas ese día. Si ya elegís el recorrido, al armar viene puesto (lo podés cambiar); si no, te lo pregunto. Queda anotado en el detalle ("Sale temprano 12:00" o "Ingresa 10:00").
      </p>
      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700">Cargar permiso</p>
        <div className="mb-2 flex flex-wrap gap-1" role="radiogroup" aria-label="Tipo de permiso">
          {[["salida", "Salida temprana"], ["ingreso", "Ingreso tarde"]].map(([k, l]) => (
            <button key={k} role="radio" aria-checked={f.tipo === k} onClick={() => setF({ ...f, tipo: k })} className={`rounded-full border px-3 py-1 text-xs font-semibold ${f.tipo === k ? (k === "ingreso" ? "border-sky-700 bg-sky-700 text-white" : "border-rose-700 bg-rose-700 text-white") : "border-slate-300 bg-white text-slate-700"}`}>{l}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <select value={f.personaId} onChange={(e) => setF({ ...f, personaId: e.target.value })} className={inputCls + " w-64"}>
            <option value="">Elegir persona…</option>
            {ROLES.map((r) => (
              <optgroup key={r.key} label={r.label}>
                {data.personal.filter((p) => p.rol === r.key).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </optgroup>
            ))}
          </select>
          <label className="text-[11px] text-slate-600">Día<input id="perm-fecha" type="date" value={f.fecha} min={hoy} onChange={(e) => setF({ ...f, fecha: e.target.value })} className={inputCls + " mt-0.5 w-40"} /></label>
          <label className="text-[11px] text-slate-600">{f.tipo === "ingreso" ? "Horario de ingreso" : "Horario de salida"}
            <select id="perm-hora" value={f.hora} onChange={(e) => setF({ ...f, hora: e.target.value })} className={inputCls + " mt-0.5 w-28"}>
              <option value="">Horario…</option>
              {HORAS_SALIDA.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-slate-600">Recorrido ese día (opcional)
            <select id="perm-slot" value={f.slot} onChange={(e) => setF({ ...f, slot: e.target.value })} className={inputCls + " mt-0.5 w-48"}>
              <option value="">Lo elijo al armar</option>
              <option value="reten">Retén</option>
              {recOpc.map((r) => <option key={r.key} value={r.key}>Recorrido {r.rec} · {r.hora}{antesDeIngreso(f.tipo, f.hora, r) ? " (antes de su ingreso)" : ""}</option>)}
            </select>
          </label>
          <input value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} placeholder="Motivo (opc.)" className={inputCls + " w-44"} />
          <button onClick={agregar} className="flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900"><Plus size={14} /> Agregar</button>
        </div>
        {msg && <p className="mt-1 text-xs text-slate-700">{msg}</p>}
      </div>

      <h3 className="mb-1 text-sm font-bold text-slate-800">Próximos permisos <span className="font-normal text-slate-500">({proximos.length})</span></h3>
      {proximos.length === 0 ? <p className="mb-4 rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600">No hay permisos cargados desde hoy en adelante.</p> : <div className="mb-4">{tabla(proximos, false)}</div>}
      {pasados.length > 0 && (
        <>
          <h3 className="mb-1 text-sm font-bold text-slate-800">Anteriores <span className="font-normal text-slate-500">(últimos {pasados.length})</span></h3>
          {tabla(pasados, true)}
        </>
      )}
    </div>
  );
}

export { PermisosTab };
