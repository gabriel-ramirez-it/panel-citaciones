// Sesión: cambio de clave, reingreso y barra superior.
import { apiPanel } from "./api.js";
const { useState } = React;

const NOMBRES_ROL = { dev: "Dev", admin: "Administrador", supervisor: "Supervisor", consulta: "Consulta" };

const Rol = ({ rol }) => <span className={`pc-rol pc-rol-${rol}`}>{NOMBRES_ROL[rol] || rol}</span>;

const Mensaje = ({ m }) => (m && m.t ? <div role={m.tipo === "mal" ? "alert" : "status"} className={`pc-msg pc-msg-${m.tipo || "info"}`}>{m.t}</div> : null);

// ---------- Cambiar contraseña (obligatorio con la temporal, o a pedido) ----------
function CambiarClave({ sesion, forzada, onListo, onCancelar }) {
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [repetir, setRepetir] = useState("");
  const [msg, setMsg] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const min = sesion.minClave || 6;
  const regla = `al menos ${min} caracteres, con una mayúscula, un número y un símbolo`;
  const enviar = async (ev) => {
    ev.preventDefault();
    const completa = /\p{Lu}/u.test(nueva) && /\p{N}/u.test(nueva) && /[^\p{L}\p{N}]/u.test(nueva);
    if (nueva.length < min || !completa) return setMsg({ tipo: "mal", t: `La contraseña nueva tiene que tener ${regla}.` });
    if (nueva !== repetir) return setMsg({ tipo: "mal", t: "Las dos contraseñas nuevas no coinciden." });
    setEnviando(true);
    try {
      await apiPanel("api/sesion/clave", { method: "POST", body: { actual, nueva } });
      onListo();
    } catch (e) {
      setMsg({ tipo: "mal", t: e.message });
      setEnviando(false);
    }
  };
  const form = (
    <form className="pc-modal" onSubmit={enviar}>
      <h2>{forzada ? "Elegí tu contraseña" : "Cambiar contraseña"}</h2>
      <p className="pc-tenue" style={{ margin: 0, fontSize: 13 }}>
        {forzada ? `Entraste con una contraseña temporal. Elegí una propia (${regla}) para seguir.` : `Tiene que tener ${regla}. Se cierran tus otras sesiones abiertas.`}
      </p>
      <input type="text" name="username" autoComplete="username" value={sesion.usuario} readOnly hidden />
      <label className="pc-campo">{forzada ? "Contraseña temporal" : "Contraseña actual"}
        <input className="pc-input" type="password" autoComplete="current-password" value={actual} onChange={(e) => setActual(e.target.value)} required autoFocus />
      </label>
      <label className="pc-campo">Contraseña nueva
        <input className="pc-input" type="password" autoComplete="new-password" value={nueva} onChange={(e) => setNueva(e.target.value)} required minLength={min} />
      </label>
      <label className="pc-campo">Repetí la nueva
        <input className="pc-input" type="password" autoComplete="new-password" value={repetir} onChange={(e) => setRepetir(e.target.value)} required />
      </label>
      <Mensaje m={msg} />
      <div className="pc-fila" style={{ marginTop: 14, justifyContent: "flex-end" }}>
        {onCancelar && <button type="button" className="pc-btn" onClick={onCancelar}>Cancelar</button>}
        <button className="pc-btn pc-btn-pri" disabled={enviando}>{enviando ? "Guardando…" : "Guardar contraseña"}</button>
      </div>
    </form>
  );
  return forzada ? <div className="pc-centro">{form}</div> : <div className="pc-velo" role="dialog" aria-modal="true">{form}</div>;
}

// ---------- Volver a ingresar sin perder lo que estaba en pantalla ----------
function Reingreso({ usuario, onListo }) {
  const [clave, setClave] = useState("");
  const [msg, setMsg] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const enviar = async (ev) => {
    ev.preventDefault();
    setEnviando(true);
    try {
      await apiPanel("api/sesion", { method: "POST", body: { usuario, clave } });
      onListo();
    } catch (e) {
      setMsg({ tipo: "mal", t: e.message });
      setEnviando(false);
      setClave("");
    }
  };
  return (
    <div className="pc-velo" role="dialog" aria-modal="true">
      <form className="pc-modal" onSubmit={enviar}>
        <h2>Tu sesión venció</h2>
        <p className="pc-tenue" style={{ margin: 0, fontSize: 13 }}>
          Volvé a escribir tu contraseña para seguir. Lo que cargaste y no se llegó a guardar se guarda apenas entres.
        </p>
        <input type="text" name="username" autoComplete="username" value={usuario} readOnly hidden />
        <label className="pc-campo">Contraseña de <b>{usuario}</b>
          <input className="pc-input" type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required autoFocus />
        </label>
        <Mensaje m={msg} />
        <div className="pc-fila" style={{ marginTop: 14, justifyContent: "space-between" }}>
          <button type="button" className="pc-btn" onClick={() => location.replace("login")}>Entrar con otro usuario</button>
          <button className="pc-btn pc-btn-pri" disabled={enviando}>{enviando ? "Entrando…" : "Entrar"}</button>
        </div>
      </form>
    </div>
  );
}

// ---------- Barra superior ----------
function BarraSesion({ sesion, vista, setVista, onClave }) {
  const salir = async () => {
    // si hay algo guardándose, se espera un poco antes de salir
    for (let i = 0; i < 20 && window.storage.ocupado && window.storage.ocupado(); i += 1) await new Promise((r) => setTimeout(r, 200));
    try { await apiPanel("api/sesion", { method: "DELETE" }); } catch (e) {}
    location.replace("login");
  };
  const b = (id, texto) => <button type="button" aria-current={vista === id ? "page" : undefined} onClick={() => setVista(id)}>{texto}</button>;
  return (
    <nav className="pc-barra" aria-label="Sesión">
      <span className="pc-quien"><b>{sesion.nombre}</b> <Rol rol={sesion.rol} /></span>
      {b("panel", "Panel")}
      {sesion.permisos.historial && b("historial", "Historial")}
      {sesion.permisos.usuarios && b("usuarios", "Usuarios")}
      {sesion.permisos.dev && b("dev", "Dev")}
      <button type="button" onClick={onClave}>Cambiar contraseña</button>
      <button type="button" onClick={salir}>Salir</button>
    </nav>
  );
}

export { NOMBRES_ROL, Rol, Mensaje, CambiarClave, Reingreso, BarraSesion };
