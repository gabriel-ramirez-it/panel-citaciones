// AppPanel
import { cargarSemilla } from "../dominio/semilla.js";
import { PantallaDev } from "./PantallaDev.jsx";
import { PantallaHistorial } from "./PantallaHistorial.jsx";
import { PantallaUsuarios } from "./PantallaUsuarios.jsx";
import { apiPanel } from "./api.js";
import { BarraSesion, CambiarClave, Reingreso } from "./sesion.jsx";
import { PanelCitacion } from "../pantallas/PanelCitacion.jsx";
const { useState, useEffect } = React;

// ---------- Marco de la aplicación: sesión + barra + vistas ----------
function AppPanel() {
  const [sesion, setSesion] = useState(null);
  const [error, setError] = useState("");
  const [vista, setVista] = useState("panel");
  const [reingreso, setReingreso] = useState(false);
  const [cambiarClave, setCambiarClave] = useState(false);
  useEffect(() => {
    apiPanel("api/sesion")
      .then(async (s) => {
        window.PANEL_SESION = s; window.PANEL_SOLO_LECTURA = !s.permisos.escribir;
        // datos de referencia (padrón inicial, legajos...): antes de montar el panel, que los usa al normalizar
        if (!s.debeCambiar) { try { cargarSemilla(await apiPanel("api/semilla")); } catch (e) { console.warn("Sin datos de referencia:", e && e.message); } }
        setSesion(s);
      })
      .catch((e) => { if (e.status === 401) location.replace("login"); else setError(e.message); });
  }, []);
  useEffect(() => {
    const vencio = () => setReingreso(true);
    window.addEventListener("panel:sesion", vencio);
    return () => window.removeEventListener("panel:sesion", vencio);
  }, []);
  const tras = async () => {
    // tras volver a entrar: si es otro usuario (u otro rol) se recarga todo; si no, se guarda lo pendiente
    try {
      const s = await apiPanel("api/sesion");
      if (!sesion || s.usuario !== sesion.usuario || s.rol !== sesion.rol || s.debeCambiar) { location.reload(); return; }
      setReingreso(false);
      if (window.storage.reintentar) window.storage.reintentar();
    } catch (e) { location.reload(); }
  };
  if (error) return <div className="pc-centro"><div className="pc-msg pc-msg-mal">No se pudo iniciar el panel: {error}. Probá recargar la página.</div></div>;
  if (!sesion) return <div className="cargando-inicial">Cargando el panel…</div>;
  if (sesion.debeCambiar) return <CambiarClave sesion={sesion} forzada onListo={() => location.reload()} />;
  return (
    <>
      <BarraSesion sesion={sesion} vista={vista} setVista={setVista} onClave={() => setCambiarClave(true)} />
      {!sesion.permisos.escribir && vista === "panel" && <div className="pc-aviso">Tu usuario es de <b>consulta</b>: podés mirar y exportar, pero lo que cambies en pantalla no se guarda.</div>}
      {/* el panel queda montado (oculto) mientras se ven otras pantallas, así no se pierde nada de lo que tenía abierto */}
      <div style={{ display: vista === "panel" ? "block" : "none" }}><PanelCitacion /></div>
      {vista === "historial" && <PantallaHistorial />}
      {vista === "usuarios" && <PantallaUsuarios sesion={sesion} />}
      {vista === "dev" && <PantallaDev sesion={sesion} />}
      {cambiarClave && <CambiarClave sesion={sesion} onCancelar={() => setCambiarClave(false)} onListo={() => { setCambiarClave(false); alert("Listo: tu contraseña cambió. Se cerraron tus otras sesiones."); }} />}
      {reingreso && <Reingreso usuario={sesion.usuario} onListo={tras} />}
    </>
  );
}

export { AppPanel };
