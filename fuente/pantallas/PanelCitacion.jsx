// PanelCitacion
import { BK_KEY, CONFLICTO_KEY, STORAGE_KEY, fmtFecha, todayISO } from "../dominio/base.js";
import { aplicarVencimientos, operativaEn, presenteEn } from "../dominio/calendario.js";
import { datosIniciales, normalizarDatos } from "../dominio/datos.js";
import { diasHasta, habPorVencer } from "../dominio/habilitaciones.js";
import { TIPO_SERV_TXT, serviciosProximos } from "../dominio/servicios.js";
import { LOGO_EMPRESA } from "../exportacion/logo.js";
import { AlertTriangle, Archive, BarChart3, CalendarDays, Check, ClipboardList, DoorOpen, History, Loader2, RefreshCw, ShieldCheck, Sun, Truck, Users, X } from "../marco/iconos.jsx";
import { AusenciasTab } from "./AusenciasTab.jsx";
import { CitacionTab } from "./CitacionTab.jsx";
import { FlotaTab } from "./FlotaTab.jsx";
import { FueraTab } from "./FueraTab.jsx";
import { HabilitacionesTab } from "./HabilitacionesTab.jsx";
import { HistorialTab } from "./HistorialTab.jsx";
import { IndicadoresTab } from "./IndicadoresTab.jsx";
import { PermisosTab } from "./PermisosTab.jsx";
import { PersonalTab } from "./PersonalTab.jsx";
import { SabadosTab } from "./SabadosTab.jsx";
import { ServiciosTab } from "./ServiciosTab.jsx";
import { VacacionesTab } from "./VacacionesTab.jsx";
import { ConfiguracionTab } from "./ConfiguracionTab.jsx";
import { aplicarConfig } from "../dominio/config.js";
import { Sliders } from "../marco/iconos.jsx";
const { useState, useEffect, useRef, useMemo, useCallback } = React;

// dentro de Claude (artifact) no hay roles; con el servidor, solo admin y dev (el servidor también lo controla)
const puedeConfigurar = () => !window.PANEL_SESION || !!(window.PANEL_SESION.permisos && window.PANEL_SESION.permisos.configurar);

function PanelCitacion() {
  const [data, setData] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [bloqueo, setBloqueo] = useState(""); // "" | "error"
  const [estadoGuardado, setEstadoGuardado] = useState("");
  const [horaGuardado, setHoraGuardado] = useState("");
  const horaAhora = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const [tab, setTab] = useState("citacion");
  const [respaldoAbierto, setRespaldoAbierto] = useState(false);
  const dataRef = useRef(null);
  const bloqueoRef = useRef("");
  const ultimoBk = useRef(0);

  const [detalleConflicto, setDetalleConflicto] = useState([]);
  const [avisoOtro, setAvisoOtro] = useState(""); // hora en que se sumaron cambios de otra persona
  const [codigoError, setCodigoError] = useState(""); // "GUA-05 #123" del último guardado fallido (Dev → Errores)

  const guardar = useCallback(async (nuevo) => {
    if (bloqueoRef.current) return;
    if (window.PANEL_SOLO_LECTURA) { setEstadoGuardado("solo-lectura"); return; } // usuario de consulta: no guarda
    try {
      setEstadoGuardado("guardando");
      await window.storage.set(STORAGE_KEY, JSON.stringify(nuevo), true);
      if (Date.now() - ultimoBk.current > 6 * 3600 * 1000) {
        ultimoBk.current = Date.now();
        try { await window.storage.set(BK_KEY, JSON.stringify({ ts: Date.now(), d: nuevo }), true); } catch (e) {}
      }
      setEstadoGuardado("ok");
      setHoraGuardado(horaAhora());
      setCodigoError("");
    } catch (e) {
      setCodigoError(e && e.codigo ? `${e.codigo}${e.ref ? " #" + e.ref : ""}` : "");
      if (e && e.code === "conflicto") {
        // otra persona o pestaña guardó antes: no se pisa nada y se deja de guardar hasta Actualizar.
        // Lo que no se pudo guardar queda apartado en el servidor (citacion-panel_conflicto.json) para recuperarlo.
        if (!bloqueoRef.current) {
          bloqueoRef.current = "conflicto";
          setBloqueo("conflicto");
          setDetalleConflicto(Array.isArray(e.conflictos) ? e.conflictos : []);
          try { await window.storage.set(CONFLICTO_KEY, JSON.stringify({ ts: Date.now(), d: dataRef.current || nuevo }), true); } catch (e2) {}
        }
        setEstadoGuardado("");
        return;
      }
      if (e && (e.code === "sesion" || e.code === "solo-lectura" || e.code === "debe-cambiar")) { setEstadoGuardado(e.code === "solo-lectura" ? "solo-lectura" : "sin-sesion"); return; }
      setEstadoGuardado("error");
    }
  }, []);

  // Toma una versión del servidor como propia (resultado combinado o cambios de otra persona), solo si esta
  // pantalla no tiene nada pendiente de guardar: así nunca se pierde lo que se está cargando.
  const tomarVersion = useCallback((texto, etag) => {
    if (bloqueoRef.current || window.storage.ocupado()) return false;
    let d;
    try { d = normalizarDatos(JSON.parse(texto)); } catch (e) { return false; }
    if (!window.storage.adoptar(STORAGE_KEY, etag)) return false;
    dataRef.current = d;
    setData(d);
    return true;
  }, []);

  // el servidor combinó un guardado de esta pantalla con cambios de otra persona: se muestra el resultado
  useEffect(() => {
    if (!window.storage.adoptar) return;
    let ultimo = null;
    let t = null;
    const intentar = () => {
      t = null;
      if (!ultimo) return;
      if (tomarVersion(ultimo.texto, ultimo.etag)) { ultimo = null; setAvisoOtro(horaAhora()); setEstadoGuardado("ok"); setHoraGuardado(horaAhora()); }
      else if (!bloqueoRef.current) t = setTimeout(intentar, 300);
    };
    const alCombinar = (ev) => {
      if (!ev.detail || ev.detail.clave !== STORAGE_KEY) return;
      ultimo = ev.detail;
      if (!t) t = setTimeout(intentar, 0);
    };
    window.addEventListener("panel:fusion", alCombinar);
    return () => { window.removeEventListener("panel:fusion", alCombinar); clearTimeout(t); };
  }, [tomarVersion]);

  useEffect(() => {
    if (!avisoOtro) return;
    const t = setTimeout(() => setAvisoOtro(""), 20000);
    return () => clearTimeout(t);
  }, [avisoOtro]);

  const persist = useCallback((fn) => {
    const prev = dataRef.current;
    if (!prev) return;
    const nuevo = fn(prev);
    dataRef.current = nuevo;
    setData(nuevo);
    guardar(nuevo);
  }, [guardar]);

  const cargar = useCallback(async () => {
    setCargando(true);
    let leido = null;
    let fallo = false;
    try {
      const r = await window.storage.get(STORAGE_KEY, true);
      if (r && r.value) leido = JSON.parse(r.value);
    } catch (e) {
      const msg = String((e && e.message) || e || "").toLowerCase();
      if (!(msg.includes("not found") || msg.includes("no encontr"))) fallo = true;
    }
    if (fallo) {
      bloqueoRef.current = "error";
      setBloqueo("error");
      const vacio = { personal: [], flota: [], citaciones: [] };
      dataRef.current = dataRef.current || vacio;
      setData(dataRef.current);
    } else {
      bloqueoRef.current = "";
      setBloqueo("");
      setEstadoGuardado("ok");
      const d0 = leido ? normalizarDatos(leido) : datosIniciales();
      const d = aplicarVencimientos(d0, todayISO());
      dataRef.current = d;
      setData(d);
      if (!leido) guardar(d);
      else if (d !== d0 && (leido.version || 1) >= 3) guardar(d);
      else if ((leido.version || 1) < 3) {
        // se guarda una copia de lo anterior antes de aplicar la actualización de franjas
        try { await window.storage.set("citacion-panel:pre-v3", JSON.stringify(leido), true); } catch (e) {}
        guardar(d);
      }
    }
    setCargando(false);
  }, [guardar]);

  useEffect(() => { cargar(); }, [cargar]);

  // cada 5 minutos revisa si venció alguna fecha "hasta" y devuelve solo a Presente / Operativa
  useEffect(() => {
    const id = setInterval(() => {
      if (bloqueoRef.current || !dataRef.current || document.hidden) return; // una pestaña en segundo plano no guarda sola
      const nuevo = aplicarVencimientos(dataRef.current, todayISO());
      if (nuevo !== dataRef.current) {
        dataRef.current = nuevo;
        setData(nuevo);
        guardar(nuevo);
      }
    }, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, [guardar]);

  // si otra persona o pestaña guardó, esta pantalla trae esos cambios sola (se revisa cada 30 s y al volver a la
  // pestaña; solo con el servidor propio). Si justo hay algo pendiente de guardar, no se toca: el servidor lo combina.
  // Con el servidor viejo (sin leerVersion) se avisa "Hay cambios nuevos" y no se guarda hasta Actualizar.
  useEffect(() => {
    if (!window.storage.cambio) return;
    let vivo = true;
    const revisar = async () => {
      if (!vivo || document.hidden || bloqueoRef.current || !dataRef.current || window.storage.ocupado()) return;
      try {
        if (!(await window.storage.cambio(STORAGE_KEY)) || !vivo || bloqueoRef.current) return;
        if (window.storage.leerVersion) {
          const v = await window.storage.leerVersion(STORAGE_KEY);
          if (vivo && v && tomarVersion(v.texto, v.etag)) setAvisoOtro(horaAhora());
          return;
        }
        bloqueoRef.current = "desactualizado";
        setBloqueo("desactualizado");
      } catch (e) {}
    };
    const id = setInterval(revisar, 30 * 1000);
    document.addEventListener("visibilitychange", revisar);
    window.addEventListener("focus", revisar);
    return () => {
      vivo = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", revisar);
      window.removeEventListener("focus", revisar);
    };
  }, [tomarVersion]);

  // la configuración del documento (feriados, franjas, umbrales) rige para todo lo que se calcule en esta pantalla
  if (data) aplicarConfig(data.config);
  const porVencer = useMemo(() => (data ? habPorVencer(data.personal, todayISO()) : []), [data]);
  const servProx = useMemo(() => (data ? serviciosProximos(data, todayISO()) : []), [data]);
  if (cargando || !data) {
    return (
      <div className="flex min-h-[300px] items-center justify-center text-slate-600">
        <Loader2 className="mr-2 animate-spin" size={18} /> Cargando...
      </div>
    );
  }

  const grupos = [
    { titulo: "Operación diaria", tabs: [
      { key: "citacion", label: "Citación", icon: ClipboardList },
      { key: "sabados", label: "Sábados y feriados", icon: CalendarDays },
      { key: "servicios", label: "Servicios especiales", icon: Truck },
      { key: "permisos", label: "Permisos", icon: DoorOpen },
      { key: "historial", label: "Historial", icon: History },
    ] },
    { titulo: "Personal y flota", tabs: [
      { key: "personal", label: "Personal", icon: Users },
      { key: "ausencias", label: "Ausencias del día", icon: ClipboardList },
      { key: "flota", label: "Unidades", icon: Truck },
      { key: "fuera", label: "Fuera de servicio", icon: AlertTriangle },
      { key: "vacaciones", label: "Vacaciones", icon: Sun },
      { key: "habilitaciones", label: "Habilitaciones", icon: ShieldCheck },
    ] },
    { titulo: "Análisis", tabs: [
      { key: "indicadores", label: "Indicadores", icon: BarChart3 },
      ...(puedeConfigurar() ? [{ key: "configuracion", label: "Configuración", icon: Sliders }] : []),
    ] },
  ];
  const tabs = grupos.flatMap((g) => g.tabs);

  const deVacaciones = data.personal.filter((p) => !presenteEn(p, todayISO()) && p.estado === "Vacaciones").length;
  const ausentes = data.personal.filter((p) => !presenteEn(p, todayISO())).length - deVacaciones;
  const noOperativas = data.flota.filter((u) => !operativaEn(u, todayISO())).length;

  return (
    <div className="min-h-[600px] w-full bg-slate-100 font-sans text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <img src={LOGO_EMPRESA} alt="Logo" width="103" height="63" className="h-12 w-auto shrink-0 rounded-sm" />
          <div>
          <h1 className="text-base font-bold">Panel de Citación</h1>
          <p className="text-xs text-slate-600">
            {data.personal.length} personas · {ausentes} ausentes · {deVacaciones} de vacaciones · {data.flota.length} unidades · {noOperativas} fuera de servicio
          </p>
        </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {estadoGuardado === "solo-lectura" || (window.PANEL_SOLO_LECTURA && !bloqueo) ? (
            <span role="status" className="flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700" title="Tu usuario es de consulta: podés mirar y exportar, pero los cambios no se guardan">Solo lectura</span>
          ) : estadoGuardado === "sin-sesion" ? (
            <span role="status" className="flex items-center gap-1 rounded-full border border-red-300 bg-red-50 px-2.5 py-1 font-semibold text-red-700"><AlertTriangle size={13} /> Sesión vencida: falta guardar</span>
          ) : estadoGuardado === "error" || bloqueo ? (
            <span role="status" className="flex items-center gap-1 rounded-full border border-red-300 bg-red-50 px-2.5 py-1 font-semibold text-red-700" title={codigoError ? `Código para buscar en Dev → Errores: ${codigoError}` : undefined}><AlertTriangle size={13} /> {bloqueo === "error" ? "Sin conexión con el guardado" : bloqueo === "conflicto" ? "No se guardó: otro cambió lo mismo" : bloqueo === "desactualizado" ? "Hay cambios nuevos" : "Error al guardar"}{codigoError && bloqueo !== "desactualizado" ? <span className="font-mono font-normal"> · {codigoError}</span> : null}</span>
          ) : estadoGuardado === "guardando" ? (
            <span role="status" className="flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800"><RefreshCw size={13} className="animate-spin" /> Guardando…</span>
          ) : (
            <span role="status" className="flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800" title={horaGuardado ? "Último guardado en este rato" : "Todo lo que ves está guardado en tu cuenta"}><Check size={13} /> {horaGuardado ? `Guardado ${horaGuardado}` : "Todo guardado"}</span>
          )}
          {avisoOtro && !bloqueo && (
            <span role="status" className="flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-2.5 py-1 font-semibold text-sky-800" title="Otra persona guardó cambios y esta pantalla ya los muestra">Se sumaron cambios de otra persona ({avisoOtro})</span>
          )}
          <button onClick={cargar} className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-50">
            <RefreshCw size={13} /> Actualizar
          </button>
          <button onClick={() => setRespaldoAbierto(true)} className="flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 font-semibold text-white hover:bg-emerald-700">
            <Archive size={13} /> Respaldo
          </button>
        </div>
      </div>

      {bloqueo === "error" && (
        <div className="m-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <b>Guardado bloqueado.</b> No se pudo leer lo que había guardado y, para no pisarlo, este panel no guarda nada. No cargues datos.
          Apretá Actualizar; si sigue igual, pegá tu último Respaldo desde el botón verde.
        </div>
      )}
      {(bloqueo === "conflicto" || bloqueo === "desactualizado") && (
        <div role="alert" className={`m-3 flex flex-wrap items-center gap-3 rounded-md border-2 p-3 text-sm ${bloqueo === "conflicto" ? "border-red-500 bg-red-50 text-red-900" : "border-amber-500 bg-amber-50 text-amber-900"}`}>
          <div className="min-w-0 flex-1">
            {bloqueo === "conflicto" ? (
              <><b>Tu último cambio no se guardó.</b> Otra persona (u otra pestaña) cambió lo mismo que vos mientras trabajabas y, para no pisarlo, esta pantalla dejó de guardar. Apretá Actualizar para traer la versión actual y volvé a cargar lo último que hiciste. Lo que no se pudo guardar quedó apartado en el servidor.
                {detalleConflicto.length > 0 && <span className="mt-1 block">Lo que chocó: {detalleConflicto.join("; ")}.</span>}</>
            ) : (
              <><b>Hay cambios nuevos.</b> Otra persona (u otra pestaña) guardó cambios en el panel. Apretá Actualizar antes de seguir: mientras tanto, lo que cargues acá no se guarda.</>
            )}
          </div>
          <button onClick={cargar} className="flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 font-semibold text-white hover:bg-slate-900">
            <RefreshCw size={13} /> Actualizar
          </button>
        </div>
      )}

      {servProx.length > 0 && (
        <button onClick={() => setTab("servicios")} className="mx-3 mt-3 block w-[calc(100%-1.5rem)] rounded-md border-2 border-indigo-500 bg-indigo-50 p-3 text-left text-sm text-indigo-950">
          <b>⚠ Servicios especiales pendientes ({servProx.length}):</b>{" "}
          {servProx.map((x) => { const d = diasHasta(x.fecha, todayISO()); return `${d === 0 ? "HOY" : d === 1 ? "Mañana" : "Pasado mañana"} ${fmtFecha(x.fecha).slice(0, 5)} · ${TIPO_SERV_TXT(x.tipo)}${x.hora ? " " + x.hora : ""}${(x.equipos || 1) > 1 ? ` (${x.equipos} equipos)` : ""}${x.comentario ? " – " + x.comentario : ""}`; }).join(" · ")}
          <span className="ml-2 underline">Ver servicios</span>
        </button>
      )}
      {porVencer.length > 0 && (
        <button
          onClick={() => setTab("habilitaciones")}
          className={`m-3 block w-[calc(100%-1.5rem)] animate-pulse rounded-md border-2 p-3 text-left text-sm ${porVencer[0].dias <= 5 ? "border-red-500 bg-red-100 text-red-900" : "border-amber-400 bg-amber-100 text-amber-900"}`}
        >
          <b>⚠ Habilitaciones por vencer ({porVencer.length}):</b>{" "}
          {porVencer.slice(0, 6).map((x) => `${x.p.nombre.trim()} — ${x.etiqueta} ${fmtFecha(x.fecha)} (${x.dias === 0 ? "vence hoy" : x.dias === 1 ? "mañana" : "en " + x.dias + " días"})`).join(" · ")}
          {porVencer.length > 6 ? ` · y ${porVencer.length - 6} más` : ""}
          <span className="ml-2 underline">Ver solapa Habilitaciones</span>
        </button>
      )}

      <nav aria-label="Secciones del panel" className="flex flex-wrap items-stretch gap-y-2 border-b border-slate-200 bg-slate-50 px-3 pt-2">
        {grupos.map((g, gi) => (
          <div key={g.titulo} className={`flex min-w-0 flex-col ${gi > 0 ? "sm:ml-4 sm:border-l-2 sm:border-slate-400 sm:pl-4" : ""} ${gi < grupos.length - 1 ? "sm:pr-0" : ""}`}>
            <span className="px-2 pb-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-700">{g.titulo}</span>
            <div className="flex flex-wrap gap-0.5">
        {g.tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            aria-current={tab === t.key ? "page" : undefined}
            className={`relative -mb-px flex items-center gap-1.5 rounded-t-md border-b-[3px] px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-700 ${
              tab === t.key ? "border-sky-800 bg-white text-slate-900 shadow-sm" : "border-transparent text-slate-600 hover:bg-white/70 hover:text-slate-900"
            }`}
          >
            <span className={tab === t.key ? "text-sky-800" : "text-slate-500"}><t.icon size={15} /></span> {t.label}
            {t.key === "vacaciones" && deVacaciones > 0 && (
              <span className="rounded-full bg-sky-600 px-1.5 text-[10px] font-bold leading-4 text-white">{deVacaciones}</span>
            )}
            {t.key === "servicios" && servProx.length > 0 && (
              <span className="rounded-full bg-indigo-600 px-1.5 text-[10px] font-bold leading-4 text-white">{servProx.length}</span>
            )}
            {t.key === "habilitaciones" && porVencer.length > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold leading-4 text-white">{porVencer.length}</span>
            )}
            {t.key === "fuera" && ausentes + noOperativas > 0 && (
              <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-bold leading-4 text-white">{ausentes + noOperativas}</span>
            )}
          </button>
        ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4">
        {tab === "habilitaciones" && <HabilitacionesTab data={data} persist={persist} />}
        {tab === "personal" && <PersonalTab data={data} persist={persist} irAFuera={() => setTab("fuera")} />}
        {tab === "flota" && <FlotaTab data={data} persist={persist} irAFuera={() => setTab("fuera")} />}
        {tab === "fuera" && <FueraTab data={data} persist={persist} />}
        {tab === "vacaciones" && <VacacionesTab data={data} persist={persist} />}
        {tab === "sabados" && <SabadosTab data={data} persist={persist} />}
        {tab === "servicios" && <ServiciosTab data={data} persist={persist} />}
        {tab === "ausencias" && <AusenciasTab data={data} persist={persist} />}
        {tab === "indicadores" && <IndicadoresTab data={data} persist={persist} />}
        {tab === "citacion" && <CitacionTab data={data} persist={persist} />}
        {tab === "permisos" && <PermisosTab data={data} persist={persist} />}
        {tab === "historial" && <HistorialTab data={data} persist={persist} />}
        {tab === "configuracion" && puedeConfigurar() && <ConfiguracionTab data={data} persist={persist} />}
      </div>

      {respaldoAbierto && (
        <PanelRespaldo
          data={data}
          onClose={() => setRespaldoAbierto(false)}
          onRestaurar={(raw) => {
            const d = normalizarDatos(raw);
            bloqueoRef.current = "";
            setBloqueo("");
            dataRef.current = d;
            setData(d);
            guardar(d);
          }}
        />
      )}
    </div>
  );
}

// ---------------- Respaldo ----------------
function PanelRespaldo({ data, onClose, onRestaurar }) {
  const [pegado, setPegado] = useState("");
  const [msg, setMsg] = useState("");
  const texto = useMemo(() => JSON.stringify(data), [data]);
  const restaurar = () => {
    try {
      const raw = JSON.parse(pegado);
      if (!raw || typeof raw !== "object" || !Array.isArray(raw.personal)) throw new Error("formato");
      onRestaurar(raw);
      setMsg("Restaurado.");
      setPegado("");
    } catch (e) {
      setMsg("Ese texto no es un respaldo válido. Copialo completo, desde la primera llave hasta la última.");
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg bg-white p-4 shadow-xl">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-bold">Respaldo</h2>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <p className="mb-1 text-xs text-slate-700">1) Copiá todo este texto (hacé clic adentro y Ctrl+A, Ctrl+C) y guardalo en el Bloc de notas:</p>
        <textarea readOnly value={texto} onFocus={(e) => e.target.select()} className="h-32 w-full rounded border border-slate-300 p-1 text-[10px]" />
        <p className="mb-1 mt-3 text-xs text-slate-700">2) Para restaurar, pegá un respaldo acá:</p>
        <textarea value={pegado} onChange={(e) => setPegado(e.target.value)} className="h-24 w-full rounded border border-slate-300 p-1 text-[10px]" />
        <button onClick={restaurar} disabled={!pegado.trim()} className="mt-1 rounded bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">
          Restaurar este respaldo
        </button>
        {msg && <p className="mt-2 text-xs text-slate-700">{msg}</p>}
      </div>
    </div>
  );
}

export { PanelCitacion, PanelRespaldo };
