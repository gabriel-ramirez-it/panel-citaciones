// comun
import { franjaDeHora } from "../dominio/calendario.js";

// ------------------------------------------------------------
// UI
// ------------------------------------------------------------
const inputCls =
  "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300";

// colores por estado (fondo, letra y borde), para leer de un vistazo quién falta o qué unidad no sale
function colorEstado(e) {
  if (e === "Presente" || e === "Operativa") return "border-emerald-300 bg-emerald-50 text-emerald-800";
  if (e === "Vacaciones" || e === "Licencia") return "border-sky-300 bg-sky-50 text-sky-800";
  if (e === "ART" || e === "Enfermo" || e === "En taller") return "border-orange-300 bg-orange-50 text-orange-800";
  if (e === "Franco" || e === "Otro") return "border-slate-300 bg-slate-100 text-slate-700";
  return "border-red-300 bg-red-50 text-red-700"; // Ausente, Rota
}

// estilo del titileo: la fila parpadea unos segundos cuando alguien pasa a ausente / unidad que no sale
function EstiloTitileo() {
  return (
    <style>{`
      @keyframes cit-titila { 0%, 100% { background-color: transparent; } 50% { background-color: #fecaca; } }
      .cit-titila { animation: cit-titila 1.2s ease-in-out infinite; }
    `}</style>
  );
}

// etiqueta de servicios especiales (EZE / AEP / E+A)
function EtiquetaEsp({ valor }) {
  if (!valor) return null;
  const txt = valor === true ? "ESP" : valor;
  const col = txt === "AEP" ? "bg-violet-100 text-violet-800" : txt === "EZE" ? "bg-sky-100 text-sky-800" : "bg-indigo-100 text-indigo-800";
  return <span className={`inline-block rounded px-1 text-[10px] font-extrabold leading-4 ${col}`} title="Habilitado para servicios especiales">{txt}</span>;
}

// franja horaria de la citación (para separar visualmente los turnos)
function franjaDe(h) {
  return franjaDeHora(h) - 1; // -1 si la hora no es válida; 0, 1, 2 = franjas 1, 2, 3
}

export { inputCls, colorEstado, EstiloTitileo, EtiquetaEsp, franjaDe };
