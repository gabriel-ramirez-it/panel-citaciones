// Punto de entrada: monta el panel (o el marco con sesión) en #app.
import "./marco/almacen.js";
import { AppPanel } from "./marco/AppPanel.jsx";
import { EN_CLAUDE } from "./marco/almacen.js";
import { PanelCitacion } from "./pantallas/PanelCitacion.jsx";
import { reportarError } from "./marco/api.js";

// errores de JavaScript del navegador: quedan en Dev → Errores (NAV-01 / NAV-02)
window.addEventListener("error", (ev) => {
  const e = ev.error;
  reportarError("NAV-01", (e && e.message) || ev.message || "Error", ((e && e.stack) || `${ev.filename}:${ev.lineno}:${ev.colno}`) + "\n" + navigator.userAgent);
});
window.addEventListener("unhandledrejection", (ev) => {
  const e = ev.reason;
  reportarError("NAV-02", (e && e.message) || String(e), ((e && e.stack) || "") + "\n" + navigator.userAgent);
});

// Si algo falla al dibujar el panel, se muestra el error en lugar de una pantalla en blanco
class ErrorPanel extends React.Component {
  constructor(p) { super(p); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    try { console.error("Panel de Citación:", error, info && info.componentStack); } catch (e) {}
    reportarError("NAV-01", "Pantalla: " + ((error && error.message) || String(error)), ((error && error.stack) || "") + "\n" + ((info && info.componentStack) || ""));
  }
  render() {
    if (!this.state.error) return this.props.children;
    return React.createElement("div", { style: { padding: 24, fontFamily: "system-ui, sans-serif", color: "#0f172a" } },
      React.createElement("h2", { style: { fontSize: 18, fontWeight: 700, marginBottom: 8 } }, "El panel tuvo un problema al mostrarse"),
      React.createElement("p", { style: { fontSize: 14, marginBottom: 12 } }, "Tus datos están guardados. Probá recargar; si vuelve a pasar, mandale una captura de este mensaje a quien administra el panel."),
      React.createElement("pre", { style: { fontSize: 12, background: "#f1f5f9", padding: 12, borderRadius: 6, whiteSpace: "pre-wrap", maxWidth: 900 } }, String((this.state.error && (this.state.error.stack || this.state.error.message)) || this.state.error).slice(0, 1500)),
      React.createElement("button", { onClick: () => { try { location.reload(); } catch (e) { this.setState({ error: null }); } }, style: { marginTop: 12, padding: "8px 14px", background: "#1e293b", color: "#fff", borderRadius: 6, border: 0, fontWeight: 600 } }, "Recargar"));
  }
}

// Con el servidor propio, el panel va dentro del marco con sesión (barra, usuarios, historial, Dev)
ReactDOM.createRoot(document.getElementById("app")).render(<ErrorPanel>{EN_CLAUDE ? <PanelCitacion /> : <AppPanel />}</ErrorPanel>);
