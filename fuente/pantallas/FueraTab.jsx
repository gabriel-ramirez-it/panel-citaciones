// FueraTab
import { ESTADOS_PERSONA, ESTADOS_UNIDAD, ROLES, fmtFecha, todayISO } from "../dominio/base.js";
import { diaSiguiente, operativaEn, presenteEn } from "../dominio/calendario.js";
import { EstiloTitileo, colorEstado, inputCls } from "./comun.jsx";
const { useState } = React;

function FueraTab({ data, persist }) {
  const rolDe = (r) => (ROLES.find((x) => x.key === r) || { uno: r }).uno;
  const personas = data.personal
    .filter((p) => p.estado !== "Presente" && p.estado !== "Vacaciones")
    .sort((a, b) => a.rol.localeCompare(b.rol) || (a.codigo || "~").localeCompare(b.codigo || "~", undefined, { numeric: true }));
  const unidades = data.flota
    .filter((u) => u.estado !== "Operativa")
    .sort((a, b) => a.numero.localeCompare(b.numero, undefined, { numeric: true }));

  const cambiarP = (id, campos) =>
    persist((prev) => ({ ...prev, personal: prev.personal.map((p) => (p.id === id ? { ...p, ...campos } : p)) }));
  const cambiarU = (id, campos) =>
    persist((prev) => ({ ...prev, flota: prev.flota.map((u) => (u.id === id ? { ...u, ...campos } : u)) }));

  const [prog, setProg] = useState({ tipo: "persona", id: "", estado: "Ausente", desde: "", hasta: "", nota: "" });
  const [msgProg, setMsgProg] = useState("");
  const hoy = todayISO();
  const candidatos = prog.tipo === "persona"
    ? [...data.personal].sort((a, b) => a.nombre.localeCompare(b.nombre))
    : data.flota.filter((u) => u.estado === "Operativa").sort((a, b) => a.numero.localeCompare(b.numero, undefined, { numeric: true }));
  const programar = () => {
    if (!prog.id || !prog.desde) return setMsgProg("Elegí quién o qué unidad y la fecha Desde.");
    if (prog.hasta && prog.hasta < prog.desde) return setMsgProg("La fecha Hasta no puede ser anterior a Desde.");
    const campos = { estado: prog.estado, desde: prog.desde, hasta: prog.hasta, nota: prog.nota };
    if (prog.tipo === "persona") cambiarP(prog.id, campos); else cambiarU(prog.id, campos);
    setMsgProg(`Programado: ${prog.estado} desde el ${fmtFecha(prog.desde)}${prog.hasta ? " hasta el " + fmtFecha(prog.hasta) : ""}. Hasta esa fecha sigue disponible para armar la citación.`);
    setProg({ ...prog, id: "", nota: "" });
  };

  return (
    <div>
      <EstiloTitileo />
      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700">Programar una ausencia o baja de unidad con fecha</p>
        <p className="mb-2 text-[11px] text-slate-600">Para algo que ya sabés (por ejemplo, "no viene el miércoles"). Hasta la fecha Desde sigue disponible; cuando pasa la fecha Hasta vuelve solo.</p>
        <div className="flex flex-wrap items-end gap-2">
          <select value={prog.tipo} onChange={(e) => setProg({ ...prog, tipo: e.target.value, id: "", estado: e.target.value === "persona" ? "Ausente" : "En taller" })} className={inputCls + " w-28"}>
            <option value="persona">Persona</option>
            <option value="unidad">Unidad</option>
          </select>
          <select value={prog.id} onChange={(e) => setProg({ ...prog, id: e.target.value })} className={inputCls + " w-56"}>
            <option value="">Elegir…</option>
            {candidatos.map((x) => <option key={x.id} value={x.id}>{prog.tipo === "persona" ? x.nombre + (x.estado !== "Presente" ? " (" + x.estado + ")" : "") : "Móvil " + x.numero}</option>)}
          </select>
          <select value={prog.estado} onChange={(e) => setProg({ ...prog, estado: e.target.value })} className={inputCls + " w-32"}>
            {(prog.tipo === "persona" ? ESTADOS_PERSONA.filter((x) => x !== "Presente") : ESTADOS_UNIDAD.filter((x) => x !== "Operativa")).map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <label className="text-[11px] text-slate-600">Desde<input type="date" value={prog.desde} min={hoy} onChange={(e) => setProg({ ...prog, desde: e.target.value, hasta: prog.hasta && prog.hasta < e.target.value ? e.target.value : prog.hasta })} className={inputCls + " mt-0.5 w-36"} /></label>
          <label className="text-[11px] text-slate-600">Hasta (último día)<input type="date" value={prog.hasta} min={prog.desde || hoy} onChange={(e) => setProg({ ...prog, hasta: e.target.value })} className={inputCls + " mt-0.5 w-36"} /></label>
          <input value={prog.nota} onChange={(e) => setProg({ ...prog, nota: e.target.value })} placeholder="Nota (opc.)" className={inputCls + " w-40"} />
          <button onClick={programar} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900">Programar</button>
        </div>
        {msgProg && <p className="mt-1 text-xs text-slate-700">{msgProg}</p>}
      </div>
      <p className="mb-3 text-xs text-slate-600">
        Acá aparecen solas las personas que marcás como no disponibles en <b>Personal</b> y las unidades que marcás En taller o Rota en <b>Unidades</b>. Al volver a Presente / Operativa regresan a su lista. Si cargás la fecha <b>Hasta</b> (último día fuera), vuelven solos al día siguiente; y si armás una citación para un día posterior a esa fecha, ya cuentan como disponibles.
      </p>

      <h3 className="mb-1 text-sm font-bold text-slate-800">
        Personal no disponible <span className="font-normal text-slate-500">({personas.length})</span>
      </h3>
      {personas.length === 0 ? (
        <p className="mb-5 rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600">Hoy no hay personal ausente.</p>
      ) : (
        <div className="mb-5 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
                <th className="px-2 py-1.5">Cód.</th>
                <th className="px-2 py-1.5">Nombre</th>
                <th className="px-2 py-1.5">Rol</th>
                <th className="px-2 py-1.5">Estado</th>
                <th className="px-2 py-1.5" title="Primer día fuera (opcional)">Desde</th>
                <th className="px-2 py-1.5" title="Último día fuera: al día siguiente vuelve solo a Presente">Hasta</th>
                <th className="px-2 py-1.5">Nota</th>
                <th className="px-2 py-1.5"></th>
              </tr>
            </thead>
            <tbody>
              {personas.map((p) => (
                <tr key={p.id} className={`border-b border-slate-100 last:border-0 ${presenteEn(p, todayISO()) ? "bg-amber-50" : "bg-red-50"}`}>
                  <td className="px-2 py-1 font-mono text-xs text-slate-500">{p.codigo}</td>
                  <td className="px-2 py-1 font-medium">{p.nombre}</td>
                  <td className="px-2 py-1 text-xs text-slate-600">{rolDe(p.rol)}</td>
                  <td className="px-2 py-1">
                    <select value={p.estado} onChange={(e) => cambiarP(p.id, { estado: e.target.value })} className={`rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(p.estado)}`}>
                      {ESTADOS_PERSONA.map((e) => <option key={e} value={e}>{e}</option>)}
                    </select>
                    {presenteEn(p, todayISO()) && <p className="text-[10px] font-semibold text-amber-700">Programada: hoy todavía trabaja</p>}
                  </td>
                  <td className="px-2 py-1"><input type="date" value={p.desde || ""} onChange={(e) => cambiarP(p.id, { desde: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" /></td>
                  <td className="px-2 py-1">
                    <input type="date" value={p.hasta || ""} onChange={(e) => cambiarP(p.id, { hasta: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" />
                    {p.hasta && <p className="text-[10px] text-emerald-700">vuelve el {fmtFecha(diaSiguiente(p.hasta))}</p>}
                  </td>
                  <td className="px-2 py-1">
                    <input value={p.nota} onChange={(e) => cambiarP(p.id, { nota: e.target.value })} placeholder="Ej: hasta el 20/10" className="w-full min-w-[8rem] rounded border border-slate-200 bg-white px-1 py-0.5 text-xs" />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <button onClick={() => cambiarP(p.id, { estado: "Presente", nota: "", desde: "", hasta: "" })} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">Volver a presente</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="mb-1 text-sm font-bold text-slate-800">
        Unidades fuera de servicio <span className="font-normal text-slate-500">({unidades.length})</span>
      </h3>
      {unidades.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600">Todas las unidades están operativas.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
                <th className="px-2 py-1.5">Móvil</th>
                <th className="px-2 py-1.5">Patente</th>
                <th className="px-2 py-1.5">Estado</th>
                <th className="px-2 py-1.5" title="Primer día fuera (opcional)">Desde</th>
                <th className="px-2 py-1.5" title="Último día fuera: al día siguiente vuelve sola a Operativa">Hasta</th>
                <th className="px-2 py-1.5">Nota</th>
                <th className="px-2 py-1.5"></th>
              </tr>
            </thead>
            <tbody>
              {unidades.map((u) => (
                <tr key={u.id} className={`border-b border-slate-100 last:border-0 ${operativaEn(u, todayISO()) ? "bg-amber-50" : "bg-red-50"}`}>
                  <td className="px-2 py-1 font-bold">{u.numero}</td>
                  <td className="px-2 py-1 font-mono text-xs">{u.patente}</td>
                  <td className="px-2 py-1">
                    <select value={u.estado} onChange={(e) => cambiarU(u.id, { estado: e.target.value })} className={`rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(u.estado)}`}>
                      {ESTADOS_UNIDAD.map((e) => <option key={e} value={e}>{e}</option>)}
                    </select>
                    {operativaEn(u, todayISO()) && <p className="text-[10px] font-semibold text-amber-700">Programada: hoy todavía sale</p>}
                  </td>
                  <td className="px-2 py-1"><input type="date" value={u.desde || ""} onChange={(e) => cambiarU(u.id, { desde: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" /></td>
                  <td className="px-2 py-1">
                    <input type="date" value={u.hasta || ""} onChange={(e) => cambiarU(u.id, { hasta: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" />
                    {u.hasta && <p className="text-[10px] text-emerald-700">vuelve el {fmtFecha(diaSiguiente(u.hasta))}</p>}
                  </td>
                  <td className="px-2 py-1">
                    <input value={u.nota} onChange={(e) => cambiarU(u.id, { nota: e.target.value })} placeholder="Ej: caja de cambios" className="w-full min-w-[8rem] rounded border border-slate-200 bg-white px-1 py-0.5 text-xs" />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <button onClick={() => cambiarU(u.id, { estado: "Operativa", desde: "", hasta: "" })} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">Volver a operativa</button>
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

export { FueraTab };
