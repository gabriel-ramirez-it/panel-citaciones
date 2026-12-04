// AusenciasTab
import { fmtFecha, isoDe, normalizar, proximoDiaHabil, todayISO } from "../dominio/base.js";
import { FERIADOS, esHabil, sumarDias } from "../dominio/calendario.js";
import { CODIGO_MOTIVO, MOTIVOS_LARGOS, MOTIVOS_PARTE, SERVICIO_DE_ROL, hojaParteDia, vacacionesComoParte } from "../dominio/indicadores.js";
import { legajoDe } from "../dominio/sabados.js";
import { descargarLibro } from "../exportacion/xlsx.js";
import { Archive, Plus, Save } from "../marco/iconos.jsx";
import { inputCls } from "./comun.jsx";
const { useState } = React;

function AusenciasTab({ data, persist }) {
  const hoy = todayISO();
  const [fecha, setFecha] = useState(esHabil(hoy) ? hoy : proximoDiaHabil());
  const vacio = { leg: "", motivo: "Ausente con Aviso", obs: "" };
  const [f, setF] = useState(vacio);
  const [editIdx, setEditIdx] = useState(-1);
  const [msg, setMsg] = useState("");
  const [busca, setBusca] = useState("");
  const porLeg = {};
  data.personal.forEach((p) => { const l = legajoDe(p); if (l) porLeg[l] = p; });
  const guardadas = (data.partes || {})[fecha] || [];
  const ya = new Set(guardadas.map((r) => String(r[0])));
  const autos = vacacionesComoParte(data, fecha).filter((r) => r[0] && !ya.has(String(r[0])));
  const filas = [...guardadas.map((r, i) => ({ r, i, auto: false })), ...autos.map((r) => ({ r, i: -1, auto: true }))];
  const orden = { "Chofer con Firma": 0, "Chofer de Camión Blindado": 1, "Custodio de Unidad Blindada": 2 };
  filas.sort((a, b) => (orden[a.r[2]] ?? 9) - (orden[b.r[2]] ?? 9) || String(a.r[1]).localeCompare(String(b.r[1])));
  const setDia = (lista) => persist((prev) => ({ ...prev, partes: { ...(prev.partes || {}), [fecha]: lista } }));
  const guardar = () => {
    const p = porLeg[f.leg];
    if (!p) return setMsg("Elegí la persona.");
    const fila = [legajoDe(p), p.nombre.trim(), SERVICIO_DE_ROL[p.rol] || "", f.motivo, f.obs.trim()];
    if (editIdx >= 0) { setDia(guardadas.map((r, k) => (k === editIdx ? fila : r))); setMsg(`Se actualizó la ausencia de ${p.nombre.trim()}.`); }
    else {
      if (guardadas.some((r) => String(r[0]) === fila[0])) return setMsg(`${p.nombre.trim()} ya figura en el parte del ${fmtFecha(fecha)}: editalo en la lista.`);
      setDia([...guardadas, fila]); setMsg(`${p.nombre.trim()} cargado: ${f.motivo} (${CODIGO_MOTIVO[f.motivo]}).`);
    }
    setF(vacio); setEditIdx(-1); setBusca("");
  };
  const editar = (i) => { const r = guardadas[i]; setEditIdx(i); setF({ leg: String(r[0]), motivo: r[3], obs: r[4] || "" }); setMsg(""); };
  const eliminar = (i) => { const r = guardadas[i]; setDia(guardadas.filter((_, k) => k !== i)); setMsg(`Se sacó a ${r[1]} del parte.`); };
  const anterior = (() => { let d = sumarDias(fecha, -1); for (let k = 0; k < 10 && !esHabil(d); k++) d = sumarDias(d, -1); return d; })();
  const traerAnterior = () => {
    const prev = ((data.partes || {})[anterior] || []).filter((r) => MOTIVOS_LARGOS.includes(r[3]) && r[3] !== "Vacaciones");
    const nuevos = prev.filter((r) => !ya.has(String(r[0]))).map((r) => [r[0], r[1], r[2], r[3], r[4] || ""]);
    if (!nuevos.length) return setMsg(prev.length ? "Las ausencias largas del día anterior ya están cargadas." : `El ${fmtFecha(anterior)} no tiene ausencias largas cargadas (enfermedad, ART o suspensión).`);
    setDia([...guardadas, ...nuevos]);
    setMsg(`Se trajeron ${nuevos.length} ausencia(s) del ${fmtFecha(anterior)}: ${nuevos.map((r) => `${r[1]} (${r[3]})`).join(", ")}. Revisá si alguno ya volvió.`);
  };
  const servicios = ["Chofer con Firma", "Chofer de Camión Blindado", "Custodio de Unidad Blindada"];
  const cuenta = (sv) => filas.filter((x) => x.r[2] === sv).length;
  // filas del parte de un día cualquiera (lo cargado + lo que el panel tiene de vacaciones y fuera de servicio)
  const filasDe = (f) => {
    const g = (data.partes || {})[f] || [];
    const y = new Set(g.map((r) => String(r[0])));
    const todas = [...g, ...vacacionesComoParte(data, f).filter((r) => r[0] && !y.has(String(r[0])))];
    return todas.sort((a, b) => (orden[a[2]] ?? 9) - (orden[b[2]] ?? 9) || String(a[1]).localeCompare(String(b[1]))).map((r) => ({ legajo: String(r[0]), nombre: r[1], servicio: r[2], motivo: r[3], obs: r[4] || "" }));
  };
  const hojaDatos = () => {
    const datosM = [["Legajo", "CATEGORIA", "Empleado", "", "Motivo", "Codigo"]];
    const pers = [...data.personal].filter((p) => SERVICIO_DE_ROL[p.rol]).sort((a, b) => a.nombre.localeCompare(b.nombre));
    const motivos = Object.entries(CODIGO_MOTIVO);
    for (let i = 0; i < Math.max(pers.length, motivos.length); i++) {
      const p = pers[i], mo = motivos[i]; const l = p ? legajoDe(p) : "";
      datosM.push([p ? (/^\d+$/.test(l) ? Number(l) : l) : "", p ? SERVICIO_DE_ROL[p.rol] : "", p ? p.nombre.trim() : "", "", mo ? mo[0] : "", mo ? mo[1] : ""]);
    }
    return { nombre: "DATOS", matriz: datosM };
  };
  const bajar = (nombre, hojas, detalle) => {
    setMsg(`Preparando "${nombre}.xlsx"...`);
    descargarLibro(nombre, hojas)
      .then((r) => setMsg(r === "declinado" ? `No se guardó "${nombre}.xlsx".` : r === "error" ? "No se pudo descargar el Excel desde acá." : `Se generó "${nombre}.xlsx" ${detalle}.`))
      .catch(() => setMsg("No se pudo generar el Excel."));
  };
  const nombreHoja = (f) => `${f.slice(8, 10)}-${f.slice(5, 7)}`;
  const exportarDia = () => {
    if (!filas.length) return setMsg("No hay ausencias para exportar en este día.");
    bajar(`Parte de Ausentismo ${fecha.split("-").reverse().join("-")}`, [{ nombre: nombreHoja(fecha), matriz: hojaParteDia(fecha, filasDe(fecha)) }, hojaDatos()], `con ${filas.length} ausencias`);
  };
  // rango: una hoja por día hábil, igual que el parte mensual
  const [rDesde, setRDesde] = useState(() => { const d = new Date(); return isoDe(new Date(d.getFullYear(), d.getMonth(), 1)); });
  const [rHasta, setRHasta] = useState(hoy);
  const exportarRango = () => {
    if (!rDesde || !rHasta || rHasta < rDesde) return setMsg("Revisá las fechas: el \"hasta\" no puede ser anterior al \"desde\".");
    const dias = [];
    for (let d = rDesde; d <= rHasta && dias.length < 400; d = sumarDias(d, 1)) if (esHabil(d)) dias.push(d);
    if (!dias.length) return setMsg("No hay días hábiles en ese rango.");
    if (new Set(dias.map(nombreHoja)).size !== dias.length) return setMsg("El rango es de más de un año: elegí uno más corto.");
    const total = dias.reduce((a, d) => a + filasDe(d).length, 0);
    bajar(`Parte de Ausentismo ${rDesde.split("-").reverse().join("-")} al ${rHasta.split("-").reverse().join("-")}`, [...dias.map((d) => ({ nombre: nombreHoja(d), matriz: hojaParteDia(d, filasDe(d)) })), hojaDatos()], `con ${dias.length} días hábiles y ${total} ausencias`);
  };
  const personasOrden = [...data.personal].filter((p) => SERVICIO_DE_ROL[p.rol] && legajoDe(p)).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const filtradas = busca.trim() ? personasOrden.filter((p) => normalizar(p.nombre).includes(normalizar(busca.trim())) || legajoDe(p).includes(busca.trim())) : personasOrden;
  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-600">Parte de ausentismo del día. Alimenta los Indicadores y el "Exportar parte de ausentismo"; no cambia el estado de nadie en Personal ni en la citación. Las vacaciones y las ausencias cargadas en Fuera de servicio para ese día se suman solas.</p>
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs">
        <label className="font-semibold text-slate-700">Día
          <input id="aus-fecha" type="date" value={fecha} onChange={(e) => { if (e.target.value) { setFecha(e.target.value); setEditIdx(-1); setF(vacio); setMsg(""); } }} className={inputCls + " mt-0.5 block w-40"} />
        </label>
        {!esHabil(fecha) && <span className="font-semibold text-amber-800">{FERIADOS[fecha] ? `Feriado (${FERIADOS[fecha]})` : "No es día hábil"}</span>}
        <button onClick={traerAnterior} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-semibold hover:bg-slate-50">Traer ausencias largas del {fmtFecha(anterior).slice(0, 5)}</button>
        <span className="text-slate-500">Copia enfermedad, ART y suspensión del día hábil anterior.</span>
        <button onClick={exportarDia} disabled={!filas.length} className="ml-auto flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"><Archive size={13} /> Exportar Excel del día</button>
        <div className="flex w-full flex-wrap items-end gap-2 border-t border-slate-100 pt-2">
          <span className="self-center font-semibold text-slate-700">Exportar varios días:</span>
          <label className="text-slate-600">Desde<input id="aus-desde" type="date" value={rDesde} onChange={(e) => setRDesde(e.target.value)} className={inputCls + " mt-0.5 block w-40"} /></label>
          <label className="text-slate-600">Hasta<input id="aus-hasta" type="date" value={rHasta} min={rDesde} onChange={(e) => setRHasta(e.target.value)} className={inputCls + " mt-0.5 block w-40"} /></label>
          <button onClick={exportarRango} className="flex items-center gap-1 rounded-md border border-emerald-700 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100"><Archive size={13} /> Exportar Excel del rango</button>
          <span className="self-center text-slate-500">Una hoja por día hábil (DD-MM), como el parte mensual.</span>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700">{editIdx >= 0 ? "Editar ausencia" : "Cargar ausencia"}</p>
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="font-semibold text-slate-700">Buscar
            <input id="aus-buscar" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Apellido o legajo" className={inputCls + " mt-0.5 block w-40"} />
          </label>
          <label className="font-semibold text-slate-700">Persona
            <select id="aus-persona" value={f.leg} onChange={(e) => setF({ ...f, leg: e.target.value })} className={inputCls + " mt-0.5 block w-64"}>
              <option value="">Elegir persona…</option>
              {filtradas.map((p) => <option key={p.id} value={legajoDe(p)}>{p.nombre.trim()} · {legajoDe(p)}</option>)}
            </select>
          </label>
          <label className="font-semibold text-slate-700">Motivo
            <select id="aus-motivo" value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} className={inputCls + " mt-0.5 block w-52"}>
              {MOTIVOS_PARTE.map((m) => <option key={m} value={m}>{m} ({CODIGO_MOTIVO[m]})</option>)}
            </select>
          </label>
          <label className="min-w-0 flex-1 font-semibold text-slate-700">Observaciones
            <input id="aus-obs" value={f.obs} onChange={(e) => setF({ ...f, obs: e.target.value })} placeholder="Ej.: Reposo médico hasta el 10/11" className={inputCls + " mt-0.5 block w-full min-w-[12rem]"} />
          </label>
          <button onClick={guardar} className="flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900">{editIdx >= 0 ? <><Save size={14} /> Guardar cambios</> : <><Plus size={14} /> Agregar</>}</button>
          {editIdx >= 0 && <button onClick={() => { setEditIdx(-1); setF(vacio); }} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm">Cancelar</button>}
        </div>
        {f.leg && porLeg[f.leg] && <p className="mt-1 text-[11px] text-slate-600">{SERVICIO_DE_ROL[porLeg[f.leg].rol]} · código {CODIGO_MOTIVO[f.motivo]}</p>}
        {msg && <p className="mt-1 text-xs text-emerald-700">{msg}</p>}
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_auto]">
        <div className="min-w-0 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-600">
              <tr><th className="px-2 py-1.5">Legajo</th><th className="px-2 py-1.5">Nombre</th><th className="px-2 py-1.5">Servicio</th><th className="px-2 py-1.5">Motivo</th><th className="px-2 py-1.5">Código</th><th className="px-2 py-1.5">Observaciones</th><th className="px-2 py-1.5"></th></tr>
            </thead>
            <tbody>
              {!filas.length && <tr><td colSpan={7} className="px-2 py-4 text-center text-xs text-slate-500">Sin ausencias cargadas para el {fmtFecha(fecha)}.</td></tr>}
              {filas.map(({ r, i, auto }) => (
                <tr key={(auto ? "a" : "m") + r[0]} className={`border-t border-slate-100 ${auto ? (r[5] === "fs" ? "bg-rose-50/40" : "bg-sky-50/50") : ""}`}>
                  <td className="px-2 py-1 tabular-nums">{r[0]}</td>
                  <td className="px-2 py-1 font-semibold">{r[1]}</td>
                  <td className="px-2 py-1 text-xs">{r[2]}</td>
                  <td className="px-2 py-1 text-xs">{r[3]}</td>
                  <td className="px-2 py-1 tabular-nums text-xs">{CODIGO_MOTIVO[r[3]] ?? ""}</td>
                  <td className="px-2 py-1 text-xs text-slate-700">{r[4]}</td>
                  <td className="whitespace-nowrap px-2 py-1 text-right text-xs">
                    {auto ? (r[5] === "fs"
                      ? <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800" title="Sale de la solapa Fuera de servicio; se corrige ahí">desde Fuera de servicio</span>
                      : <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800" title="Sale de la solapa Vacaciones; se corrige ahí">desde Vacaciones</span>) : <>
                      <button onClick={() => editar(i)} className="mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50">Editar</button>
                      <button onClick={() => eliminar(i)} className="rounded border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-700">Sacar</button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="h-fit rounded-lg border border-slate-200 bg-white p-3 text-xs">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700">Resumen diario</p>
          {servicios.map((sv) => <p key={sv} className="flex justify-between gap-4"><span>{sv}</span><b className="tabular-nums">{cuenta(sv)}</b></p>)}
          <p className="mt-1 flex justify-between gap-4 border-t border-slate-200 pt-1 font-bold"><span>TOTAL</span><span className="tabular-nums">{filas.length}</span></p>
        </div>
      </div>
      {!guardadas.length && autos.length > 0 && <p className="text-[11px] text-slate-500">Las ausencias que vienen del panel (vacaciones y fuera de servicio) se cuentan en los indicadores desde que cargues la primera ausencia del día a mano (o si subís el parte en Excel).</p>}
    </div>
  );
}

export { AusenciasTab };
