// PantallaUsuarios
import { apiPanel, fmtFechaHora } from "./api.js";
import { Mensaje, NOMBRES_ROL, Rol } from "./sesion.jsx";
const { useState, useEffect, useCallback } = React;

// ---------- Usuarios (admin y dev) ----------
function PantallaUsuarios({ sesion }) {
  const [datos, setDatos] = useState(null);
  const [msg, setMsg] = useState(null);
  const [clave, setClave] = useState(null); // { usuario, clave } para mostrar UNA vez
  const [nuevo, setNuevo] = useState({ usuario: "", nombre: "", rol: "supervisor" });
  const cargar = useCallback(() => apiPanel("api/usuarios").then(setDatos).catch((e) => setMsg({ tipo: "mal", t: e.message })), []);
  useEffect(() => { cargar(); }, [cargar]);
  const hacer = async (fn, ok) => {
    setMsg(null);
    try { const r = await fn(); if (ok) setMsg({ tipo: "ok", t: ok }); await cargar(); return r; } catch (e) { setMsg({ tipo: "mal", t: e.message }); return null; }
  };
  const alta = async (ev) => {
    ev.preventDefault();
    const r = await hacer(() => apiPanel("api/usuarios", { method: "POST", body: nuevo }));
    if (r) { setClave({ usuario: r.usuario.usuario, clave: r.claveTemporal }); setNuevo({ usuario: "", nombre: "", rol: nuevo.rol }); }
  };
  const blanquear = async (u) => {
    if (!confirm(`¿Generar una contraseña temporal nueva para ${u.usuario}? Se le cierran las sesiones abiertas.`)) return;
    const r = await hacer(() => apiPanel(`api/usuarios/${encodeURIComponent(u.usuario)}/blanquear`, { method: "POST" }));
    if (r) setClave({ usuario: u.usuario, clave: r.claveTemporal });
  };
  const modificar = (u, cambios, ok) => hacer(() => apiPanel(`api/usuarios/${encodeURIComponent(u.usuario)}`, { method: "PATCH", body: cambios }), ok);
  const eliminar = (u) => {
    if (!confirm(`¿Eliminar el usuario ${u.usuario} (${u.nombre})? Su historial queda registrado. Si solo querés que no entre más, desactivalo.`)) return;
    hacer(() => apiPanel(`api/usuarios/${encodeURIComponent(u.usuario)}`, { method: "DELETE" }), `Se eliminó ${u.usuario}.`);
  };
  if (!datos) return <div className="pc-pagina"><Mensaje m={msg || { t: "Cargando…" }} /></div>;
  return (
    <div className="pc-pagina">
      <h2>Usuarios</h2>
      <Mensaje m={msg} />
      {clave && (
        <div className="pc-msg pc-msg-ojo" role="status">
          Contraseña temporal de <b>{clave.usuario}</b>: <span className="pc-clave">{clave.clave}</span>
          <div>Copiala ahora y entregásela en persona: no se vuelve a mostrar. Al entrar se le pide que elija una propia.</div>
          <button className="pc-btn pc-btn-chico" style={{ marginTop: 6 }} onClick={() => setClave(null)}>Listo, ya la anoté</button>
        </div>
      )}
      <form className="pc-tarjeta pc-fila" onSubmit={alta}>
        <label className="pc-campo">Usuario
          <input className="pc-input" value={nuevo.usuario} onChange={(e) => setNuevo({ ...nuevo, usuario: e.target.value.toLowerCase() })} placeholder="nombre.apellido" required pattern="[a-z0-9._\-]{2,40}" title="2 a 40 caracteres: letras minúsculas, números, punto, guion" />
        </label>
        <label className="pc-campo">Nombre y apellido
          <input className="pc-input" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} maxLength={80} />
        </label>
        <label className="pc-campo">Rol
          <select className="pc-select" value={nuevo.rol} onChange={(e) => setNuevo({ ...nuevo, rol: e.target.value })}>
            {datos.roles.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          </select>
        </label>
        <button className="pc-btn pc-btn-pri">Crear usuario</button>
        <span className="pc-tenue" style={{ fontSize: 12 }}>Supervisor: arma citaciones y carga novedades · Consulta: solo mira y exporta · Administrador: además maneja usuarios{sesion.rol === "dev" ? " · Dev: además ve la actividad y recibe actualizaciones" : ""}.</span>
      </form>
      <div className="pc-tabla-caja">
        <table className="pc-tabla">
          <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Estado</th><th>Último ingreso</th><th></th></tr></thead>
          <tbody>
            {datos.usuarios.map((u) => {
              const yo = u.usuario === sesion.usuario;
              return (
                <tr key={u.id}>
                  <td className="pc-mono">{u.usuario}{yo && <span className="pc-tenue"> (vos)</span>}</td>
                  <td>{u.nombre}</td>
                  <td>
                    {yo ? <Rol rol={u.rol} /> : (
                      <select className="pc-select" value={u.rol} aria-label={`Rol de ${u.usuario}`} onChange={(e) => modificar(u, { rol: e.target.value }, `${u.usuario} ahora es ${NOMBRES_ROL[e.target.value]}. Se cerraron sus sesiones.`)}>
                        {datos.roles.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    {u.activo ? <span className="pc-chip pc-chip-ok">Activo</span> : <span className="pc-chip pc-chip-mal">Desactivado</span>}
                    {u.debeCambiar && <> <span className="pc-chip pc-chip-ojo" title="Todavía no eligió su contraseña">Clave temporal</span></>}
                  </td>
                  <td className="pc-nowrap">{fmtFechaHora(u.ultimoIngreso)}</td>
                  <td className="pc-nowrap">
                    {!yo && (
                      <span className="pc-fila" style={{ gap: 6 }}>
                        <button className="pc-btn pc-btn-chico" onClick={() => blanquear(u)}>Blanquear clave</button>
                        <button className="pc-btn pc-btn-chico" onClick={() => modificar(u, { activo: !u.activo }, u.activo ? `${u.usuario} quedó desactivado (se cerraron sus sesiones).` : `${u.usuario} quedó activo.`)}>{u.activo ? "Desactivar" : "Activar"}</button>
                        <button className="pc-btn pc-btn-chico pc-btn-mal" onClick={() => eliminar(u)}>Eliminar</button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export { PantallaUsuarios };
