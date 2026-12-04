// SabadosTab
import { ROLES, aMin, fmtFecha, numerosRuta, todayISO } from "../dominio/base.js";
import { FERIADOS, operativaEn, presenteEn, sumarDias } from "../dominio/calendario.js";
import { armarSabado, leerHojaXlsx, legajoDe, legajosDeFilas, normSabados, proximoSabado } from "../dominio/sabados.js";
import { matricesExportacion } from "../exportacion/matrices.js";
import { descargarXlsx } from "../exportacion/xlsx.js";
import { AlertTriangle, Save, X } from "../marco/iconos.jsx";
import { inputCls } from "./comun.jsx";
const { useState, useEffect } = React;

function SabadosTab({ data, persist }) {
  const sab = data.sabados || normSabados(null);
  const [fecha, setFecha] = useState(proximoSabado(sumarDias(todayISO(), -1)));
  const [nRec, setNRec] = useState(1);
  const [horas, setHoras] = useState(["07:00"]);
  const [res, setRes] = useState(null);
  const [filas, setFilas] = useState([]);
  const [msg, setMsg] = useState("");
  const [msgAnot, setMsgAnot] = useState("");
  const [texto, setTexto] = useState("");
  const [agregar, setAgregar] = useState("");
  const [confirmada, setConfirmada] = useState(false);
  const [msgExport, setMsgExport] = useState("");
  const [textoExport, setTextoExport] = useState("");
  const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
  const porLeg = {};
  data.personal.forEach((p) => { const l = legajoDe(p); if (l) porLeg[l] = p; });
  const anotados = sab.anot[fecha] || [];
  const esSabado = new Date(fecha + "T00:00:00").getDay() === 6;
  const [marcaFeriado, setMarcaFeriado] = useState({});
  const esFeriado = !esSabado && (marcaFeriado[fecha] !== undefined ? marcaFeriado[fecha] : !!FERIADOS[fecha] || (sab.hist[fecha] && sab.hist[fecha].tipo === "feriado"));
  const valido = esSabado || esFeriado;
  const dia = esSabado ? "sábado" : "feriado";
  const guardada = sab.cits[fecha];

  useEffect(() => {
    setRes(null); setConfirmada(false); setMsg(""); setMsgExport(""); setTextoExport("");
    setFilas(guardada ? guardada.filas : []);
    if (guardada) { setNRec(guardada.filas.length || 1); setHoras(guardada.filas.map((f) => f.hora)); }
  }, [fecha]);  

  const setAnotados = (lista) => persist((prev) => { const s = prev.sabados || normSabados(null); return { ...prev, sabados: { ...s, anot: { ...s.anot, [fecha]: lista } } }; });
  const sumar = (legs, origen, noRec) => {
    const nuevos = legs.filter((l) => !anotados.includes(l));
    setAnotados([...anotados, ...nuevos]);
    const fuera = legs.filter((l) => !porLeg[l]);
    setMsgAnot(`${origen}: ${legs.length} anotado(s), ${nuevos.length} nuevo(s).` + (fuera.length ? ` No están en Personal: ${fuera.join(", ")}.` : "") + (noRec && noRec.length ? ` No reconocí: ${noRec.slice(0, 6).join(" · ")}${noRec.length > 6 ? "…" : ""}.` : ""));
  };
  const desdeArchivo = async (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = "";
    if (!file) return;
    try {
      const { hoja, matriz } = await leerHojaXlsx(file, /anotad/i);
      const { legs, noReconocidos } = legajosDeFilas(matriz, data.personal);
      if (!legs.length) return setMsgAnot(`No encontré legajos en la hoja "${hoja}".`);
      sumar(legs, `"${file.name}" (hoja ${hoja})`, noReconocidos);
    } catch (err) { setMsgAnot(err.message || "No pude leer el archivo."); }
  };
  const desdeTexto = () => {
    const { legs, noReconocidos } = legajosDeFilas(texto.split(/\r?\n/).map((l) => l.split("\t")), data.personal);
    sumar(legs, "Texto pegado", noReconocidos);
    if (legs.length) setTexto("");
  };
  const cambiarN = (n) => {
    const k = Math.max(1, Math.min(10, Number(n) || 1));
    setNRec(k);
    setHoras((h) => Array.from({ length: k }, (_, i) => h[i] || h[h.length - 1] || "07:00"));
  };
  const horasOk = horas.length === nRec && horas.every((h) => aMin(h) !== null);
  const armar = () => {
    const r = armarSabado(data, fecha, anotados, horas.map((h) => (/^\d:/.test(h) ? "0" + h : h)));
    setRes(r); setFilas(r.filas); setConfirmada(false); setMsg(""); setMsgExport(""); setTextoExport("");
  };
  const cambiarFila = (i, campos) => { setFilas(filas.map((f, k) => (k === i ? { ...f, ...campos } : f))); setConfirmada(false); };

  // controles: repetidos, ausentes, sin completar, no anotados
  const probs = [];
  {
    const vistos = {};
    filas.forEach((f, i) => {
      [["chofer", f.chofer], ["portavalor", f.portavalor], ["custodio 1", f.cu1], ["custodio 2", f.cu2]].forEach(([c, id]) => {
        if (!id) return void probs.push(`Recorrido ${i + 1}: falta ${c}.`);
        vistos[id] = (vistos[id] || 0) + 1;
        const p = porId[id];
        if (p && !presenteEn(p, fecha)) probs.push(`${p.nombre.trim()} (recorrido ${i + 1}) no está presente ese día.`);
        if (p && !anotados.includes(legajoDe(p))) probs.push(`${p.nombre.trim()} (recorrido ${i + 1}) no se anotó para este ${dia}.`);
      });
      if (aMin(f.hora) === null) probs.push(`Recorrido ${i + 1}: falta el horario.`);
      if (f.movil) vistos["u" + f.movil] = (vistos["u" + f.movil] || 0) + 1;
    });
    Object.entries(vistos).forEach(([id, k]) => { if (k > 1) probs.push(id.startsWith("u") ? `El móvil ${id.slice(1)} está repetido.` : `${porId[id] ? porId[id].nombre.trim() : id} está repetido.`); });
  }

  const confirmar = () => {
    const citados = [...new Set(filas.flatMap((f) => [f.chofer, f.portavalor, f.cu1, f.cu2]).filter(Boolean).map((id) => (porId[id] ? legajoDe(porId[id]) : "")).filter(Boolean))];
    const noSalen = anotados.filter((l) => !citados.includes(l));
    persist((prev) => {
      const s = prev.sabados || normSabados(null);
      return { ...prev, sabados: { ...s, hist: { ...s.hist, [fecha]: { t: citados, a: noSalen, na: citados.filter((l) => !anotados.includes(l)), ...(esFeriado ? { tipo: "feriado" } : {}) } }, cits: { ...s.cits, [fecha]: { filas } } } };
    });
    setConfirmada(true);
    setMsg(`Citación del ${dia} ${fmtFecha(fecha)} guardada. El historial quedó actualizado: ${citados.length} salen y ${noSalen.length} anotados no salen.`);
  };
  const exportar = (cual) => {
    const { weis, sige, wsp } = matricesExportacion(data, filas, [], fecha);
    const m = cual === "weis" ? weis : cual === "wsp" ? wsp : sige;
    const [aa, mm, dd] = fecha.split("-");
    const nombre = (cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion WhatsApp" : "citacion Sigestion") + ` ${dd}-${mm}-${aa}`;
    setMsgExport(`Preparando "${nombre}.xlsx"...`);
    Promise.resolve(descargarXlsx(nombre, cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion" : "Citacion Sigestion", m))
      .then((r) => setMsgExport(r === "declinado" ? `No se guardó "${nombre}.xlsx".` : r === "error" ? "No se pudo descargar: usá el texto de abajo para pegar en Excel." : `Se generó "${nombre}.xlsx".`))
      .catch(() => setMsgExport("No se pudo descargar: usá el texto de abajo para pegar en Excel."));
    setTextoExport(m.map((f) => f.join("\t")).join("\n"));
  };

  const opciones = (rol) => data.personal.filter((p) => p.rol === rol).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const celda = (i, campo, rol) => {
    const v = filas[i][campo];
    const p = porId[v];
    const malo = p && !presenteEn(p, fecha);
    const noAnot = p && !anotados.includes(legajoDe(p));
    return (
      <select value={v} onChange={(e) => cambiarFila(i, { [campo]: e.target.value })} title={p && p.prioridad ? "Team A" : undefined}
        className={`w-full min-w-[9.5rem] rounded border px-1 py-0.5 text-xs ${malo ? "border-red-400 bg-red-50 text-red-700" : noAnot ? "border-amber-500 bg-amber-50 text-amber-900" : p && p.prioridad ? "border-violet-400 bg-violet-100 font-semibold text-violet-900" : "border-slate-300 bg-white"}`}>
        <option value="">—</option>
        {opciones(rol).map((o) => <option key={o.id} value={o.id}>{o.nombre}{anotados.includes(legajoDe(o)) ? " ✓" : ""}{!presenteEn(o, fecha) ? ` (${o.estado})` : ""}</option>)}
      </select>
    );
  };
  const listaAnot = anotados.map((l) => ({ l, p: porLeg[l] })).sort((a, b) => (a.p ? ROLES.findIndex((r) => r.key === a.p.rol) : 9) - (b.p ? ROLES.findIndex((r) => r.key === b.p.rol) : 9) || (a.p ? a.p.nombre : a.l).localeCompare(b.p ? b.p.nombre : b.l));
  const cuentaRol = (rol) => listaAnot.filter((x) => x.p && x.p.rol === rol).length;
  const ultimos = Object.keys(sab.hist).sort().reverse().slice(0, 8);
  const fmtSem = (s) => (s === Infinity ? "nunca salió" : s === 1 ? "1 día" : `${s} días`);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[11px] font-semibold text-slate-700">Sábado o feriado
            <input id="sab-fecha" type="date" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} className={inputCls + " mt-0.5 block w-40"} />
          </label>
          {esSabado && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">Sábado</span>}
          {!esSabado && (
            <label className="flex items-center gap-1 text-xs font-semibold text-slate-700">
              <input id="sab-esferiado" type="checkbox" checked={esFeriado} onChange={(e) => setMarcaFeriado({ ...marcaFeriado, [fecha]: e.target.checked })} />
              Es feriado{FERIADOS[fecha] ? ` (${FERIADOS[fecha]})` : ""}
            </label>
          )}
          {!valido && <span className="text-xs font-semibold text-red-700">Esa fecha no es sábado: si es feriado, tildalo.</span>}
          {guardada && <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Ya tiene una citación guardada</span>}
        </div>
        <p className="mt-2 text-[11px] text-slate-600">Criterio (sábados y feriados cuentan juntos): sale primero el que hace más tiempo que no sale un sábado o feriado. Si empatan, el Team A. Si siguen empatados, el que se anotó más veces. No hay retenes ni reglas de la semana (franja, 2 hs, rotación).</p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700">1. Anotados para el {dia} {fmtFecha(fecha)} <span className="font-normal normal-case text-slate-500">({anotados.length}: {cuentaRol("chofer")} CH · {cuentaRol("portavalor")} PV · {cuentaRol("custodio")} CU)</span></p>
        <div className="flex flex-wrap items-start gap-3 text-xs">
          <label className="cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-semibold hover:bg-slate-100">
            Subir Excel de anotados
            <input type="file" accept=".xlsx" className="hidden" onChange={desdeArchivo} />
          </label>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <textarea id="sab-texto" value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} placeholder="O pegá legajos o nombres, uno por línea" className={inputCls + " w-full font-mono text-[11px]"} />
            <div className="flex flex-wrap gap-2">
              <button onClick={desdeTexto} disabled={!texto.trim()} className="rounded bg-slate-800 px-3 py-1 font-semibold text-white disabled:opacity-40">Cargar texto</button>
              <select id="sab-agregar" value={agregar} onChange={(e) => { const l = e.target.value; if (l && !anotados.includes(l)) setAnotados([...anotados, l]); setAgregar(""); }} className={inputCls + " w-60"}>
                <option value="">Agregar una persona…</option>
                {ROLES.map((r) => (
                  <optgroup key={r.key} label={r.label}>
                    {opciones(r.key).filter((p) => legajoDe(p) && !anotados.includes(legajoDe(p))).map((p) => <option key={p.id} value={legajoDe(p)}>{p.nombre}</option>)}
                  </optgroup>
                ))}
              </select>
              {anotados.length > 0 && <button onClick={() => setAnotados([])} className="rounded border border-red-300 bg-red-50 px-2 py-1 font-semibold text-red-700">Vaciar lista</button>}
            </div>
          </div>
        </div>
        {msgAnot && <p className="mt-1 text-xs text-slate-700">{msgAnot}</p>}
        {listaAnot.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {listaAnot.map(({ l, p }) => (
              <span key={l} className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${!p ? "border-red-300 bg-red-50 text-red-700" : p.prioridad ? "border-violet-400 bg-violet-100 text-violet-900" : "border-slate-300 bg-slate-50 text-slate-800"}`}>
                <b>{p ? (ROLES.find((r) => r.key === p.rol) || {}).corto : "?"}</b> {p ? p.nombre.trim() : `Legajo ${l}`}
                <button onClick={() => setAnotados(anotados.filter((x) => x !== l))} title="Sacar de la lista" className="text-slate-400 hover:text-red-600"><X size={11} /></button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700">2. ¿Cuántos recorridos y a qué hora?</p>
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="font-semibold text-slate-700">Recorridos
            <input id="sab-n" type="number" min={1} max={10} value={nRec} onChange={(e) => cambiarN(e.target.value)} className={inputCls + " mt-0.5 block w-20"} />
          </label>
          {horas.map((h, i) => (
            <label key={i} className="font-semibold text-slate-700">Recorrido {i + 1}
              <input id={"sab-hora-" + i} type="time" value={h} onChange={(e) => setHoras(horas.map((x, k) => (k === i ? e.target.value : x)))} className={inputCls + " mt-0.5 block w-28"} />
            </label>
          ))}
          <span className="text-slate-600">Necesito {nRec} chofer{nRec > 1 ? "es" : ""}, {nRec} portavalor{nRec > 1 ? "es" : ""} y {2 * nRec} custodios.</span>
        </div>
        <button onClick={armar} disabled={!anotados.length || !horasOk || !valido} className="mt-3 rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-40">
          {guardada ? `Volver a armar la citación del ${dia}` : `Armar citación del ${dia}`}
        </button>
        {!anotados.length && <span className="ml-2 text-xs text-slate-500">Primero cargá los anotados.</span>}
      </div>

      {res && res.avisos.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
          <p className="mb-0.5 flex items-center gap-1 font-bold"><AlertTriangle size={12} /> Avisos</p>
          {res.avisos.map((a, i) => <p key={i}>• {a}</p>)}
        </div>
      )}

      {filas.length > 0 && (
        <div>
          {probs.length > 0 && (
            <div className="mb-2 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-800">
              <p className="mb-0.5 flex items-center gap-1 font-bold"><AlertTriangle size={12} /> Revisar ({probs.length})</p>
              {probs.map((a, i) => <p key={i}>• {a}</p>)}
            </div>
          )}
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold">Citación del {dia} {fmtFecha(fecha)} — {filas.length} recorrido{filas.length > 1 ? "s" : ""}</p>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span className="rounded border border-violet-400 bg-violet-100 px-1.5 font-semibold text-violet-900">Team A</span>
              <span className="rounded border border-amber-500 bg-amber-50 px-1.5 text-amber-900">No se anotó</span>
              <span className="rounded border border-red-400 bg-red-50 px-1.5 text-red-700">No está presente</span>
            </div>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th className="px-2 py-1.5">Ord</th><th className="px-2 py-1.5">Móvil</th><th className="px-2 py-1.5">Horario</th><th className="px-2 py-1.5">Chofer</th><th className="px-2 py-1.5">Portavalor</th><th className="px-2 py-1.5">Custodio 1</th><th className="px-2 py-1.5">Custodio 2</th><th className="px-2 py-1.5">Detalle</th><th />
                </tr>
              </thead>
              <tbody>
                {filas.map((f, i) => (
                  <tr key={i} className="border-b border-slate-100 last:border-0">
                    <td className="whitespace-nowrap px-2 py-1 text-xs text-slate-500">{"Ruta " + numerosRuta(filas)[i]}</td>
                    <td className="px-2 py-1">
                      <select value={f.movil} onChange={(e) => cambiarFila(i, { movil: e.target.value })} className="w-20 rounded border border-slate-300 bg-white px-1 py-0.5 text-xs">
                        <option value="">—</option>
                        {[...data.flota].sort((a, b) => a.numero.localeCompare(b.numero, undefined, { numeric: true })).map((u) => <option key={u.id} value={u.numero}>{u.numero}{!operativaEn(u, fecha) ? ` (${u.estado})` : ""}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1"><input value={f.hora} onChange={(e) => cambiarFila(i, { hora: e.target.value })} className="w-16 rounded border border-slate-300 px-1 py-0.5 text-center text-xs" /></td>
                    <td className="px-2 py-1">{celda(i, "chofer", "chofer")}</td>
                    <td className="px-2 py-1">{celda(i, "portavalor", "portavalor")}</td>
                    <td className="px-2 py-1">{celda(i, "cu1", "custodio")}</td>
                    <td className="px-2 py-1">{celda(i, "cu2", "custodio")}</td>
                    <td className="px-2 py-1"><input value={f.detalle} onChange={(e) => cambiarFila(i, { detalle: e.target.value })} className="w-24 rounded border border-slate-200 px-1 py-0.5 text-xs" /></td>
                    <td className="px-2 py-1 text-right"><button onClick={() => { setFilas(filas.filter((_, k) => k !== i).map((x, k) => ({ ...x, rec: String(k + 1) }))); setConfirmada(false); }} className="rounded p-1 text-slate-400 hover:text-red-600" title="Quitar recorrido"><X size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button onClick={confirmar} className="flex items-center gap-1 rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"><Save size={14} /> Confirmar y guardar en el historial</button>
            {confirmada && (
              <>
                <button onClick={() => exportar("weis")} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-slate-50">Excel Citacion Weis</button>
                <button onClick={() => exportar("sige")} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-slate-50">Excel citacion Sigestion</button>
                <button onClick={() => exportar("wsp")} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-slate-50">Excel planilla WhatsApp</button>
              </>
            )}
          </div>
          {msg && <p className="mt-1 text-xs font-semibold text-emerald-700">{msg}</p>}
          {msgExport && <p className="mt-1 text-xs text-slate-700">{msgExport}</p>}
          {textoExport && <textarea readOnly value={textoExport} rows={5} onFocus={(e) => e.target.select()} className={inputCls + " mt-1 w-full font-mono text-[11px]"} />}
        </div>
      )}

      {res && res.ranking.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-bold text-slate-800">Orden de los anotados según el criterio</p>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600">
                <tr><th className="px-2 py-1.5">Rol</th><th className="px-2 py-1.5">#</th><th className="px-2 py-1.5">Persona</th><th className="px-2 py-1.5">Última vez</th><th className="px-2 py-1.5">Sáb./feriados sin salir</th><th className="px-2 py-1.5">Team A</th><th className="px-2 py-1.5">Veces anotado</th><th className="px-2 py-1.5">Resultado</th></tr>
              </thead>
              <tbody>
                {res.ranking.map((x) => (
                  <tr key={x.p.id} className={`border-t border-slate-100 ${x.sale ? "bg-emerald-50/60" : ""}`}>
                    <td className="px-2 py-1 font-semibold">{(ROLES.find((r) => r.key === x.rol) || {}).corto}</td>
                    <td className="px-2 py-1 tabular-nums">{x.orden}</td>
                    <td className="px-2 py-1">{x.p.nombre.trim()}</td>
                    <td className="px-2 py-1 tabular-nums">{x.ultimo ? fmtFecha(x.ultimo) : "—"}</td>
                    <td className="px-2 py-1 tabular-nums">{fmtSem(x.semanas)}</td>
                    <td className="px-2 py-1">{x.p.prioridad ? <span className="rounded bg-violet-100 px-1.5 font-semibold text-violet-900">Sí</span> : ""}</td>
                    <td className="px-2 py-1 tabular-nums">{x.anotado}</td>
                    <td className="px-2 py-1">{!x.presente ? <span className="font-semibold text-red-700">No está presente</span> : x.sale ? <span className="font-semibold text-emerald-700">Sale</span> : <span className="text-slate-500">No sale</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div>
        <p className="mb-1 text-sm font-bold text-slate-800">Últimos sábados y feriados del historial</p>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600"><tr><th className="px-2 py-1.5">Día</th><th className="px-2 py-1.5">Salieron</th><th className="px-2 py-1.5">Anotados que no salieron</th></tr></thead>
            <tbody>
              {ultimos.map((f) => (
                <tr key={f} className="border-t border-slate-100 align-top">
                  <td className="whitespace-nowrap px-2 py-1 font-semibold">{fmtFecha(f)}{sab.hist[f].tipo === "feriado" ? <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800">FERIADO</span> : ""}</td>
                  <td className="px-2 py-1">{sab.hist[f].t.map((l) => (porLeg[l] ? porLeg[l].nombre.trim() : l)).join(" · ") || "—"}</td>
                  <td className="px-2 py-1 text-slate-500">{sab.hist[f].a.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export { SabadosTab };
