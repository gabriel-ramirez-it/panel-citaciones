// IndicadoresTab
import { RECORRIDOS_BASE, ROLES, fmtFecha, todayISO } from "../dominio/base.js";
import { esHabil, estadoEfectivo, presenteEn, sumarDias } from "../dominio/calendario.js";
import { CODIGO_MOTIVO, MOTIVOS_ORDEN, MOTIVO_PARTE_DE_ESTADO, ROL_TXT, SERVICIO_DE_ROL, UMBRAL_FALTAS, fotoDesdeParte, fotoEstimada, hojaParteDia, leerLibroXlsx, leerPartes, parteDelDia, pct, rangoPeriodo, recorridosDia, resumenPeriodo, textoCierre } from "../dominio/indicadores.js";
import { legajoDe, normSabados, statsSabados } from "../dominio/sabados.js";
import { LOGO_EMPRESA } from "../exportacion/logo.js";
import { descargarLibro } from "../exportacion/xlsx.js";
import { Copy, X } from "../marco/iconos.jsx";
import { inputCls } from "./comun.jsx";
const { useState, useEffect, useRef } = React;

function Medidor({ valor, etiqueta }) {
  const v = Math.max(0, Math.min(100, valor));
  return (
    <div className="flex items-center gap-2" title={etiqueta}>
      <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-sky-700" style={{ width: v + "%" }} /></div>
      <span className="tabular-nums text-xs font-semibold text-slate-800">{valor.toLocaleString("es-AR")}%</span>
    </div>
  );
}

function Tarjeta({ titulo, valor, detalle, alerta }) {
  return (
    <div className={`rounded-lg border bg-white p-3 ${alerta ? "border-amber-400" : "border-slate-200"}`}>
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">{titulo}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{valor}</p>
      {detalle && <p className="mt-0.5 text-[11px] text-slate-600">{detalle}</p>}
    </div>
  );
}

// ------------------------------------------------------------
// MODO PRESENTACIÓN del cierre: 6 diapositivas a pantalla completa con gráficos
// ------------------------------------------------------------
const PRES_AZUL = "#0b5f8a";

const PRES_PISTA = "#e2e8f0";

function BarrasH({ items, sufijo = "", max, alto = 26, ancho = 640, etiquetaAncho = 230 }) {
  const mx = max || Math.max(1, ...items.map((x) => x.valor));
  const W = ancho - etiquetaAncho - 70;
  return (
    <svg viewBox={`0 0 ${ancho} ${items.length * (alto + 10) + 4}`} className="h-auto w-full" role="img">
      {items.map((x, i) => {
        const y = i * (alto + 10) + 2;
        const w = Math.max(x.valor > 0 ? 4 : 0, (x.valor / mx) * W);
        return (
          <g key={x.etiqueta + i}>
            <title>{`${x.etiqueta}: ${x.valor.toLocaleString("es-AR")}${sufijo}${x.detalle ? " · " + x.detalle : ""}`}</title>
            <rect x={0} y={y - 2} width={ancho} height={alto + 4} fill="transparent" />
            <text x={etiquetaAncho - 10} y={y + alto / 2 + 5} textAnchor="end" fontSize="15" fill="#1e293b">{x.etiqueta.length > 30 ? x.etiqueta.slice(0, 29) + "…" : x.etiqueta}</text>
            <rect x={etiquetaAncho} y={y} width={W} height={alto} rx={4} fill={PRES_PISTA} />
            <rect x={etiquetaAncho} y={y} width={w} height={alto} rx={4} fill={x.color || PRES_AZUL} />
            <text x={etiquetaAncho + w + 8} y={y + alto / 2 + 5} fontSize="15" fontWeight="700" fill="#0f172a">{x.valor.toLocaleString("es-AR")}{sufijo}</text>
          </g>
        );
      })}
    </svg>
  );
}

function LineaPresentismo({ puntos }) {
  if (!puntos.length) return <p className="text-slate-500">Sin datos.</p>;
  const W = 640, H = 260, L = 46, R = 20, T = 16, B = 34;
  const minV = Math.max(0, Math.floor((Math.min(...puntos.map((p) => p.v)) - 5) / 5) * 5);
  const x = (i) => L + (puntos.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (puntos.length - 1));
  const y = (v) => T + ((100 - v) * (H - T - B)) / (100 - minV || 1);
  const ticks = [];
  for (let v = minV; v <= 100; v += minV >= 80 ? 5 : 10) ticks.push(v);
  const cada = Math.ceil(puntos.length / 8);
  const path = puntos.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.v)}`).join(" ");
  const ult = puntos[puntos.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e2e8f0" strokeWidth="1" />
          <text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="#64748b">{v}%</text>
        </g>
      ))}
      <path d={`${path} L${x(puntos.length - 1)},${H - B} L${x(0)},${H - B} Z`} fill={PRES_AZUL} opacity="0.08" />
      <path d={path} fill="none" stroke={PRES_AZUL} strokeWidth="2.5" strokeLinejoin="round" />
      {puntos.map((p, i) => (
        <g key={p.f}>
          <title>{`${fmtFecha(p.f)}: ${p.v.toLocaleString("es-AR")}% presente`}</title>
          <rect x={x(i) - 12} y={T} width={24} height={H - T - B} fill="transparent" />
          <circle cx={x(i)} cy={y(p.v)} r={i === puntos.length - 1 ? 5 : 3.5} fill={i === puntos.length - 1 ? PRES_AZUL : "#fff"} stroke={PRES_AZUL} strokeWidth="2" />
          {(i % cada === 0 || i === puntos.length - 1) && <text x={x(i)} y={H - 12} textAnchor={i === puntos.length - 1 && puntos.length > 1 ? "end" : "middle"} fontSize="12" fill="#64748b">{p.f.slice(8, 10)}/{p.f.slice(5, 7)}</text>}
        </g>
      ))}
      <text x={x(puntos.length - 1) - 8} y={y(ult.v) < T + 20 ? y(ult.v) + 20 : y(ult.v) - 10} textAnchor="end" fontSize="13" fontWeight="700" fill="#0f172a">{ult.v.toLocaleString("es-AR")}%</text>
    </svg>
  );
}

function Presentacion({ r, prev, periodoTxt, ia, onRedactar, onCerrar }) {
  const [i, setI] = useState(0);
  const caja = useRef(null);
  const total = 6;
  useEffect(() => {
    const k = (e) => {
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); setI((x) => Math.min(total - 1, x + 1)); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
      else if (e.key === "Escape") onCerrar();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);  
  const pantallaCompleta = () => { try { const el = caja.current; if (document.fullscreenElement) document.exitFullscreen(); else if (el && el.requestFullscreen) el.requestFullscreen().catch(() => {}); } catch (e) {} };
  const n = (v) => (Math.round(v * 10) / 10).toLocaleString("es-AR");
  const flecha = (a, b) => (a === null || b === null ? "" : a > b ? "▲" : a < b ? "▼" : "=");
  const Titulo = ({ k, t, sub }) => (
    <div className="mb-5">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-sky-800">{k}</p>
      <h2 className="mt-1 text-3xl font-bold text-slate-900">{t}</h2>
      {sub && <p className="mt-1 text-base text-slate-600">{sub}</p>}
    </div>
  );
  const kpis = [
    { t: "Presentismo", v: r.nDias ? `${n(r.presPct)}%` : "—", s: prev && prev.nDias ? `${flecha(r.presPct, prev.presPct)} ${n(Math.abs(r.presPct - prev.presPct))} pts vs. período anterior` : "sin vacaciones" },
    { t: "Categoría más afectada", v: r.nDias ? ROL_TXT[r.peor] : "—", s: r.nDias ? `${n(r.porRol[r.peor].pct)}% de ausentismo` : "" },
    { t: "Recorridos cubiertos", v: r.diasRec ? `${n(pct(r.completos, r.diasRec))}%` : "—", s: r.diasRec ? `${r.completos} de ${r.diasRec} días con los ${r.base}` : "sin citaciones" },
    { t: "Flota operativa", v: r.diasFlota ? `${n(r.flotaPct)}%` : "—", s: r.diasFlota ? `sobre ${r.flotaTotal} unidades` : "sin dato" },
  ];
  const diapos = [
    // 1. Portada
    <div key="p" className="flex h-full flex-col justify-between">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-sky-800">Operaciones · Citación</p>
          <h1 className="mt-2 text-4xl font-bold leading-tight text-slate-900">Cierre del período</h1>
          <p className="mt-2 text-xl text-slate-600">{periodoTxt}</p>
        </div>
        <img src={LOGO_EMPRESA} alt="Logo" className="h-16 w-auto rounded" />
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.t} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-600">{k.t}</p>
            <p className="mt-2 text-3xl font-bold tabular-nums text-slate-900">{k.v}</p>
            <p className="mt-1 text-sm text-slate-600">{k.s}</p>
          </div>
        ))}
      </div>
      <p className="text-sm text-slate-500">{r.nDias} días hábiles con datos · {r.conParte} con parte de ausentismo{r.estimados.length ? ` · ${r.estimados.length} estimados` : ""}. Vacaciones, situaciones largas y unidades con asignación fija fuera del análisis.</p>
    </div>,
    // 2. Ausentismo
    <div key="a">
      <Titulo k="Ausentismo" t={`${ROL_TXT[r.peor]}, la categoría más corta`} sub="Porcentaje de ausentismo por categoría y presentismo día por día (sin vacaciones)" />
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-semibold text-slate-700">Ausentismo por categoría</p>
          <BarrasH items={["chofer", "portavalor", "custodio"].map((k) => ({ etiqueta: ROL_TXT[k], valor: Math.round(r.porRol[k].pct * 10) / 10, detalle: prev && prev.nDias ? `período anterior ${n(prev.porRol[k].pct)}%` : "" }))} sufijo="%" etiquetaAncho={150} />
          {prev && prev.nDias ? <p className="mt-3 text-sm text-slate-600">Período anterior: {["chofer", "portavalor", "custodio"].map((k) => `${ROL_TXT[k]} ${n(prev.porRol[k].pct)}%`).join(" · ")}</p> : null}
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-slate-700">Presentismo por día</p>
          <LineaPresentismo puntos={r.serie} />
        </div>
      </div>
    </div>,
    // 3. Motivos
    <div key="m">
      <Titulo k="Motivos" t={r.motivos.length ? `${r.motivos[0][0]} es el motivo más frecuente` : "Motivos de ausencia"} sub="Personas-día por motivo en el período (sin vacaciones)" />
      {r.motivos.length ? <BarrasH items={r.motivos.slice(0, 8).map(([m, v]) => ({ etiqueta: m, valor: v }))} /> : <p className="text-slate-500">Sin ausencias en el período.</p>}
    </div>,
    // 4. Top 10
    <div key="t">
      <Titulo k="Personas" t="Los 10 que más faltaron" sub={`Días de ausencia en el período, sobre ${r.nDias} días con datos (sin vacaciones)`} />
      {r.top10.length ? <BarrasH items={r.top10.map((x) => ({ etiqueta: x.nombre, valor: x.veces, detalle: `${ROL_TXT[x.rol]} · ${x.principal}` }))} alto={22} /> : <p className="text-slate-500">Sin ausencias en el período.</p>}
    </div>,
    // 5. Flota y recorridos
    <div key="f">
      <Titulo k="Flota y recorridos" t={r.unidadesFuera.length ? `${r.unidadesFuera.length} unidad${r.unidadesFuera.length > 1 ? "es" : ""} fuera de servicio en el período` : "Flota completa en el período"} sub={r.diasFlota ? `Días fuera de servicio por unidad, sobre ${r.diasFlota} días con dato` : "Sin datos de flota"} />
      <div className="grid gap-6 md:grid-cols-[3fr_2fr]">
        <div>{r.unidadesFuera.length ? <BarrasH items={r.unidadesFuera.map((x) => ({ etiqueta: `Móvil ${x.u}`, valor: x.n, detalle: `${x.n} de ${r.diasFlota} días` }))} max={r.diasFlota} etiquetaAncho={130} /> : <p className="text-slate-500">Todas las unidades estuvieron operativas.</p>}</div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-600">Recorridos cubiertos</p>
          <p className="mt-2 text-4xl font-bold tabular-nums text-slate-900">{r.diasRec ? `${n(pct(r.completos, r.diasRec))}%` : "—"}</p>
          <p className="mt-1 text-sm text-slate-600">{r.diasRec ? `${r.completos} de ${r.diasRec} días se armaron los ${r.base} recorridos` : "Sin citaciones guardadas"}</p>
          {r.conMenos.length > 0 && <p className="mt-2 text-sm text-amber-800">Con menos: {r.conMenos.map((d) => fmtFecha(d.fecha).slice(0, 5)).join(", ")}</p>}
          {r.fijas.length > 0 && <p className="mt-3 text-xs text-slate-500">No incluye {r.fijas.map(([u, m]) => `${u} (${m})`).join(", ")}.</p>}
        </div>
      </div>
    </div>,
    // 6. Conclusiones
    <div key="c" className="flex h-full flex-col">
      <Titulo k="Cierre" t="Conclusiones y sugerencias" />
      {ia.estado === "listo" ? <div className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap text-base leading-relaxed text-slate-800">{ia.texto}</div>
        : ia.estado === "pensando" || ia.estado === "escribiendo" ? <div className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap text-base leading-relaxed text-slate-800">{ia.texto || "Redactando…"}</div>
        : (
          <div className="flex-1">
            <ul className="list-disc space-y-2 pl-5 text-base text-slate-800">{((textoCierre(r, prev, periodoTxt).find((s) => s.titulo === "Alertas") || { lineas: ["Sin datos en el período."] }).lineas).map((l, k) => <li key={k}>{l}</li>)}</ul>
            {onRedactar && <button onClick={onRedactar} className="mt-6 rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900">Redactar conclusiones con Claude</button>}
          </div>
        )}
    </div>,
  ];
  return (
    <div ref={caja} className="fixed inset-0 z-50 flex flex-col bg-slate-900" style={{ paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }} role="dialog" aria-label="Presentación del cierre">
      <div className="flex items-center justify-between gap-2 px-4 py-2 text-xs text-slate-300">
        <span>Diapositiva {i + 1} de {total} · usá las flechas del teclado</span>
        <div className="flex gap-2">
          <button onClick={pantallaCompleta} className="rounded border border-slate-600 px-2 py-1 hover:bg-slate-800">Pantalla completa</button>
          <button onClick={onCerrar} className="flex items-center gap-1 rounded border border-slate-600 px-2 py-1 hover:bg-slate-800"><X size={12} /> Cerrar</button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-2">
        <div className="relative flex aspect-[16/9] max-h-full w-full max-w-[1200px] flex-col overflow-hidden rounded-xl bg-white p-8 shadow-2xl md:p-10">
          <div className="min-h-0 flex-1 overflow-auto">{diapos[i]}</div>
          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-400">
            <span>Panel de Citación · {periodoTxt}</span>
            <span className="tabular-nums">{i + 1} / {total}</span>
          </div>
        </div>
      </div>
      <div className="flex items-center justify-center gap-3 pb-3">
        <button onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0} className="rounded-full border border-slate-600 px-4 py-1.5 text-sm text-white disabled:opacity-30">‹ Anterior</button>
        <div className="flex gap-1.5">{Array.from({ length: total }, (_, k) => <button key={k} onClick={() => setI(k)} aria-label={`Ir a la diapositiva ${k + 1}`} className={`h-2 w-2 rounded-full ${k === i ? "bg-white" : "bg-slate-600"}`} />)}</div>
        <button onClick={() => setI(Math.min(total - 1, i + 1))} disabled={i === total - 1} className="rounded-full border border-slate-600 px-4 py-1.5 text-sm text-white disabled:opacity-30">Siguiente ›</button>
      </div>
    </div>
  );
}

function CierrePeriodo({ data, desde, hasta, hoy, desdeAnt, hastaAnt, periodoTxt, onTexto }) {
  const r = resumenPeriodo(data, desde, hasta, hoy);
  const prev = resumenPeriodo(data, desdeAnt, hastaAnt, hoy);
  const sec = textoCierre(r, prev, periodoTxt);
  const plano = sec.map((s) => `${s.titulo.toUpperCase()}\n${s.lineas.map((l) => "- " + l).join("\n")}`).join("\n\n");
  const [copiado, setCopiado] = useState("");
  const [ia, setIa] = useState({ estado: "", texto: "" });
  const [hayIa, setHayIa] = useState(!!(window.claude && window.claude.use));
  const [presentando, setPresentando] = useState(false);
  const ctlRef = useRef(null);
  const areaRef = useRef(null);
  useEffect(() => { onTexto && onTexto(plano, ia.estado === "listo" ? ia.texto : ""); });
  useEffect(() => { setIa({ estado: "", texto: "" }); }, [desde, hasta]);
  const copiar = (txt) => {
    const ok = () => { setCopiado("Copiado."); setTimeout(() => setCopiado(""), 2000); };
    try { navigator.clipboard.writeText(txt).then(ok, () => { if (areaRef.current) { areaRef.current.hidden = false; areaRef.current.value = txt; areaRef.current.select(); } setCopiado("Seleccioné el texto: copialo con Ctrl+C."); }); }
    catch (e) { setCopiado("Seleccioné el texto: copialo con Ctrl+C."); }
  };
  const redactar = async () => {
    const sample = window.claude && window.claude.use ? await window.claude.use("sample") : null;
    if (!sample) { setHayIa(false); return; }
    const ctl = new AbortController(); ctlRef.current = ctl;
    setIa({ estado: "pensando", texto: "" });
    const prompt = `Sos un analista de operaciones de una empresa de transporte de caudales (camiones blindados). Con los datos de abajo, redactá en español rioplatense un cierre del período para el supervisor de operaciones: 1 párrafo de situación general, luego 3 a 5 conclusiones concretas y 2 o 3 sugerencias operativas (dotación por categoría y franja, taller, cobertura de recorridos, reparto de sábados). No inventes datos que no estén abajo; si un dato es estimado o falta, decilo. Las personas y unidades indicadas como "Fuera del análisis" ya están excluidas de los números: no las menciones ni hagas sugerencias sobre ellas. Sin títulos grandes ni emojis; usá viñetas simples para conclusiones y sugerencias. Máximo 250 palabras.

CIERRE AUTOMÁTICO:
${plano}

DATOS (JSON):
${JSON.stringify({ periodo: periodoTxt, actual: { ...r, fijas: undefined, excluidos: undefined }, anterior: prev && prev.nDias ? { presPct: prev.presPct, porRol: prev.porRol, flotaPct: prev.flotaPct } : null })}`;
    try {
      const { text } = await sample(prompt, { signal: ctl.signal, onText: ({ text: t }) => setIa({ estado: "escribiendo", texto: t }) });
      setIa({ estado: "listo", texto: text });
    } catch (e) {
      if (e && e.code === "cancelled") return setIa({ estado: e.text ? "listo" : "", texto: e.text || "" });
      if (e && (e.code === "not_granted" || e.code === "unavailable" || e.code === "capability_disabled")) { setHayIa(false); return setIa({ estado: "", texto: "" }); }
      setIa({ estado: "error", texto: e && e.code === "rate_limited" ? "Hay muchas consultas en curso: probá de nuevo en un rato." : "No se pudo redactar el cierre ahora. El cierre automático de arriba sigue disponible." });
    }
  };
  return (
    <section className="rounded-lg border border-slate-300 bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-slate-900">Cierre del período <span className="text-sm font-normal text-slate-600">{periodoTxt}</span></h3>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setPresentando(true)} disabled={!r.nDias} className="rounded-md border border-sky-700 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-40">Ver como presentación</button>
          <button onClick={() => copiar(plano)} className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"><Copy size={12} /> Copiar cierre</button>
          {hayIa && (ia.estado === "pensando" || ia.estado === "escribiendo"
            ? <button onClick={() => ctlRef.current && ctlRef.current.abort()} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">Detener</button>
            : <button onClick={redactar} disabled={!r.nDias} className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-40">{ia.estado === "listo" ? "Volver a redactar con Claude" : "Redactar cierre con Claude"}</button>)}
        </div>
      </div>
      {copiado && <p className="mb-1 text-xs text-emerald-700">{copiado}</p>}
      <textarea ref={areaRef} hidden readOnly rows={4} className="mb-2 w-full rounded border border-slate-300 p-1 font-mono text-[11px]" />
      <div className="grid gap-3 md:grid-cols-2">
        {sec.map((s) => (
          <div key={s.titulo} className={`min-w-0 ${s.titulo === "Alertas" ? "rounded-md border border-amber-300 bg-amber-50 p-2" : ""}`}>
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">{s.titulo}</p>
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-800">{s.lineas.map((l, i) => <li key={i}>{l}</li>)}</ul>
          </div>
        ))}
      </div>
      {ia.estado && (
        <div className="mt-3 rounded-md border border-violet-200 bg-violet-50 p-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-violet-900">Cierre redactado por Claude</p>
            {ia.estado === "listo" && <button onClick={() => copiar(ia.texto)} className="flex items-center gap-1 rounded border border-violet-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-violet-900"><Copy size={11} /> Copiar</button>}
          </div>
          {ia.estado === "pensando" ? <p className="text-xs text-violet-900">Pensando… (la primera vez te pide permiso para usar Claude)</p>
            : ia.estado === "error" ? <p className="text-xs text-red-700">{ia.texto}</p>
            : <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">{ia.texto}</p>}
        </div>
      )}
      {presentando && <Presentacion r={r} prev={prev} periodoTxt={periodoTxt} ia={ia} onRedactar={hayIa ? redactar : null} onCerrar={() => { try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {} setPresentando(false); }} />}
      <p className="mt-2 text-[10px] text-slate-500">El cierre se arma con el período elegido arriba. Las vacaciones no cuentan como ausencia. Quedan fuera del análisis las personas con una situación larga cargada (etiqueta ámbar) y las unidades con asignación fija. "Muchas faltas" = {UMBRAL_FALTAS} o más en el período. La comparación es contra el período anterior del mismo tipo.</p>
    </section>
  );
}

function IndicadoresTab({ data, persist }) {
  const hoy = todayISO();
  const [msgParte, setMsgParte] = useState(null);
  const [seguroBorrar, setSeguroBorrar] = useState(false);
  const [modo, setModo] = useState("p20");
  const claveHoy = (() => { const [a, m, d] = hoy.split("-").map(Number); if (modo === "p20" && d > 20) return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`; return `${a}-${String(m).padStart(2, "0")}`; })();
  const [clave, setClave] = useState(claveHoy);
  const opcionesPeriodo = Array.from({ length: 8 }, (_, i) => { const [a, m] = claveHoy.split("-").map(Number); const t = a * 12 + (m - 1) - i; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; });
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const nombrePeriodo = (k) => { const [a, m] = k.split("-").map(Number); const [d, h] = rangoPeriodo(modo, k); return modo === "mes" ? `${MESES[m - 1]} ${a}` : `${fmtFecha(d)} al ${fmtFecha(h)}`; };
  const [desde, hasta] = rangoPeriodo(modo, clave);
  const claveAnt = (() => { const [a, m] = clave.split("-").map(Number); const t = a * 12 + (m - 1) - 1; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; })();
  const rangoAnt = rangoPeriodo(modo, claveAnt);
  const cierreRef = useRef({ a: "", b: "" });
  const rolTxt = { chofer: "Choferes", portavalor: "Portavalores", custodio: "Custodios" };

  // --- días hábiles: con citación guardada y/o con parte de ausentismo cargado (el parte manda en los ausentes) ---
  const partes = data.partes || {};
  // solo días que ya pasaron o de hoy: una citación de mañana todavía no es una falta
  const armarDias = (d0, h0) => [...new Set([...data.citaciones.map((c) => c.fecha), ...Object.keys(partes)])].filter((f) => f >= d0 && f <= h0 && f <= hoy).sort().map((f) => {
    const cit = data.citaciones.find((c) => c.fecha === f);
    const c = cit || { fecha: f, filas: [], retenes: [], sinCitacion: true };
    const base = cit ? cit.snap || fotoEstimada(data, cit) : null;
    const pd = parteDelDia(data, f);
    const foto = pd ? fotoDesdeParte(data, f, pd, base) : base;
    return { c, fecha: f, foto, rec: cit ? recorridosDia(cit) : null };
  });
  const dias = armarDias(desde, hasta);
  const diasAnt = armarDias(rangoAnt[0], rangoAnt[1]);
  const nDias = dias.length;
  const ausDe = (foto, rol) => Object.values(foto.aus[rol] || {}).reduce((a, b) => a + b, 0);
  const dotTot = (foto) => foto.dot.chofer + foto.dot.portavalor + foto.dot.custodio;
  const ausTot = (foto) => ausDe(foto, "chofer") + ausDe(foto, "portavalor") + ausDe(foto, "custodio");
  const resumenDe = (sinVac) => ["chofer", "portavalor", "custodio"].map((r) => {
    const mot = {};
    dias.forEach((d) => Object.entries(d.foto.aus[r] || {}).forEach(([k, v]) => { if (sinVac && k === "Vacaciones") return; mot[k] = (mot[k] || 0) + v; }));
    const dot = dias.reduce((a, d) => a + d.foto.dot[r], 0), aus = Object.values(mot).reduce((a, b) => a + b, 0);
    return { r, dotProm: nDias ? Math.round((dot / nDias) * 10) / 10 : 0, ausProm: nDias ? Math.round((aus / nDias) * 10) / 10 : 0, ausPct: pct(aus, dot), mot };
  });
  const resumenRol = resumenDe(false);
  const [conVacCat, setConVacCat] = useState(false);
  const sinVacCat = !conVacCat;
  const resumenCat = resumenDe(sinVacCat);
  const presPct = pct(dias.reduce((a, d) => a + dotTot(d.foto) - ausTot(d.foto), 0), dias.reduce((a, d) => a + dotTot(d.foto), 0));
  const peor = [...resumenDe(true)].sort((a, b) => b.ausPct - a.ausPct)[0]; // sin contar vacaciones
  const motivosUsados = [...MOTIVOS_ORDEN.filter((m) => resumenRol.some((x) => x.mot[m])), ...[...new Set(resumenRol.flatMap((x) => Object.keys(x.mot)))].filter((m) => !MOTIVOS_ORDEN.includes(m))];
  // ausentes con nombre y apellido, por categoría: cuántos días faltó en el período y por qué
  const ausentesRol = { chofer: {}, portavalor: {}, custodio: {} };
  dias.forEach((d) => (d.foto.quienes || []).forEach(([id, nombre, rol, m]) => {
    if (!ausentesRol[rol]) return;
    const x = (ausentesRol[rol][id] = ausentesRol[rol][id] || { id, nombre, dias: 0, mot: {}, fechas: [] });
    x.dias++; x.mot[m] = (x.mot[m] || 0) + 1; x.fechas.push(d.fecha);
  }));
  const listaAus = (rol) => Object.values(ausentesRol[rol]).sort((a, b) => b.dias - a.dias || a.nombre.localeCompare(b.nombre));
  // la misma lista sin los días de vacaciones (para la tabla por categoría con "Sin vacaciones")
  const listaAusCat = (rol) => (!sinVacCat ? listaAus(rol) : Object.values(ausentesRol[rol]).map((a) => {
    const vacF = new Set(dias.filter((d) => (d.foto.quienes || []).some((q) => q[0] === a.id && q[3] === "Vacaciones")).map((d) => d.fecha));
    const mot = Object.fromEntries(Object.entries(a.mot).filter(([m]) => m !== "Vacaciones"));
    return { ...a, mot, dias: a.dias - (a.mot.Vacaciones || 0), fechas: a.fechas.filter((f) => !vacF.has(f)) };
  }).filter((a) => a.dias > 0).sort((a, b) => b.dias - a.dias || a.nombre.localeCompare(b.nombre)));
  const [conVacDia, setConVacDia] = useState(false);
  const ausDia = (foto, rol) => Object.entries(foto.aus[rol] || {}).reduce((a, [m, n]) => a + (!conVacDia && m === "Vacaciones" ? 0 : n), 0);
  const ausTotDia = (foto) => ausDia(foto, "chofer") + ausDia(foto, "portavalor") + ausDia(foto, "custodio");
  const motivosCat = motivosUsados.filter((m) => !(sinVacCat && m === "Vacaciones"));
  const [abierto, setAbierto] = useState("");
  const fijas = data.unidadesFijas || {};
  const [nuevaFija, setNuevaFija] = useState({ u: "", m: "" });
  const agregarFija = () => { const u = nuevaFija.u, m = nuevaFija.m.trim(); if (!u || !m) return; persist((prev) => ({ ...prev, unidadesFijas: { ...(prev.unidadesFijas || {}), [u]: m } })); setNuevaFija({ u: "", m: "" }); };
  const quitarFija = (u) => persist((prev) => { const f = { ...(prev.unidadesFijas || {}) }; delete f[u]; return { ...prev, unidadesFijas: f }; });
  // situación cargada en el panel para quien hoy está fuera (ej. "Procesado", "Licencia psiquiatrica"): se marca en la estadística
  const porIdInd = Object.fromEntries(data.personal.map((p) => [p.id, p]));
  const situacion = (id) => {
    const p = porIdInd[id];
    if (!p || presenteEn(p, hoy) || p.estado === "Vacaciones" || !p.nota) return "";
    return estadoEfectivo(p, hoy, "Presente") !== "Presente" ? p.nota.trim() : "";
  };
  const Marca = ({ id }) => { const t = situacion(id); return t ? <span className="ml-1 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900" title="Situación cargada en el panel">{t}</span> : null; };
  // los 10 que más faltan en el período (por defecto sin contar vacaciones)
  const [conVac, setConVac] = useState(false);
  const top10 = ["chofer", "portavalor", "custodio"].flatMap((r) => Object.values(ausentesRol[r]).map((a) => {
    const mot = Object.entries(a.mot).filter(([m]) => conVac || m !== "Vacaciones");
    const veces = mot.reduce((t, [, n]) => t + n, 0);
    const principal = mot.sort((x, y) => y[1] - x[1])[0];
    return { ...a, rol: r, veces, principal: principal ? principal[0] : "", motivos: mot };
  })).filter((a) => a.veces > 0).sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre)).slice(0, 10);
  const [diaAbierto, setDiaAbierto] = useState("");
  const estimados = dias.filter((d) => d.foto.estimada && d.foto.fuente !== "parte").length;
  const conParte = dias.filter((d) => d.foto.fuente === "parte").length;

  // --- vacaciones: % de días-persona de vacaciones sobre la dotación (aparte del presentismo) ---
  const ROLES_VAC = ["chofer", "portavalor", "custodio"];
  const vacDe = (ds) => {
    const r = {}; let vT = 0, dT = 0;
    ROLES_VAC.forEach((rol) => {
      const v = ds.reduce((a, d) => a + ((d.foto.aus[rol] || {}).Vacaciones || 0), 0);
      const dt = ds.reduce((a, d) => a + (d.foto.dot[rol] || 0), 0);
      r[rol] = { v, pct: pct(v, dt), prom: ds.length ? Math.round((v / ds.length) * 10) / 10 : 0 };
      vT += v; dT += dt;
    });
    r.tot = { v: vT, pct: pct(vT, dT), prom: ds.length ? Math.round((vT / ds.length) * 10) / 10 : 0 };
    return r;
  };
  const vac = vacDe(dias);
  const vacAnt = diasAnt.length ? vacDe(diasAnt) : null;
  const difTxt = (a, b) => { const d = Math.round((a - b) * 10) / 10; return d === 0 ? "igual que el anterior" : `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toLocaleString("es-AR")} pts vs anterior`; };
  // lo que viene: vacaciones ya cargadas para el período siguiente al actual
  const claveSig = (() => { const [a, m] = claveHoy.split("-").map(Number); const t = a * 12 + m; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; })();
  const [sigD, sigH] = rangoPeriodo(modo, claveSig);
  const proxVac = (() => {
    const habiles = [];
    for (let f = sigD; f <= sigH; f = sumarDias(f, 1)) if (esHabil(f)) habiles.push(f);
    const porRol = {}; const porDia = {};
    ROLES_VAC.forEach((rol) => { porRol[rol] = { dot: 0, diasP: 0, personas: [], pico: 0, picoF: "" }; });
    data.personal.forEach((p) => {
      if (!porRol[p.rol]) return;
      porRol[p.rol].dot++;
      const rs = [...(p.vacs || [])];
      if (p.estado === "Vacaciones" && p.desde && p.hasta) rs.push({ desde: p.desde, hasta: p.hasta });
      const fs = habiles.filter((f) => rs.some((v) => f >= v.desde && f <= v.hasta));
      if (!fs.length) return;
      porRol[p.rol].diasP += fs.length;
      porRol[p.rol].personas.push({ id: p.id, nombre: p.nombre.trim(), desde: fs[0], hasta: fs[fs.length - 1], dias: fs.length, prioridad: p.prioridad });
      fs.forEach((f) => { porDia[p.rol + f] = (porDia[p.rol + f] || 0) + 1; });
    });
    ROLES_VAC.forEach((rol) => {
      const x = porRol[rol];
      habiles.forEach((f) => { if ((porDia[rol + f] || 0) > x.pico) { x.pico = porDia[rol + f]; x.picoF = f; } });
      x.pct = pct(x.diasP, x.dot * habiles.length);
      x.personas.sort((a, b) => a.desde.localeCompare(b.desde) || a.nombre.localeCompare(b.nombre));
    });
    const dTot = ROLES_VAC.reduce((a, r) => a + porRol[r].dot, 0) * habiles.length;
    return { habiles: habiles.length, porRol, pct: pct(ROLES_VAC.reduce((a, r) => a + porRol[r].diasP, 0), dTot), personas: ROLES_VAC.reduce((a, r) => a + porRol[r].personas.length, 0) };
  })();
  const PICO_ALERTA = { chofer: 3, portavalor: 3, custodio: 4 };

  // --- flota (sin las unidades con asignación fija, ej. Planta Herrera) ---
  const diasFlota = dias.filter((d) => d.foto.noOp);
  const nFijasT = data.flota.filter((u) => fijas[u.numero]).length;
  const flotaPct = pct(diasFlota.reduce((a, d) => a + d.foto.flota - nFijasT - Object.keys(d.foto.noOp).filter((u) => !fijas[u]).length, 0), diasFlota.reduce((a, d) => a + d.foto.flota - nFijasT, 0));
  const diasFuera = {};
  diasFlota.forEach((d) => Object.entries(d.foto.noOp).forEach(([u, e0]) => { const e = e0 === "En taller" || e0 === "Sin dato" ? "Taller" : e0; const x = (diasFuera[u] = diasFuera[u] || { dias: 0, motivos: {} }); x.dias++; x.motivos[e] = (x.motivos[e] || 0) + 1; }));
  const unidadesFuera = Object.entries(diasFuera).sort((a, b) => b[1].dias - a[1].dias || a[0].localeCompare(b[0], undefined, { numeric: true }));

  // --- recorridos ---
  const diasRec = dias.filter((d) => d.rec);
  const con19 = diasRec.filter((d) => d.rec.total === RECORRIDOS_BASE.length && !d.rec.quitados.length).length;
  const menos = diasRec.filter((d) => d.rec.total < RECORRIDOS_BASE.length).length;
  const mas = diasRec.filter((d) => d.rec.total > RECORRIDOS_BASE.length).length;

  // --- equidad sábados y feriados ---
  const sab = data.sabados || normSabados(null);
  const porLeg = {};
  data.personal.forEach((p) => { const l = legajoDe(p); if (l) porLeg[l] = p; });
  const diasExtra = Object.keys(sab.hist).filter((f) => f >= desde && f <= hasta).sort();
  const anotoEnPeriodo = new Set(diasExtra.flatMap((f) => [...sab.hist[f].t, ...sab.hist[f].a, ...(sab.anot[f] || [])]));
  const reparto = [...anotoEnPeriodo].filter((l) => porLeg[l]).map((l) => ({ l, p: porLeg[l], n: diasExtra.filter((f) => sab.hist[f].t.includes(l)).length }))
    .sort((a, b) => b.n - a.n || a.p.nombre.localeCompare(b.p.nombre));
  const maxN = reparto.length ? reparto[0].n : 0, minN = reparto.length ? reparto[reparto.length - 1].n : 0;
  const st = statsSabados(sab.hist, sumarDias(hoy, 1));
  const histFechas = Object.keys(sab.hist).filter((f) => f <= hoy);
  const ultimosAnot = new Set(histFechas.sort().slice(-8).flatMap((f) => [...sab.hist[f].t, ...sab.hist[f].a]));
  const esperando = [...ultimosAnot].filter((l) => porLeg[l]).map((l) => ({ l, p: porLeg[l], ultimo: (st[l] && st[l].ultimo) || "", sin: st[l] && st[l].ultimo ? histFechas.filter((f) => f > st[l].ultimo).length : Infinity }))
    .sort((a, b) => (a.ultimo === b.ultimo ? a.p.nombre.localeCompare(b.p.nombre) : a.ultimo < b.ultimo ? -1 : 1)).slice(0, 12);
  const conDato = diasExtra.filter((f) => Array.isArray(sab.hist[f].na));
  const soloAnot = conDato.filter((f) => !sab.hist[f].na.length).length;

  // --- parte de ausentismo ---
  const subirParte = async (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = "";
    if (!file) return;
    try {
      const { dias: nuevos, avisos } = leerPartes(await leerLibroXlsx(file));
      const fs = Object.keys(nuevos).sort();
      if (!fs.length) return setMsgParte({ ok: false, t: "No encontré hojas con Legajo y Motivo en ese archivo." });
      const porLeg = {};
      data.personal.forEach((p) => { const l = legajoDe(p); if (l) porLeg[l] = p; });
      const fuera = [...new Set(fs.flatMap((f) => nuevos[f].filter((x) => !porLeg[x[0]]).map((x) => `${x[1] || x[0]}`)))];
      persist((prev) => ({ ...prev, partes: { ...(prev.partes || {}), ...nuevos } }));
      const total = fs.reduce((a, f) => a + nuevos[f].length, 0);
      setMsgParte({ ok: true, t: `Se cargó el parte de "${file.name}": ${fs.length} día(s), del ${fmtFecha(fs[0])} al ${fmtFecha(fs[fs.length - 1])}, ${total} ausencias.` + (fuera.length ? ` No están en Personal (se cuentan por su categoría del parte): ${fuera.join(", ")}.` : "") + (avisos.length ? " " + avisos.join(" ") : "") });
    } catch (err) { setMsgParte({ ok: false, t: err.message || "No pude leer el archivo." }); }
  };
  const borrarPartes = () => persist((prev) => { const pt = { ...(prev.partes || {}) }; Object.keys(pt).forEach((f) => { if (f >= desde && f <= hasta) delete pt[f]; }); return { ...prev, partes: pt }; });

  // --- exportar el parte de ausentismo del período (mismo formato que el parte: una hoja por día + DATOS) ---
  const exportarParte = () => {
    const porLeg = {};
    data.personal.forEach((p) => { const l = legajoDe(p); if (l) porLeg[l] = p; });
    const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    if (!dias.length) return setMsgParte({ ok: false, t: "No hay días con datos en el período elegido." });
    const hojas = dias.map(({ fecha, foto }) => {
      let filas;
      if (partes[fecha]) {
        filas = parteDelDia(data, fecha).map(([l, nombre, serv, m, obs]) => {
          const p = porLeg[l];
          return { legajo: l, nombre: nombre || (p ? p.nombre.trim() : ""), servicio: serv || (p ? SERVICIO_DE_ROL[p.rol] : ""), motivo: m, obs };
        });
      } else {
        filas = (foto.quienes || []).map(([id, nombre, rol, m]) => {
          const p = porId[id];
          const leg = p ? legajoDe(p) : String(id).replace(/^leg/, "");
          return { legajo: leg, nombre: p ? p.nombre.trim() : nombre, servicio: SERVICIO_DE_ROL[rol] || rol, motivo: MOTIVO_PARTE_DE_ESTADO[m] || m, obs: p && p.nota && m !== "Vacaciones" && estadoEfectivo(p, fecha, "Presente") === m ? p.nota : "" };
        });
      }
      const ord = { "Chofer con Firma": 0, "Chofer de Camión Blindado": 1, "Custodio de Unidad Blindada": 2 };
      if (!partes[fecha]) filas.sort((a, b) => (ord[a.servicio] ?? 9) - (ord[b.servicio] ?? 9) || a.nombre.localeCompare(b.nombre));
      return { nombre: `${fecha.slice(8, 10)}-${fecha.slice(5, 7)}`, matriz: hojaParteDia(fecha, filas) };
    });
    const datosM = [["Legajo", "CATEGORIA", "Empleado", "", "Motivo", "Codigo"]];
    const pers = [...data.personal].filter((p) => SERVICIO_DE_ROL[p.rol]).sort((a, b) => a.nombre.localeCompare(b.nombre));
    const motivos = Object.entries(CODIGO_MOTIVO);
    for (let i = 0; i < Math.max(pers.length, motivos.length); i++) {
      const p = pers[i], mo = motivos[i];
      const l = p ? legajoDe(p) : "";
      datosM.push([p ? (/^\d+$/.test(l) ? Number(l) : l) : "", p ? SERVICIO_DE_ROL[p.rol] : "", p ? p.nombre.trim() : "", "", mo ? mo[0] : "", mo ? mo[1] : ""]);
    }
    hojas.push({ nombre: "DATOS", matriz: datosM });
    const cierreHoja = [["Cierre del período " + nombrePeriodo(clave)], ...String(cierreRef.current.a || "").split("\n").map((l) => [l])];
    if (cierreRef.current.b) cierreHoja.push([""], ["CIERRE REDACTADO POR CLAUDE"], ...cierreRef.current.b.split("\n").map((l) => [l]));
    hojas.push({ nombre: "Cierre", matriz: cierreHoja });
    const [d1, h1] = [desde, hasta].map((f) => f.split("-").reverse().join("-"));
    const nombre = `Parte de Ausentismo ${d1} al ${h1}`;
    const sinParte = dias.filter((d) => !partes[d.fecha]).length;
    setMsgParte({ ok: true, t: `Preparando "${nombre}.xlsx"...` });
    descargarLibro(nombre, hojas)
      .then((r) => setMsgParte(r === "declinado" ? { ok: false, t: `No se guardó "${nombre}.xlsx".` } : r === "error" ? { ok: false, t: "No se pudo descargar el Excel desde acá." } : { ok: true, t: `Se generó "${nombre}.xlsx" con ${dias.length} día(s)` + (sinParte ? `; ${sinParte} sin parte cargado salen con los datos del panel.` : ".") }))
      .catch(() => setMsgParte({ ok: false, t: "No se pudo generar el Excel." }));
  };

  const th = "px-2 py-1.5";
  const td = "px-2 py-1";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs">
        <div className="flex gap-1" role="radiogroup" aria-label="Tipo de período">
          {[["p20", "Del 19 al 20"], ["mes", "Mes calendario"]].map(([k, l]) => (
            <button key={k} role="radio" aria-checked={modo === k} onClick={() => { setModo(k); }} className={`rounded-full border px-3 py-1 font-semibold ${modo === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{l}</button>
          ))}
        </div>
        <label className="font-semibold text-slate-700">Período
          <select id="ind-periodo" value={opcionesPeriodo.includes(clave) ? clave : claveHoy} onChange={(e) => setClave(e.target.value)} className={inputCls + " mt-0.5 block w-56"}>
            {opcionesPeriodo.map((k) => <option key={k} value={k}>{nombrePeriodo(k)}</option>)}
          </select>
        </label>
        <span className="text-slate-600">{nDias} día{nDias === 1 ? "" : "s"} hábil{nDias === 1 ? "" : "es"} con datos ({conParte} con parte de ausentismo) · {diasExtra.length} sábado{diasExtra.length === 1 ? "" : "s"}/feriado{diasExtra.length === 1 ? "" : "s"}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
        <label className="cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-semibold hover:bg-slate-100">
          Adjuntar parte de ausentismo (.xlsx)
          <input type="file" accept=".xlsx" className="hidden" onChange={subirParte} />
        </label>
        <button onClick={exportarParte} className="rounded-md bg-slate-800 px-3 py-1.5 font-semibold text-white hover:bg-slate-900">Exportar parte de ausentismo</button>
        {conParte > 0 && (seguroBorrar ? (
          <span className="flex items-center gap-1"><span className="font-semibold text-red-700">¿Borrar los {conParte} partes de este período?</span>
            <button onClick={() => { borrarPartes(); setSeguroBorrar(false); }} className="rounded border border-red-600 bg-red-600 px-2 py-0.5 font-semibold text-white">Sí</button>
            <button onClick={() => setSeguroBorrar(false)} className="rounded border border-slate-300 bg-white px-2 py-0.5">No</button></span>
        ) : <button onClick={() => setSeguroBorrar(true)} className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 font-semibold text-red-700">Borrar partes del período</button>)}
        <span className="text-slate-600">El parte reemplaza los ausentes de cada día que trae (una hoja por día). Si un día ya tenía parte, se pisa con el nuevo.</span>
        {msgParte && <p className={`w-full ${msgParte.ok ? "text-emerald-700" : "text-red-700"}`}>{msgParte.t}</p>}
      </div>
      {estimados > 0 && <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">{estimados} día{estimados > 1 ? "s" : ""} se guardaron antes de que existiera este tablero (marcados EST.). Para esos días, ausentes = personal que no figura en la planilla, y unidades fuera = móviles que no figuran en la planilla (puede incluir alguna que estaba operativa pero no se usó); ninguno tiene motivo. Desde ahora, cada citación que confirmás guarda los datos completos.</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tarjeta titulo="Presentismo" valor={nDias ? `${presPct.toLocaleString("es-AR")}%` : "—"} detalle={`Personal presente sobre la dotación (${data.personal.length} personas)`} />
        <Tarjeta titulo="Vacaciones del período" valor={nDias ? `${vac.tot.pct.toLocaleString("es-AR")}%` : "—"} detalle={nDias ? `≈ ${vac.tot.prom.toLocaleString("es-AR")} personas por día · ${vacAnt ? difTxt(vac.tot.pct, vacAnt.tot.pct) + ` (${vacAnt.tot.pct.toLocaleString("es-AR")}%)` : "sin datos del período anterior"}` : ""} />
        <Tarjeta titulo="Categoría más corta" valor={nDias && peor ? rolTxt[peor.r] : "—"} detalle={nDias && peor ? `${peor.ausPct.toLocaleString("es-AR")}% de ausentismo (sin vacaciones)` : ""} alerta={nDias && peor && peor.ausPct >= 10} />
        <Tarjeta titulo="Flota operativa" valor={nDias ? `${flotaPct.toLocaleString("es-AR")}%` : "—"} detalle={`Unidades operativas sobre ${data.flota.length - nFijasT}${nFijasT ? ` (sin ${Object.keys(fijas).join(" y ")}, asignación fija)` : ""}`} />
        {(() => {
          const base = RECORRIDOS_BASE.length;
          const cumpl = diasRec.length ? pct(diasRec.filter((d) => d.rec.total >= base && !d.rec.quitados.length).length, diasRec.length) : 0;
          const diasMenos = diasRec.filter((d) => d.rec.total < base || d.rec.quitados.length);
          const alerta = diasRec.length && cumpl < 100;
          const Chip = ({ color, texto, n, tip }) => (
            <span className="flex items-center gap-1 text-[11px] text-slate-700" title={tip}><span className={`inline-block h-2 w-2 rounded-full ${color}`} />{texto}: <b className="tabular-nums text-slate-900">{n}</b></span>
          );
          return (
            <div className={`rounded-lg border bg-white p-3 ${alerta ? "border-amber-400" : "border-slate-200"}`}>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Recorridos cubiertos</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{diasRec.length ? `${cumpl.toLocaleString("es-AR")}%` : "—"}</p>
              <p className="mt-0.5 text-[11px] text-slate-600">{diasRec.length ? `${con19} de ${diasRec.length} días se armaron los ${base} recorridos` : "Sin citaciones guardadas en el período"}</p>
              {diasRec.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                  <Chip color="bg-emerald-600" texto="Completos" n={con19} tip={`Días con los ${base} recorridos`} />
                  <Chip color="bg-amber-500" texto="Con menos" n={menos} tip="Días en que hubo que sacar recorridos" />
                  <Chip color="bg-sky-600" texto="Con más" n={mas} tip="Días con recorridos adicionales o servicios especiales" />
                </div>
              )}
              {diasMenos.length > 0 && (
                <div className="mt-1.5 border-t border-slate-100 pt-1 text-[11px] text-amber-900">
                  {diasMenos.map((d) => <p key={d.fecha}>{fmtFecha(d.fecha).slice(0, 5)}: {d.rec.total} recorridos{d.rec.quitados.length ? ` (se ${d.rec.quitados.length > 1 ? "sacaron los" : "sacó el"} ${d.rec.quitados.join(", ")})` : ""}</p>)}
                </div>
              )}
              <p className="mt-1 text-[10px] text-slate-500">Solo días con citación guardada. Base: {base} recorridos.</p>
            </div>
          );
        })()}
      </div>

      <section>
        <h3 className="mb-1 text-sm font-bold text-slate-800">Vacaciones</h3>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="min-w-0 overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <p className="border-b border-slate-100 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">Por categoría en el período</p>
            {!nDias ? <p className="p-3 text-center text-xs text-slate-500">Sin días con datos en el período.</p> : (
              <table className="w-full text-xs">
                <thead className="text-left text-[11px] text-slate-500"><tr><th className={th}>Categoría</th><th className={th + " text-right"}>% de vacaciones</th><th className={th + " text-right"}>Personas por día</th><th className={th + " text-right"}>Días-persona</th><th className={th + " text-right"}>Período anterior</th></tr></thead>
                <tbody>
                  {[...ROLES_VAC, "tot"].map((r) => (
                    <tr key={r} className={`border-t border-slate-100 ${r === "tot" ? "font-bold" : ""}`}>
                      <td className={td + " font-semibold"}>{r === "tot" ? "Total" : rolTxt[r]}</td>
                      <td className={td + " text-right tabular-nums"}>{vac[r].pct.toLocaleString("es-AR")}%</td>
                      <td className={td + " text-right tabular-nums"}>{vac[r].prom.toLocaleString("es-AR")}</td>
                      <td className={td + " text-right tabular-nums"}>{vac[r].v}</td>
                      <td className={td + " text-right tabular-nums text-slate-600"}>{vacAnt ? <>{vacAnt[r].pct.toLocaleString("es-AR")}% <span className={vac[r].pct > vacAnt[r].pct ? "text-amber-700" : "text-emerald-700"}>{vac[r].pct === vacAnt[r].pct ? "=" : vac[r].pct > vacAnt[r].pct ? "▲" : "▼"}</span></> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500">Días-persona de vacaciones sobre la dotación de cada día hábil con datos. No cambia el presentismo. Período anterior: {fmtFecha(rangoAnt[0])} al {fmtFecha(rangoAnt[1])}.</p>
          </div>
          <div className="min-w-0 overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <p className="border-b border-slate-100 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">Lo que viene: {nombrePeriodo(claveSig)}</p>
            {!proxVac.personas ? <p className="p-3 text-center text-xs text-slate-500">No hay vacaciones cargadas para ese período.</p> : (
              <table className="w-full text-xs">
                <thead className="text-left text-[11px] text-slate-500"><tr><th className={th}>Categoría</th><th className={th + " text-right"}>Personas</th><th className={th + " text-right"}>% previsto</th><th className={th}>Pico (mismo día)</th></tr></thead>
                <tbody>
                  {ROLES_VAC.map((r) => { const x = proxVac.porRol[r]; const alerta = x.pico >= PICO_ALERTA[r]; return (
                    <React.Fragment key={r}>
                      <tr className="border-t border-slate-100">
                        <td className={td + " font-semibold"}>{x.personas.length ? <button onClick={() => setAbierto(abierto === "vac" + r ? "" : "vac" + r)} className="font-semibold underline decoration-dotted" aria-expanded={abierto === "vac" + r}>{rolTxt[r]}</button> : rolTxt[r]}</td>
                        <td className={td + " text-right tabular-nums"}>{x.personas.length}</td>
                        <td className={td + " text-right tabular-nums"}>{x.pct.toLocaleString("es-AR")}%</td>
                        <td className={td}>{x.pico ? <span className={alerta ? "rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900" : ""}>{x.pico} el {fmtFecha(x.picoF).slice(0, 5)}{alerta ? " · revisar" : ""}</span> : "—"}</td>
                      </tr>
                      {abierto === "vac" + r && x.personas.map((pp) => (
                        <tr key={pp.id} className="bg-slate-50 text-slate-700">
                          <td className={td + " pl-5"} colSpan={2}>{pp.nombre}{pp.prioridad && <span className="ml-1 rounded bg-violet-100 px-1 text-[10px] font-semibold text-violet-900">A</span>}</td>
                          <td className={td + " tabular-nums"} colSpan={2}>{fmtFecha(pp.desde).slice(0, 5)} al {fmtFecha(pp.hasta).slice(0, 5)} · {pp.dias} día{pp.dias === 1 ? "" : "s"} hábil{pp.dias === 1 ? "" : "es"}</td>
                        </tr>
                      ))}
                    </React.Fragment>
                  ); })}
                </tbody>
              </table>
            )}
            <p className="border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500">{proxVac.habiles} días hábiles. Sale de las vacaciones cargadas en el panel; tocá la categoría para ver quiénes. Se marca el pico si se juntan {PICO_ALERTA.chofer}+ choferes o portavalores, o {PICO_ALERTA.custodio}+ custodios el mismo día.</p>
          </div>
        </div>
      </section>

      <section>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-800">Los 10 que más faltan en el período</h3>
          <label className="flex items-center gap-1 text-xs text-slate-700"><input id="ind-convac" type="checkbox" checked={conVac} onChange={(e) => setConVac(e.target.checked)} /> Contar vacaciones</label>
        </div>
        {!top10.length ? <p className="rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600">No hay ausencias {conVac ? "" : "(sin contar vacaciones) "}en este período.</p> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600"><tr><th className="px-2 py-1.5">#</th><th className="px-2 py-1.5">Apellido y nombre</th><th className="px-2 py-1.5">Categoría</th><th className="px-2 py-1.5">Veces que faltó</th><th className="px-2 py-1.5">Motivos</th></tr></thead>
              <tbody>
                {top10.map((a, i) => (
                  <tr key={a.nombre + a.rol} className="border-t border-slate-100">
                    <td className="px-2 py-1 tabular-nums text-slate-500">{i + 1}</td>
                    <td className="px-2 py-1 font-semibold">{a.nombre}<Marca id={a.id} /></td>
                    <td className="px-2 py-1">{(ROLES.find((r) => r.key === a.rol) || {}).uno}</td>
                    <td className="px-2 py-1">
                      <div className="flex items-center gap-2" title={`${a.veces} de ${nDias} días`}>
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-sky-700" style={{ width: Math.min(100, (a.veces / Math.max(1, top10[0].veces)) * 100) + "%" }} /></div>
                        <span className="tabular-nums font-bold text-slate-900">{a.veces}</span><span className="text-slate-500">de {nDias}</span>
                      </div>
                    </td>
                    <td className="px-2 py-1 text-slate-700">{a.motivos.map(([m, n]) => (a.motivos.length > 1 ? `${m} (${n})` : m)).join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500">Cuenta los días hábiles del período en que figura ausente{conVac ? "" : ", sin contar vacaciones"}. En los días EST. el motivo es "Sin dato".</p>
          </div>
        )}
      </section>

      <section>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-800">Ausentismo por categoría{sinVacCat ? " (sin vacaciones)" : ""}</h3>
          <label className="flex items-center gap-1 text-xs text-slate-700"><input id="ind-convac-cat" type="checkbox" checked={conVacCat} onChange={(e) => setConVacCat(e.target.checked)} /> Contar vacaciones</label>
        </div>
        {!nDias ? <p className="rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600">No hay citaciones guardadas en este período.</p> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600">
                <tr><th className={th}>Categoría</th><th className={th}>Dotación</th><th className={th}>Ausentes por día</th><th className={th}>Ausentismo</th>{motivosCat.map((m) => <th key={m} className={th}>{m}</th>)}</tr>
              </thead>
              <tbody>
                {resumenCat.map((x) => [
                  <tr key={x.r} className="border-t border-slate-100">
                    <td className={td + " font-semibold"}>
                      <button onClick={() => setAbierto(abierto === x.r ? "" : x.r)} aria-expanded={abierto === x.r} className="flex items-center gap-1 text-left font-semibold text-sky-800 underline decoration-dotted underline-offset-2">
                        {abierto === x.r ? "▾" : "▸"} {rolTxt[x.r]}
                      </button>
                    </td>
                    <td className={td + " tabular-nums"}>{x.dotProm.toLocaleString("es-AR")}</td>
                    <td className={td + " tabular-nums"}>{x.ausProm.toLocaleString("es-AR")}</td>
                    <td className={td}><Medidor valor={x.ausPct} etiqueta={`${rolTxt[x.r]}: ${x.ausPct}% de ausentismo`} /></td>
                    {motivosCat.map((m) => <td key={m} className={td + " tabular-nums"}>{x.mot[m] || ""}</td>)}
                  </tr>,
                  abierto === x.r && (
                    <tr key={x.r + "-det"} className="bg-slate-50/70">
                      <td colSpan={4 + motivosCat.length} className="px-2 py-2">
                        {!listaAusCat(x.r).length ? <p className="text-slate-500">Sin ausentes en el período.</p> : (
                          <table className="w-full text-xs">
                            <thead className="text-left text-[11px] text-slate-500"><tr><th className="px-2 py-1">Apellido y nombre</th><th className="px-2 py-1">Días ausente</th><th className="px-2 py-1">Motivo</th><th className="px-2 py-1">Días</th></tr></thead>
                            <tbody>
                              {listaAusCat(x.r).map((a) => (
                                <tr key={a.nombre} className="border-t border-slate-200">
                                  <td className="px-2 py-1 font-semibold">{a.nombre}<Marca id={a.id} /></td>
                                  <td className="px-2 py-1 tabular-nums">{a.dias} de {nDias}</td>
                                  <td className="px-2 py-1">{Object.entries(a.mot).map(([m, n]) => (Object.keys(a.mot).length > 1 ? `${m} (${n})` : m)).join(" · ")}</td>
                                  <td className="px-2 py-1 text-slate-600">{a.fechas.length === nDias ? "todo el período" : a.fechas.map((f) => f.slice(8, 10) + "/" + f.slice(5, 7)).join(", ")}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </td>
                    </tr>
                  ),
                ])}
              </tbody>
            </table>
            <p className="border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500">Tocá una categoría para ver los ausentes con nombre y apellido. Los motivos se cuentan en personas-día (una persona ausente 3 días suma 3). En los días EST., "ausente" es quien no figura en la planilla.</p>
          </div>
        )}
      </section>

      {nDias > 0 && (
        <section>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800">Día por día{conVacDia ? "" : " (sin vacaciones)"}</h3>
            <label className="flex items-center gap-1 text-xs text-slate-700"><input id="ind-convac-dia" type="checkbox" checked={conVacDia} onChange={(e) => setConVacDia(e.target.checked)} /> Contar vacaciones</label>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600">
                <tr><th className={th}>Día</th><th className={th}>Presentismo</th><th className={th}>Aus. CH</th><th className={th}>Aus. PV</th><th className={th}>Aus. CU</th><th className={th}>Permisos</th><th className={th} title="Unidades fuera de servicio ese día (taller o rota). Pasá el mouse por el número para ver cuáles.">Unidades fuera de servicio</th><th className={th}>Recorridos</th><th className={th}>Sacados</th><th className={th}>Agregados</th></tr>
              </thead>
              <tbody>
                {dias.map(({ c, foto, rec }) => [
                  <tr key={c.fecha} className="border-t border-slate-100">
                    <td className={td + " whitespace-nowrap font-semibold"}><button onClick={() => setDiaAbierto(diaAbierto === c.fecha ? "" : c.fecha)} aria-expanded={diaAbierto === c.fecha} className="text-sky-800 underline decoration-dotted underline-offset-2">{diaAbierto === c.fecha ? "▾" : "▸"} {fmtFecha(c.fecha)}</button>{foto.fuente === "parte" && <span className="ml-1 rounded bg-emerald-100 px-1 text-[10px] font-bold text-emerald-800" title="Ausentes según el parte de ausentismo">PARTE</span>}{foto.estimada && foto.fuente !== "parte" && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800" title="Estimado: guardado antes del tablero">EST.</span>}</td>
                    <td className={td}><Medidor valor={pct(dotTot(foto) - ausTotDia(foto), dotTot(foto))} etiqueta={`${dotTot(foto) - ausTotDia(foto)} presentes de ${dotTot(foto)}${conVacDia ? "" : " (las vacaciones no cuentan como ausencia)"}`} /></td>
                    <td className={td + " tabular-nums"}>{ausDia(foto, "chofer")}</td>
                    <td className={td + " tabular-nums"}>{ausDia(foto, "portavalor")}</td>
                    <td className={td + " tabular-nums"}>{ausDia(foto, "custodio")}</td>
                    <td className={td + " tabular-nums"}>{foto.perm || ""}</td>
                    <td className={td + " tabular-nums"} title={foto.noOp ? Object.keys(foto.noOp).join(", ") || "Ninguna" : "La planilla de ese día no tiene móviles cargados"}>{foto.noOp ? Object.keys(foto.noOp).length : "s/d"}</td>
                    <td className={td + " tabular-nums font-semibold"}>{rec ? rec.total : "—"}</td>
                    <td className={td}>{rec && rec.quitados.length ? rec.quitados.join(", ") : ""}</td>
                    <td className={td + " tabular-nums"}>{rec && rec.agregados ? rec.agregados : ""}</td>
                  </tr>,
                  diaAbierto === c.fecha && (
                    <tr key={c.fecha + "-det"} className="bg-slate-50/70">
                      <td colSpan={10} className="px-2 py-2">
                        <div className="grid gap-3 md:grid-cols-3">
                          {["chofer", "portavalor", "custodio"].map((r) => {
                            const l = (foto.quienes || []).filter((q) => q[2] === r && (conVacDia || q[3] !== "Vacaciones")).sort((a, b) => a[1].localeCompare(b[1]));
                            return (
                              <div key={r} className="min-w-0">
                                <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">{rolTxt[r]} ({l.length})</p>
                                {!l.length ? <p className="text-slate-500">—</p> : l.map((q) => <p key={q[0]}><b>{q[1]}</b><Marca id={q[0]} /> <span className="text-slate-500">· {q[3]}{q[4] ? ` (${q[4]})` : ""}</span></p>)}
                              </div>
                            );
                          })}
                        </div>
                        {!foto.quienes && <p className="text-slate-500">Este día se guardó sin el detalle de nombres.</p>}
                      </td>
                    </tr>
                  ),
                ])}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {nDias > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-bold text-slate-800">Unidades fuera de servicio en el período</h3>
          <div className="mb-2 rounded-md border border-sky-300 bg-sky-50 p-2 text-xs text-sky-900">
            <p className="mb-1 font-bold">Unidades no operativas para recorridos</p>
            {!Object.keys(fijas).length ? <p className="text-sky-800">No hay unidades con asignación fija.</p> : (
              <div className="flex flex-wrap gap-2">
                {Object.entries(fijas).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([u, m]) => (
                  <span key={u} className="flex items-center gap-1 rounded-full border border-sky-300 bg-white px-2 py-0.5">
                    <b>Móvil {u}</b> · {m}
                    <button onClick={() => quitarFija(u)} title="Sacar del cartel" className="text-slate-400 hover:text-red-600"><X size={11} /></button>
                  </span>
                ))}
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select id="uf-unidad" value={nuevaFija.u} onChange={(e) => setNuevaFija({ ...nuevaFija, u: e.target.value })} className="rounded border border-sky-300 bg-white px-1 py-0.5">
                <option value="">Unidad…</option>
                {[...data.flota].sort((a, b) => a.numero.localeCompare(b.numero, undefined, { numeric: true })).filter((x) => !fijas[x.numero]).map((x) => <option key={x.id} value={x.numero}>{x.numero}</option>)}
              </select>
              <input id="uf-motivo" value={nuevaFija.m} onChange={(e) => setNuevaFija({ ...nuevaFija, m: e.target.value })} placeholder="Motivo (ej. Planta Herrera)" className="w-48 rounded border border-sky-300 bg-white px-1 py-0.5" />
              <button onClick={agregarFija} disabled={!nuevaFija.u || !nuevaFija.m.trim()} className="rounded bg-sky-800 px-2 py-0.5 font-semibold text-white disabled:opacity-40">Agregar</button>
            </div>
          </div>
          {!unidadesFuera.length ? <p className="text-xs text-slate-600">Todas las unidades estuvieron operativas.</p> : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600"><tr><th className={th}>Unidad</th><th className={th}>Días fuera</th><th className={th}>% del período</th><th className={th}>Motivo</th></tr></thead>
                <tbody>
                  {unidadesFuera.map(([u, x]) => (
                    <tr key={u} className="border-t border-slate-100">
                      <td className={td + " font-semibold"}>{u}</td>
                      <td className={td + " tabular-nums"}>{x.dias} de {diasFlota.length}</td>
                      <td className={td}><Medidor valor={pct(x.dias, diasFlota.length)} etiqueta={`Móvil ${u}: ${x.dias} de ${diasFlota.length} días fuera de servicio`} /></td>
                      <td className={td}>{fijas[u] ? <span className="rounded bg-sky-100 px-1.5 py-0.5 font-semibold text-sky-900">{fijas[u]}</span> : Object.entries(x.motivos).map(([m, n]) => `${m} (${n})`).join(" · ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500">Se cuentan los días hábiles con citación guardada. Para el detalle de reparaciones, ver TallerPro.</p>
            </div>
          )}
        </section>
      )}

      <section>
        <h3 className="mb-1 text-sm font-bold text-slate-800">Equidad en sábados y feriados</h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Tarjeta titulo="Sábados y feriados" valor={diasExtra.length} detalle="Con citación en el historial" />
          <Tarjeta titulo="Diferencia de reparto" valor={reparto.length ? `${maxN - minN}` : "—"} detalle={reparto.length ? `Entre el que más salió (${maxN}) y el que menos (${minN}), entre los anotados` : ""} alerta={reparto.length && maxN - minN >= 2} />
          <Tarjeta titulo="Anotados en el período" valor={reparto.length} detalle="Personas que se anotaron al menos una vez" />
        </div>
      </section>

      <CierrePeriodo data={data} desde={desde} hasta={hasta} hoy={hoy} desdeAnt={rangoAnt[0]} hastaAnt={rangoAnt[1]} periodoTxt={nombrePeriodo(clave)} onTexto={(a, b) => { cierreRef.current = { a, b }; }} />
    </div>
  );
}

export { Medidor, Tarjeta, PRES_AZUL, PRES_PISTA, BarrasH, LineaPresentismo, Presentacion, CierrePeriodo, IndicadoresTab };
