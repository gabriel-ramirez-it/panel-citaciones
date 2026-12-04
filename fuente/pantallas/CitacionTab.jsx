// CitacionTab
import { armarCitacion, controlar, planificar, prepararSlots } from "../dominio/armado.js";
import { HORARIOS_BASE, HORAS_OPCIONES, MAX_DIF_MIN, RECORRIDOS_BASE, ROLES, TIPOS_SERVICIO, aMin, etiquetaPermiso, fmtFecha, inicioSemana, numerosRuta, proximoDiaHabil, uid } from "../dominio/base.js";
import { FERIADOS, diaHabilAnterior, franjaDeHora, franjaEfectiva, habilita, operativaEn, presenteEn, regresantesPorFeriado } from "../dominio/calendario.js";
import { especialDe } from "../dominio/habilitaciones.js";
import { importarCitacion, fechaDeNombreArchivo } from "../dominio/importar-citacion.js";
import { leerLibroXlsx, tomarFoto } from "../dominio/indicadores.js";
import { TIPO_SERV_TXT } from "../dominio/servicios.js";
import { matricesExportacion } from "../exportacion/matrices.js";
import { descargarXlsx } from "../exportacion/xlsx.js";
import { AlertTriangle, Copy, Save, X } from "../marco/iconos.jsx";
import { EtiquetaEsp, franjaDe, inputCls } from "./comun.jsx";
const { useState, useEffect, useMemo, useRef } = React;

// ---------------- Citación ----------------
function CitacionTab({ data, persist }) {
  const [fecha, setFecha] = useState(proximoDiaHabil());
  const [filas, setFilas] = useState([]);
  const [retenes, setRetenes] = useState([]);
  const [avisos, setAvisos] = useState([]);
  const [armada, setArmada] = useState(false);
  const [base, setBase] = useState(null);
  const [textoCopia, setTextoCopia] = useState("");
  const [msg, setMsg] = useState("");

  const porId = useMemo(() => Object.fromEntries(data.personal.map((p) => [p.id, p])), [data.personal]);
  const yaGuardada = data.citaciones.find((c) => c.fecha === fecha);

  const [asistente, setAsistente] = useState(null);
  const [confirmada, setConfirmada] = useState(false);
  const [original, setOriginal] = useState(null); // lo que armó el panel, para distinguir lo que forzás vos
  const [retirosIds, setRetirosIds] = useState([]);
  const [vuelven, setVuelven] = useState({}); // "fecha|id" -> "si" | "no" (aviso por feriado)
  const alertaFeriado = useMemo(() => regresantesPorFeriado(data, fecha), [data, fecha]);
  const sinResponder = alertaFeriado.personas.filter((x) => !vuelven[fecha + "|" + x.p.id]).length;
  const dataEf = useMemo(() => {
    const no = new Set(alertaFeriado.personas.filter((x) => vuelven[fecha + "|" + x.p.id] === "no").map((x) => x.p.id));
    if (!no.size) return data;
    return { ...data, personal: data.personal.map((p) => (no.has(p.id) ? { ...p, estado: "Ausente", nota: "No vuelve (confirmado)", desde: fecha, hasta: fecha } : p)) };
  }, [data, fecha, alertaFeriado, vuelven]);
  const plan = useMemo(() => planificar(dataEf, fecha), [dataEf, fecha]);
  const servDia = (data.servicios || []).filter((x) => x.fecha === fecha && x.estado === "pendiente").sort((a, b) => a.hora.localeCompare(b.hora));
  const abrirAsistente = () => {
    const pre = {};
    (data.permisos || []).filter((x) => x.fecha === fecha && x.slot).forEach((x) => { pre[x.id] = x.slot; });
    setAsistente({ quitar: [], extras: Array.from({ length: Math.max(0, plan.dif) }, () => ""), especiales: [], prioridades: {}, retiros: [], permisoSlots: pre });
  };
  const slotsAsistente = useMemo(
    () => (asistente ? prepararSlots({ quitar: asistente.quitar, extras: asistente.extras, especiales: asistente.especiales }) : []),
    [asistente]
  );
  const prioritarios = data.personal.filter((p) => p.prioridad && presenteEn(p, fecha));
  const faltanQuitar = asistente ? (asistente.sinQuitar ? 0 : Math.max(0, -plan.dif) - asistente.quitar.length) : 0;
  const extrasOk = asistente ? asistente.extras.every((h) => aMin(h) !== null) : true;
  const especialesOk = asistente ? asistente.especiales.every((s) => s.reemplaza && aMin(s.hora) !== null) : true;
  const retirosOk = asistente ? (asistente.retiros || []).every((r) => r.id && r.slot) : true;
  const permisosDia = useMemo(() => (data.permisos || []).filter((x) => x.fecha === fecha), [data.permisos, fecha]);
  const permisosActivos = permisosDia.filter((pm) => { const p = porId[pm.personaId]; return p && presenteEn(p, fecha); });
  const slotValido = (k) => k === "reten" || !!k && slotsAsistente.some((s) => s.key === k && !(s.tipoEsp && s.tipoEsp !== "Otro"));
  const permisosOk = asistente ? permisosActivos.every((pm) => slotValido((asistente.permisoSlots || {})[pm.id])) : true;
  const puedeGenerar = asistente && sinResponder === 0 && faltanQuitar === 0 && extrasOk && especialesOk && retirosOk && permisosOk;
  const setA = (campos) => setAsistente((a) => ({ ...a, ...campos }));

  const armar = () => {
    const deLosPermisos = permisosActivos
      .filter((pm) => asistente && slotValido((asistente.permisoSlots || {})[pm.id]))
      .map((pm) => ({ id: pm.personaId, slot: asistente.permisoSlots[pm.id], nota: etiquetaPermiso(pm, (porId[pm.personaId].nombre.split(",")[0] || "").trim()) }));
    const ingresoDe = Object.fromEntries(permisosActivos.filter((pm) => pm.tipo === "ingreso").map((pm) => [pm.personaId, pm.hora]));
    const opcionesArmado = asistente ? { ...asistente, retiros: [...(asistente.retiros || []), ...deLosPermisos.filter((x) => x.slot !== "reten")], retenForzado: deLosPermisos.filter((x) => x.slot === "reten").map((x) => ({ ...x, desde: ingresoDe[x.id] || "" })) } : {};
    const r = armarCitacion(dataEf, fecha, opcionesArmado);
    setConfirmada(false);
    setOriginal({ filas: r.filas, retenes: r.retenes });
    setRetirosIds([...(opcionesArmado.retiros || []), ...(opcionesArmado.retenForzado || [])].map((x) => x.id).filter(Boolean));
    setAsistente(null);
    setFilas(r.filas);
    setRetenes(r.retenes);
    setAvisos(r.avisos);
    setBase(r.base);
    setArmada(true);
    setTextoCopia("");
    setMsg("");
  };

  const importarRef = useRef(null);
  const importarExcel = async (file) => {
    if (!file) return;
    try {
      const r = importarCitacion(data, await leerLibroXlsx(file));
      if (!r) { setMsg("No reconocí el formato: el Excel tiene que tener columnas Chofer, Portavalor, Custodio 1, Custodio 2 y Horario (como el de Sigestion o el de Weis)."); return; }
      const fArch = fechaDeNombreArchivo(file.name);
      const f = fArch || fecha;
      if (fArch) setFecha(fArch);
      setFilas(r.filas);
      setRetenes(r.retenes);
      setOriginal(null);
      setConfirmada(false);
      setRetirosIds([]);
      setAsistente(null);
      setAvisos([
        `Citación importada de "${file.name}" para el ${fmtFecha(f)}${fArch ? "" : " (la fecha no figura en el nombre del archivo: revisá que sea la correcta)"}: ${r.filas.length} recorridos y ${r.retenes.length} retenes. Revisala y apretá "Guardar en el historial" para que cuente para el armado del día siguiente.`,
        ...(r.faltan.length ? [`No encontré en Personal a: ${r.faltan.join(" · ")}. Esos lugares quedaron vacíos: completalos a mano.`] : []),
      ]);
      setBase(null);
      setArmada(true);
      setTextoCopia("");
      setMsg("");
    } catch (e) {
      setMsg("No pude leer el Excel: " + (e && e.message ? e.message : e));
    } finally {
      if (importarRef.current) importarRef.current.value = "";
    }
  };

  const enBlanco = () => {
    setFilas(Array.from({ length: 24 }, (_, i) => ({ movil: "", hora: HORARIOS_BASE[Math.min(i, HORARIOS_BASE.length - 1)], chofer: "", portavalor: "", cu1: "", cu2: "", detalle: "" })));
    setRetenes([]);
    setOriginal(null);
    setConfirmada(false);
    setRetirosIds([]);
    setAvisos(["Planilla en blanco: cargá a mano los datos (por ejemplo la citación de ayer) y guardala para que cuente como historial."]);
    setBase(null);
    setArmada(true);
    setMsg("");
  };

  const cambiarFila = (lista, setLista, i, campos) => setLista(lista.map((f, k) => (k === i ? { ...f, ...campos } : f)));
  // lo forzado por vos: personas que cargaste en "se retiran antes" y celdas que cambiaste a mano después de armar
  const forz = useMemo(() => {
    const ids = new Set(retirosIds);
    const tagsFilas = new Set();
    const campos = ["movil", "hora", "chofer", "portavalor", "cu1", "cu2"];
    const revisar = (lista, orig, prefijo) => lista.forEach((f, i) => {
      const o = orig && orig[i];
      campos.forEach((c) => {
        if (o ? f[c] !== o[c] : !!f[c]) {
          tagsFilas.add(prefijo + " " + (i + 1));
          if (["chofer", "portavalor", "cu1", "cu2"].includes(c) && f[c]) ids.add(f[c]);
        }
      });
    });
    revisar(filas, original && original.filas, "fila");
    revisar(retenes, original && original.retenes, "retén");
    return { ids, filas: tagsFilas };
  }, [filas, retenes, original, retirosIds]);
  useEffect(() => { setConfirmada(false); }, [filas, retenes, fecha]);
  const probs = armada ? controlar(data, fecha, filas, retenes, forz) : [];
  const [textoExport, setTextoExport] = useState("");
  const [msgExport, setMsgExport] = useState("");
  const exportar = (cual) => {
    const { weis, sige, wsp } = matricesExportacion(data, filas, retenes, fecha);
    const m = cual === "weis" ? weis : cual === "wsp" ? wsp : sige;
    const [aa, mm, dd] = String(fecha || "").split("-");
    const sufijo = dd ? ` ${dd}-${mm}-${aa}` : "";
    const nombreArchivo = (cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion WhatsApp" : "citacion Sigestion") + sufijo;
    setMsgExport(`Preparando "${nombreArchivo}.xlsx"...`);
    descargarXlsx(nombreArchivo, cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion" : "Citacion Sigestion", m)
      .then((r) => setMsgExport(r === "declinado" ? `No se guardó "${nombreArchivo}.xlsx" (cancelaste la descarga).` : r === "error" ? "No se pudo descargar el archivo desde acá. Usá el texto de abajo para pegar en Excel." : `Se generó "${nombreArchivo}.xlsx". Si no se descargó, usá el texto de abajo para pegar en Excel.`))
      .catch(() => setMsgExport("No se pudo generar el archivo desde acá. Usá el texto de abajo para pegar en Excel."));
    setTextoExport(m.map((f) => f.join("\t")).join("\n"));
  };

  const guardarCit = () => {
    const nueva = { id: yaGuardada ? yaGuardada.id : uid("cit"), fecha, filas, retenes, snap: tomarFoto(data, fecha) };
    persist((prev) => ({
      ...prev,
      citaciones: [...prev.citaciones.filter((c) => c.fecha !== fecha), nueva].sort((a, b) => (a.fecha < b.fecha ? -1 : 1)),
    }));
    // servicios especiales pendientes de ese día: los que figuran en la citación pasan a "En citación"
    const nombreCorto = (id) => (porId[id] ? porId[id].nombre.trim() : "");
    const usadas = new Set();
    const asignados = {};
    (data.servicios || []).filter((x) => x.fecha === fecha && x.estado === "pendiente").forEach((sv) => {
      const n = sv.equipos || 1;
      const porId = filas.map((fl, i) => ({ fl, i })).filter(({ fl, i }) => !usadas.has(i) && fl.servId === sv.id);
      const cand = porId.length ? porId : filas.map((fl, i) => ({ fl, i })).filter(({ fl, i }) => !usadas.has(i) && (!sv.hora || fl.hora === sv.hora) && ((fl.esp === sv.tipo && sv.comentario && (fl.detalle || "").includes(sv.comentario)) || (sv.comentario && (fl.detalle || "").includes(sv.comentario))));
      if (cand.length >= 1) { cand.slice(0, n).forEach(({ i }) => usadas.add(i)); asignados[sv.id] = cand.slice(0, n).map(({ fl }) => ({ hora: fl.hora, movil: fl.movil, chofer: nombreCorto(fl.chofer), rec: fl.rec })); }
    });
    const pendientesSin = (data.servicios || []).filter((x) => x.fecha === fecha && x.estado === "pendiente" && !asignados[x.id]);
    if (Object.keys(asignados).length) persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((x) => (asignados[x.id] ? { ...x, estado: "citacion", asignado: asignados[x.id] } : x)) }));
    setConfirmada(true);
    setMsg(`Citación del ${fmtFecha(fecha)} guardada en el historial.` + (Object.keys(asignados).length ? ` ${Object.keys(asignados).length} servicio(s) especial(es) quedaron como "En citación".` : "") + (pendientesSin.length ? ` Atención: ${pendientesSin.length} servicio(s) especial(es) de este día no figuran en la citación y siguen pendientes (${pendientesSin.map((x) => `${TIPO_SERV_TXT(x.tipo)}${x.comentario ? " – " + x.comentario : ""}`).join(", ")}).` : ""));
  };

  const nombreDe = (id) => (porId[id] ? porId[id].nombre : "");
  const copiar = () => {
    const lineas = [["Ord", "Móvil", "Horario", "Chofer", "Portavalor", "Custodio 1", "Custodio 2", "Detalle"].join("\t")];
    filas.forEach((f, i) => lineas.push([i + 1, f.movil, f.hora, nombreDe(f.chofer), nombreDe(f.portavalor), nombreDe(f.cu1), nombreDe(f.cu2), f.detalle].join("\t")));
    if (retenes.length) {
      lineas.push("");
      lineas.push(["RETENES", "", "", "", "", "", "", ""].join("\t"));
    }
    retenes.forEach((f, i) => lineas.push(["R" + (i + 1), f.movil, f.hora, nombreDe(f.chofer), nombreDe(f.portavalor), nombreDe(f.cu1), nombreDe(f.cu2), f.detalle || "RETEN"].join("\t")));
    setTextoCopia(lineas.join("\n"));
  };

  const opciones = (rol) =>
    data.personal.filter((p) => p.rol === rol).sort((a, b) => a.nombre.localeCompare(b.nombre));
  // Cubrir otra categoría (solo en cambios manuales): chofer → portavalor o custodio; custodio → portavalor; portavalor → custodio.
  const CRUCE = { portavalor: ["chofer", "custodio"], custodio: ["chofer", "portavalor"] };
  const CORTO = { chofer: "CH", portavalor: "PV", custodio: "CU" };
  // candidatos: presentes de la otra categoría que no salen en un recorrido (libres o de retén)
  const enRecorrido = new Set(filas.flatMap((f) => [f.chofer, f.portavalor, f.cu1, f.cu2]).filter(Boolean));
  const retenDe = {};
  retenes.forEach((f, k) => [f.chofer, f.portavalor, f.cu1, f.cu2].forEach((id) => { if (id) retenDe[id] = k; }));
  const opcionesCruce = (rol, actual) =>
    (CRUCE[rol] || []).map((r) => ({
      r,
      lista: data.personal.filter((p) => p.rol === r && (p.id === actual || (presenteEn(p, fecha) && !enRecorrido.has(p.id)))).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    })).filter((g) => g.lista.length);
  // al poner a alguien de otra categoría que estaba de retén, se lo saca de ese lugar de retén
  const elegirCruzado = (lista, setLista, i, campo, id) => {
    const esR = setLista === setRetenes;
    const sacar = (f, k) => {
      const g = { ...f };
      ["chofer", "portavalor", "cu1", "cu2"].forEach((c) => { if (g[c] === id && !(esR && k === i && c === campo)) g[c] = ""; });
      return g;
    };
    if (esR) setRetenes(retenes.map((f, k) => { const g = sacar(f, k); if (k === i) g[campo] = id; return g; }));
    else { cambiarFila(lista, setLista, i, { [campo]: id }); if (retenDe[id] !== undefined) setRetenes(retenes.map(sacar)); }
  };

  // chofer que sale con una unidad que no es la suya (solo si tiene una unidad asignada en Unidades)
  const unidadPropia = (choferId) => (choferId ? data.flota.find((u) => u.choferId === choferId) : null);
  const conOtraUnidad = (f) => {
    const propia = unidadPropia(f.chofer);
    return !!(propia && f.movil && propia.numero !== f.movil);
  };

  // al cambiar a mano el chofer de una fila, la UB pasa sola a la unidad propia del chofer (si está operativa);
  // si esa unidad estaba en otra fila o retén, esa fila se queda con la unidad que se liberó
  const elegirChofer = (lista, setLista, i, id) => {
    const enReten = setLista === setRetenes;
    const vieja = lista[i].movil;
    const propia = unidadPropia(id);
    if (!id || !propia || !operativaEn(propia, fecha) || propia.numero === vieja) return cambiarFila(lista, setLista, i, { chofer: id });
    const nueva = propia.numero;
    let otra = null;
    const pasar = (arr, esR) => arr.map((f, k) => {
      if (esR === enReten && k === i) return { ...f, chofer: id, movil: nueva };
      if (f.movil === nueva) { otra = (esR ? "retén de las " : "recorrido de las ") + f.hora; return { ...f, movil: vieja }; }
      return f;
    });
    setFilas(pasar(filas, false));
    setRetenes(pasar(retenes, true));
    const p = porId[id];
    setMsg(`${p ? p.nombre.trim() : "El chofer"} sale con su móvil ${nueva}` + (otra ? ` (estaba en el ${otra}, que ahora queda con el ${vieja || "sin móvil"}).` : "."));
  };

  // ---- cambio rápido: elegir por quién cambiar a una persona, dentro de su categoría ----
  const [cambio, setCambio] = useState(null); // { esReten, i, campo, rol }
  const contexto = useMemo(() => {
    const previas = data.citaciones.filter((c) => c.fecha < fecha).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
    const ayer = previas[0] && previas[0].fecha === diaHabilAnterior(fecha) ? previas[0] : null;
    const horaAyer = {};
    if (ayer) ayer.filas.forEach((f) => { const m = aMin(f.hora); [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => { if (m !== null) horaAyer[id] = m; }); });
    const lunes = inicioSemana(fecha);
    const retenSemana = new Set();
    data.citaciones.filter((c) => c.fecha >= lunes && c.fecha < fecha).forEach((c) => c.retenes.forEach((r) => [r.chofer, r.portavalor, r.cu1, r.cu2].filter(Boolean).forEach((id) => retenSemana.add(id))));
    return { horaAyer, retenSemana, esLunes: new Date(fecha + "T00:00:00").getDay() === 1 };
  }, [data.citaciones, fecha]);
  const camposDeRol = (rol) => (rol === "custodio" ? ["cu1", "cu2"] : [rol]);
  // avisos si la persona p pasa a la fila destino (hora, esp) o al retén
  const avisosPara = (p, destino) => {
    const out = [];
    if (!p) return out;
    if (!presenteEn(p, fecha)) out.push({ t: `está ${p.estado.toLowerCase()}`, grave: true });
    if (destino.reten) { if (contexto.retenSemana.has(p.id) && !p.retenFijo) out.push({ t: "ya fue retén esta semana" }); }
    else {
      const m = aMin(destino.hora);
      const fe = franjaEfectiva(p, data, fecha);
      if (!destino.esp && fe && m !== null && fe !== franjaDeHora(destino.hora)) out.push({ t: `es de la franja ${fe}` });
      if (!destino.esp && !contexto.esLunes && m !== null && contexto.horaAyer[p.id] !== undefined && Math.abs(m - contexto.horaAyer[p.id]) > MAX_DIF_MIN) out.push({ t: "más de 2 hs respecto de ayer" });
      if (destino.esp && !habilita(especialDe(p, fecha), destino.esp)) out.push({ t: `no habilitado para ${destino.esp}`, grave: true });
    }
    return out;
  };
  const candidatosCambio = () => {
    if (!cambio) return [];
    const origen = (cambio.esReten ? retenes : filas)[cambio.i];
    const pX = porId[origen[cambio.campo]];
    const destinoX = cambio.esReten ? { reten: true } : { hora: origen.hora, esp: origen.esp };
    const res = [];
    [[false, filas], [true, retenes]].forEach(([esR, arr]) => arr.forEach((f, k) => camposDeRol(cambio.rol).forEach((c) => {
      if (esR === cambio.esReten && k === cambio.i && c === cambio.campo) return;
      const id = f[c]; if (!id || (pX && id === pX.id)) return;
      const Y = porId[id]; if (!Y) return;
      const destinoY = esR ? { reten: true } : { hora: f.hora, esp: f.esp };
      const avY = avisosPara(Y, destinoX);
      const avX = pX ? avisosPara(pX, destinoY) : [];
      res.push({ esR, k, c, Y, fila: f, avY, avX, nAv: avY.length + avX.length, grave: [...avY, ...avX].some((a) => a.grave) });
    })));
    return res.sort((a, b) => (a.grave ? 1 : 0) - (b.grave ? 1 : 0) || a.nAv - b.nAv || (a.esR === b.esR ? 0 : a.esR ? -1 : 1) || Math.abs((aMin(a.fila.hora) ?? 0) - (aMin(origen.hora) ?? 0)) - Math.abs((aMin(b.fila.hora) ?? 0) - (aMin(origen.hora) ?? 0)));
  };
  const hacerCambio = (cand) => {
    const A = { esR: cambio.esReten, k: cambio.i, c: cambio.campo };
    const B = { esR: cand.esR, k: cand.k, c: cand.c };
    const get = (o) => (o.esR ? retenes : filas)[o.k];
    const idA = get(A)[A.c], idB = get(B)[B.c];
    const movA = get(A).movil, movB = get(B).movil;
    const esChofer = cambio.rol === "chofer";
    const aplicar = (arr, esR) => arr.map((f, k) => {
      let g = f;
      if (A.esR === esR && A.k === k) g = { ...g, [A.c]: idB, ...(esChofer ? { movil: movB } : {}) };
      if (B.esR === esR && B.k === k) g = { ...g, [B.c]: idA, ...(esChofer ? { movil: movA } : {}) };
      return g;
    });
    setFilas(aplicar(filas, false));
    setRetenes(aplicar(retenes, true));
    const nA = porId[idA] ? porId[idA].nombre.trim() : "—", nB = porId[idB] ? porId[idB].nombre.trim() : "—";
    setMsg(`Cambio hecho: ${nB} pasa a ${A.esR ? "retén" : "recorrido"} de las ${get(A).hora} y ${nA} pasa a ${B.esR ? "retén" : "recorrido"} de las ${get(B).hora}${esChofer ? " (cada uno con su móvil)" : ""}.`);
    setCambio(null);
  };

  const celdaPersona = (lista, setLista, i, campo, rol) => {
    const v = lista[i][campo];
    const p = porId[v];
    const malo = p && !presenteEn(p, fecha);
    const otraUb = campo === "chofer" && conOtraUnidad(lista[i]);
    const propia = campo === "chofer" ? unidadPropia(v) : null;
    return (
      <div className="flex items-center gap-1">
        <select
          value={v}
          onChange={(e) => { const nv = e.target.value; const q = porId[nv]; if (campo === "chofer") elegirChofer(lista, setLista, i, nv); else if (q && q.rol !== rol) elegirCruzado(lista, setLista, i, campo, nv); else cambiarFila(lista, setLista, i, { [campo]: nv }); }}
          className={`w-full min-w-[9.5rem] rounded border px-1 py-0.5 text-xs ${malo ? "border-red-400 bg-red-50 text-red-700" : otraUb ? "border-orange-500 bg-orange-100 font-bold text-orange-900" : p && p.prioridad ? "border-violet-400 bg-violet-100 font-semibold text-violet-900" : "border-slate-300 bg-white"}`}
          title={otraUb ? `Sale con el móvil ${lista[i].movil}; su unidad es la ${propia.numero}` : p && p.prioridad ? "Team A" : undefined}
        >
          <option value="">—</option>
          {opciones(rol).map((o) => (
            <option key={o.id} value={o.id}>{o.nombre}{!presenteEn(o, fecha) ? ` (${o.estado})` : ""}</option>
          ))}
          {opcionesCruce(rol, v).map((g) => (
            <optgroup key={g.r} label={`${(ROLES.find((r) => r.key === g.r) || {}).label} (como ${(ROLES.find((r) => r.key === rol) || {}).uno.toLowerCase()})`}>
              {g.lista.map((o) => <option key={o.id} value={o.id}>{o.nombre} ({CORTO[g.r]}{o.id !== v && retenDe[o.id] !== undefined ? ` · retén Z${retenDe[o.id] + 1}` : ""})</option>)}
            </optgroup>
          ))}
        </select>
        <button type="button" onClick={() => setCambio({ esReten: setLista === setRetenes, i, campo, rol })} title={`Cambiar ${p ? p.nombre.trim() : "este lugar"} por otro ${(ROLES.find((r) => r.key === rol) || {}).uno.toLowerCase()} de la citación`} aria-label="Cambiar por otra persona"
          className="shrink-0 rounded border border-slate-300 bg-white px-1 text-xs font-bold leading-5 text-slate-600 hover:border-sky-600 hover:bg-sky-50 hover:text-sky-800">⇄</button>
        {p && p.rol !== rol && <span className="whitespace-nowrap rounded bg-slate-700 px-1 text-[10px] font-extrabold leading-4 text-white" title={`${p.nombre.trim()} es ${(ROLES.find((r) => r.key === p.rol) || {}).uno.toLowerCase()} y cubre de ${(ROLES.find((r) => r.key === rol) || {}).uno.toLowerCase()}`}>{CORTO[p.rol]}</span>}
        {otraUb && <span className="whitespace-nowrap rounded bg-orange-500 px-1 text-[10px] font-extrabold leading-4 text-white" title={`Su unidad es la ${propia.numero}`}>UB {propia.numero}</span>}
        {p && especialDe(p, fecha) && <EtiquetaEsp valor={especialDe(p, fecha)} />}
      </div>
    );
  };
  const ventanaCambio = () => {
    if (!cambio) return null;
    const origen = (cambio.esReten ? retenes : filas)[cambio.i];
    if (!origen) return null;
    const pX = porId[origen[cambio.campo]];
    const rolTxt = (ROLES.find((r) => r.key === cambio.rol) || {}).uno.toLowerCase();
    const cands = candidatosCambio();
    const grupo = (esR) => cands.filter((c) => c.esR === esR);
    const Fila = ({ c }) => (
      <button type="button" onClick={() => hacerCambio(c)} className={`flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded border px-2 py-1.5 text-left text-xs hover:border-sky-600 hover:bg-sky-50 ${c.grave ? "border-red-200 bg-red-50/40" : c.nAv ? "border-amber-200 bg-white" : "border-emerald-300 bg-emerald-50/50"}`}>
        <span className="font-semibold text-slate-900">{c.Y.nombre.trim()}</span>
        {c.Y.prioridad && <span className="rounded bg-violet-100 px-1 text-[10px] font-semibold text-violet-900">Team A</span>}
        <span className="text-slate-500">{c.esR ? "retén" : `recorrido ${c.fila.rec || ""}`} · {c.fila.hora}{cambio.rol === "chofer" && c.fila.movil ? ` · móvil ${c.fila.movil}` : ""}</span>
        {!c.nAv && <span className="font-semibold text-emerald-700">✓ cumple las reglas</span>}
        {c.avY.map((a, k) => <span key={"y" + k} className={`rounded px-1 text-[10px] font-semibold ${a.grave ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{c.Y.nombre.split(",")[0].trim()}: {a.t}</span>)}
        {c.avX.map((a, k) => <span key={"x" + k} className={`rounded px-1 text-[10px] font-semibold ${a.grave ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{pX ? pX.nombre.split(",")[0].trim() : ""}: {a.t}</span>)}
      </button>
    );
    return (
      <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-16" onClick={() => setCambio(null)} role="dialog" aria-label="Cambiar persona">
        <div className="w-full max-w-xl rounded-lg bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
          <div className="mb-2 flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-slate-900">Cambiar a {pX ? pX.nombre.trim() : "este lugar vacío"}</p>
              <p className="text-xs text-slate-600">{rolTxt} · {cambio.esReten ? "retén" : `recorrido ${origen.rec || ""}`} · {origen.hora}{origen.esp ? ` · servicio ${origen.esp}` : ""}. Elegí por quién:</p>
            </div>
            <button onClick={() => setCambio(null)} className="rounded p-1 text-slate-500 hover:text-slate-900" aria-label="Cerrar"><X size={16} /></button>
          </div>
          {!cands.length && <p className="rounded border border-dashed border-slate-300 p-3 text-center text-xs text-slate-600">No hay otros {rolTxt === "chofer" ? "choferes" : rolTxt + "es"} en la citación para cambiar. Usá el desplegable para poner a alguien que no está.</p>}
          {grupo(true).length > 0 && <p className="mb-1 mt-2 text-[11px] font-bold uppercase tracking-wider text-slate-600">De retén ({grupo(true).length})</p>}
          <div className="space-y-1">{grupo(true).map((c) => <Fila key={"r" + c.k + c.c} c={c} />)}</div>
          {grupo(false).length > 0 && <p className="mb-1 mt-3 text-[11px] font-bold uppercase tracking-wider text-slate-600">En otros recorridos: se intercambian ({grupo(false).length})</p>}
          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">{grupo(false).map((c) => <Fila key={"f" + c.k + c.c} c={c} />)}</div>
          <p className="mt-2 text-[11px] text-slate-500">Verde: no rompe ninguna regla. Ámbar: rompe alguna (se puede igual y queda marcado como cambio tuyo). Rojo: no está presente o no está habilitado.{cambio.rol === "chofer" ? " Los choferes se cambian cada uno con su móvil." : ""}</p>
        </div>
      </div>
    );
  };

  const tabla = (lista, setLista, esReten) => (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700">
            <th className="px-2 py-1.5">Ord</th>
            <th className="px-2 py-1.5">Móvil</th>
            <th className="px-2 py-1.5">Horario</th>
            <th className="px-2 py-1.5">Chofer</th>
            <th className="px-2 py-1.5">Portavalor</th>
            <th className="px-2 py-1.5">Custodio 1</th>
            <th className="px-2 py-1.5">Custodio 2</th>
            <th className="px-2 py-1.5">Detalle</th>
            <th className="px-2 py-1.5"></th>
          </tr>
        </thead>
        <tbody>
          {lista.map((f, i) => {
            const fr = franjaDe(f.hora);
            const cambioFranja = !esReten && i > 0 && fr !== franjaDe(lista[i - 1].hora);
            const tinte = esReten ? "bg-yellow-50" : fr % 2 === 1 ? "bg-slate-50" : "bg-white";
            return (
            <tr key={i} className={`border-b border-slate-100 last:border-0 ${tinte} ${cambioFranja ? "border-t-2 border-t-slate-400" : ""}`}>
              <td className="whitespace-nowrap px-2 py-1 text-xs text-slate-500">{esReten ? "Z" + (i + 1) : "Ruta " + numerosRuta(lista)[i]}</td>
              <td className="px-2 py-1">
                <div className="flex items-center gap-1">
                  <select value={f.movil} onChange={(e) => cambiarFila(lista, setLista, i, { movil: e.target.value })} className={`w-20 rounded border px-1 py-0.5 text-xs ${conOtraUnidad(f) ? "border-orange-500 bg-orange-100 font-bold text-orange-900" : "border-slate-300 bg-white"}`}>
                    <option value="">—</option>
                    {[...data.flota].sort((a, b) => a.numero.localeCompare(b.numero, undefined, { numeric: true })).map((u) => (
                      <option key={u.id} value={u.numero}>{u.numero}{!operativaEn(u, fecha) ? ` (${u.estado})` : ""}</option>
                    ))}
                  </select>
                  <EtiquetaEsp valor={(data.flota.find((u) => u.numero === f.movil) || {}).especial} />
                </div>
              </td>
              <td className="px-2 py-1"><input value={f.hora} onChange={(e) => cambiarFila(lista, setLista, i, { hora: e.target.value })} className="w-16 rounded border border-slate-300 px-1 py-0.5 text-center text-xs" placeholder="06:00" /></td>
              <td className="px-2 py-1">{celdaPersona(lista, setLista, i, "chofer", "chofer")}</td>
              <td className="px-2 py-1">{celdaPersona(lista, setLista, i, "portavalor", "portavalor")}</td>
              <td className="px-2 py-1">{celdaPersona(lista, setLista, i, "cu1", "custodio")}</td>
              <td className="px-2 py-1">{celdaPersona(lista, setLista, i, "cu2", "custodio")}</td>
              <td className="px-2 py-1"><input value={f.detalle} onChange={(e) => cambiarFila(lista, setLista, i, { detalle: e.target.value })} className="w-24 rounded border border-slate-200 px-1 py-0.5 text-xs" placeholder="ATM, etc." /></td>
              <td className="px-2 py-1 text-right">
                <button onClick={() => { setLista(lista.filter((_, k) => k !== i)); setOriginal((o) => (o ? { ...o, [esReten ? "retenes" : "filas"]: o[esReten ? "retenes" : "filas"].filter((_, k) => k !== i) } : o)); }} className="rounded p-1 text-slate-400 hover:text-red-600" title="Quitar fila"><X size={13} /></button>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div>
          <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-700">Citación para el día</label>
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={inputCls} />
          {FERIADOS[fecha] && <span className="rounded bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">{fmtFecha(fecha)} es feriado ({FERIADOS[fecha]}): la citación se arma en la solapa "Sábados y feriados".</span>}
        </div>
        <button onClick={abrirAsistente} className="rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900">
          Armar citación
        </button>
        <button onClick={enBlanco} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">
          Planilla en blanco
        </button>
        <button onClick={() => importarRef.current && importarRef.current.click()} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50" title="Cargar una citación armada a mano (Excel de Sigestion o de Weis)">
          Importar citación desde Excel
        </button>
        <input ref={importarRef} type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => importarExcel(e.target.files && e.target.files[0])} />
        {yaGuardada && <span className="text-xs text-sky-800">Ya hay una citación guardada para este día; si guardás, la reemplaza.</span>}
        {!armada && msg && <span className="text-xs font-semibold text-red-700">{msg}</span>}
      </div>

      {asistente && (
        <div className="mb-3 rounded-lg border-2 border-slate-700 bg-white p-3 text-sm">
          <p className="mb-1 text-sm font-bold">Antes de armar la citación del {fmtFecha(fecha)}</p>
          {alertaFeriado.personas.length > 0 && (
            <div className="mb-3 rounded border-2 border-amber-500 bg-amber-50 p-2">
              <p className="mb-1 text-xs font-bold text-amber-900">
                ⚠ Aviso por feriado ({alertaFeriado.feriados.map((f) => fmtFecha(f.fecha) + " " + f.nombre).join(", ")}): estas personas terminaron su ausencia o vacaciones y su regreso cae el {fmtFecha(fecha)}. Confirmá si vuelven.
              </p>
              <div className="space-y-1">
                {alertaFeriado.personas.map((x) => {
                  const k = fecha + "|" + x.p.id; const v = vuelven[k];
                  return (
                    <div key={x.p.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="min-w-[14rem] font-semibold">{x.p.nombre} <span className="font-normal text-slate-600">({x.p.codigo}{x.estado ? " · " + x.estado : ""} hasta {fmtFecha(x.hasta)})</span></span>
                      <button onClick={() => setVuelven({ ...vuelven, [k]: "si" })} className={"rounded border px-2 py-0.5 font-semibold " + (v === "si" ? "border-emerald-600 bg-emerald-600 text-white" : "border-emerald-300 bg-white text-emerald-700")}>Vuelve</button>
                      <button onClick={() => setVuelven({ ...vuelven, [k]: "no" })} className={"rounded border px-2 py-0.5 font-semibold " + (v === "no" ? "border-red-600 bg-red-600 text-white" : "border-red-300 bg-white text-red-700")}>No vuelve</button>
                    </div>
                  );
                })}
              </div>
              {sinResponder > 0 && <p className="mt-1 text-[11px] font-semibold text-amber-900">Falta responder {sinResponder} para poder armar la citación.</p>}
            </div>
          )}
          <p className="mb-2 text-xs text-slate-700">
            Presentes: {plan.nCh} choferes · {plan.nPv} portavalores · {plan.nCu} custodios · {plan.uOp} unidades operativas. Dejando 2 choferes, 2 portavalores y 2 custodios de retén alcanza para <b>{plan.R} recorridos</b> (la base es de {plan.base}).
            {plan.sinFranja > 0 && <span className="text-amber-800"> {plan.sinFranja} presente(s) sin franja cargada (ver Personal).</span>}
          </p>
          <div className="mb-2 flex flex-wrap gap-2 text-[11px]">
            {plan.porFranja.map((x) => (
              <span key={x.f} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">
                <b>Franja {x.f}</b>: {x.ch} CH · {x.pv} PV · {x.cu} CU · {x.rec} recorridos base
              </span>
            ))}
          </div>

          {(() => {
            const N0 = plan.base + Math.max(1, (asistente.extras || []).length);
            const filas = Array.from({ length: N0 - plan.base + 4 }, (_, k) => k).map((k) => {
              const n = N0 - k;
              return { k, n, ch: plan.nCh - plan.fijoCh - n, pv: plan.nPv - plan.fijoPv - n, cu: plan.nCu - plan.fijoCu - 2 * n, un: plan.uOp - n };
            }).filter((x) => x.n >= 0);
            const celda = (v) => <td className={"px-2 py-1 text-center font-bold " + (v >= 2 ? "text-emerald-700" : v >= 0 ? "text-amber-700" : "text-red-700")}>{v >= 0 ? v : "faltan " + -v}</td>;
            return (
              <div className="mb-3 overflow-x-auto rounded border border-slate-200 bg-slate-50 p-2">
                <p className="mb-1 text-xs font-bold">Retenes que quedarían según cuántos recorridos se agreguen o se saquen (mínimo 2 de cada categoría; con 3 o más en las tres te propongo agregar uno)</p>
                <table className="text-xs">
                  <thead><tr className="text-slate-600"><th className="px-2 py-1 text-left">Recorridos</th><th className="px-2 py-1">Choferes</th><th className="px-2 py-1">Portavalores</th><th className="px-2 py-1">Custodios</th><th className="px-2 py-1">Unidades libres</th></tr></thead>
                  <tbody>
                    {filas.map((x) => (
                      <tr key={x.k} className="border-t border-slate-200">
                        <td className="px-2 py-1 font-semibold">{x.n} {x.n === plan.base ? "(base)" : x.n > plan.base ? "(agrego " + (x.n - plan.base) + ")" : "(saco " + (plan.base - x.n) + ")"}</td>
                        {celda(x.ch)}{celda(x.pv)}{celda(x.cu)}
                        <td className="px-2 py-1 text-center text-slate-700">{x.un >= 0 ? x.un : "faltan " + -x.un}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-[11px] text-slate-500">Cada recorrido usa 1 chofer, 1 portavalor y 2 custodios; lo que sobra queda de retén.{plan.fijoCh + plan.fijoPv + plan.fijoCu > 0 ? ` No incluye a ${plan.fijoCh + plan.fijoPv + plan.fijoCu} persona(s) de retén fijo (${plan.fijoCh} chofer, ${plan.fijoPv} portavalor, ${plan.fijoCu} custodio), que no cuentan para el mínimo.` : ""} Verde = 2 o más, naranja = menos de 2, rojo = no alcanza para los recorridos.</p>
              </div>
            );
          })()}

          {plan.dif < 0 && (
            <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-2">
              <p className="mb-1 text-xs font-bold text-amber-900">Alcanza para {-plan.dif} recorrido(s) menos. Elegí cuáles quitar ({asistente.quitar.length} de {-plan.dif}){plan.limita.length ? " — limita: " + plan.limita.join(", ") : ""}:</p>
              <label className="mb-2 flex cursor-pointer items-start gap-2 rounded border border-red-300 bg-white p-2 text-xs font-semibold text-red-800">
                <input type="checkbox" className="mt-0.5" checked={!!asistente.sinQuitar} onChange={(e) => setA({ sinQuitar: e.target.checked, quitar: e.target.checked ? [] : asistente.quitar })} />
                <span>Avanzar sin quitar recorridos, aunque no se cumpla el mínimo de 2 retenes por categoría. Los retenes quedan con lo que sobre (puede ser menos de 2 o ninguno){(() => { const m = Math.min(plan.nCh - plan.fijoCh, plan.nPv - plan.fijoPv, Math.floor((plan.nCu - plan.fijoCu) / 2), plan.uOp); return m < plan.base ? ". OJO: ni siquiera sin retén alcanza para los " + plan.base + " recorridos (máximo " + m + "): algunos quedarán incompletos" : ""; })()}.</span>
              </label>
              <div className={"flex flex-wrap gap-1 " + (asistente.sinQuitar ? "pointer-events-none opacity-40" : "")}>
                {RECORRIDOS_BASE.map(([n, h]) => {
                  const on = asistente.quitar.includes(String(n));
                  return (
                    <button
                      key={n}
                      onClick={() => setA({ quitar: on ? asistente.quitar.filter((x) => x !== String(n)) : asistente.quitar.length < -plan.dif ? [...asistente.quitar, String(n)] : asistente.quitar })}
                      className={`rounded border px-2 py-0.5 text-xs font-semibold ${on ? "border-red-500 bg-red-100 text-red-800 line-through" : "border-slate-300 bg-white"}`}
                    >
                      {n} · {h}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {plan.dif > 0 && (
            <div className="mb-3 rounded border border-sky-300 bg-sky-50 p-2">
              <p className="mb-1 text-xs font-bold text-sky-900">Quedan 3 o más de retén en choferes, portavalores y custodios: podés agregar {plan.dif} recorrido{plan.dif > 1 ? "s" : ""}. ¿En qué horario va cada uno? (queda en la franja de ese horario). Si no lo querés agregar, sacalo con la ✕.</p>
              <div className="flex flex-wrap gap-2">
                {asistente.extras.map((h, i) => (
                  <label key={i} className="flex items-center gap-1 text-xs">
                    Adicional {i + 1}
                    <select value={h} onChange={(e) => setA({ extras: asistente.extras.map((x, k) => (k === i ? e.target.value : x)) })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold">
                      <option value="">Horario…</option>
                      {HORAS_OPCIONES.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                    {h && aMin(h) !== null && <span className="text-slate-500">franja {franjaDeHora(h)}</span>}
                    <button type="button" onClick={() => setA({ extras: asistente.extras.filter((_, k) => k !== i) })} title="No agregar este recorrido" className="rounded p-0.5 text-slate-400 hover:text-red-600"><X size={12} /></button>
                  </label>
                ))}
                {!asistente.extras.length && <span className="text-xs text-slate-600">No se agrega ningún recorrido.</span>}
                {asistente.extras.length < plan.dif && <button type="button" onClick={() => setA({ extras: [...asistente.extras, ""] })} className="text-xs text-blue-600 underline">+ Volver a agregar</button>}
              </div>
            </div>
          )}

          {servDia.length > 0 && (
            <div className="mb-3 rounded border-2 border-indigo-500 bg-white p-2">
              <p className="mb-1 text-xs font-bold text-indigo-900">Tenés {servDia.length} servicio{servDia.length > 1 ? "s" : ""} especial{servDia.length > 1 ? "es" : ""} cargado{servDia.length > 1 ? "s" : ""} para el {fmtFecha(fecha)}. ¿Lo{servDia.length > 1 ? "s" : ""} agrego a la citación? Si decís que sí, abajo elegís en qué recorrido va.</p>
              {servDia.map((sv) => {
                const dentro = asistente.especiales.some((x) => x.servId === sv.id);
                const dijoNo = (asistente.servNo || []).includes(sv.id);
                return (
                  <div key={sv.id} className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-bold text-indigo-900">{TIPO_SERV_TXT(sv.tipo)}</span>
                    {(sv.equipos || 1) > 1 && <span>{sv.equipos} equipos</span>}
                    <span className="text-slate-700">{sv.comentario || "Sin comentario"}</span>
                    {dentro ? <span className="font-semibold text-emerald-700">✓ Agregado</span>
                      : dijoNo ? <><span className="text-slate-500">Queda pendiente</span><button onClick={() => setA({ servNo: (asistente.servNo || []).filter((x) => x !== sv.id) })} className="text-blue-600 underline">Cambiar</button></>
                      : <>
                        <button onClick={() => setA({ especiales: [...asistente.especiales, ...Array.from({ length: sv.equipos || 1 }, () => ({ tipo: sv.tipo, hora: sv.hora || "", detalle: sv.comentario || "", servId: sv.id }))] })} className="rounded bg-indigo-700 px-2 py-0.5 font-semibold text-white">Sí, agregar</button>
                        <button onClick={() => setA({ servNo: [...(asistente.servNo || []), sv.id] })} className="rounded border border-slate-300 bg-white px-2 py-0.5">Ahora no</button>
                      </>}
                  </div>
                );
              })}
            </div>
          )}

          <div className="mb-3 rounded border border-indigo-200 bg-indigo-50 p-2">
            <p className="mb-1 text-xs font-bold text-indigo-900">Servicios especiales de este día (opcional)</p>
            <p className="mb-1 text-[11px] text-indigo-900/80">EZE, AEP y E+A usan unidad y 4 personas habilitadas para ese destino (se prioriza la franja del horario, si no hay se trae la más cercana). "Otro" es un cliente en especial y no pide habilitación. Elegí en qué recorrido va (toma su horario) o si sale como equipo adicional en otro horario.</p>
            {asistente.especiales.map((s, i) => (
              <div key={i} className={`mb-1 flex flex-wrap items-center gap-1 ${!s.reemplaza ? "rounded bg-amber-50 p-1" : ""}`}>
                {s.servId && <span className="rounded bg-indigo-100 px-1 text-[10px] font-bold text-indigo-900" title="Viene de la solapa Servicios especiales">CARGADO</span>}
                <select value={s.tipo} onChange={(e) => setA({ especiales: asistente.especiales.map((x, k) => (k === i ? { ...x, tipo: e.target.value } : x)) })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold">
                  {TIPOS_SERVICIO.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
<input value={s.detalle} onChange={(e) => setA({ especiales: asistente.especiales.map((x, k) => (k === i ? { ...x, detalle: e.target.value } : x)) })} placeholder="Detalle / cliente (opc.)" className="w-44 rounded border border-slate-300 px-1 py-0.5 text-xs" />
                <select aria-label="En qué recorrido va" value={s.reemplaza || ""}
                  onChange={(e) => { const v = e.target.value; const rb = RECORRIDOS_BASE.find(([n]) => "r" + n === v); setA({ especiales: asistente.especiales.map((x, k) => (k === i ? { ...x, reemplaza: v, hora: rb ? rb[1] : v === "ninguno" ? (x.reemplaza === "ninguno" ? x.hora : "") : "" } : x)) }); }}
                  className={`rounded border px-1 py-0.5 text-xs font-semibold ${!s.reemplaza ? "border-amber-500 bg-amber-50 text-amber-900" : "border-slate-300 bg-white"}`}>
                  <option value="">¿En qué recorrido lo pongo?</option>
                  {RECORRIDOS_BASE.filter(([n]) => !asistente.quitar.map(String).includes(String(n))).filter(([n]) => !asistente.especiales.some((x, k) => k !== i && x.reemplaza === "r" + n)).map(([n, h]) => <option key={n} value={"r" + n}>Recorrido {n} · {h}</option>)}
                  <option value="ninguno">Equipo adicional (otro horario)</option>
                </select>
                {s.reemplaza === "ninguno" && <input aria-label="Horario del equipo adicional" type="time" value={s.hora} onChange={(e) => setA({ especiales: asistente.especiales.map((x, k) => (k === i ? { ...x, hora: e.target.value } : x)) })} className={`w-24 rounded border px-1 py-0.5 text-xs ${aMin(s.hora) === null ? "border-amber-500 bg-amber-50" : "border-slate-300 bg-white"}`} />}
                <button onClick={() => setA({ especiales: asistente.especiales.filter((_, k) => k !== i) })} className="rounded p-1 text-slate-500 hover:text-red-600"><X size={13} /></button>
              </div>
            ))}
            <button onClick={() => setA({ especiales: [...asistente.especiales, { tipo: "EZE", hora: "", detalle: "" }] })} className="text-xs text-blue-600 underline">+ Agregar servicio especial</button>
          </div>

          {prioritarios.length > 0 && (
            <div className="mb-3 rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">
              <b>Team A ({prioritarios.length} presentes):</b> armo recorridos solo con Team A y otros solo con el resto; los horarios y los equipos los pongo con los criterios de siempre (franja, 2 hs, rotación). Si para cumplir otro criterio (rotación, 2 hs, franja) hay que mezclarlos con gente que no es Team A, lo hago.
            </div>
          )}

          {permisosDia.length > 0 && (
            <div className="mb-3 rounded border-2 border-rose-400 bg-rose-50 p-2">
              <p className="mb-1 text-xs font-bold text-rose-900">Permisos de este día (salida temprana o ingreso tarde): ¿en qué recorrido los pongo?</p>
              {permisosDia.map((pm) => {
                const p = porId[pm.personaId];
                if (!p) return null;
                const disponible = presenteEn(p, fecha);
                const fp = franjaEfectiva(p, data, fecha);
                const opciones = slotsAsistente.filter((s) => !(s.tipoEsp && s.tipoEsp !== "Otro"));
                return (
                  <div key={pm.id} className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="w-64 font-semibold">{p.nombre} <span className="font-normal text-slate-600">({(ROLES.find((r) => r.key === p.rol) || {}).corto}{fp ? ", F" + fp : ""}) {pm.tipo === "ingreso" ? "ingresa" : "sale"} {pm.hora}</span></span>
                    {disponible ? (
                      <select value={slotValido((asistente.permisoSlots || {})[pm.id]) ? asistente.permisoSlots[pm.id] : ""} onChange={(e) => setA({ permisoSlots: { ...(asistente.permisoSlots || {}), [pm.id]: e.target.value } })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs">
                        <option value="">Elegir recorrido…</option>
                        <option value="reten">Retén</option>
                        {opciones.map((s) => <option key={s.key} value={s.key}>{s.rec ? "Recorrido " + s.rec : "Adicional"} · {s.hora}{fp && s.franja === fp ? " (su franja)" : ""}{pm.tipo === "ingreso" && aMin(s.hora) < aMin(pm.hora) ? " (antes de su ingreso)" : ""}</option>)}
                      </select>
                    ) : (
                      <span className="font-semibold text-red-700">Ese día figura {p.estado.toLowerCase()}: no se cita.</span>
                    )}
                    {pm.nota && <span className="text-[11px] text-slate-500">{pm.nota}</span>}
                  </div>
                );
              })}
            </div>
          )}

          <div className="mb-3 rounded border border-rose-200 bg-rose-50 p-2">
            <p className="mb-1 text-xs font-bold text-rose-900">Otras personas que se tienen que retirar antes (opcional, solo para este armado)</p>
            <p className="mb-1 text-[11px] text-rose-900/80">Elegí la persona y el recorrido donde la pongo. Ese lugar queda fijo y el resto se arma alrededor.</p>
            {(asistente.retiros || []).map((rt, i) => {
              const p = data.personal.find((x) => x.id === rt.id);
              const opciones = slotsAsistente.filter((s) => !(s.tipoEsp && s.tipoEsp !== "Otro"));
              return (
                <div key={i} className="mb-1 flex flex-wrap items-center gap-1">
                  <select
                    value={rt.id}
                    onChange={(e) => {
                      const per = data.personal.find((x) => x.id === e.target.value);
                      const fp = per ? franjaEfectiva(per, data, fecha) : 0;
                      const primero = opciones.find((s) => s.franja === fp) || opciones[0];
                      setA({ retiros: asistente.retiros.map((x, k) => (k === i ? { id: e.target.value, slot: primero ? primero.key : "" } : x)) });
                    }}
                    className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs"
                  >
                    <option value="">Elegir persona…</option>
                    {ROLES.map((r) => (
                      <optgroup key={r.key} label={r.label}>
                        {data.personal.filter((x) => x.rol === r.key && presenteEn(x, fecha)).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                      </optgroup>
                    ))}
                  </select>
                  <select value={rt.slot} onChange={(e) => setA({ retiros: asistente.retiros.map((x, k) => (k === i ? { ...x, slot: e.target.value } : x)) })} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs">
                    <option value="">Recorrido…</option>
                    {opciones.map((s) => <option key={s.key} value={s.key}>{s.rec ? "Recorrido " + s.rec : "Adicional"} · {s.hora}</option>)}
                  </select>
                  {p && <span className="text-[11px] text-slate-500">{ROLES.find((r) => r.key === p.rol).corto}{franjaEfectiva(p, data, fecha) ? " · franja " + franjaEfectiva(p, data, fecha) : ""}</span>}
                  <button onClick={() => setA({ retiros: asistente.retiros.filter((_, k) => k !== i) })} className="rounded p-1 text-slate-500 hover:text-red-600"><X size={13} /></button>
                </div>
              );
            })}
            <button onClick={() => setA({ retiros: [...(asistente.retiros || []), { id: "", slot: "" }] })} className="text-xs text-blue-600 underline">+ Agregar persona que se retira antes</button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={armar} disabled={!puedeGenerar} className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40">
              Generar citación
            </button>
            <button onClick={() => setAsistente(null)} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">Cancelar</button>
            {faltanQuitar > 0 && <span className="text-xs text-amber-800">Elegí {faltanQuitar} recorrido(s) más para quitar.</span>}
            {!extrasOk && <span className="text-xs text-amber-800">Completá el horario de los adicionales (HH:MM).</span>}
            {!permisosOk && <span className="text-xs text-amber-800">Elegí el recorrido de cada permiso del día (si sacaste el recorrido que tenía cargado, elegí otro).</span>}
            {!retirosOk && <span className="text-xs text-amber-800">Completá persona y recorrido de los que se retiran antes.</span>}
            {!especialesOk && <span className="text-xs text-amber-800">Elegí en qué recorrido va cada servicio especial (si es equipo adicional, poné el horario).</span>}
          </div>
        </div>
      )}

      {!armada && !asistente && (
        <p className="rounded-md border border-dashed border-slate-300 bg-white/60 p-6 text-center text-sm text-slate-700">
          Antes de armar, revisá en <b>Personal</b> y <b>Unidades</b> quiénes están ausentes y qué unidades no salen. Después elegí la fecha y apretá "Armar citación".
        </p>
      )}

      {armada && (
        <>
          {base && <p className="mb-1 text-xs text-slate-600">Armada tomando como base la citación del {fmtFecha(base)}.</p>}
          {avisos.length > 0 && (
            <div className="mb-2 rounded-md border border-sky-300 bg-sky-50 p-2 text-xs text-sky-900">
              {avisos.map((a, i) => <p key={i}>• {a}</p>)}
            </div>
          )}
          {probs.length > 0 && (
            <div className="mb-2 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-800">
              <p className="mb-0.5 flex items-center gap-1 font-bold"><AlertTriangle size={12} /> Revisar ({probs.length})</p>
              {probs.slice(0, 12).map((a, i) => <p key={i}>• {a}</p>)}
              {probs.length > 12 && <p>… y {probs.length - 12} más.</p>}
            </div>
          )}

          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold">Citación del {fmtFecha(fecha)} — {filas.length} equipos</p>
            {ventanaCambio()}
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span className="rounded border border-violet-400 bg-violet-100 px-1.5 font-semibold text-violet-900">Team A</span>
              <span className="rounded border border-orange-500 bg-orange-100 px-1.5 font-bold text-orange-900">Sale con otra unidad</span>
              <span className="rounded border border-red-400 bg-red-50 px-1.5 text-red-700">No está presente</span>
            </div>
          </div>
          {tabla(filas, setFilas, false)}
          <button onClick={() => setFilas([...filas, { movil: "", hora: "", chofer: "", portavalor: "", cu1: "", cu2: "", detalle: "" }])} className="mt-1 text-xs text-blue-600 underline">+ Agregar fila</button>

          <div className="mb-1 mt-5 flex items-center justify-between rounded-md bg-amber-500 px-3 py-1.5 text-white">
            <span className="text-sm font-extrabold uppercase tracking-widest">Retenes</span>
            <span className="text-xs font-semibold">{retenes.length} {retenes.length === 1 ? "retén" : "retenes"}</span>
          </div>
          {retenes.length === 0 ? <p className="text-xs text-slate-500">No sobró personal ni unidades.</p> : tabla(retenes, setRetenes, true)}
          <button onClick={() => setRetenes([...retenes, { movil: "", hora: "", chofer: "", portavalor: "", cu1: "", cu2: "", detalle: "RETEN" }])} className="mt-1 text-xs text-blue-600 underline">+ Agregar retén</button>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button onClick={guardarCit} className="flex items-center gap-1 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"><Save size={14} /> Guardar en el historial</button>
            <button onClick={copiar} className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50"><Copy size={14} /> Texto para pegar en Excel</button>
            {msg && <span className="text-xs text-emerald-700">{msg}</span>}
          </div>
          {confirmada && (
            <div className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3">
              <p className="mb-2 text-sm font-bold text-emerald-900">Citación confirmada: archivos para exportar</p>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => exportar("weis")} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Descargar "Citacion Weis"</button>
                <button onClick={() => exportar("sige")} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Descargar "citacion Sigestion"</button>
                <button onClick={() => exportar("wsp")} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Descargar "Planilla de citacion WhatsApp"</button>
              </div>
              {msgExport && <p className="mt-1 text-xs text-emerald-900">{msgExport}</p>}
              {textoExport && (
                <div className="mt-2">
                  <p className="text-[11px] text-slate-600">Copiar para pegar en Excel (clic adentro, Ctrl+A, Ctrl+C):</p>
                  <textarea readOnly value={textoExport} onFocus={(e) => e.target.select()} className="h-32 w-full rounded border border-slate-300 p-1 font-mono text-[10px]" />
                </div>
              )}
            </div>
          )}
          {textoCopia && (
            <div className="mt-2">
              <p className="text-[11px] text-slate-600">Hacé clic adentro, Ctrl+A, Ctrl+C y pegalo en Excel:</p>
              <textarea readOnly value={textoCopia} onFocus={(e) => e.target.select()} className="h-40 w-full rounded border border-slate-300 p-1 font-mono text-[10px]" />
            </div>
          )}
          <p className="mt-3 text-[11px] text-slate-500">
            Es una propuesta: revisala y ajustala a mano antes de usarla. Guardala en el historial para que el armado de mañana sepa de dónde partir.
          </p>
        </>
      )}
    </div>
  );
}

export { CitacionTab };
