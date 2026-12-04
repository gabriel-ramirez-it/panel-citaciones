// PersonalTab
import { ESTADOS_PERSONA, HORAS_OPCIONES, ROLES, fmtFecha, normalizar, todayISO, uid } from "../dominio/base.js";
import { franjaBaseDesdeEfectiva, franjaEfectiva, presenteEn, sumarDias } from "../dominio/calendario.js";
import { DESTINOS_ESP, rolDeCodigo } from "../dominio/datos.js";
import { especialDe } from "../dominio/habilitaciones.js";
import { AJUSTE_HABILITADOS, ESPECIAL_PERSONAL, LISTADO_NOMBRES, NOMBRES_EXACTOS } from "../dominio/semilla.js";
import { Plus, Trash2 } from "../marco/iconos.jsx";
import { EstiloTitileo, colorEstado, inputCls } from "./comun.jsx";
const { useState } = React; // datos de referencia: llegan del servidor (cargarSemilla)
const sinAcentos = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");

function PersonalTab({ data, persist, irAFuera }) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [rol, setRol] = useState("chofer");
  const [nombre, setNombre] = useState("");
  const [codigo, setCodigo] = useState("");
  const [bloque, setBloque] = useState("");
  const [bloqueAbierto, setBloqueAbierto] = useState(false);
  const [filtro, setFiltro] = useState("");
  const [msg, setMsg] = useState("");

  const cambiar = (id, campos) =>
    persist((prev) => ({ ...prev, personal: prev.personal.map((p) => (p.id === id ? { ...p, ...campos } : p)) }));

  const agregar = () => {
    if (!nombre.trim()) return;
    persist((prev) => ({
      ...prev,
      personal: [...prev.personal, { id: uid("per"), codigo: codigo.trim().toUpperCase(), nombre: nombre.trim(), rol, estado: "Presente", nota: "", prioridad: false, especial: "", franja: 0, legajo: "" }],
    }));
    setNombre("");
    setCodigo("");
  };

  const aplicarBloque = () => {
    const nuevos = [];
    bloque.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
      const m = l.match(/^((?:CH|PV|CU)\s*\d*)\s+(.+)$/i);
      if (m) {
        const cod = m[1].replace(/\s+/g, "").toUpperCase();
        nuevos.push({ id: uid("per"), codigo: cod, nombre: m[2].trim(), rol: rolDeCodigo(cod), estado: "Presente", nota: "", prioridad: false, especial: "", franja: 0, legajo: "" });
      } else if (l.includes(",")) {
        nuevos.push({ id: uid("per"), codigo: "", nombre: l, rol, estado: "Presente", nota: "", prioridad: false, especial: "", franja: 0, legajo: "" });
      }
    });
    if (!nuevos.length) return setMsg("No encontré líneas válidas. Formato: CH30 Apellido, Nombre");
    persist((prev) => ({ ...prev, personal: [...prev.personal, ...nuevos] }));
    setMsg(`${nuevos.length} persona(s) agregada(s).`);
    setBloque("");
  };

  const todosPresentes = () =>
    persist((prev) => ({ ...prev, personal: prev.personal.map((p) => ({ ...p, estado: "Presente", nota: p.estado === "Presente" ? p.nota : "" })) }));

  const [confirmarId, setConfirmarId] = useState(null);
  const quitar = (p) => {
    if (confirmarId !== p.id) return setConfirmarId(p.id);
    setConfirmarId(null);
    persist((prev) => ({ ...prev, personal: prev.personal.filter((x) => x.id !== p.id) }));
  };

  const f = normalizar(filtro);
  const lista = (r) =>
    data.personal
      .filter((p) => p.rol === r)
      .filter((p) => presenteEn(p, todayISO()))
      .filter((p) => !f || normalizar(p.nombre + " " + p.codigo).includes(f))
      .sort((a, b) => (a.codigo || "~").localeCompare(b.codigo || "~", undefined, { numeric: true }) || a.nombre.localeCompare(b.nombre));

  return (
    <div>
      <EstiloTitileo />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar persona o código..." className={inputCls + " max-w-xs"} />
        {data.personal.some((p) => !presenteEn(p, todayISO())) && (
          <button onClick={irAFuera} className="rounded-md border border-red-300 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100">
            {data.personal.filter((p) => !presenteEn(p, todayISO())).length} no disponibles: ver en "Fuera de servicio" y "Vacaciones"
          </button>
        )}
        <button onClick={todosPresentes} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold hover:bg-slate-50">
          Todos presentes
        </button>
      </div>

      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700">Agregar persona</p>
        <div className="flex flex-wrap gap-2">
          <select value={rol} onChange={(e) => setRol(e.target.value)} className={inputCls + " w-36"}>
            {ROLES.map((r) => <option key={r.key} value={r.key}>{r.uno}</option>)}
          </select>
          <input value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="Código (opc.)" className={inputCls + " w-28"} />
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} onKeyDown={(e) => e.key === "Enter" && agregar()} placeholder="Apellido, Nombre" className={inputCls + " flex-1"} />
          <button onClick={agregar} className="flex items-center gap-1 rounded-md bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"><Plus size={14} /> Agregar</button>
        </div>
        <button onClick={() => setBloqueAbierto(!bloqueAbierto)} className="mt-2 text-xs text-blue-600 underline">
          {bloqueAbierto ? "Cerrar carga en bloque" : "Cargar varias personas juntas"}
        </button>
        <div className="mt-2">
          <button
            onClick={() => {
              // ajustes puntuales que venían con la lista (semilla): alguien que pasa a chofer y alguien que se agrega
              const { aChofer, agregar: alta } = AJUSTE_HABILITADOS;
              const notas = [];
              persist((prev) => {
                let personal = prev.personal.map((p) => {
                  let q = { ...p, especial: p.especial || (ESPECIAL_PERSONAL.includes(p.codigo) ? "E+A" : "") };
                  if (aChofer && new RegExp(aChofer.nombre, "i").test(p.nombre.trim())) q = { ...q, rol: "chofer", codigo: p.codigo === aChofer.codigoViejo ? "" : p.codigo, especial: p.especial || "E+A" };
                  return q;
                });
                const claveAlta = alta ? normalizar(alta.nombre).replace(/,/g, "") : "";
                if (alta && !personal.some((p) => normalizar(p.nombre).replace(/,/g, "").startsWith(claveAlta))) {
                  personal = [...personal, { id: uid("per"), codigo: "", nombre: alta.nombre, rol: alta.rol || "custodio", estado: "Presente", nota: "", prioridad: false, especial: "E+A", franja: 0, legajo: "" }];
                }
                return { ...prev, personal };
              });
              if (aChofer) notas.push("el cambio a chofer de la lista");
              if (alta) notas.push(`${alta.nombre} como ${alta.rol || "custodio"} (sin código, se lo podés poner a mano si tiene)`);
              setMsg("Listo: habilitados marcados" + (notas.length ? ". También se aplicó " + notas.join(" y ") + "." : "."));
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
          >
            Cargar habilitados Ezeiza / Aeroparque (lista)
          </button>
          {msg && <span className="ml-2 text-xs text-slate-700">{msg}</span>}
        </div>
        {bloqueAbierto && (
          <div className="mt-2">
            <p className="text-[11px] text-slate-600">Una por línea, así: <b>CH30 Apellido, Nombre</b> (el prefijo CH, PV o CU define el rol).</p>
            <textarea value={bloque} onChange={(e) => setBloque(e.target.value)} rows={4} className="w-full rounded border border-slate-300 p-1 text-xs" />
            <button onClick={aplicarBloque} className="mt-1 rounded bg-slate-800 px-3 py-1 text-xs font-semibold text-white">Agregar</button>
          </div>
        )}
      </div>

      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setCorrigiendo(!corrigiendo)} className="rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-semibold hover:bg-slate-100">
            {corrigiendo ? "Cerrar corrección de nombres" : "Corregir nombres"}
          </button>
          <span className="text-[11px] text-slate-600">Editá el nombre de cualquier persona. Si el listado de personal del 23/10 lo escribe distinto, te lo muestra al lado para que lo uses o lo ignores.</span>
        </div>
        {corrigiendo && (
          <div className="mt-2 max-h-[28rem] overflow-auto rounded border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600">
                <tr><th className="px-2 py-1.5">Cód.</th><th className="px-2 py-1.5">Legajo</th><th className="px-2 py-1.5">Nombre (Apellido, Nombre)</th><th className="px-2 py-1.5">Según el listado</th></tr>
              </thead>
              <tbody>
                {[...data.personal].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((p) => {
                  const ref = LISTADO_NOMBRES[String(p.legajo)];
                  const exacto = NOMBRES_EXACTOS[String(p.legajo)] !== undefined;
                  const dif = ref && (exacto ? ref !== p.nombre : sinAcentos(ref) !== sinAcentos(p.nombre));
                  return (
                    <tr key={p.id} className={"border-t border-slate-100 " + (dif ? "bg-amber-50" : "")}>
                      <td className="px-2 py-1 font-mono text-xs text-slate-500">{p.codigo}</td>
                      <td className="px-2 py-1 font-mono text-xs text-slate-500">{p.legajo || "—"}</td>
                      <td className="px-2 py-1"><input value={p.nombre} onChange={(e) => cambiar(p.id, { nombre: e.target.value })} className="w-full min-w-[16rem] rounded border border-slate-300 bg-white px-1.5 py-0.5 text-sm" /></td>
                      <td className="px-2 py-1 text-xs">
                        {dif ? (
                          <span className="flex flex-wrap items-center gap-2"><span style={{ whiteSpace: "pre" }}>{exacto ? "“" + ref + "”" : ref.replace(/\s+,/, ",").replace(/\s+/g, " ")}</span><button onClick={() => cambiar(p.id, { nombre: exacto ? ref : ref.replace(/\s+,/, ",").replace(/\s+/g, " ").trim() })} className="rounded border border-amber-400 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100">Usar</button></span>
                        ) : <span className="text-slate-400">{ref ? "igual" : "—"}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {ROLES.map((r) => (
        <div key={r.key} className="mb-5">
          <h3 className="mb-1 text-sm font-bold text-slate-800">
            {r.label} <span className="font-normal text-slate-500">({data.personal.filter((p) => p.rol === r.key && p.estado === "Presente").length} disponibles de {data.personal.filter((p) => p.rol === r.key).length})</span>
          </h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  <th className="px-2 py-1.5">Cód.</th>
                  <th className="px-2 py-1.5">Legajo</th>
                  <th className="px-2 py-1.5">Nombre</th>
                  <th className="px-2 py-1.5">Estado de hoy</th>
                  <th className="px-2 py-1.5">Nota</th>
                  <th className="px-2 py-1.5" title="Los marcados Team A se intenta que salgan juntos; si no se puede cumplir la rotación, rotan como cualquiera">Team A</th>
                  <th className="px-2 py-1.5" title="Franja de esta semana; rota sola cada lunes (1 pasa a 2, 2 a 3, 3 a 1)">Franja</th>
                  <th className="px-2 py-1.5" title="Si lo tildás, esa persona queda siempre en la franja elegida (no rota cada lunes)">Fija</th>
                  <th className="px-2 py-1.5" title="Horario en el que tiene que estar citado siempre">Citar entre</th>
                  <th className="px-2 py-1.5" title="Si elegís un horario, esa persona queda siempre de retén a esa hora (hasta que lo saques)">Retén fijo</th>
                  <th className="px-2 py-1.5" title="Habilitado para Ezeiza / Aeroparque">Esp.</th>
                  <th className="px-2 py-1.5"></th>
                </tr>
              </thead>
              <tbody>
                {lista(r.key).map((p) => (
                  <tr key={p.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-2 py-1 font-mono text-xs text-slate-500">{p.codigo}</td>
                    <td className="px-2 py-1"><input value={p.legajo || ""} onChange={(e) => cambiar(p.id, { legajo: e.target.value })} className="w-16 rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-xs hover:border-slate-300" placeholder="—" /></td>
                    <td className="px-2 py-1">
                      <input value={p.nombre} onChange={(e) => cambiar(p.id, { nombre: e.target.value })} className="w-full min-w-[12rem] rounded border border-slate-200 bg-transparent px-1 py-0.5 text-sm hover:border-slate-400" />
                    </td>
                    <td className="px-2 py-1">
                      <select value={p.estado} onChange={(e) => cambiar(p.id, { estado: e.target.value })} className={`rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(p.estado)}`}>
                        {ESTADOS_PERSONA.map((e) => <option key={e} value={e}>{e}</option>)}
                      </select>
                      {p.estado !== "Presente" && <p className="text-[10px] font-semibold text-amber-700">Programada{p.desde ? " desde el " + fmtFecha(p.desde) : ""}{p.hasta ? " hasta el " + fmtFecha(p.hasta) : ""}</p>}
                    </td>
                    <td className="px-2 py-1">
                      <input value={p.nota} onChange={(e) => cambiar(p.id, { nota: e.target.value })} placeholder="Ej: hasta el 20/10" className="w-full min-w-[8rem] rounded border border-slate-200 px-1 py-0.5 text-xs" />
                    </td>
                    <td className="px-2 py-1 text-center"><input type="checkbox" checked={p.prioridad} onChange={(e) => cambiar(p.id, { prioridad: e.target.checked })} /></td>
                    <td className="px-2 py-1 text-center">
                      <select
                        value={franjaEfectiva(p, data, todayISO()) || ""}
                        onChange={(e) => cambiar(p.id, { franja: e.target.value ? (p.franjaFija ? Number(e.target.value) : franjaBaseDesdeEfectiva(Number(e.target.value), data, todayISO())) : 0 })}
                        className={`rounded border px-1 py-0.5 text-xs font-semibold ${p.franja ? "border-slate-300 bg-white" : "border-amber-400 bg-amber-50 text-amber-800"}`}
                      >
                        <option value="">—</option>
                        <option value="1">F1</option><option value="2">F2</option><option value="3">F3</option>
                      </select>
                    </td>
                    <td className="px-2 py-1 text-center">
                      <input type="checkbox" checked={!!p.franjaFija} disabled={!p.franja} onChange={(e) => {
                        const hoyF = franjaEfectiva(p, data, todayISO());
                        cambiar(p.id, e.target.checked ? { franjaFija: true, franja: hoyF } : { franjaFija: false, franja: hoyF ? franjaBaseDesdeEfectiva(hoyF, data, todayISO()) : 0 });
                      }} />
                    </td>
                    <td className="whitespace-nowrap px-2 py-1 text-center">
                      <select value={p.ventana ? p.ventana.desde : ""} onChange={(e) => cambiar(p.id, { ventana: e.target.value ? { desde: e.target.value, hasta: p.ventana && p.ventana.hasta >= e.target.value ? p.ventana.hasta : e.target.value } : null })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs">
                        <option value="">—</option>
                        {HORAS_OPCIONES.map((h) => <option key={h} value={h}>{h}</option>)}
                      </select>
                      {p.ventana && (
                        <>
                          <span className="px-0.5 text-xs text-slate-500">a</span>
                          <select value={p.ventana.hasta} onChange={(e) => cambiar(p.id, { ventana: { desde: p.ventana.desde, hasta: e.target.value } })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs">
                            {HORAS_OPCIONES.filter((h) => h >= p.ventana.desde).map((h) => <option key={h} value={h}>{h}</option>)}
                          </select>
                        </>
                      )}
                    </td>
                    <td className="px-2 py-1 text-center">
                      <select value={p.retenFijo || ""} onChange={(e) => cambiar(p.id, { retenFijo: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs">
                        <option value="">—</option>
                        {HORAS_OPCIONES.map((h) => <option key={h} value={h}>{h}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1 text-center">
                      {p.hab ? <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700" title="Se calcula con las fechas de la solapa Habilitaciones">{especialDe(p, sumarDias(todayISO(), 1)) || "—"}</span> : <select value={p.especial || ""} onChange={(e) => cambiar(p.id, { especial: e.target.value })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold">
                        <option value="">—</option>
                        {DESTINOS_ESP.map((x) => <option key={x} value={x}>{x}</option>)}
                      </select>}
                    </td>
                    <td className="px-2 py-1 text-right">
                      <button onClick={() => quitar(p)} className={confirmarId === p.id ? "rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white" : "rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600"} title="Eliminar">{confirmarId === p.id ? "¿Seguro?" : <Trash2 size={14} />}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

export { sinAcentos, PersonalTab };
