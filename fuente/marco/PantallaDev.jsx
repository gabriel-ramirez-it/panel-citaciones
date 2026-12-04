// PantallaDev
import { apiPanel, fmtFechaHora, hace } from "./api.js";
import { Mensaje, Rol } from "./sesion.jsx";
const { useState, useEffect, useRef, useCallback } = React;

// ---------- Apartado Dev ----------
function PantallaDev({ sesion }) {
  const [tab, setTab] = useState("usuarios");
  const t = (id, n) => <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{n}</button>;
  return (
    <div className="pc-pagina">
      <h2>Dev</h2>
      <div className="pc-tabs" role="tablist">
        {t("usuarios", "Usuarios y actividad")}{t("sesiones", "Sesiones abiertas")}{t("ips", "IPs")}{t("registro", "Registro")}{t("errores", "Errores")}{t("logs", "Log del servidor")}{t("actualizaciones", "Actualizaciones")}
      </div>
      {tab === "usuarios" && <DevUsuarios />}
      {tab === "sesiones" && <DevSesiones />}
      {tab === "ips" && <DevIps />}
      {tab === "registro" && <DevRegistro />}
      {tab === "errores" && <DevErrores />}
      {tab === "logs" && <DevLogs />}
      {tab === "actualizaciones" && <DevActualizaciones sesion={sesion} />}
    </div>
  );
}

function useCarga(ruta, cadaMs) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const cargar = useCallback(() => apiPanel(ruta).then((d) => { setDatos(d); setError(""); }).catch((e) => setError(e.message)), [ruta]);
  useEffect(() => {
    cargar();
    if (!cadaMs) return;
    const id = setInterval(() => { if (!document.hidden) cargar(); }, cadaMs);
    return () => clearInterval(id);
  }, [cargar, cadaMs]);
  return [datos, error, cargar];
}

function DevUsuarios() {
  const [d, error, cargar] = useCarga("api/dev/usuarios", 30000);
  return (
    <>
      {error && <Mensaje m={{ tipo: "mal", t: error }} />}
      <div className="pc-fila" style={{ marginBottom: 8 }}><button className="pc-btn pc-btn-chico" onClick={cargar}>Actualizar</button><span className="pc-tenue" style={{ fontSize: 12 }}>Se actualiza solo cada 30 s.</span></div>
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>Usuario</th><th>Rol</th><th>Ahora</th><th>Última actividad</th><th>Último ingreso</th><th>Última IP</th><th className="pc-num">IPs distintas</th><th className="pc-num">Fallidos 24 h</th><th className="pc-num">Guardados 7 d</th><th>Último guardado</th></tr></thead>
          <tbody>
            {(d ? d.usuarios : []).map((u) => (
              <tr key={u.id}>
                <td><span className="pc-mono">{u.usuario}</span><div className="pc-tenue">{u.nombre}</div></td>
                <td><Rol rol={u.rol} />{!u.activo && <> <span className="pc-chip pc-chip-mal">Desactivado</span></>}</td>
                <td>{u.sesionesAbiertas ? <span className="pc-chip pc-chip-ok">En línea{u.sesionesAbiertas > 1 ? ` (${u.sesionesAbiertas})` : ""}</span> : <span className="pc-tenue">—</span>}</td>
                <td className="pc-nowrap">{u.ultimaActividad ? hace(u.ultimaActividad) : "—"}</td>
                <td className="pc-nowrap">{fmtFechaHora(u.ultimoIngreso)}</td>
                <td className="pc-mono">{u.ultimaIp || "—"}</td>
                <td className="pc-num">{u.ipsDistintas}</td>
                <td className="pc-num">{u.fallidos24h ? <span className="pc-chip pc-chip-mal">{u.fallidos24h}</span> : 0}</td>
                <td className="pc-num">{u.guardados7d}</td>
                <td className="pc-nowrap">{fmtFechaHora(u.ultimoGuardado)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DevSesiones() {
  const [d, error, cargar] = useCarga("api/dev/sesiones", 30000);
  const [msg, setMsg] = useState(null);
  const cerrar = async (s) => {
    if (!confirm(`¿Cerrar la sesión de ${s.usuario} (${s.ip})? Va a tener que volver a ingresar.`)) return;
    try { await apiPanel(`api/dev/sesiones/${s.id}`, { method: "DELETE" }); setMsg({ tipo: "ok", t: `Se cerró la sesión de ${s.usuario}.` }); cargar(); } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
  };
  return (
    <>
      {error && <Mensaje m={{ tipo: "mal", t: error }} />}
      <Mensaje m={msg} />
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>Usuario</th><th>IP</th><th>Navegador</th><th>Ingresó</th><th>Última actividad</th><th>Vence</th><th></th></tr></thead>
          <tbody>
            {(d ? d.sesiones : []).map((s) => (
              <tr key={s.id}>
                <td><span className="pc-mono">{s.usuario}</span> <Rol rol={s.rol} />{s.propia && <span className="pc-tenue"> (esta)</span>}</td>
                <td className="pc-mono">{s.ip}</td>
                <td className="pc-tenue" style={{ maxWidth: 320, overflowWrap: "anywhere", fontSize: 11.5 }}>{s.agente}</td>
                <td className="pc-nowrap">{fmtFechaHora(s.creada)}</td>
                <td className="pc-nowrap">{hace(s.ultima)}</td>
                <td className="pc-nowrap">{fmtFechaHora(s.expira)}</td>
                <td>{!s.propia && <button className="pc-btn pc-btn-chico pc-btn-mal" onClick={() => cerrar(s)}>Cerrar</button>}</td>
              </tr>
            ))}
            {d && !d.sesiones.length && <tr><td colSpan={7} className="pc-tenue">No hay sesiones abiertas.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DevIps() {
  const [d, error] = useCarga("api/dev/ips", 0);
  const [desb, setDesb] = useState({ usuario: "", ip: "" });
  const [msg, setMsg] = useState(null);
  const desbloquear = async (ev) => {
    ev.preventDefault();
    try { await apiPanel("api/dev/desbloquear", { method: "POST", body: desb }); setMsg({ tipo: "ok", t: "Listo: puede volver a intentar." }); setDesb({ usuario: "", ip: "" }); } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
  };
  return (
    <>
      {error && <Mensaje m={{ tipo: "mal", t: error }} />}
      <form className="pc-tarjeta pc-fila" onSubmit={desbloquear}>
        <b style={{ fontSize: 13 }}>Desbloquear ingreso</b>
        <label className="pc-campo">Usuario<input className="pc-input" value={desb.usuario} onChange={(e) => setDesb({ ...desb, usuario: e.target.value })} /></label>
        <label className="pc-campo">o IP<input className="pc-input pc-mono" value={desb.ip} onChange={(e) => setDesb({ ...desb, ip: e.target.value })} /></label>
        <button className="pc-btn">Desbloquear</button>
        <span className="pc-tenue" style={{ fontSize: 12 }}>Se bloquea un usuario tras 5 contraseñas incorrectas (15 min) y una IP tras 20.</span>
      </form>
      <Mensaje m={msg} />
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>IP</th><th>Usuario</th><th className="pc-num">Ingresos</th><th className="pc-num">Fallidos</th><th>Último intento</th></tr></thead>
          <tbody>
            {(d ? d.ips : []).map((r, i) => (
              <tr key={i}>
                <td className="pc-mono">{r.ip}</td><td className="pc-mono">{r.usuario || <span className="pc-tenue">(vacío)</span>}</td>
                <td className="pc-num">{r.ingresos}</td><td className="pc-num">{r.fallidos ? <span className="pc-chip pc-chip-mal">{r.fallidos}</span> : 0}</td>
                <td className="pc-nowrap">{fmtFechaHora(r.ultimo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const NOMBRE_ACCION = {
  ingreso: "Ingreso", ingreso_fallido: "Ingreso fallido", ingreso_bloqueado: "Ingreso bloqueado", salida: "Salida", guardado: "Guardado",
  guardado_combinado: "Guardado combinado", conflicto: "Conflicto", clave_cambiada: "Cambió su contraseña", clave_blanqueada: "Contraseña blanqueada",
  usuario_creado: "Usuario creado", usuario_modificado: "Usuario modificado", usuario_eliminado: "Usuario eliminado", sesion_cerrada: "Sesión cerrada",
  ingreso_desbloqueado: "Desbloqueo", datos_importados: "Datos importados",
};

function DevRegistro() {
  const [f, setF] = useState({ usuario: "", accion: "", ip: "", buscar: "" });
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const consultar = useCallback(async (filtros, desde = 0) => {
    try {
      const r = await apiPanel("api/dev/actividad?" + new URLSearchParams({ ...filtros, limite: "150", desde: String(desde) }));
      setD((prev) => (desde && prev ? { ...r, registros: [...prev.registros, ...r.registros] } : r));
      setMsg(null);
    } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
  }, []);
  useEffect(() => { consultar(f); }, []);  
  const cambiar = (k, v) => { const n = { ...f, [k]: v }; setF(n); if (k !== "buscar") consultar(n); };
  return (
    <>
      <form className="pc-tarjeta pc-fila" onSubmit={(ev) => { ev.preventDefault(); consultar(f); }}>
        <label className="pc-campo">Usuario<select className="pc-select" value={f.usuario} onChange={(e) => cambiar("usuario", e.target.value)}><option value="">Todos</option>{(d ? d.usuarios : []).map((u) => <option key={u}>{u}</option>)}</select></label>
        <label className="pc-campo">Acción<select className="pc-select" value={f.accion} onChange={(e) => cambiar("accion", e.target.value)}><option value="">Todas</option>{(d ? d.acciones : []).map((a) => <option key={a} value={a}>{NOMBRE_ACCION[a] || a}</option>)}</select></label>
        <label className="pc-campo">IP<select className="pc-select" value={f.ip} onChange={(e) => cambiar("ip", e.target.value)}><option value="">Todas</option>{(d ? d.ips : []).map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="pc-campo">Buscar en el detalle<input className="pc-input" value={f.buscar} onChange={(e) => setF({ ...f, buscar: e.target.value })} /></label>
        <button className="pc-btn pc-btn-pri">Buscar</button>
        {d && <span className="pc-tenue" style={{ fontSize: 12 }}>{d.total} registros</span>}
      </form>
      <Mensaje m={msg} />
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>Cuándo</th><th>Usuario</th><th>Acción</th><th>Detalle</th><th>IP</th></tr></thead>
          <tbody>
            {(d ? d.registros : []).map((r) => (
              <tr key={r.id}>
                <td className="pc-nowrap">{fmtFechaHora(r.ts)}</td>
                <td className="pc-mono">{r.usuario}</td>
                <td className="pc-nowrap"><span className={`pc-chip ${/fallido|bloqueado|conflicto|eliminado/.test(r.accion) ? "pc-chip-mal" : r.accion.startsWith("actualizacion") ? "pc-chip-info" : ""}`}>{NOMBRE_ACCION[r.accion] || r.accion}</span></td>
                <td style={{ maxWidth: 560, overflowWrap: "anywhere" }}>{r.detalle}</td>
                <td className="pc-mono">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d && d.registros.length < d.total && <p><button className="pc-btn" onClick={() => consultar(f, d.registros.length)}>Ver más</button></p>}
    </>
  );
}

// --- Errores con código (tabla errores del servidor + los que manda el navegador) ---
function DevErrores() {
  const vacio = { codigo: "", nivel: "", origen: "", usuario: "", dias: "7", ref: "", buscar: "" };
  const [f, setF] = useState(vacio);
  const [d, setD] = useState(null);
  const [abierto, setAbierto] = useState(0);
  const [msg, setMsg] = useState(null);
  const consultar = useCallback(async (filtros, desde = 0) => {
    try {
      const limpios = Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== ""));
      const r = await apiPanel("api/dev/errores?" + new URLSearchParams({ ...limpios, limite: "150", desde: String(desde) }));
      setD((prev) => (desde && prev ? { ...r, registros: [...prev.registros, ...r.registros] } : r));
      setMsg(null);
    } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
  }, []);
  useEffect(() => { consultar(f); }, []);
  const cambiar = (k, v) => { const n = { ...f, [k]: v }; setF(n); if (k !== "buscar" && k !== "ref") consultar(n); };
  const desc = (c) => (d ? (d.catalogo.find((x) => x.codigo === c) || {}).descripcion || "" : "");
  const chip = (nivel) => (nivel === "error" ? "pc-chip-mal" : "pc-chip-ojo");
  const nivelDe = (c) => (d ? (d.catalogo.find((x) => x.codigo === c) || {}).nivel : "");
  return (
    <>
      <div className="pc-tarjeta">
        <div className="pc-fila" style={{ justifyContent: "space-between" }}>
          <b style={{ fontSize: 13 }}>Últimos 7 días por código</b>
          <button className="pc-btn pc-btn-chico" onClick={() => consultar(f)}>Actualizar</button>
        </div>
        <div className="pc-fila" style={{ marginTop: 8, flexWrap: "wrap" }}>
          {d && !d.resumen.length && <span className="pc-tenue" style={{ fontSize: 13 }}>Sin errores en los últimos 7 días.</span>}
          {(d ? d.resumen : []).map((r) => (
            <button key={r.codigo} type="button" className={`pc-chip ${chip(nivelDe(r.codigo))}`} style={{ cursor: "pointer", border: f.codigo === r.codigo ? "2px solid currentColor" : undefined }}
              title={`${desc(r.codigo)} · último: ${fmtFechaHora(r.ultimo)}`} onClick={() => cambiar("codigo", f.codigo === r.codigo ? "" : r.codigo)}>
              <span className="pc-mono">{r.codigo}</span> · {r.h24} hoy · {r.d7} en 7 d
            </button>
          ))}
        </div>
      </div>
      <form className="pc-tarjeta pc-fila" onSubmit={(ev) => { ev.preventDefault(); consultar(f); }}>
        <label className="pc-campo">Código<select className="pc-select" value={f.codigo} onChange={(e) => cambiar("codigo", e.target.value)}><option value="">Todos</option>{(d ? d.catalogo : []).map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.descripcion}</option>)}</select></label>
        <label className="pc-campo">Nivel<select className="pc-select" value={f.nivel} onChange={(e) => cambiar("nivel", e.target.value)}><option value="">Todos</option><option value="error">Error</option><option value="aviso">Aviso</option></select></label>
        <label className="pc-campo">Origen<select className="pc-select" value={f.origen} onChange={(e) => cambiar("origen", e.target.value)}><option value="">Todos</option><option value="servidor">Servidor</option><option value="navegador">Navegador</option></select></label>
        <label className="pc-campo">Usuario<select className="pc-select" value={f.usuario} onChange={(e) => cambiar("usuario", e.target.value)}><option value="">Todos</option>{(d ? d.usuarios : []).map((u) => <option key={u}>{u}</option>)}</select></label>
        <label className="pc-campo">Período<select className="pc-select" value={f.dias} onChange={(e) => cambiar("dias", e.target.value)}><option value="1">24 h</option><option value="7">7 días</option><option value="30">30 días</option><option value="">Todo</option></select></label>
        <label className="pc-campo">Ref. #<input className="pc-input pc-mono" style={{ width: 80 }} value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value.replace(/\D/g, "") })} /></label>
        <label className="pc-campo">Buscar<input className="pc-input" value={f.buscar} onChange={(e) => setF({ ...f, buscar: e.target.value })} /></label>
        <button className="pc-btn pc-btn-pri">Buscar</button>
        <button type="button" className="pc-btn" onClick={() => { setF(vacio); consultar(vacio); }}>Limpiar</button>
        {d && <span className="pc-tenue" style={{ fontSize: 12 }}>{d.total} registros</span>}
      </form>
      <Mensaje m={msg} />
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>Ref.</th><th>Cuándo</th><th>Código</th><th>Origen</th><th>Usuario</th><th>Mensaje</th><th>Ruta</th><th>IP</th></tr></thead>
          <tbody>
            {(d ? d.registros : []).map((r) => (
              <React.Fragment key={r.id}>
                <tr onClick={() => setAbierto(abierto === r.id ? 0 : r.id)} style={{ cursor: "pointer" }}>
                  <td className="pc-mono">#{r.id}</td>
                  <td className="pc-nowrap">{fmtFechaHora(r.ts)}</td>
                  <td className="pc-nowrap"><span className={`pc-chip ${chip(r.nivel)}`} title={desc(r.codigo)}><span className="pc-mono">{r.codigo}</span></span></td>
                  <td>{r.origen === "navegador" ? "Navegador" : "Servidor"}</td>
                  <td className="pc-mono">{r.usuario || <span className="pc-tenue">—</span>}</td>
                  <td style={{ maxWidth: 480, overflowWrap: "anywhere" }}>{r.mensaje}</td>
                  <td className="pc-mono pc-tenue" style={{ maxWidth: 220, overflowWrap: "anywhere", fontSize: 11.5 }}>{r.ruta}</td>
                  <td className="pc-mono">{r.ip}</td>
                </tr>
                {abierto === r.id && (
                  <tr><td colSpan={8}>
                    <div className="pc-tenue" style={{ fontSize: 12, marginBottom: 4 }}>{desc(r.codigo)}</div>
                    {r.detalle ? <pre className="pc-log">{r.detalle}</pre> : <span className="pc-tenue" style={{ fontSize: 12 }}>Sin detalle.</span>}
                  </td></tr>
                )}
              </React.Fragment>
            ))}
            {d && !d.registros.length && <tr><td colSpan={8} className="pc-tenue">No hay errores con esos filtros.</td></tr>}
          </tbody>
        </table>
      </div>
      {d && d.registros.length < d.total && <p><button className="pc-btn" onClick={() => consultar(f, d.registros.length)}>Ver más</button></p>}
      <details className="pc-tarjeta" style={{ marginTop: 14 }}>
        <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Catálogo de códigos</summary>
        <table className="pc-tabla" style={{ marginTop: 8 }}>
          <tbody>{(d ? d.catalogo : []).map((c) => <tr key={c.codigo}><td className="pc-mono pc-nowrap"><span className={`pc-chip ${chip(c.nivel)}`}>{c.codigo}</span></td><td>{c.descripcion}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}

// --- Log del servidor (logs/panel-AAAA-MM-DD.log) ---
function DevLogs() {
  const [f, setF] = useState({ archivo: "", lineas: "300", problemas: "", buscar: "" });
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const caja = useRef(null);
  const consultar = useCallback(async (filtros) => {
    try {
      const limpios = Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== ""));
      setD(await apiPanel("api/dev/logs?" + new URLSearchParams(limpios)));
      setMsg(null);
      setTimeout(() => { if (caja.current) caja.current.scrollTop = caja.current.scrollHeight; }, 0);
    } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
  }, []);
  useEffect(() => { consultar(f); }, []);
  const cambiar = (k, v) => { const n = { ...f, [k]: v }; setF(n); if (k !== "buscar") consultar(n); };
  const clase = (l) => (/ERROR|FATAL|terminó con código [^0]/.test(l) ? "pc-d-menos" : /AVISO|RECHAZAD/.test(l) ? "pc-d-conf" : /\[lanzador\]/.test(l) ? "pc-d-hunk" : "");
  return (
    <>
      <form className="pc-tarjeta pc-fila" onSubmit={(ev) => { ev.preventDefault(); consultar(f); }}>
        <label className="pc-campo">Archivo<select className="pc-select" value={f.archivo || (d ? d.archivo : "")} onChange={(e) => cambiar("archivo", e.target.value)}>
          {(d ? d.logs : []).map((l) => <option key={l.archivo} value={l.archivo}>{l.archivo} ({Math.max(1, Math.round(l.bytes / 1024))} KB)</option>)}
        </select></label>
        <label className="pc-campo">Últimas<select className="pc-select" value={f.lineas} onChange={(e) => cambiar("lineas", e.target.value)}><option value="100">100 líneas</option><option value="300">300 líneas</option><option value="1000">1000 líneas</option><option value="5000">5000 líneas</option></select></label>
        <label className="pc-campo" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" checked={f.problemas === "1"} onChange={(e) => cambiar("problemas", e.target.checked ? "1" : "")} /> Solo errores y avisos</label>
        <label className="pc-campo">Buscar<input className="pc-input" value={f.buscar} onChange={(e) => setF({ ...f, buscar: e.target.value })} /></label>
        <button className="pc-btn pc-btn-pri">Buscar</button>
        <button type="button" className="pc-btn" onClick={() => consultar(f)}>Actualizar</button>
        {d && <span className="pc-tenue" style={{ fontSize: 12 }}>{d.lineas.length} de {d.total} líneas</span>}
      </form>
      <Mensaje m={msg} />
      {d && !d.logs.length && <Mensaje m={{ t: "No hay archivos de log en esta instalación (los escribe servicio\\iniciar-panel.ps1)." }} />}
      {d && d.lineas.length > 0 && (
        <pre className="pc-diff" ref={caja} style={{ maxHeight: "65vh", overflow: "auto" }}>
          {d.lineas.map((l, i) => <span key={i} className={clase(l)}>{l}</span>)}
        </pre>
      )}
    </>
  );
}

// --- Actualizaciones (hotfixes), como en TallerPro ---
const ESTADO_PAQ = {
  recibido: ["Recibido", ""], fusionado: ["Listo para verificar", "pc-chip-info"], requiere_revision: ["Requiere revisión", "pc-chip-ojo"],
  ya_integrado: ["Ya integrado", ""], verificando: ["Verificando…", "pc-chip-info"], verificado: ["Verificado", "pc-chip-ok"],
  fallo_verificacion: ["Falló la verificación", "pc-chip-mal"], aplicando: ["Aplicando…", "pc-chip-info"], aplicado: ["Aplicado aquí", "pc-chip-ok"],
  deshaciendo: ["Deshaciendo…", "pc-chip-info"], deshecho: ["Deshecho", ""], publicando: ["Publicando…", "pc-chip-info"],
  publicado: ["Publicado en producción", "pc-chip-ok"], fallo_publicacion: ["Falló la publicación", "pc-chip-mal"],
};

const EstadoPaq = ({ e }) => { const [n, c] = ESTADO_PAQ[e] || [e, ""]; return <span className={`pc-chip ${c}`}>{n}</span>; };

function Diff({ texto }) {
  if (!texto) return <p className="pc-tenue" style={{ fontSize: 12 }}>Sin diferencias.</p>;
  return (
    <pre className="pc-diff">
      {texto.split("\n").map((l, i) => (
        <span key={i} className={l.startsWith("@@") ? "pc-d-hunk" : /^[+-]?(<<<<<<<|=======|>>>>>>>)/.test(l) ? "pc-d-conf" : l.startsWith("+") ? "pc-d-mas" : l.startsWith("-") ? "pc-d-menos" : ""}>{l || " "}</span>
      ))}
    </pre>
  );
}

function DevActualizaciones() {
  const [d, error, cargar] = useCarga("api/dev/actualizaciones", 0);
  const [sel, setSel] = useState("");
  const [lote, setLote] = useState("");
  // si hay un lote instalándose (por ejemplo, se recargó la página en el medio), se muestra solo
  useEffect(() => { if (!lote && d && d.lotes && d.lotes[0] && d.lotes[0].enCurso) setLote(d.lotes[0].id); }, [d, lote]);
  const [msg, setMsg] = useState(null);
  const [subiendo, setSubiendo] = useState(false);
  const archivo = useRef(null);
  const subir = async (ev) => {
    ev.preventDefault();
    const f = archivo.current && archivo.current.files[0];
    if (!f) return setMsg({ tipo: "mal", t: "Elegí el .zip del paquete." });
    setSubiendo(true);
    try {
      const r = await apiPanel("api/dev/actualizaciones", { method: "POST", body: f, tipo: "application/zip", encabezados: { "X-Nombre-Archivo": encodeURIComponent(f.name) } });
      archivo.current.value = "";
      if (r.lote) {
        setMsg({ tipo: "ok", t: `Lote recibido: ${r.lote.pasos.length} paquetes. Se instalan solos, en orden; seguí el avance abajo.` });
        setLote(r.lote.id);
        setSel("");
      } else {
        setMsg({ tipo: "ok", t: `Paquete recibido: ${r.manifest.titulo}.` });
        setSel(r.id);
      }
      await cargar();
    } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
    setSubiendo(false);
  };
  if (error) return <Mensaje m={{ tipo: "mal", t: error }} />;
  if (!d) return <Mensaje m={{ t: "Cargando…" }} />;
  const disp = d.disponibilidad;
  const canal = d.canal || {};
  return (
    <>
      <div className="pc-grid2">
        <div className="pc-tarjeta">
          <h3 style={{ marginTop: 0 }}>Recibir un fix</h3>
          {disp.habilitado ? (
            <form className="pc-fila" onSubmit={subir}>
              <input ref={archivo} type="file" accept=".zip,application/zip" className="pc-input" />
              <button className="pc-btn pc-btn-pri" disabled={subiendo}>{subiendo ? "Subiendo…" : "Subir"}</button>
            </form>
          ) : <div className="pc-msg pc-msg-ojo">No disponible en esta instalación: {disp.motivo}.</div>}
          <p className="pc-tenue" style={{ fontSize: 12, marginBottom: 4 }}>
            <b>Varios paquetes juntos:</b> subí el zip que los agrupa (por ejemplo <span className="pc-mono">actualizacion-…zip</span> con <span className="pc-mono">1-….zip</span>, <span className="pc-mono">2-….zip</span>…). Se instalan solos en orden: cada uno se fusiona, se verifica y se aplica antes de pasar al siguiente.
          </p>
          <p className="pc-tenue" style={{ fontSize: 12, marginBottom: 0 }}>
            Zip con <span className="pc-mono">manifest.json</span> (formato <span className="pc-mono">citacion-fix/1</span>) y los archivos de <span className="pc-mono">fuente/</span> antes y después del cambio (ver <span className="pc-mono">docs/FORMATO-PAQUETE-FIX.md</span>). Se fusiona sobre el código de acá, se compila y se prueban en una copia aparte; nada del zip se ejecuta.
          </p>
        </div>
        <div className="pc-tarjeta">
          <h3 style={{ marginTop: 0 }}>Producción</h3>
          {!disp.canal && <div className="pc-msg pc-msg-ojo">El canal firmado no está configurado (falta <span className="pc-mono">canal/</span> o su clave). Ver <span className="pc-mono">canal/LEEME.md</span>.</div>}
          {canal.configurado ? (
            <div style={{ fontSize: 13 }}>
              <div>Destino: <span className="pc-mono">{canal.destino}</span></div>
              {canal.error ? <div className="pc-msg pc-msg-ojo">{canal.error}</div> : canal.estado && (
                <div style={{ marginTop: 6 }}>
                  Último estado del actualizador: <b>{canal.estado.estado}</b>{canal.estado.id ? <> · versión <span className="pc-mono">{canal.estado.id}</span></> : null}
                  {canal.estado.mensaje && <div className="pc-tenue">{canal.estado.mensaje}</div>}
                  {canal.estado.error && <div className="pc-msg pc-msg-mal">{canal.estado.error}</div>}
                  <div className="pc-tenue" style={{ fontSize: 12 }}>{canal.estado.fecha ? new Date(canal.estado.fecha).toLocaleString("es-AR") : ""}</div>
                </div>
              )}
            </div>
          ) : <p className="pc-tenue" style={{ fontSize: 13 }}>Sin canal configurado.</p>}
          <p style={{ marginBottom: 0 }}><button className="pc-btn pc-btn-chico" onClick={cargar}>Actualizar estado</button></p>
        </div>
      </div>
      <Mensaje m={msg} />
      {lote && <DetalleLote key={lote} id={lote} canalListo={disp.canal} onCambio={cargar} onVerPaquete={setSel} onCerrar={() => setLote("")} />}
      {d.lotes && d.lotes.length > 0 && (
        <details className="pc-tarjeta" style={{ marginTop: 10 }} open={!lote}>
          <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Lotes recibidos ({d.lotes.length})</summary>
          <table className="pc-tabla" style={{ marginTop: 8 }}>
            <thead><tr><th>Recibido</th><th>Archivo</th><th className="pc-num">Paquetes</th><th>Estado</th><th></th></tr></thead>
            <tbody>
              {d.lotes.map((l) => (
                <tr key={l.id} style={lote === l.id ? { background: "#f1f5f9" } : undefined}>
                  <td className="pc-nowrap">{fmtFechaHora(l.recibido)}</td>
                  <td className="pc-mono" style={{ fontSize: 12 }}>{l.nombreZip || l.id}</td>
                  <td className="pc-num">{l.pasos.length}</td>
                  <td><EstadoLote e={l.estado} /></td>
                  <td><button className="pc-btn pc-btn-chico" onClick={() => setLote(lote === l.id ? "" : l.id)}>{lote === l.id ? "Cerrar" : "Ver"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>Recibido</th><th>Título</th><th>Tipo</th><th>Estado</th><th className="pc-num">Conflictos</th><th className="pc-num">Avisos</th><th></th></tr></thead>
          <tbody>
            {d.paquetes.map((p) => (
              <tr key={p.id} style={sel === p.id ? { background: "#f1f5f9" } : undefined}>
                <td className="pc-nowrap">{fmtFechaHora(p.recibido)}</td>
                <td>{p.titulo}<div className="pc-tenue pc-mono" style={{ fontSize: 11 }}>{p.id}</div></td>
                <td>{p.tipo === "fix" ? "Fix" : "Mejora"}</td>
                <td><EstadoPaq e={p.estado} /></td>
                <td className="pc-num">{p.conflictos ? <span className="pc-chip pc-chip-mal">{p.conflictos}</span> : 0}</td>
                <td className="pc-num">{p.advertencias ? <span className="pc-chip pc-chip-ojo">{p.advertencias}</span> : 0}</td>
                <td><button className="pc-btn pc-btn-chico" onClick={() => setSel(sel === p.id ? "" : p.id)}>{sel === p.id ? "Cerrar" : "Ver"}</button></td>
              </tr>
            ))}
            {!d.paquetes.length && <tr><td colSpan={7} className="pc-tenue">Todavía no se recibió ningún paquete.</td></tr>}
          </tbody>
        </table>
      </div>
      {sel && <DetallePaquete key={sel} id={sel} canalListo={disp.canal} onCambio={cargar} onCerrar={() => { setSel(""); cargar(); }} />}
    </>
  );
}

// --- Lote: varios paquetes que se instalan solos, en orden ---
const ESTADO_LOTE = {
  instalando: ["Instalando…", "pc-chip-info"], instalado: ["Instalado aquí", "pc-chip-ok"], fallo: ["Se frenó", "pc-chip-mal"],
  publicando: ["Publicando…", "pc-chip-info"], publicado: ["Publicado en producción", "pc-chip-ok"], fallo_publicacion: ["Falló la publicación", "pc-chip-mal"],
  deshaciendo: ["Deshaciendo…", "pc-chip-info"], deshecho: ["Deshecho", ""],
};
const EstadoLote = ({ e }) => { const [n, c] = ESTADO_LOTE[e] || [e, ""]; return <span className={`pc-chip ${c}`}>{n}</span>; };
const PASO = {
  pendiente: ["En espera", "", "○"], recibiendo: ["Fusionando…", "pc-chip-info", "◔"], verificando: ["Verificando…", "pc-chip-info", "◑"],
  aplicando: ["Aplicando…", "pc-chip-info", "◕"], aplicado: ["Aplicado", "pc-chip-ok", "✓"], ya_integrado: ["Ya estaba", "", "✓"],
  fallo: ["Falló", "pc-chip-mal", "✗"], deshecho: ["Deshecho", "", "↺"],
};
const EN_CURSO_LOTE = ["instalando", "publicando", "deshaciendo"];

function DetalleLote({ id, canalListo, onCambio, onVerPaquete, onCerrar }) {
  const [l, setL] = useState(null);
  const [msg, setMsg] = useState(null);
  const [desde] = useState(Date.now());
  const [, setTic] = useState(0);
  const anterior = useRef("");
  const cargar = useCallback(() => apiPanel(`api/dev/lotes/${id}`).then((r) => {
    setL(r);
    const firma = r.estado + r.pasos.map((p) => p.estado).join();
    if (firma !== anterior.current) { anterior.current = firma; onCambio(); }
  }).catch((e) => setMsg({ tipo: "mal", t: e.message })), [id, onCambio]);
  useEffect(() => { cargar(); }, [cargar]);
  const enCurso = !!l && (l.enCurso || EN_CURSO_LOTE.includes(l.estado));
  // mientras se instala se consulta cada 2 s (y el reloj avanza cada segundo)
  useEffect(() => {
    if (!enCurso) return;
    const t = setInterval(() => { cargar(); }, 2000);
    const r = setInterval(() => setTic((x) => x + 1), 1000);
    return () => { clearInterval(t); clearInterval(r); };
  }, [enCurso, cargar]);
  const accion = async (a, confirmar) => {
    if (confirmar && !confirm(confirmar)) return;
    setMsg(null);
    try { setL(await apiPanel(`api/dev/lotes/${id}/${a}`, { method: "POST" })); onCambio(); } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
  };
  if (!l) return <div className="pc-tarjeta" style={{ marginTop: 14 }}><Mensaje m={msg || { t: "Cargando…" }} /></div>;
  const hechos = l.pasos.filter((p) => ["aplicado", "ya_integrado", "deshecho"].includes(p.estado)).length;
  const actual = l.pasos.find((p) => ["recibiendo", "verificando", "aplicando"].includes(p.estado));
  const pct = Math.round((hechos / l.pasos.length) * 100);
  const seg = Math.max(0, Math.round(((l.fin || Date.now()) - (l.recibido || desde)) / 1000));
  const tiempo = `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")}`;
  return (
    <div className="pc-tarjeta" style={{ marginTop: 14 }}>
      <div className="pc-fila" style={{ justifyContent: "space-between" }}>
        <div>
          <h3 style={{ margin: 0 }}>Lote de {l.pasos.length} paquetes <EstadoLote e={l.estado} /></h3>
          <div className="pc-tenue" style={{ fontSize: 12 }}>{l.nombreZip} · recibido {fmtFechaHora(l.recibido)} por {l.usuario} · {tiempo} min</div>
        </div>
        <button className="pc-btn pc-btn-chico" onClick={onCerrar}>Cerrar</button>
      </div>
      <div style={{ margin: "10px 0 6px", height: 10, background: "#e2e8f0", borderRadius: 6, overflow: "hidden" }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${pct}%`, height: "100%", background: l.estado === "fallo" ? "#dc2626" : "#16a34a", transition: "width .4s" }} />
      </div>
      <div className="pc-tenue" style={{ fontSize: 12, marginBottom: 8 }}>
        {hechos} de {l.pasos.length} listos{actual ? ` · ahora: paquete ${actual.orden}, ${PASO[actual.estado][0].toLowerCase()}` : ""}{actual && actual.estado === "verificando" ? " (compila, eslint y pruebas: tarda 1 o 2 minutos)" : ""}
      </div>
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>#</th><th>Paquete</th><th>Estado</th><th>Detalle</th><th></th></tr></thead>
          <tbody>
            {l.pasos.map((p) => {
              const [n, c, icono] = PASO[p.estado] || [p.estado, "", "·"];
              return (
                <tr key={p.orden}>
                  <td className="pc-num">{p.orden}</td>
                  <td>{p.titulo}<div className="pc-tenue pc-mono" style={{ fontSize: 11 }}>{p.archivo}</div></td>
                  <td className="pc-nowrap"><span className={`pc-chip ${c}`}>{icono} {n}</span></td>
                  <td style={{ fontSize: 12.5, maxWidth: 420, overflowWrap: "anywhere" }}>{p.detalle}</td>
                  <td>{p.paquete && <button className="pc-btn pc-btn-chico" onClick={() => onVerPaquete(p.paquete)}>Ver</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Mensaje m={msg} />
      {l.detalle && <div className={`pc-msg ${l.estado === "fallo" || l.estado === "fallo_publicacion" ? "pc-msg-mal" : l.estado === "instalado" || l.estado === "publicado" ? "pc-msg-ok" : "pc-msg-info"}`}>{l.detalle}</div>}
      <div className="pc-fila" style={{ margin: "12px 0 0" }}>
        {["instalado", "deshecho"].includes(l.estado) && <button className="pc-btn pc-btn-pri" onClick={() => location.reload()}>Recargar la página para ver los cambios</button>}
        {["instalado", "fallo_publicacion"].includes(l.estado) && <button className="pc-btn pc-btn-pri" disabled={!canalListo} title={canalListo ? "" : "El canal firmado no está configurado"} onClick={() => accion("publicar", `¿Publicar en PRODUCCIÓN los ${l.pasos.length} paquetes juntos? Probalos acá antes. Se firma y se envía al servidor, que lo aplica en unos segundos y vuelve atrás solo si el panel no responde.`)}>Publicar todo en producción</button>}
        {l.estado === "fallo" && <button className="pc-btn pc-btn-pri" onClick={() => accion("reintentar")}>Reintentar desde el que falló</button>}
        {["instalado", "fallo", "fallo_publicacion", "publicado"].includes(l.estado) && hechos > 0 && <button className="pc-btn" onClick={() => accion("deshacer", "¿Deshacer en esta copia todo lo que aplicó el lote (del último al primero)?")}>Deshacer todo</button>}
      </div>
      {l.leeme && <details style={{ fontSize: 13, marginTop: 10 }}><summary style={{ cursor: "pointer" }}>LEEME del lote</summary><pre className="pc-log">{l.leeme}</pre></details>}
      {l.log && <details style={{ fontSize: 13, marginTop: 6 }}><summary style={{ cursor: "pointer" }}>Registro</summary><pre className="pc-log">{l.log}</pre></details>}
    </div>
  );
}

function DetallePaquete({ id, canalListo, onCambio, onCerrar }) {
  const [p, setP] = useState(null);
  const [msg, setMsg] = useState(null);
  const [verDiff, setVerDiff] = useState("resultado");
  const cargar = useCallback(() => apiPanel(`api/dev/actualizaciones/${id}`).then(setP).catch((e) => setMsg({ tipo: "mal", t: e.message })), [id]);
  useEffect(() => { cargar(); }, [cargar]);
  // mientras corre una operación (verificar, aplicar, publicar) se consulta cada 2 s
  useEffect(() => {
    if (!p || !p.enCurso) return;
    const t = setTimeout(() => { cargar(); onCambio(); }, 2000);
    return () => clearTimeout(t);
  }, [p, cargar, onCambio]);
  const accion = async (a, confirmar) => {
    if (confirmar && !confirm(confirmar)) return;
    setMsg(null);
    try {
      if (a === "descartar") { await apiPanel(`api/dev/actualizaciones/${id}`, { method: "DELETE" }); onCerrar(); return; }
      setP(await apiPanel(`api/dev/actualizaciones/${id}/${a}`, { method: "POST" }));
      setTimeout(cargar, 500);
      onCambio();
    } catch (e) { setMsg({ tipo: "mal", t: e.message }); }
  };
  if (!p) return <div className="pc-tarjeta" style={{ marginTop: 14 }}><Mensaje m={msg || { t: "Cargando…" }} /></div>;
  const e = p.estado;
  const m = p.manifest;
  return (
    <div className="pc-tarjeta" style={{ marginTop: 14 }}>
      <div className="pc-fila" style={{ justifyContent: "space-between" }}>
        <div><h3 style={{ margin: 0 }}>{m.titulo}</h3><div className="pc-tenue" style={{ fontSize: 12 }}>{m.tipo === "fix" ? "Fix" : "Mejora"} del {m.fecha} · {p.nombreZip} · <EstadoPaq e={e} /></div></div>
        <button className="pc-btn pc-btn-chico" onClick={onCerrar}>Cerrar</button>
      </div>
      {m.descripcion && <p style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{m.descripcion}</p>}
      {m.comoProbar.length > 0 && <div style={{ fontSize: 13 }}><b>Cómo probarlo:</b><ol style={{ margin: "4px 0 0", paddingLeft: 20 }}>{m.comoProbar.map((x, i) => <li key={i}>{x}</li>)}</ol></div>}
      {p.alertas.map((a, i) => <div key={i} className="pc-msg pc-msg-ojo">{a}</div>)}
      {(p.avisos || []).map((a, i) => <div key={"av" + i} className="pc-msg pc-msg-info">{a}</div>)}
      {p.cambiosTxt && <details style={{ fontSize: 13, margin: "6px 0" }}><summary style={{ cursor: "pointer" }}>CAMBIOS.txt</summary><pre className="pc-log">{p.cambiosTxt}</pre></details>}
      <Mensaje m={msg} />
      {p.enCurso && <div className="pc-msg pc-msg-info">En curso: {p.enCurso.accion}… (se actualiza solo)</div>}
      <div className="pc-fila" style={{ margin: "12px 0" }}>
        {["fusionado", "fallo_verificacion", "verificado"].includes(e) && <button className="pc-btn pc-btn-pri" disabled={!!p.enCurso} onClick={() => accion("verificar")}>1 · Verificar (compilar y probar)</button>}
        {e === "verificado" && <button className="pc-btn pc-btn-pri" disabled={!!p.enCurso} onClick={() => accion("aplicar", "¿Aplicar este paquete en esta copia? Se recompila el panel; después probalo antes de publicar.")}>2 · Aplicar aquí</button>}
        {["aplicado", "fallo_publicacion"].includes(e) && <button className="pc-btn pc-btn-pri" disabled={!!p.enCurso || !canalListo} title={canalListo ? "" : "El canal firmado no está configurado"} onClick={() => accion("publicar", "¿Publicar en PRODUCCIÓN? Se firma y se envía al servidor, que lo aplica en unos segundos y vuelve atrás solo si el panel no responde.")}>3 · Publicar en producción</button>}
        {["aplicado", "publicado", "fallo_publicacion"].includes(e) && <button className="pc-btn" disabled={!!p.enCurso} onClick={() => accion("deshacer", "¿Deshacer este paquete en esta copia?")}>Deshacer</button>}
        {!["aplicado", "aplicando", "publicando", "deshaciendo", "verificando", "publicado"].includes(e) && <button className="pc-btn pc-btn-mal" disabled={!!p.enCurso} onClick={() => accion("descartar", "¿Descartar este paquete?")}>Descartar</button>}
      </div>
      {p.archivos.map((a) => (
        <div key={a.ruta} style={{ marginTop: 10 }}>
          <div className="pc-fila" style={{ justifyContent: "space-between" }}>
            <div style={{ fontSize: 13 }}>
              <span className="pc-mono"><b>{a.ruta}</b></span>{a.nuevo && <> <span className="pc-chip pc-chip-info">Nuevo</span></>}
              {" "}{a.conflictos.length ? <span className="pc-chip pc-chip-mal">{a.conflictos.length} conflicto{a.conflictos.length > 1 ? "s" : ""}</span> : a.sinCambios ? <span className="pc-chip">Ya estaba</span> : <span className="pc-chip pc-chip-ok">{a.aplicados} cambio{a.aplicados === 1 ? "" : "s"} aplicable{a.aplicados === 1 ? "" : "s"}</span>}
              {a.yaPresentes > 0 && <> <span className="pc-chip">{a.yaPresentes} ya presente{a.yaPresentes > 1 ? "s" : ""}</span></>}
            </div>
            <div className="pc-tabs" style={{ margin: 0, border: 0 }} role="tablist">
              <button type="button" role="tab" aria-selected={verDiff === "resultado"} onClick={() => setVerDiff("resultado")}>Qué cambia acá</button>
              <button type="button" role="tab" aria-selected={verDiff === "paquete"} onClick={() => setVerDiff("paquete")}>Cambio del paquete</button>
            </div>
          </div>
          {a.advertencias.map((w, i) => <div key={i} className="pc-msg pc-msg-ojo">Línea {w.linea}: {w.mensaje}</div>)}
          <Diff texto={verDiff === "resultado" ? a.diffResultado : a.diffPaquete} />
        </div>
      ))}
      {p.log && <><h3>Registro de la operación</h3><pre className="pc-log">{p.log}</pre></>}
      {p.historial.length > 0 && (
        <><h3>Historia</h3>
          <ul style={{ fontSize: 12.5, margin: 0, paddingLeft: 18 }}>{p.historial.map((h, i) => <li key={i}>{fmtFechaHora(h.ts)} · {h.usuario} · {h.accion}{h.detalle ? ` — ${h.detalle}` : ""}</li>)}</ul></>
      )}
    </div>
  );
}

export { PantallaDev, useCarga, DevUsuarios, DevSesiones, DevIps, NOMBRE_ACCION, DevRegistro, DevErrores, DevLogs, DetalleLote, EstadoLote, ESTADO_PAQ, EstadoPaq, Diff, DevActualizaciones, DetallePaquete };
