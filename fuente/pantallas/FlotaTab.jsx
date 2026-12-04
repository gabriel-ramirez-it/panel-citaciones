// FlotaTab
import { revisarPadron } from "../dominio/armado.js";
import { ESTADOS_UNIDAD, fmtFecha, todayISO, uid } from "../dominio/base.js";
import { operativaEn } from "../dominio/calendario.js";
import { DESTINOS_ESP } from "../dominio/datos.js";
import { AUSENTES_INICIAL, ESPECIAL_PERSONAL, ESPECIAL_UNIDADES, FLOTA_INICIAL, FRANJA_INICIAL } from "../dominio/semilla.js";
import { Plus, Trash2, X } from "../marco/iconos.jsx";
import { EstiloTitileo, colorEstado, inputCls } from "./comun.jsx";
const { useState } = React;

// ---------------- Unidades ----------------
function FlotaTab({ data, persist, irAFuera }) {
  const [numero, setNumero] = useState("");
  const [patente, setPatente] = useState("");
  const [bloque, setBloque] = useState("");
  const [bloqueAbierto, setBloqueAbierto] = useState(false);
  const [msg, setMsg] = useState("");

  const cambiar = (id, campos) =>
    persist((prev) => ({ ...prev, flota: prev.flota.map((u) => (u.id === id ? { ...u, ...campos } : u)) }));

  const asignarChofer = (id, choferId) =>
    persist((prev) => ({
      ...prev,
      flota: prev.flota.map((u) => (u.id === id ? { ...u, choferId } : choferId && u.choferId === choferId ? { ...u, choferId: "" } : u)),
    }));
  const choferes = data.personal.filter((p) => p.rol === "chofer").sort((a, b) => a.nombre.localeCompare(b.nombre));
  const padron = revisarPadron(data, "chofer");

  const agregar = () => {
    if (!numero.trim()) return;
    if (data.flota.some((u) => u.numero === numero.trim())) return setMsg("Ese número de móvil ya existe.");
    persist((prev) => ({ ...prev, flota: [...prev.flota, { id: uid("uni"), numero: numero.trim(), patente: patente.trim().toUpperCase().replace(/\s+/g, ""), estado: "Operativa", nota: "", especial: "", hora: "", choferId: "" }] }));
    setNumero("");
    setPatente("");
    setMsg("");
  };

  // Pegar la flota: una por línea "114 OJO 946" o "139 AC135ET". Si el número ya existe, completa/actualiza la patente.
  const aplicarBloque = () => {
    const lineas = bloque.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const filas = [];
    const fallidas = [];
    const reP = /^([A-Z]{3}[\s-]*\d{3}|[A-Z]{2}[\s-]*\d{3}[\s-]*[A-Z]{2})(?![A-Z0-9])/;
    lineas.forEach((l) => {
      const u = l.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\b(MOVIL|UNIDAD|INTERNO|INT|NRO|NUM|N°|Nº)\b\.?/g, " ");
      // formato principal: [prefijo tipo UB-]número y después la patente (pegadas o separadas)
      const principal = u.match(/^\s*(?:[A-Z]{1,8}[\s.:-]*)?(\d{2,4})[\s.,;:-]*(.*)$/);
      if (principal) {
        const pp = principal[2].match(reP);
        if (pp) return filas.push({ numero: principal[1], patente: pp[1].replace(/[\s-]+/g, "") });
      }
      // alternativa: la patente y el número en cualquier orden dentro de la línea
      const pm = u.match(/([A-Z]{3})[\s-]*(\d{3})(?!\d)/) || u.match(/([A-Z]{2})[\s-]*(\d{3})[\s-]*([A-Z]{2})(?![A-Z])/);
      if (!pm) return fallidas.push(l);
      const resto = u.slice(0, pm.index) + " " + u.slice(pm.index + pm[0].length);
      const nm = resto.match(/(?:^|[^0-9A-Z])(\d{2,4})(?![0-9A-Z])/);
      if (!nm) return fallidas.push(l);
      filas.push({ numero: nm[1], patente: pm[0].replace(/[\s-]+/g, "") });
    });
    if (!filas.length) return setMsg(`No pude leer ninguna línea (${lineas.length}). Cada línea tiene que tener el número de móvil y la patente, por ejemplo: 114 OJO 946`);
    persist((prev) => {
      let flota = [...prev.flota];
      filas.forEach((f) => {
        const i = flota.findIndex((u) => u.numero === f.numero);
        if (i >= 0) flota[i] = { ...flota[i], patente: f.patente };
        else flota.push({ id: uid("uni"), numero: f.numero, patente: f.patente, estado: "Operativa", nota: "", especial: ESPECIAL_UNIDADES[f.numero] || "" });
      });
      return { ...prev, flota };
    });
    setMsg(
      `${filas.length} unidad(es) cargada(s) o actualizada(s).` +
        (fallidas.length ? ` No pude leer ${fallidas.length} línea(s): ${fallidas.slice(0, 5).join(" | ")}${fallidas.length > 5 ? " ..." : ""}` : "")
    );
    setBloque("");
  };

  const [confirmarId, setConfirmarId] = useState(null);
  const [confirmarTodas, setConfirmarTodas] = useState(false);
  const quitar = (u) => {
    if (confirmarId !== u.id) return setConfirmarId(u.id);
    setConfirmarId(null);
    persist((prev) => ({ ...prev, flota: prev.flota.filter((x) => x.id !== u.id) }));
  };
  const borrarTodas = () => {
    if (!confirmarTodas) return setConfirmarTodas(true);
    setConfirmarTodas(false);
    persist((prev) => ({ ...prev, flota: [] }));
    setMsg("Se borraron todas las unidades. Ahora pegá la flota completa.");
  };

  const ordenada = [...data.flota].filter((u) => operativaEn(u, todayISO())).sort((a, b) => a.numero.localeCompare(b.numero, undefined, { numeric: true }));

  return (
    <div>
      <EstiloTitileo />
      {data.flota.some((u) => !operativaEn(u, todayISO())) && (
        <button onClick={irAFuera} className="mb-3 rounded-md border border-red-300 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100">
          {data.flota.filter((u) => !operativaEn(u, todayISO())).length} unidad(es) fuera de servicio: ver en "Fuera de servicio"
        </button>
      )}
      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700">Agregar unidad</p>
        <div className="flex flex-wrap gap-2">
          <input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="N° de móvil" inputMode="numeric" className={inputCls + " w-32"} />
          <input value={patente} onChange={(e) => setPatente(e.target.value)} onKeyDown={(e) => e.key === "Enter" && agregar()} placeholder="Patente (opc.)" className={inputCls + " w-40 uppercase"} />
          <button onClick={agregar} className="flex items-center gap-1 rounded-md bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"><Plus size={14} /> Agregar</button>
        </div>
        <button onClick={() => setBloqueAbierto(!bloqueAbierto)} className="mt-2 text-xs text-blue-600 underline">
          {bloqueAbierto ? "Cerrar carga en bloque" : "Pegar la flota completa (con patentes)"}
        </button>
        {bloqueAbierto && (
          <div className="mt-2">
            <p className="text-[11px] text-slate-600">Una por línea: <b>114 OJO 946</b>. Si el móvil ya existe, se completa la patente.</p>
            <textarea value={bloque} onChange={(e) => setBloque(e.target.value)} rows={5} className="w-full rounded border border-slate-300 p-1 text-xs" />
            <button onClick={aplicarBloque} className="mt-1 rounded bg-slate-800 px-3 py-1 text-xs font-semibold text-white">Cargar</button>
          </div>
        )}
        {msg && <p className="mt-1 text-xs text-slate-700">{msg}</p>}
        <button
          onClick={() => {
            persist((prev) => ({ ...prev, flota: prev.flota.map((u) => ({ ...u, especial: ESPECIAL_UNIDADES[u.numero] || "" })) }));
            setMsg(`Se cargaron las ${Object.keys(ESPECIAL_UNIDADES).length} unidades habilitadas para Ezeiza / Aeroparque. Las demás quedaron sin marca.`);
          }}
          className="mt-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
        >
          Cargar habilitadas Ezeiza / Aeroparque (lista)
        </button>
        {data.flota.length === 0 && (
          <button
            onClick={() =>
              persist((prev) => ({
                ...prev,
                flota: FLOTA_INICIAL.map(([numero, patente]) => ({ id: uid("uni"), numero, patente, estado: "Operativa", nota: "", especial: ESPECIAL_UNIDADES[numero] || "" })),
              }))
            }
            className="mt-2 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Cargar las {FLOTA_INICIAL.length} unidades de la lista
          </button>
        )}
        <div className="mt-2 flex items-center gap-2">
          <button
            onClick={borrarTodas}
            disabled={data.flota.length === 0}
            className={`rounded-md px-3 py-1 text-xs font-semibold disabled:opacity-40 ${confirmarTodas ? "bg-red-600 text-white" : "border border-red-300 text-red-600 hover:bg-red-50"}`}
          >
            {confirmarTodas ? `¿Seguro? Se borran las ${data.flota.length} unidades` : "Borrar todas las unidades"}
          </button>
          {confirmarTodas && <button onClick={() => setConfirmarTodas(false)} className="text-xs text-slate-600 underline">Cancelar</button>}
        </div>
      </div>

      <p className="mb-1 text-xs text-slate-600">
        {data.flota.filter((u) => choferes.some((c) => c.id === u.choferId)).length} de {data.flota.length} unidades tienen chofer asignado.
        {" "}Los choferes sin unidad fija: {choferes.filter((c) => !data.flota.some((u) => u.choferId === c.id)).length}.
        {" "}Choferes cargados en el panel: {choferes.length} ({choferes.filter((c) => c.estado === "Presente").length} presentes).
        {(padron.faltan.length > 0 || padron.rolMal.length > 0) && (
          <button
            onClick={() =>
              persist((prev) => {
                const rev = revisarPadron(prev, "chofer");
                const personal = prev.personal.map((p) => {
                  const m = rev.rolMal.find(([x]) => x.id === p.id);
                  return m ? { ...p, rol: m[1] } : p;
                });
                const nuevos = rev.faltan.map(([codigo, nombre]) => {
                  const aus = AUSENTES_INICIAL[codigo];
                  return { id: uid("per"), codigo, nombre, rol: "chofer", estado: aus ? aus[0] : "Presente", nota: aus ? aus[1] : "", prioridad: false, especial: ESPECIAL_PERSONAL.includes(codigo) ? "E+A" : "", franja: FRANJA_INICIAL[codigo] || 0 };
                });
                return { ...prev, personal: [...personal, ...nuevos] };
              })
            }
            className="ml-2 rounded-md bg-amber-500 px-2 py-0.5 font-semibold text-white hover:bg-amber-600"
          >
            Completar choferes que faltan ({padron.faltan.length + padron.rolMal.length})
          </button>
        )}
      </p>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
              <th className="px-2 py-1.5">Móvil</th>
              <th className="px-2 py-1.5">Patente</th>
              <th className="px-2 py-1.5" title="Chofer que sale siempre con esta unidad">Chofer asignado</th>
              <th className="px-2 py-1.5">Estado</th>
              <th className="px-2 py-1.5">Nota</th>
              <th className="px-2 py-1.5" title="Horario fijo de salida de la unidad (si lo dejás vacío, toma los horarios base)">Salida</th>
              <th className="px-2 py-1.5" title="Habilitada para: EZE = Ezeiza, AEP = Aeroparque, E+A = ambos">Esp.</th>
              <th className="px-2 py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            {ordenada.map((u) => (
              <tr key={u.id} className="border-b border-slate-100 last:border-0">
                <td className="px-2 py-1 font-bold">{u.numero}</td>
                <td className="px-2 py-1">
                  <input value={u.patente} onChange={(e) => cambiar(u.id, { patente: e.target.value.toUpperCase() })} className="w-28 rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-xs uppercase hover:border-slate-300" placeholder="—" />
                </td>
                <td className="px-2 py-1">
                  <select
                    value={choferes.some((c) => c.id === u.choferId) ? u.choferId : ""}
                    onChange={(e) => asignarChofer(u.id, e.target.value)}
                    className="w-full min-w-[10rem] rounded border border-slate-300 bg-white px-1 py-0.5 text-xs"
                  >
                    <option value="">— sin chofer fijo —</option>
                    {choferes.map((c) => {
                      const otra = data.flota.find((x) => x.id !== u.id && x.choferId === c.id);
                      return (
                        <option key={c.id} value={c.id}>
                          {c.nombre}{c.estado !== "Presente" ? ` (${c.estado})` : ""}{otra ? ` · ya en UB ${otra.numero}` : ""}
                        </option>
                      );
                    })}
                  </select>
                </td>
                <td className="px-2 py-1">
                  <select value={u.estado} onChange={(e) => cambiar(u.id, { estado: e.target.value })} className={`rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(u.estado)}`}>
                    {ESTADOS_UNIDAD.map((e) => <option key={e} value={e}>{e}</option>)}
                  </select>
                  {u.estado !== "Operativa" && <p className="text-[10px] font-semibold text-amber-700">Programada{u.desde ? " desde el " + fmtFecha(u.desde) : ""}{u.hasta ? " hasta el " + fmtFecha(u.hasta) : ""}</p>}
                </td>
                <td className="px-2 py-1">
                  <input value={u.nota} onChange={(e) => cambiar(u.id, { nota: e.target.value })} placeholder="Ej: caja de cambios" className="w-full min-w-[8rem] rounded border border-slate-200 px-1 py-0.5 text-xs" />
                </td>
                <td className="px-2 py-1">
                  <div className="flex items-center gap-1">
                    <input type="time" value={u.hora || ""} onChange={(e) => cambiar(u.id, { hora: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" />
                    {u.hora && <button onClick={() => cambiar(u.id, { hora: "" })} className="rounded p-0.5 text-slate-400 hover:text-red-600" title="Borrar horario"><X size={13} /></button>}
                  </div>
                </td>
                <td className="px-2 py-1 text-center">
                  <select value={u.especial || ""} onChange={(e) => cambiar(u.id, { especial: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold">
                    <option value="">—</option>
                    {DESTINOS_ESP.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </td>
                <td className="px-2 py-1 text-right">
                  <button onClick={() => quitar(u)} className={confirmarId === u.id ? "rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white" : "rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600"} title="Eliminar">{confirmarId === u.id ? "¿Seguro?" : <Trash2 size={14} />}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export { FlotaTab };
