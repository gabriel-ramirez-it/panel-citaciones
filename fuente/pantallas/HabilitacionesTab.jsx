// HabilitacionesTab
import { ROLES, fmtFecha, normalizar, todayISO } from "../dominio/base.js";
import { sumarDias } from "../dominio/calendario.js";
import { HAB_AVISO_DIAS, diasHasta, habEstado, habFechas } from "../dominio/habilitaciones.js";
import { aplicarHabilitaciones, leerHojaHab, registrosHab } from "../dominio/importar-habilitaciones.js";
import { Plus, Save, Trash2 } from "../marco/iconos.jsx";
const { useState } = React;

function HabilitacionesTab({ data, persist }) {
  const hoy = todayISO();
  const ref = sumarDias(hoy, 1); // igual que tu Excel: se evalúa para mañana
  const [filtro, setFiltro] = useState("todos");
  const [q, setQ] = useState("");
  const [texto, setTexto] = useState("");
  const [msg, setMsg] = useState(null);
  const [verImport, setVerImport] = useState(false);
  const rolDe = (r) => (ROLES.find((x) => x.key === r) || { uno: r }).uno;
  const orden = { chofer: 0, portavalor: 1, custodio: 2 };

  const estadoAero = (p, cual) => {
    const e = habEstado(p, ref);
    if (!e.cargada) return "SIN CARGAR";
    if (!e[cual]) return "VENC";
    const prox = habFechas(p).filter((f) => f.clave === "cred" || f.clave === cual).some((f) => f.fecha && diasHasta(f.fecha, hoy) <= HAB_AVISO_DIAS);
    return prox ? "POR VENCER" : "OK";
  };
  const cambiar = (id, campo, valor) => persist((prev) => ({ ...prev, personal: prev.personal.map((p) => (p.id === id ? { ...p, hab: { ...(p.hab || { cred: "", eze: "", aep: "", nota: "" }), [campo]: valor } } : p)) }));
  const quitar = (id) => persist((prev) => ({ ...prev, personal: prev.personal.map((p) => (p.id === id ? { ...p, hab: null } : p)) }));

  const filas = data.personal
    .map((p) => ({ p, eze: estadoAero(p, "eze"), aep: estadoAero(p, "aep") }))
    .filter(({ p, eze, aep }) => {
      if (q && !normalizar(p.nombre).includes(normalizar(q))) return false;
      if (filtro === "todos") return !!p.hab;
      if (filtro === "sin") return !p.hab;
      if (filtro === "vencer") return eze === "POR VENCER" || aep === "POR VENCER";
      if (filtro === "venc") return !!p.hab && (eze === "VENC" || aep === "VENC");
      if (filtro === "ok") return eze === "OK" && aep === "OK";
      return true;
    })
    .sort((a, b) => (orden[a.p.rol] ?? 9) - (orden[b.p.rol] ?? 9) || a.p.nombre.localeCompare(b.p.nombre));
  const cuenta = (f) => data.personal.filter((p) => { const e = estadoAero(p, "eze"), a = estadoAero(p, "aep"); return f === "todos" ? !!p.hab : f === "sin" ? !p.hab : f === "vencer" ? e === "POR VENCER" || a === "POR VENCER" : f === "venc" ? !!p.hab && (e === "VENC" || a === "VENC") : e === "OK" && a === "OK"; }).length;

  const importar = (registros, origen) => {
    const { cambios, noEncontrados } = aplicarHabilitaciones(data.personal, registros);
    const n = Object.keys(cambios).length;
    if (!n) { setMsg({ ok: false, t: `No pude cruzar ninguna persona (${registros.length} filas leídas).` }); return; }
    persist((prev) => ({ ...prev, personal: prev.personal.map((p) => (cambios[p.id] ? { ...p, hab: cambios[p.id] } : p)) }));
    setMsg({ ok: true, t: `Se cargaron las habilitaciones de ${n} persona(s) desde ${origen}.` + (noEncontrados.length ? ` No encontré en Personal a: ${noEncontrados.join(", ")}.` : "") });
  };
  const desdeArchivo = async (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = "";
    if (!file) return;
    try { const { hoja, matriz } = await leerHojaHab(file); importar(registrosHab(matriz), `la hoja "${hoja}"`); } catch (err) { setMsg({ ok: false, t: err.message || "No pude leer el archivo." }); }
  };
  const desdeTexto = () => {
    try { importar(registrosHab(texto.split(/\r?\n/).map((l) => l.split("\t"))), "el texto pegado"); setTexto(""); } catch (err) { setMsg({ ok: false, t: err.message }); }
  };
  // ---- carga manual de una persona ----
  const [verManual, setVerManual] = useState(false);
  const [man, setMan] = useState({ id: "", cred: "", eze: "", aep: "", nota: "" });
  const personaMan = data.personal.find((p) => String(p.id) === String(man.id));
  const elegirPersona = (id) => {
    const p = data.personal.find((x) => String(x.id) === String(id));
    const h = (p && p.hab) || {};
    setMan({ id, cred: h.cred || "", eze: h.eze || "", aep: h.aep || "", nota: h.nota || "" });
  };
  const abrirManual = (id) => { setVerManual(true); setVerImport(false); elegirPersona(id || ""); };
  const guardarManual = () => {
    if (!personaMan) { setMsg({ ok: false, t: "Elegí una persona." }); return; }
    const esCh = personaMan.rol === "chofer";
    const nuevo = { cred: man.cred, eze: esCh ? man.eze : "", aep: esCh ? man.aep : "", nota: man.nota.trim() };
    const yaEstaba = !!personaMan.hab;
    persist((prev) => ({ ...prev, personal: prev.personal.map((p) => (p.id === personaMan.id ? { ...p, hab: nuevo } : p)) }));
    setMsg({ ok: true, t: `${yaEstaba ? "Se actualizaron" : "Se cargaron"} las habilitaciones de ${personaMan.nombre.trim()}.` });
    setMan({ id: "", cred: "", eze: "", aep: "", nota: "" });
  };
  const personalOrdenado = [...data.personal].sort((a, b) => (orden[a.rol] ?? 9) - (orden[b.rol] ?? 9) || a.nombre.localeCompare(b.nombre));
  const colorEstado = { OK: "bg-emerald-100 text-emerald-800", VENC: "bg-red-100 text-red-700", "POR VENCER": "bg-amber-200 text-amber-900", "SIN CARGAR": "bg-slate-100 text-slate-500" };
  const claseFecha = (f) => (!f ? "border-red-300 bg-red-50" : f < ref ? "border-red-300 bg-red-50 text-red-700" : diasHasta(f, hoy) <= HAB_AVISO_DIAS ? "border-amber-400 bg-amber-50" : "border-slate-300 bg-white");

  return (
    <div className="space-y-3">
      <div className="rounded-md border border-slate-200 bg-white p-3 text-sm">
        <p className="font-semibold">Habilitaciones EZE / AEP del personal</p>
        <p className="mt-1 text-xs text-slate-600">
          Se calcula para mañana ({fmtFecha(ref)}), igual que tu Excel. <b>Choferes:</b> EZE está OK si la credencial y el manejo en pista EZE están vigentes; AEP igual con la pista AEP.
          <b> Portavalores y custodios:</b> cuenta solo la credencial. Fecha vacía = vencida. Si hay vencimientos en los próximos {HAB_AVISO_DIAS} días, el aviso titila arriba de todo.
          Quien está en esta lista usa lo calculado acá; quien no está, sigue con lo cargado a mano en Personal.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button onClick={() => (verManual ? setVerManual(false) : abrirManual(""))} className={`rounded px-3 py-1 text-xs font-semibold ${verManual ? "bg-slate-800 text-white" : "border border-slate-300 bg-white text-slate-700"}`}><Plus size={12} className="mr-1 inline" />Carga manual</button>
          <button onClick={() => { setVerImport(!verImport); setVerManual(false); }} className={`rounded px-3 py-1 text-xs font-semibold ${verImport ? "bg-slate-800 text-white" : "border border-slate-300 bg-white text-slate-700"}`}>Cargar / actualizar desde tu Excel</button>
        </div>
        {verManual && (
          <div className="mt-2 space-y-2 rounded border border-blue-200 bg-blue-50 p-2 text-xs">
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold">Persona</span>
                <select id="hab-man-persona" value={man.id} onChange={(e) => elegirPersona(e.target.value)} className="max-w-[260px] rounded border border-slate-300 bg-white px-1 py-1">
                  <option value="">Elegí una persona…</option>
                  {personalOrdenado.map((p) => <option key={p.id} value={p.id}>{p.nombre.trim()} · {rolDe(p.rol)}{p.hab ? " (ya cargado)" : ""}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold">Vto. credencial</span>
                <input id="hab-man-cred" type="date" value={man.cred} onChange={(e) => setMan({ ...man, cred: e.target.value })} className={`rounded border px-1 py-0.5 ${claseFecha(man.cred)}`} />
              </label>
              {(!personaMan || personaMan.rol === "chofer") && (
                <>
                  <label className="flex flex-col gap-0.5">
                    <span className="font-semibold">Manejo en pista EZE</span>
                    <input id="hab-man-eze" type="date" value={man.eze} disabled={!personaMan} onChange={(e) => setMan({ ...man, eze: e.target.value })} className={`rounded border px-1 py-0.5 disabled:opacity-50 ${claseFecha(man.eze)}`} />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="font-semibold">Manejo en pista AEP</span>
                    <input id="hab-man-aep" type="date" value={man.aep} disabled={!personaMan} onChange={(e) => setMan({ ...man, aep: e.target.value })} className={`rounded border px-1 py-0.5 disabled:opacity-50 ${claseFecha(man.aep)}`} />
                  </label>
                </>
              )}
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold">Nota</span>
                <input id="hab-man-nota" value={man.nota} onChange={(e) => setMan({ ...man, nota: e.target.value })} placeholder="Ej.: perdió la credencial" className="w-48 rounded border border-slate-300 bg-white px-1 py-0.5" />
              </label>
              <button onClick={guardarManual} disabled={!personaMan} className="rounded bg-blue-700 px-3 py-1 font-semibold text-white disabled:opacity-40"><Save size={12} className="mr-1 inline" />{personaMan && personaMan.hab ? "Actualizar" : "Guardar"}</button>
            </div>
            <p className="text-[11px] text-slate-600">
              {personaMan && personaMan.rol !== "chofer" ? "Para portavalores y custodios solo cuenta la credencial." : "En choferes cuentan la credencial y el manejo en pista de cada aeropuerto."} Una fecha vacía se toma como vencida. Si la persona ya estaba cargada, se reemplazan sus fechas.
            </p>
          </div>
        )}
        {verImport && (
          <div className="mt-2 space-y-2 rounded border border-slate-200 bg-slate-50 p-2">
            <div className="text-xs">
              <b>Opción 1:</b> elegí el archivo (.xlsx <u>sin contraseña</u>). Lee la hoja "EZE AEP" (o la primera si no existe).
              <input type="file" accept=".xlsx" onChange={desdeArchivo} className="mt-1 block text-xs" />
            </div>
            <div className="text-xs">
              <b>Opción 2:</b> copiá las filas desde tu Excel (con la fila de títulos) y pegalas acá.
              <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} className="mt-1 w-full rounded border border-slate-300 p-1 font-mono text-[11px]" placeholder={"Apellido y nombre\tCargo\tVencimiento credencial\t...\tManejo En Pista EZE\tManejo En Pista AEP"} />
              <button onClick={desdeTexto} disabled={!texto.trim()} className="rounded bg-slate-800 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40">Cargar texto pegado</button>
            </div>
          </div>
        )}
        {msg && <p className={`mt-2 text-xs ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.t}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {[["todos", "Todos"], ["vencer", "Por vencer"], ["venc", "Con algo vencido"], ["ok", "Vigentes"], ["sin", "Sin cargar"]].map(([k, l]) => (
          <button key={k} onClick={() => setFiltro(k)} className={`rounded-full border px-3 py-1 font-semibold ${filtro === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{l} ({cuenta(k)})</button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar persona" className="rounded border border-slate-300 px-2 py-1" />
      </div>

      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-2 py-1.5">Persona</th><th className="px-2 py-1.5">Cargo</th><th className="px-2 py-1.5">Vto. credencial</th>
              <th className="px-2 py-1.5">Pista EZE</th><th className="px-2 py-1.5">Pista AEP</th><th className="px-2 py-1.5 text-center">EZE</th><th className="px-2 py-1.5 text-center">AEP</th><th className="px-2 py-1.5">Nota</th><th />
            </tr>
          </thead>
          <tbody>
            {filas.map(({ p, eze, aep }) => {
              const h = p.hab;
              const esCh = p.rol === "chofer";
              return (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="whitespace-pre px-2 py-1 font-semibold">{p.nombre}</td>
                  <td className="px-2 py-1">{rolDe(p.rol)}</td>
                  <td className="px-2 py-1">{h ? <input type="date" value={h.cred || ""} onChange={(e) => cambiar(p.id, "cred", e.target.value)} className={`rounded border px-1 py-0.5 ${claseFecha(h.cred)}`} /> : "—"}</td>
                  <td className="px-2 py-1">{h && esCh ? <input type="date" value={h.eze || ""} onChange={(e) => cambiar(p.id, "eze", e.target.value)} className={`rounded border px-1 py-0.5 ${claseFecha(h.eze)}`} /> : <span className="text-slate-400">{h ? "no aplica" : "—"}</span>}</td>
                  <td className="px-2 py-1">{h && esCh ? <input type="date" value={h.aep || ""} onChange={(e) => cambiar(p.id, "aep", e.target.value)} className={`rounded border px-1 py-0.5 ${claseFecha(h.aep)}`} /> : <span className="text-slate-400">{h ? "no aplica" : "—"}</span>}</td>
                  <td className="px-2 py-1 text-center"><span className={`rounded px-1.5 py-0.5 font-bold ${colorEstado[eze]}`}>{eze}</span></td>
                  <td className="px-2 py-1 text-center"><span className={`rounded px-1.5 py-0.5 font-bold ${colorEstado[aep]}`}>{aep}</span></td>
                  <td className="px-2 py-1">{h ? <input value={h.nota || ""} onChange={(e) => cambiar(p.id, "nota", e.target.value)} className="w-44 rounded border border-slate-300 px-1 py-0.5" /> : ""}</td>
                  <td className="px-2 py-1">{h ? <button onClick={() => quitar(p.id)} title="Sacar de la lista (vuelve a valer lo cargado a mano en Personal)" className="text-slate-400 hover:text-red-600"><Trash2 size={13} /></button> : <button onClick={() => abrirManual(p.id)} className="text-blue-600 underline">Agregar</button>}</td>
                </tr>
              );
            })}
            {!filas.length && <tr><td colSpan={9} className="px-2 py-4 text-center text-slate-500">No hay personas para este filtro.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export { HabilitacionesTab };
