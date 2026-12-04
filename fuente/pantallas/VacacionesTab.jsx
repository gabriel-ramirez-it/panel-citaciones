// VacacionesTab
import { ROLES, fmtFecha, normalizar, todayISO } from "../dominio/base.js";
import { aplicarVencimientos, esHabil, sumarDias } from "../dominio/calendario.js";
import { leerExcelVacaciones } from "../dominio/importar-habilitaciones.js";
import { inputCls } from "./comun.jsx";
const { useState } = React;

function VacacionesTab({ data, persist }) {
  const hoy = todayISO();
  const rolDe = (r) => (ROLES.find((x) => x.key === r) || { uno: r }).uno;
  const regresoDe = (hasta) => { let d = sumarDias(hasta, 1); while (!esHabil(d)) d = sumarDias(d, 1); return d; };
  const [textoVac, setTextoVac] = useState("");
  const [msgVac, setMsgVac] = useState("");
  const importarVacaciones = () => {
    const hoyISO = todayISO();
    const porLeg = {};
    data.personal.forEach((p) => { if (p.legajo) porLeg[String(p.legajo)] = p; });
    const lineas = textoVac.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const nuevos = {}; const ajustes = {}; let ok = 0, vencidas = 0, dup = 0, aj = 0; const noEnc = [], malas = [];
    lineas.forEach((l) => {
      const c = l.split(/[;\t,]/).map((x) => x.trim());
      const [leg, d, h, modo] = c;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d || "") || !/^\d{4}-\d{2}-\d{2}$/.test(h || "") || h < d) { malas.push(l); return; }
      const p = porLeg[String(leg)];
      if (!p) { noEnc.push(l); return; }
      if (/^ajust/i.test(modo || "")) { ajustes[p.id] = { desde: d, hasta: h }; aj++; return; } // corrige la ausencia actual
      if (h < hoyISO) { vencidas++; return; }
      const ya = [...(p.vacs || []), ...(nuevos[p.id] || [])].some((v) => v.desde === d && v.hasta === h) || (p.estado === "Vacaciones" && p.desde === d && p.hasta === h);
      if (ya) { dup++; return; }
      (nuevos[p.id] = nuevos[p.id] || []).push({ desde: d, hasta: h }); ok++;
    });
    if (ok || aj) persist((prev) => aplicarVencimientos({ ...prev, personal: prev.personal.map((p) => {
      let q = nuevos[p.id] ? { ...p, vacs: [...(p.vacs || []), ...nuevos[p.id]] } : p;
      if (ajustes[p.id]) q = { ...q, estado: "Vacaciones", desde: ajustes[p.id].desde, hasta: ajustes[p.id].hasta, nota: "Vacaciones programadas" };
      return q;
    }) }, hoyISO));
    setMsgVac(`Importadas ${ok} vacaciones.` + (aj ? ` Ajustadas ${aj} ausencias actuales.` : "") + (dup ? ` ${dup} ya estaban.` : "") + (vencidas ? ` ${vencidas} ya terminaron (no se cargan).` : "") + (noEnc.length ? ` No encontré el legajo en: ${noEnc.join(" | ")}.` : "") + (malas.length ? ` Líneas con formato incorrecto: ${malas.join(" | ")}.` : ""));
    if (ok || aj) setTextoVac("");
  };
  const conVacs = data.personal.filter((p) => (p.vacs || []).length);

  const [edit, setEdit] = useState(null);
  const [seguro, setSeguro] = useState(""); // confirmación de borrado sin ventanas emergentes
  const [alta, setAlta] = useState({ id: "", desde: "", hasta: "" });
  const [msgAlta, setMsgAlta] = useState("");
  const clave = (x) => x.p.id + "|" + (x.actual ? "A" : "Q") + "|" + (x.desde || "") + "|" + (x.hasta || "");
  const guardarEdicion = (x) => {
    if (!edit.desde || !edit.hasta) return setMsgAlta("Completá Desde y Hasta.");
    if (edit.hasta < edit.desde) return setMsgAlta("Hasta no puede ser anterior a Desde.");
    persist((prev) => aplicarVencimientos({ ...prev, personal: prev.personal.map((q) => {
      if (q.id !== x.p.id) return q;
      if (x.actual) return { ...q, desde: edit.desde, hasta: edit.hasta };
      return { ...q, vacs: (q.vacs || []).map((v) => (v.desde === x.desde && v.hasta === x.hasta ? { desde: edit.desde, hasta: edit.hasta } : v)) };
    }) }, hoy));
    setEdit(null); setMsgAlta("");
  };
  const eliminar = (x) => {
    persist((prev) => ({ ...prev, personal: prev.personal.map((q) => {
      if (q.id !== x.p.id) return q;
      if (x.actual) return { ...q, estado: "Presente", nota: "", desde: "", hasta: "" };
      return { ...q, vacs: (q.vacs || []).filter((v) => !(v.desde === x.desde && v.hasta === x.hasta)) };
    }) }));
  };
  const agregar = () => {
    if (!alta.id || !alta.desde || !alta.hasta) return setMsgAlta("Elegí la persona y completá Desde y Hasta.");
    if (alta.hasta < alta.desde) return setMsgAlta("Hasta no puede ser anterior a Desde.");
    persist((prev) => aplicarVencimientos({ ...prev, personal: prev.personal.map((q) => (q.id === alta.id ? { ...q, vacs: [...(q.vacs || []), { desde: alta.desde, hasta: alta.hasta }] } : q)) }, hoy));
    setMsgAlta("Vacaciones agregadas."); setAlta({ id: "", desde: "", hasta: "" });
  };
  const filas = [];
  data.personal.forEach((p) => {
    if (p.estado === "Vacaciones") filas.push({ p, desde: p.desde, hasta: p.hasta, actual: true });
    (p.vacs || []).forEach((v) => filas.push({ p, desde: v.desde, hasta: v.hasta, actual: false }));
  });
  const ord = (a, b) => (a.desde || "").localeCompare(b.desde || "") || a.p.nombre.localeCompare(b.p.nombre);
  const [busca, setBusca] = useState("");
  const coincide = (x) => {
    const q = normalizar(busca.trim());
    if (!q) return true;
    return q.split(/\s+/).every((t) => normalizar(x.p.nombre).includes(t) || String(x.p.legajo || "").includes(t) || normalizar(x.p.codigo || "").includes(t));
  };
  const ahoraTodos = filas.filter((x) => x.actual && (!x.desde || x.desde <= hoy)).sort(ord);
  const proximasTodos = filas.filter((x) => !(x.actual && (!x.desde || x.desde <= hoy))).sort(ord);
  const ahora = ahoraTodos.filter(coincide);
  const proximas = proximasTodos.filter(coincide);
  const cuentaTxt = (l, t) => (busca.trim() ? `${l.length} de ${t.length}` : `${t.length}`);
  const tabla = (lista, vacio) => lista.length === 0 ? (
    <p className="mb-5 rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600">{vacio}</p>
  ) : (
    <div className="mb-5 overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600">
          <tr><th className="px-2 py-1.5">Código</th><th className="px-2 py-1.5">Nombre</th><th className="px-2 py-1.5">Rol</th><th className="px-2 py-1.5">Desde</th><th className="px-2 py-1.5">Hasta (último día)</th><th className="px-2 py-1.5">Regresa</th><th className="px-2 py-1.5"></th></tr>
        </thead>
        <tbody>
          {lista.map((x, i) => (
            <tr key={x.p.id + (x.desde || "") + i} className="border-t border-slate-100">
              <td className="px-2 py-1 font-mono text-xs">{x.p.codigo}</td>
              <td className="px-2 py-1">{x.p.nombre}</td>
              <td className="px-2 py-1 text-xs">{rolDe(x.p.rol)}</td>
              {edit && edit.k === clave(x) ? (
                <>
                  <td className="px-2 py-1"><input type="date" value={edit.desde} onChange={(e) => setEdit({ ...edit, desde: e.target.value })} className={inputCls + " w-36"} /></td>
                  <td className="px-2 py-1"><input type="date" value={edit.hasta} min={edit.desde} onChange={(e) => setEdit({ ...edit, hasta: e.target.value })} className={inputCls + " w-36"} /></td>
                  <td className="px-2 py-1 text-xs font-semibold">{edit.hasta ? fmtFecha(regresoDe(edit.hasta)) : "—"}</td>
                </>
              ) : (
                <>
                  <td className="px-2 py-1 text-xs">{x.desde ? fmtFecha(x.desde) : "—"}</td>
                  <td className="px-2 py-1 text-xs">{x.hasta ? fmtFecha(x.hasta) : "sin fecha"}</td>
                  <td className="px-2 py-1 text-xs font-semibold">{x.hasta ? fmtFecha(regresoDe(x.hasta)) : "—"}</td>
                </>
              )}
              <td className="whitespace-nowrap px-2 py-1 text-right">
                {edit && edit.k === clave(x) ? (
                  <>
                    <button onClick={() => guardarEdicion(x)} className="mr-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">Guardar</button>
                    <button onClick={() => setEdit(null)} className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-50">Cancelar</button>
                  </>
                ) : (
                  seguro === clave(x) ? (
                    <>
                      <span className="mr-1 text-xs font-semibold text-red-700">¿Eliminar?</span>
                      <button onClick={() => { setSeguro(""); eliminar(x); }} className="mr-1 rounded border border-red-600 bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">Sí</button>
                      <button onClick={() => setSeguro("")} className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700">No</button>
                    </>
                  ) : (
                  <>
                    <button onClick={() => setEdit({ k: clave(x), desde: x.desde || "", hasta: x.hasta || "" })} className="mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-50">Editar</button>
                    <button onClick={() => setSeguro(clave(x))} className="rounded border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 hover:bg-red-100">Eliminar</button>
                  </>
                  )
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <div>
      <p className="mb-3 text-xs text-slate-600">Las vacaciones van por separado de las ausencias. Cada período se activa solo en su fecha Desde y la persona vuelve sola a presente al terminar.</p>
      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700">Importar vacaciones programadas</p>
        <p className="mb-2 text-[11px] text-slate-600">Pegá una línea por período: <b>legajo;desde;hasta</b> (fechas AAAA-MM-DD; "hasta" es el último día de vacaciones). Agregando <b>;ajustar</b> al final de la línea, corrige la vacación actual de esa persona. Se busca a la persona por legajo. Cada período se activa solo y, al terminar, la persona vuelve a presente. Si una persona tiene varios períodos, se van activando de a uno.</p>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <label className="cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-semibold hover:bg-slate-100">
            Subir Excel de vacaciones desde mi PC
            <input type="file" accept=".xlsx" className="hidden" onChange={async (e) => {
              const f = e.target.files && e.target.files[0]; e.target.value = "";
              if (!f) return;
              try {
                const filas = await leerExcelVacaciones(f);
                const buenas = filas.filter((x) => x.desde && x.hasta);
                const malas = filas.filter((x) => !x.desde || !x.hasta);
                setTextoVac(buenas.map((x) => `${x.legajo};${x.desde};${x.hasta}`).join("\n"));
                setMsgVac(`Leí ${filas.length} filas de "${f.name}". Revisá la lista de abajo y apretá "Importar vacaciones".` + (malas.length ? ` Sin fechas en fila(s): ${malas.map((x) => x.fila).join(", ")}.` : ""));
              } catch (err) { setMsgVac("No pude leer el Excel: " + (err && err.message ? err.message : "formato no reconocido") + ". Tiene que ser .xlsx."); }
            }} />
          </label>
          <span className="text-[11px] text-slate-600">Columnas: Legajo, Fecha Inicio, Fecha Fin. Las que ya terminaron no se cargan.</span>
        </div>
        <textarea value={textoVac} onChange={(e) => setTextoVac(e.target.value)} rows={4} placeholder="1234;2026-10-12;2026-11-01" className={inputCls + " w-full font-mono text-xs"} />
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <button onClick={importarVacaciones} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900">Importar vacaciones</button>
          <span className="text-[11px] text-slate-600">{conVacs.length ? `${conVacs.length} persona(s) con períodos de vacaciones futuros ya en cola.` : ""}</span>
        </div>
        {msgVac && <p className="mt-1 text-xs text-slate-700">{msgVac}</p>}
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="w-full text-[11px] font-bold uppercase tracking-wider text-slate-700">Agregar vacaciones a mano</div>
        <select value={alta.id} onChange={(e) => setAlta({ ...alta, id: e.target.value })} className={inputCls + " w-60"}>
          <option value="">Elegir persona…</option>
          {[...data.personal].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
        <label className="text-[11px] text-slate-600">Desde<input type="date" value={alta.desde} onChange={(e) => setAlta({ ...alta, desde: e.target.value, hasta: alta.hasta && alta.hasta < e.target.value ? e.target.value : alta.hasta })} className={inputCls + " mt-0.5 w-36"} /></label>
        <label className="text-[11px] text-slate-600">Hasta (último día)<input type="date" value={alta.hasta} min={alta.desde} onChange={(e) => setAlta({ ...alta, hasta: e.target.value })} className={inputCls + " mt-0.5 w-36"} /></label>
        <button onClick={agregar} className="rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900">Agregar</button>
        {msgAlta && <span className="text-xs text-slate-700">{msgAlta}</span>}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label htmlFor="vac-buscar" className="text-[11px] font-bold uppercase tracking-wider text-slate-700">Buscar empleado</label>
        <input id="vac-buscar" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Apellido, nombre, legajo o código" className={inputCls + " w-72"} />
        {busca && <button onClick={() => setBusca("")} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50">Limpiar</button>}
      </div>
      <h3 className="mb-1 text-sm font-bold text-slate-800">De vacaciones ahora <span className="font-normal text-slate-500">({cuentaTxt(ahora, ahoraTodos)})</span></h3>
      {tabla(ahora, busca.trim() ? "Nadie de vacaciones ahora con ese nombre o legajo." : "Hoy no hay nadie de vacaciones.")}
      <h3 className="mb-1 text-sm font-bold text-slate-800">Próximas vacaciones <span className="font-normal text-slate-500">({cuentaTxt(proximas, proximasTodos)})</span></h3>
      {tabla(proximas, busca.trim() ? "No hay vacaciones programadas para ese nombre o legajo." : "No hay vacaciones programadas.")}
    </div>
  );
}

export { VacacionesTab };
