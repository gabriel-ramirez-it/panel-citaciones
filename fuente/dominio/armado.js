// Motor de la citación: planificación, armado de equipos y controles.
import { HORARIOS_RETEN_F, MAX_DIF_MIN, MAX_REPETIDOS, RECORRIDOS_BASE, ROLES, aMin, claveNombre, fmtFecha, inicioSemana } from "./base.js";
import { diaHabilAnterior, franjaDeHora, franjaEfectiva, habilita, operativaEn, presenteEn } from "./calendario.js";
import { rolDeCodigo } from "./datos.js";
import { especialDe } from "./habilitaciones.js";
import { AUSENTES_INICIAL, PERSONAL_INICIAL } from "./semilla.js";

const etiquetaServicio = (tipo) => (tipo === "Otro" ? "SERV. ESPECIAL" : "SERV. ESP. " + tipo);

function revisarPadron(data, rolBuscado) {
  const faltan = [];
  const rolMal = [];
  PERSONAL_INICIAL.forEach(([codigo, nombre]) => {
    const rolEsp = rolDeCodigo(codigo);
    if (rolBuscado && rolEsp !== rolBuscado) return;
    if (AUSENTES_INICIAL[codigo] && AUSENTES_INICIAL[codigo][1] === "Procesado") return;
    const k = claveNombre(nombre);
    const hay = data.personal.find((p) => claveNombre(p.nombre) === k);
    if (!hay) faltan.push([codigo, nombre]);
    else if (hay.rol !== rolEsp) rolMal.push([hay, rolEsp]);
  });
  return { faltan, rolMal };
}

// resumen para el asistente previo al armado
/**
 * Resumen para el asistente previo al armado: presentes por rol, equipos posibles y diferencia con los recorridos.
 * @param {import("./tipos").Documento} data
 * @param {import("./tipos").FechaISO} fecha
 */
function planificar(data, fecha) {
  const pres = (rol) => data.personal.filter((p) => p.rol === rol && presenteEn(p, fecha));
  const nCh = pres("chofer").length, nPv = pres("portavalor").length, nCu = pres("custodio").length;
  const uOp = data.flota.filter((u) => operativaEn(u, fecha)).length;
  const fijoR = (rol) => data.personal.filter((p) => p.rol === rol && p.retenFijo && presenteEn(p, fecha)).length; // los de retén fijo NO cuentan para el mínimo de 2 de retén
  const fijoCh = fijoR("chofer"), fijoPv = fijoR("portavalor"), fijoCu = fijoR("custodio");
  const mCh = 2 + fijoCh, mPv = 2 + fijoPv, mCu = 2 + fijoCu;
  const R = Math.max(0, Math.min(nCh - mCh, nPv - mPv, Math.floor((nCu - mCu) / 2), uOp));
  const limita = [];
  if (nCh - mCh === R) limita.push("choferes");
  if (nPv - mPv === R) limita.push("portavalores");
  if (Math.floor((nCu - mCu) / 2) === R) limita.push("custodios");
  if (uOp === R) limita.push("unidades operativas");
  const porFranja = [1, 2, 3].map((f) => ({
    f,
    ch: pres("chofer").filter((p) => franjaEfectiva(p, data, fecha) === f).length,
    pv: pres("portavalor").filter((p) => franjaEfectiva(p, data, fecha) === f).length,
    cu: pres("custodio").filter((p) => franjaEfectiva(p, data, fecha) === f).length,
    rec: RECORRIDOS_BASE.filter(([, h]) => franjaDeHora(h) === f).length,
  }));
  const sinFranja = data.personal.filter((p) => presenteEn(p, fecha) && !franjaEfectiva(p, data, fecha)).length;
  // recorridos adicionales: se propone uno más mientras con los recorridos actuales queden 3 o más de retén en cada categoría (choferes, portavalores y custodios) y una unidad libre
  const base = RECORRIDOS_BASE.length;
  let dif = R - base;
  if (R >= base) {
    const rCh = nCh - fijoCh - base, rPv = nPv - fijoPv - base, rCu = nCu - fijoCu - 2 * base, rUn = uOp - base;
    let k = 0;
    while (rCh - k >= 3 && rPv - k >= 3 && rCu - 2 * k >= 3 && rUn - k >= 1 && k < 10) k++;
    dif = k;
  }
  return { nCh, nPv, nCu, fijoCh, fijoPv, fijoCu, uOp, R: base + dif, base, dif, limita, porFranja, sinFranja };
}

// un servicio especial fuera del horario habitual de citación (06:00 a 10:00) no reemplaza solo a ningún recorrido: se pregunta
const fueraDeHorario = (h) => { const m = aMin(h); return m !== null && (m < 6 * 60 || m > 10 * 60); };

// recorridos del día: base - los que se quitan + los adicionales; los servicios especiales reemplazan al recorrido de horario más cercano
/**
 * Lugares a completar: los recorridos base (menos los quitados), los horarios extra y los servicios especiales.
 * @param {import("./tipos").OpcionesArmado} o
 * @returns {import("./tipos").Slot[]}
 */
function prepararSlots(o) {
  const quitar = new Set((o.quitar || []).map(String));
  /** @type {import("./tipos").Slot[]} */
  const slots = RECORRIDOS_BASE.filter(([n]) => !quitar.has(String(n))).map(([n, h]) => ({ key: "r" + n, rec: String(n), hora: h, tipoEsp: "", detalle: "" }));
  (o.extras || []).forEach((h, i) => { if (aMin(h) !== null) slots.push({ key: "x" + i, rec: "", hora: h, tipoEsp: "", detalle: "" }); });
  (o.especiales || []).forEach((s, i) => {
    if (aMin(s.hora) === null) return;
    let mejor = null;
    let dist = 1e9;
    // "reemplaza": "" = el recorrido de horario más cercano · "ninguno" = equipo adicional · "rN" = ese recorrido
    if (s.reemplaza && s.reemplaza !== "ninguno") mejor = slots.find((x) => x.key === s.reemplaza && !x.tipoEsp) || null;
    else if (!s.reemplaza) slots.filter((x) => !x.tipoEsp).forEach((x) => {
      const d = Math.abs(aMin(x.hora) - aMin(s.hora));
      if (d < dist) { dist = d; mejor = x; }
    });
    const det = (s.detalle || "").trim() || etiquetaServicio(s.tipo);
    if (mejor) { mejor.hora = s.hora; mejor.tipoEsp = s.tipo; mejor.detalle = det; mejor.servId = s.servId || ""; }
    else slots.push({ key: "e" + i, rec: "", hora: s.hora, tipoEsp: s.tipo, detalle: det, servId: s.servId || "" });
  });
  slots.forEach((s) => { s.franja = franjaDeHora(s.hora); });
  return slots.sort((a, b) => aMin(a.hora) - aMin(b.hora));
}

// ------------------------------------------------------------
// LÓGICA DE ARMADO
// ------------------------------------------------------------
/**
 * Arma la citación de `fecha` con los datos guardados (personal, flota, citaciones anteriores, permisos).
 * @param {import("./tipos").Documento} data
 * @param {import("./tipos").FechaISO} fecha
 * @param {import("./tipos").OpcionesArmado} [opts] lo que se eligió en el asistente
 * @returns {import("./tipos").ResultadoArmado}
 */
function armarCitacion(data, fecha, opts) {
  const o = { quitar: [], extras: [], especiales: [], prioridades: {}, ...(opts || {}) };
  const avisos = [];
  const { personal, flota, citaciones } = data;
  const previas = citaciones.filter((c) => c.fecha < fecha).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  const ultima = previas[0] || null;
  // las reglas de las 2 horas y de rotación de equipos se comparan solo con la citación del día hábil anterior
  const ayer = ultima && ultima.fecha === diaHabilAnterior(fecha) ? ultima : null;
  if (!ultima) avisos.push("No hay una citación anterior guardada: no se pueden aplicar las reglas de 'no repetir equipo' ni de las 2 horas.");
  else if (!ayer) avisos.push(`La última citación guardada es del ${fmtFecha(ultima.fecha)}, no del día hábil anterior (${fmtFecha(diaHabilAnterior(fecha))}): no se aplican las reglas de las 2 horas ni de rotación de equipos. Guardá la citación del día anterior para que se apliquen.`);
  const esLunes = new Date(fecha + "T00:00:00").getDay() === 1;

  const horaAyerPersona = {};
  const equiposAyer = new Set();
  const clave = (f) => [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).sort().join("|");
  if (ayer) {
    ayer.filas.forEach((f) => {
      const m = aMin(f.hora);
      [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => { if (m !== null) horaAyerPersona[id] = m; });
      equiposAyer.add(clave(f));
    });
  }
  const ayerEquipos = ayer ? ayer.filas.map((f) => new Set([f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean))) : [];
  const paresAyer = new Set(ayer ? ayer.filas.filter((f) => f.chofer && f.portavalor).map((f) => f.chofer + "|" + f.portavalor) : []);
  const parRepetido = (e) => (e.chofer && e.portavalor && paresAyer.has(e.chofer + "|" + e.portavalor) ? 1 : 0);
  const solapeMax = (m) => ayerEquipos.reduce((mx, s) => Math.max(mx, m.filter((id) => s.has(id)).length), 0);
  // retenes de la semana (lunes hasta ayer): no se repiten
  const lunes = inicioSemana(fecha);
  const retenPersonaSemana = new Set();
  const retenDiasSemana = {};
  const retenUltimoDia = {};
  citaciones.filter((c) => c.fecha >= lunes && c.fecha < fecha).forEach((c) => {
    c.retenes.forEach((r) => [r.chofer, r.portavalor, r.cu1, r.cu2].filter(Boolean).forEach((id) => { retenPersonaSemana.add(id); (retenDiasSemana[id] = retenDiasSemana[id] || []).push(c.fecha); if (!retenUltimoDia[id] || c.fecha > retenUltimoDia[id]) retenUltimoDia[id] = c.fecha; }));
  });
  // si en la semana hay personas guardadas que ya no existen en Personal (ids viejos), las reglas de retén y rotación no las pueden considerar
  const idsPersonal = new Set(personal.map((p) => p.id));
  const idsHuerfanos = new Set();
  citaciones.filter((c) => c.fecha >= lunes && c.fecha < fecha).forEach((c) => [...c.filas, ...c.retenes].forEach((r) => [r.chofer, r.portavalor, r.cu1, r.cu2].filter(Boolean).forEach((id) => { if (!idsPersonal.has(id)) idsHuerfanos.add(id); })));
  if (idsHuerfanos.size) avisos.push(`Atención: en las citaciones guardadas de esta semana hay ${idsHuerfanos.size} persona(s) que ya no figuran en Personal (se cargó o restauró la lista de nuevo). Para ellas no se pueden aplicar las reglas de retén y rotación.`);

  const slots = prepararSlots(o);
  const presentes = (rol) => personal.filter((p) => p.rol === rol && presenteEn(p, fecha));

  // franja de cada persona (si falta, va a la franja con menos gente de su rol)
  const frDe = {};
  ROLES.forEach((r) => {
    const lista = presentes(r.key);
    const cuenta = { 1: 0, 2: 0, 3: 0 };
    lista.forEach((p) => { const f = franjaEfectiva(p, data, fecha); if (f) { cuenta[f]++; frDe[p.id] = f; } });
    lista.filter((p) => !frDe[p.id]).forEach((p) => {
      const f = [1, 2, 3].sort((a, b) => cuenta[a] - cuenta[b])[0];
      cuenta[f]++;
      frDe[p.id] = f;
      if (!p.retenFijo) avisos.push(`${p.nombre} no tiene franja cargada: lo puse en la franja ${f} (cambiala en Personal).`);
    });
  });

  // orden: primero salen a recorrido los que ya fueron retén esta semana (no se repite retén; pesa más que el Team A),
  // después los prioritarios (Team A) y el resto por el horario de ayer
  const cmp = (a, b) =>
    (retenPersonaSemana.has(b.id) ? 1 : 0) - (retenPersonaSemana.has(a.id) ? 1 : 0) ||
    // si hay que repetir un retén, que sea el que fue retén hace más tiempo: los de retén más reciente salen primero a recorrido
    (retenUltimoDia[a.id] === retenUltimoDia[b.id] ? 0 : (retenUltimoDia[a.id] || "") < (retenUltimoDia[b.id] || "") ? 1 : -1) ||
    (b.prioridad ? 1 : 0) - (a.prioridad ? 1 : 0) ||
    (horaAyerPersona[a.id] ?? 1e9) - (horaAyerPersona[b.id] ?? 1e9) ||
    (a.codigo || "~").localeCompare(b.codigo || "~", undefined, { numeric: true });
  const usados = new Set();
  // personas que vos mandaste de retén ese día (desde Permisos): no salen a recorridos y quedan de retén en su franja
  const retenForz = new Map((o.retenForzado || []).map((x) => [x.id, x.nota || ""]));
  const retenDesde = Object.fromEntries((o.retenForzado || []).filter((x) => x.desde).map((x) => [x.id, x.desde])); // ingreso tarde: su retén no puede ser antes de que ingrese
  personal.filter((p) => retenForz.has(p.id)).forEach((p) => {
    if (!presenteEn(p, fecha)) { avisos.push(`${p.nombre} tiene permiso y lo mandaste de retén, pero está ${p.estado.toLowerCase()}: no se lo cita.`); retenForz.delete(p.id); return; }
    usados.add(p.id);
  });
  // personas con retén fijo: no salen a recorridos, quedan de retén a su horario
  const retenFijoDe = personal.filter((p) => p.retenFijo && presenteEn(p, fecha));
  retenFijoDe.forEach((p) => usados.add(p.id));

  // 1) servicios especiales: unidad y 4 personas habilitadas; se prioriza la franja del horario, si no alcanza se trae la más cercana
  const equipoEsp = {};
  slots.filter((s) => s.tipoEsp && s.tipoEsp !== "Otro").forEach((s) => {
    const eq = { chofer: "", portavalor: "", cu: [] };
    const traer = (rol, n) => {
      const cand = personal
        .filter((p) => p.rol === rol && presenteEn(p, fecha) && !usados.has(p.id) && habilita(especialDe(p, fecha), s.tipoEsp))
        .sort((a, b) => Math.abs(frDe[a.id] - s.franja) - Math.abs(frDe[b.id] - s.franja) || cmp(a, b));
      const elegidos = cand.slice(0, n);
      elegidos.forEach((p) => {
        usados.add(p.id);
        if (frDe[p.id] !== s.franja) avisos.push(`Servicio especial ${s.tipoEsp} ${s.hora}: ${p.nombre} es de la franja ${frDe[p.id]} (no había habilitados suficientes en la franja ${s.franja}).`);
      });
      if (elegidos.length < n) avisos.push(`Servicio especial ${s.tipoEsp} ${s.hora}: faltan ${n - elegidos.length} ${rol}(es) habilitados para ${s.tipoEsp}.`);
      return elegidos.map((p) => p.id);
    };
    eq.chofer = traer("chofer", 1)[0] || "";
    eq.portavalor = traer("portavalor", 1)[0] || "";
    eq.cu = traer("custodio", 2);
    equipoEsp[s.key] = eq;
  });
  // servicios de tipo "Otro" (cliente en especial): no piden habilitación, se arman como un recorrido común
  const comunes = slots.filter((s) => !equipoEsp[s.key]);
  // quien sale fuera de su franja va lo más cerca posible de su franja: el de una franja anterior a los primeros horarios, el de una posterior a los últimos
  const horasDeFranja = (f) => { const h = slots.filter((s) => s.franja === f).map((s) => aMin(s.hora)); return h.length ? h : [{ 1: 6 * 60, 2: 8 * 60, 3: 9.5 * 60 }[f]]; };
  const distFranja = (id, hora) => { const f = frDe[id]; const m = aMin(hora); if (!f || m === null || franjaDeHora(hora) === f) return 0; return Math.min(...horasDeFranja(f).map((x) => Math.abs(m - x))); };
  const cupo = { 1: 0, 2: 0, 3: 0 };
  comunes.forEach((s) => { cupo[s.franja]++; });

  // personas que se retiran antes (elegidas para este día): van sí o sí al recorrido indicado
  const forzados = {}; // slot.key -> { chofer, portavalor, cu: [] }
  const quitadosCupo = { chofer: { 1: 0, 2: 0, 3: 0 }, portavalor: { 1: 0, 2: 0, 3: 0 }, custodio: { 1: 0, 2: 0, 3: 0 } };
  const notasSlot = {};
  // personas con horario fijo ("siempre citadas entre X y Y"): se las pone solas en un recorrido común dentro de esa ventana
  const retirosUsuario = o.retiros || [];
  const retirosAuto = [];
  const ocupa = {}; // slot.key|rol -> cantidad ya indicada
  const contar = (k) => (ocupa[k] = (ocupa[k] || 0) + 1);
  retirosUsuario.forEach((rt) => { const p = personal.find((x) => x.id === rt.id); if (p && rt.slot) contar(rt.slot + "|" + p.rol); });
  const yaIndicados = new Set(retirosUsuario.map((r) => r.id));
  personal.filter((p) => p.ventana && presenteEn(p, fecha) && !yaIndicados.has(p.id)).sort((a, b) => (a.codigo || "~").localeCompare(b.codigo || "~", undefined, { numeric: true })).forEach((p) => {
    const d = aMin(p.ventana.desde), h = aMin(p.ventana.hasta);
    const cap = p.rol === "custodio" ? 2 : 1;
    const cands = comunes.filter((s) => { const m = aMin(s.hora); return m !== null && d !== null && h !== null && m >= d && m <= h && (ocupa[s.key + "|" + p.rol] || 0) < cap; });
    if (!cands.length) return void avisos.push(`${p.nombre} tiene que salir entre las ${p.ventana.desde} y las ${p.ventana.hasta} pero no hay un recorrido libre en ese horario para ${p.rol}: quedó sin forzar.`);
    cands.sort((a, b) => (a.franja === frDe[p.id] ? 0 : 1) - (b.franja === frDe[p.id] ? 0 : 1) || (ocupa[a.key + "|" + p.rol] || 0) - (ocupa[b.key + "|" + p.rol] || 0) || aMin(a.hora) - aMin(b.hora));
    contar(cands[0].key + "|" + p.rol);
    retirosAuto.push({ id: p.id, slot: cands[0].key, nota: "", auto: true });
  });
  [...retirosUsuario, ...retirosAuto].forEach((rt) => {
    const p = personal.find((x) => x.id === rt.id);
    const s = comunes.find((x) => x.key === rt.slot);
    if (!p || !s) return;
    if (!presenteEn(p, fecha)) return void avisos.push(`${p.nombre} se retira antes pero está ${p.estado.toLowerCase()}: no se lo puso.`);
    if (usados.has(p.id)) return void avisos.push(`${p.nombre} ya estaba en un servicio especial: no se lo pudo poner en el recorrido de las ${s.hora}.`);
    const e = (forzados[s.key] = forzados[s.key] || { chofer: "", portavalor: "", cu: [] });
    if (p.rol === "custodio" ? e.cu.length >= 2 : e[p.rol]) return void avisos.push(`${p.nombre} se retira antes pero el recorrido de las ${s.hora} ya tiene otro ${p.rol} indicado: lo dejé sin forzar.`);
    if (p.rol === "custodio") e.cu.push(p.id); else e[p.rol] = p.id;
    usados.add(p.id);
    quitadosCupo[p.rol][s.franja]++;
    if (rt.nota) notasSlot[s.key] = [...(notasSlot[s.key] || []), rt.nota];
    if (frDe[p.id] !== s.franja && !rt.auto) avisos.push(`${p.nombre} es de la franja ${frDe[p.id]} y lo pusiste en el recorrido de las ${s.hora}.`);
  });

  // 2) personal de recorridos comunes por franja, con traslado desde la franja más cercana si falta gente
  const ruta = { chofer: {}, portavalor: {}, custodio: {} };
  const sobra = { chofer: {}, portavalor: {}, custodio: {} };
  ROLES.forEach((r) => {
    const cap = r.key === "custodio" ? 2 : 1;
    [1, 2, 3].forEach((f) => {
      const pool = presentes(r.key).filter((p) => !usados.has(p.id) && frDe[p.id] === f).sort(cmp);
      const cupoRol = Math.max(0, cupo[f] * cap - quitadosCupo[r.key][f]);
      ruta[r.key][f] = pool.slice(0, cupoRol);
      sobra[r.key][f] = pool.slice(cupoRol);
    });
    [1, 2, 3].forEach((f) => {
      let falta = Math.max(0, cupo[f] * cap - quitadosCupo[r.key][f]) - ruta[r.key][f].length;
      [1, 2, 3].filter((g) => g !== f).sort((a, b) => Math.abs(a - f) - Math.abs(b - f)).forEach((g) => {
        while (falta > 0 && sobra[r.key][g].length) {
          const horasF = comunes.filter((s) => s.franja === f).map((s) => aMin(s.hora));
          const objetivo = horasF.length ? horasF.reduce((a, b) => a + b, 0) / horasF.length : 8 * 60;
          // si el que sobra está a dos franjas (1 ↔ 3), se corre en cadena: el de la franja del medio pasa a la que falta y el que sobra ocupa su lugar, así nadie salta dos franjas
          if (Math.abs(g - f) === 2) {
            const medio = 2;
            // solo gente que es de la franja del medio: alguien que ya vino corrido de otra franja no se vuelve a correr (saltaría dos franjas)
            const candM = ruta[r.key][medio].filter((x) => frDe[x.id] === medio && !x.franjaFija && !x.ventana && !x.prioridad).sort((a, b) => Math.abs((horaAyerPersona[a.id] ?? objetivo) - objetivo) - Math.abs((horaAyerPersona[b.id] ?? objetivo) - objetivo));
            if (candM.length && sobra[r.key][g].some((x) => !x.franjaFija)) {
              const pm = candM[0];
              const horasM = comunes.filter((s) => s.franja === medio).map((s) => aMin(s.hora));
              const objM = horasM.length ? horasM.reduce((a, b) => a + b, 0) / horasM.length : 8 * 60;
              const donante = [...sobra[r.key][g]].filter((x) => !x.franjaFija).sort((a, b) => Math.abs((horaAyerPersona[a.id] ?? objM) - objM) - Math.abs((horaAyerPersona[b.id] ?? objM) - objM))[0];
              sobra[r.key][g] = sobra[r.key][g].filter((x) => x.id !== donante.id);
              ruta[r.key][medio] = ruta[r.key][medio].filter((x) => x.id !== pm.id);
              ruta[r.key][medio].push(donante);
              ruta[r.key][f].push(pm);
              falta--;
              avisos.push(`${pm.nombre} (franja ${medio}) sale en la franja ${f} y ${donante.nombre} (franja ${g}) sale en la franja ${medio}, porque en la franja ${f} faltaba ${r.uno.toLowerCase()} y así nadie salta dos franjas.`);
              continue;
            }
          }
          const ordenados = [...sobra[r.key][g]].sort((a, b) => Math.abs((horaAyerPersona[a.id] ?? objetivo) - objetivo) - Math.abs((horaAyerPersona[b.id] ?? objetivo) - objetivo));
          const p = ordenados.find((x) => !x.franjaFija);
          if (!p) break;
          sobra[r.key][g] = sobra[r.key][g].filter((x) => x.id !== p.id);
          ruta[r.key][f].push(p);
          falta--;
          avisos.push(`${p.nombre} (franja ${g}) sale en la franja ${f} porque en esa franja faltaba ${r.uno.toLowerCase()}.`);
        }
      });
      if (falta > 0) avisos.push(`Franja ${f}: falta${falta > 1 ? "n" : ""} ${falta} ${r.uno.toLowerCase()}(es) para completar los recorridos.`);
    });
  });
  // los que mandaste de retén desde Permisos se suman al retén de su franja
  personal.filter((p) => retenForz.has(p.id)).forEach((p) => {
    const f = frDe[p.id] || 1;
    if (!retenDesde[p.id]) sobra[p.rol][f] = [...(sobra[p.rol][f] || []), p]; // los que ingresan tarde se ubican aparte, a su hora de ingreso
    avisos.push(`${p.nombre} queda de retén porque lo elegiste así en Permisos.` + (retenPersonaSemana.has(p.id) ? ` Ya fue retén el ${(retenDiasSemana[p.id] || []).map((d) => fmtFecha(d)).join(", ")}.` : ""));
  });

  // 3) acomodar dentro de cada franja: los recorridos del Team A se arman solo con Team A (en los horarios más cercanos a los de ayer) y el resto con quienes no son Team A
  const equipos = {}; // slot.key -> {chofer, portavalor, cu:[a,b]}
  comunes.forEach((s) => { equipos[s.key] = { chofer: "", portavalor: "", cu: ["", ""] }; });
  [1, 2, 3].forEach((f) => {
    const sf = comunes.filter((s) => s.franja === f);
    // recorridos reservados al Team A de esta franja: los más cercanos al horario en que salieron ayer (si no hay dato, los primeros)
    const aDeFranja = ROLES.map((r) => ({ r, lista: ruta[r.key][f].filter((p) => p.prioridad && !usados.has(p.id)) }));
    const kA = Math.min(sf.filter((s) => !forzados[s.key]).length, Math.max(0, ...aDeFranja.map(({ r, lista }) => Math.ceil(lista.length / (r.key === "custodio" ? 2 : 1)))));
    const horasA = aDeFranja.flatMap(({ lista }) => lista.map((p) => horaAyerPersona[p.id])).filter((x) => x !== undefined);
    const objA = horasA.length ? horasA.reduce((a, b) => a + b, 0) / horasA.length : null;
    // los primeros horarios quedan para los que vienen de una franja anterior y los últimos para los de una posterior (no se reservan para el Team A)
    const capR = (r) => (r.key === "custodio" ? 2 : 1);
    const libresF = sf.filter((s) => !forzados[s.key]).sort((a, b) => aMin(a.hora) - aMin(b.hora));
    const movBajo = Math.max(0, ...ROLES.map((r) => Math.ceil(ruta[r.key][f].filter((p) => !p.prioridad && frDe[p.id] < f).length / capR(r))));
    const movAlto = Math.max(0, ...ROLES.map((r) => Math.ceil(ruta[r.key][f].filter((p) => !p.prioridad && frDe[p.id] > f).length / capR(r))));
    const borde = new Set([...libresF.slice(0, movBajo), ...libresF.slice(Math.max(movBajo, libresF.length - movAlto))].map((s) => s.key));
    const slotsA = new Set(sf.filter((s) => !forzados[s.key]).sort((a, b) => (borde.has(a.key) ? 1 : 0) - (borde.has(b.key) ? 1 : 0) || (objA === null ? aMin(a.hora) - aMin(b.hora) : Math.abs(aMin(a.hora) - objA) - Math.abs(aMin(b.hora) - objA))).slice(0, kA).map((s) => s.key));
    ROLES.forEach((r) => {
      const cap = r.key === "custodio" ? 2 : 1;
      const posiciones = [];
      sf.forEach((s) => { for (let i = 0; i < cap; i++) posiciones.push({ s, i, ocupado: null }); });
      sf.forEach((s) => {
        const fz = forzados[s.key];
        if (!fz) return;
        const ids = r.key === "custodio" ? fz.cu : fz[r.key] ? [fz[r.key]] : [];
        ids.forEach((id) => {
          const pos = posiciones.find((x) => x.s.key === s.key && !x.ocupado);
          if (pos) pos.ocupado = personal.find((p) => p.id === id);
        });
      });
      const personas = ruta[r.key][f];
      // los que vienen de una franja anterior van primero (primeros horarios) y los de una franja posterior al final (últimos horarios)
      const lado = (p) => (frDe[p.id] && frDe[p.id] < f ? -1 : frDe[p.id] && frDe[p.id] > f ? 1 : 0);
      const prio = personas.filter((p) => p.prioridad).sort((a, b) => lado(a) - lado(b));
      const resto = personas
        .filter((p) => !p.prioridad)
        .sort((a, b) => lado(a) - lado(b) || (horaAyerPersona[a.id] ?? 7.5 * 60) - (horaAyerPersona[b.id] ?? 7.5 * 60) || (a.codigo || "~").localeCompare(b.codigo || "~", undefined, { numeric: true }));
      // Team A: recorridos solo de Team A; si no alcanzan para completar los 4, el resto se completa con otras personas
      prio.forEach((p) => {
        const pos = posiciones.find((x) => !x.ocupado && slotsA.has(x.s.key)) || posiciones.find((x) => !x.ocupado);
        if (pos) pos.ocupado = p;
      });
      resto.forEach((p) => { const pos = posiciones.find((x) => !x.ocupado && !slotsA.has(x.s.key)) || posiciones.find((x) => !x.ocupado); if (pos) pos.ocupado = p; });
      posiciones.forEach((pos) => {
        const e = equipos[pos.s.key];
        const id = pos.ocupado ? pos.ocupado.id : "";
        if (r.key === "custodio") e.cu[pos.i] = id; else e[r.key] = id;
      });
    });
    sf.forEach((s) => {
      const e = equipos[s.key];
      const ids = [e.chofer, e.portavalor, e.cu[0], e.cu[1]];
      const a = ids.filter((id) => (personal.find((p) => p.id === id) || {}).prioridad).length;
      if (a > 0 && a < 4) avisos.push(`Team A (recorrido ${s.rec || s.hora}): salen ${a} de 4 del Team A (no alcanzan para completar el equipo); el resto se completó con otras personas.`);
    });
    // rotación: ningún equipo puede repetir más de 2 personas de un equipo de ayer. Los equipos del Team A rotan primero solo entre gente del Team A; si así no se cumple la rotación se mezclan con el resto
    if (ayer) {
      const ids = sf.map((s) => s.key);
      const esA = (id) => !!(personal.find((p) => p.id === id) || {}).prioridad;
      const forzadosIds = new Set(Object.values(forzados).flatMap((e) => [e.chofer, e.portavalor, ...e.cu]).filter(Boolean));
      const fijo = (id) => forzadosIds.has(id);
      let separarA = true; // primero se rota sin mezclar Team A con el resto; si así no se cumple la rotación, se permite mezclar
      const idsDe = (e) => [e.chofer, e.portavalor, e.cu[0], e.cu[1]].filter(Boolean);
      const penal = (e) => {
        const m = idsDe(e);
        return Math.max(0, solapeMax(m) - MAX_REPETIDOS) + parRepetido(e);
      };
      /** @type {(e: any) => [string, number | null][]} celdas de un equipo: [campo, índice de custodio] */
    const celdas = (e) => [["chofer", null], ["portavalor", null], ["cu", 0], ["cu", 1]];
      const leer = (e, [c, k]) => (k === null ? e[c] : e.cu[k]);
      const poner = (e, [c, k], v) => { if (k === null) e[c] = v; else e.cu[k] = v; };
      const slotDe = Object.fromEntries(sf.map((s) => [s.key, s]));
      // una persona solo puede pasar a otro horario si respeta las 2 hs de ayer (salvo lunes) y su franja (o ya estaba fuera de ella)
      const puedeIr = (id, nueva, vieja) => {
        // la franja manda sobre la regla de las 2 hs: volver a la propia franja siempre se permite
        if (franjaDeHora(nueva) === frDe[id] && franjaDeHora(vieja) !== frDe[id]) return true;
        const ayerMin = horaAyerPersona[id];
        if (!esLunes && ayerMin !== undefined && Math.abs(aMin(nueva) - ayerMin) > MAX_DIF_MIN) return false;
        // fuera de su franja: no se lo aleja más de su franja
        if (franjaDeHora(vieja) !== frDe[id] && franjaDeHora(nueva) !== frDe[id] && distFranja(id, nueva) > distFranja(id, vieja)) return false;
        return franjaDeHora(nueva) === frDe[id] || franjaDeHora(vieja) !== frDe[id];
      };
      for (const separar of [true, false]) {
      separarA = separar;
      let mejora = true;
      let vueltas = 0;
      while (mejora && vueltas++ < 30) {
        mejora = false;
        for (let x = 0; x < ids.length; x++) {
          for (let y = x + 1; y < ids.length; y++) {
            const ea = equipos[ids[x]];
            const eb = equipos[ids[y]];
            const ha = slotDe[ids[x]].hora;
            const hb = slotDe[ids[y]].hora;
            if (penal(ea) + penal(eb) === 0) continue;
            for (const ca of celdas(ea)) {
              for (const cb of celdas(eb)) {
                if (ca[0] !== cb[0]) continue;
                const pa = leer(ea, ca);
                const pb = leer(eb, cb);
                if (!pa || !pb || pa === pb || fijo(pa) || fijo(pb)) continue;
                if (separarA && esA(pa) !== esA(pb)) continue; // primero el Team A rota entre sí y el resto entre sí
                if (!puedeIr(pa, hb, ha) || !puedeIr(pb, ha, hb)) continue;
                const antes = penal(ea) + penal(eb);
                poner(ea, ca, pb); poner(eb, cb, pa);
                if (penal(ea) + penal(eb) < antes) { mejora = true; } else { poner(ea, ca, pa); poner(eb, cb, pb); }
              }
            }
          }
        }
      }
      }
    }
  });
  slots.filter((s) => equipoEsp[s.key]).forEach((s) => { equipos[s.key] = { chofer: equipoEsp[s.key].chofer, portavalor: equipoEsp[s.key].portavalor, cu: [equipoEsp[s.key].cu[0] || "", equipoEsp[s.key].cu[1] || ""] }; });

  // 3b) recorridos 8 y 9: se intenta poner las UNIDADES que ayer quedaron de retén (las que estaban en un retén con chofer),
  //     cada una con su chofer (el dueño de la unidad). Lo que cuenta es la unidad, no si el chofer fue retén.
  const retenAyerCh = new Set(), retenAyerMovil = new Set(), retenAyerMovilDe = {};
  // unidad de retén = la que estaba en un retén con chofer (las que solo figuran como disponibles, sin chofer, no cuentan)
  if (ayer) (ayer.retenes || []).forEach((rt) => { if (rt.movil && rt.chofer) { retenAyerMovil.add(rt.movil); retenAyerCh.add(rt.chofer); retenAyerMovilDe[rt.chofer] = rt.movil; } });
  const slotsRet = ["r8", "r9"];
  const unidadPropiaOp = (id) => { const u = flota.find((x) => x.choferId === id); return u && operativaEn(u, fecha) ? u : null; };
  const ligadoReten = (id) => !!id && !!unidadPropiaOp(id) && retenAyerMovil.has(unidadPropiaOp(id).numero);
  if (ayer && retenAyerMovil.size) {
    const idsE = (e) => [e.chofer, e.portavalor, e.cu[0], e.cu[1]].filter(Boolean);
    const penE = (e) => Math.max(0, solapeMax(idsE(e)) - MAX_REPETIDOS) + parRepetido(e);
    const okIr = (id, nueva, vieja) => {
      if (franjaDeHora(nueva) === frDe[id] && franjaDeHora(vieja) !== frDe[id]) return true;
      const am = horaAyerPersona[id];
      if (!esLunes && am !== undefined && Math.abs(aMin(nueva) - am) > MAX_DIF_MIN) return false;
      return franjaDeHora(nueva) === frDe[id] || franjaDeHora(vieja) !== frDe[id];
    };
    const esAid = (id) => !!(personal.find((p) => p.id === id) || {}).prioridad;
    const bloqueado = new Set(Object.values(forzados).flatMap((e) => [e.chofer]).filter(Boolean));
    const comunesKeys = slots.filter((s) => !s.tipoEsp && equipos[s.key] && !forzados[s.key]);
    const yaSeEncargaron = new Set(slotsRet.filter((k) => equipos[k] && retenAyerCh.has(equipos[k].chofer)));
    slotsRet.forEach((k) => {
      const sl = slots.find((s) => s.key === k);
      if (!sl || sl.tipoEsp || forzados[k] || !equipos[k]) return;
      if (ligadoReten(equipos[k].chofer)) return;
      const actual = equipos[k].chofer;
      const candidatos = comunesKeys.filter((t) => t.key !== k && !slotsRet.includes(t.key));
      // solo 2 hs (para estos casos se permite romper la franja, nunca las 2 hs)
      const ok2hs = (id, nueva) => { const am = horaAyerPersona[id]; return esLunes || am === undefined || Math.abs(aMin(nueva) - am) <= MAX_DIF_MIN; };
      // pasada 1: respetando franja · pasada 2: rompiendo franja (con 2 hs). En esta regla no se tiene en cuenta el Team A.
      let hecho = false;
      for (const pasada of [1, 2]) {
        // al romper la franja, primero las opciones que dejan a cada uno más cerca de su franja
        const lista = pasada === 1 ? candidatos : [...candidatos].sort((a, b) => {
          const d = (t) => { const c = equipos[t.key].chofer; return c ? distFranja(c, sl.hora) + distFranja(actual, t.hora) : 1e9; };
          return d(a) - d(b);
        });
        for (const t of lista) {
          const c = equipos[t.key].chofer;
          if (!c || !ligadoReten(c) || bloqueado.has(c) || bloqueado.has(actual)) continue;
          if (pasada === 1 ? !okIr(c, sl.hora, t.hora) || !okIr(actual, t.hora, sl.hora) : !ok2hs(c, sl.hora) || !ok2hs(actual, t.hora)) continue;
          const antes = penE(equipos[k]) + penE(equipos[t.key]);
          equipos[k].chofer = c; equipos[t.key].chofer = actual;
          if (penE(equipos[k]) + penE(equipos[t.key]) > antes) { equipos[k].chofer = actual; equipos[t.key].chofer = c; continue; }
          if (pasada > 1) {
            const rompe = [[c, sl.hora], [actual, t.hora]].filter(([id, h]) => franjaDeHora(h) !== frDe[id]);
            rompe.forEach(([id]) => { [equipos[k], equipos[t.key]].forEach((e) => { e.exFr = [...(e.exFr || []), id]; }); });
            const nom = (id) => (personal.find((x) => x.id === id) || {}).nombre || "";
            avisos.push(`Recorrido ${sl.rec} (${sl.hora}): sale ${nom(c)} con su móvil ${unidadPropiaOp(c).numero} (ayer quedó de retén) y ${nom(actual)} pasa al recorrido de las ${t.hora}.` + (rompe.length ? ` Se rompe la franja de ${rompe.map(([id]) => nom(id)).join(" y ")} para cumplir la regla del 8 y 9 (las 2 hs se respetan).` : ""));
          }
          hecho = true;
          break;
        }
        if (hecho) break;
      }
    });
    slotsRet.forEach((k) => {
      const sl = slots.find((s) => s.key === k);
      if (sl && equipos[k] && !ligadoReten(equipos[k].chofer)) avisos.push(`Recorrido ${sl.rec} (${sl.hora}): no pude poner una unidad que ayer quedó de retén con su chofer (las 2 hs o la rotación no lo permiten, o su dueño no está). Si el chofer no tiene unidad propia operativa, se le da una de las que quedaron de retén.`);
    });
  }

  // 3c) no repetir retén en la semana: si alguien que ya fue retén quedaría otra vez de retén, se lo pasa a un recorrido de la franja vecina y queda de retén alguien de esa franja que todavía no lo fue
  {
    const esAid2 = (id) => !!(personal.find((p) => p.id === id) || {}).prioridad;
    const idsE2 = (e) => [e.chofer, e.portavalor, e.cu[0], e.cu[1]].filter(Boolean);
    const penE2 = (e) => Math.max(0, solapeMax(idsE2(e)) - MAX_REPETIDOS) + parRepetido(e);
    /** @type {(e: any, rol: string, id: string) => [string, number | null] | null} */
  const celdaDe = (e, rol, id) => (rol === "chofer" ? (e.chofer === id ? ["chofer", null] : null) : rol === "portavalor" ? (e.portavalor === id ? ["portavalor", null] : null) : e.cu[0] === id ? ["cu", 0] : e.cu[1] === id ? ["cu", 1] : null);
    const poner2 = (e, [c, k], v) => { if (k === null) e[c] = v; else e.cu[k] = v; };
    ROLES.forEach((r) => {
      [1, 2, 3].forEach((f) => {
        const repetidos = sobra[r.key][f].filter((p) => retenPersonaSemana.has(p.id) && !p.retenFijo && !p.ventana && !retenForz.has(p.id));
        // primero los que fueron retén hace menos tiempo (son los que más conviene sacar del retén)
        repetidos.sort((a, b) => ((retenUltimoDia[b.id] || "") > (retenUltimoDia[a.id] || "") ? 1 : -1));
        repetidos.forEach((P) => {
          const ayerMin = horaAyerPersona[P.id];
          const opciones = [];
          [f, f - 1, f + 1].filter((g) => g >= 1 && g <= 3 && (g === f || !P.franjaFija)).forEach((g) => {
            comunes.filter((sl) => sl.franja === g && !forzados[sl.key] && equipos[sl.key]).forEach((sl) => {
              sobra[r.key][g].length; // (los de retén de esa franja no se tocan)
              const e = equipos[sl.key];
              /** @type {[string, number | null][]} */ ([r.key === "custodio" ? ["cu", 0] : [r.key, null], ...(r.key === "custodio" ? [["cu", 1]] : [])]).forEach((cel) => {
                const q = cel[1] === null ? e[cel[0]] : e.cu[cel[1]];
                if (!q) return;
                const Q = personal.find((x) => x.id === q);
                if (!Q || retenPersonaSemana.has(Q.id) || Q.retenFijo || Q.ventana || frDe[Q.id] !== g) return;
                if (Q.franjaFija && g !== f) return; // una franja fija puede quedar de retén de su misma franja, no moverse a otra
                { const qAyer = horaAyerPersona[Q.id]; if (!esLunes && qAyer !== undefined && !(HORARIOS_RETEN_F[g] || []).some((h) => Math.abs(aMin(h) - qAyer) <= MAX_DIF_MIN)) return; }
                const mezcla = esAid2(Q.id) !== esAid2(P.id);
                if (!esLunes && ayerMin !== undefined && Math.abs(aMin(sl.hora) - ayerMin) > MAX_DIF_MIN) return;
                const antes = penE2(e);
                poner2(e, cel, P.id);
                const despues = penE2(e);
                poner2(e, cel, Q.id);
                if (despues > antes) return;
                opciones.push({ mezcla, g, sl, cel, Q, dist: ayerMin === undefined ? 0 : Math.abs(aMin(sl.hora) - ayerMin) });
              });
            });
          });
          if (!opciones.length) return;
          opciones.sort((a, b) => (a.mezcla ? 1 : 0) - (b.mezcla ? 1 : 0) || (a.g === f ? 0 : 1) - (b.g === f ? 0 : 1) || distFranja(P.id, a.sl.hora) - distFranja(P.id, b.sl.hora) || a.dist - b.dist);
          const { g, sl, cel, Q, mezcla } = opciones[0];
          poner2(equipos[sl.key], cel, P.id);
          sobra[r.key][f] = sobra[r.key][f].filter((x) => x.id !== P.id);
          sobra[r.key][g].push(Q);
          ruta[r.key][g] = ruta[r.key][g].filter((x) => x.id !== Q.id).concat(P);
          avisos.push(`${P.nombre} (franja ${f}) ya fue retén el ${(retenDiasSemana[P.id] || []).map((d) => fmtFecha(d)).join(", ")}: para no repetirlo sale en el recorrido ${sl.rec || sl.hora} (${sl.hora}${g === f ? "" : `, franja ${g}, un paso fuera de su franja`}${mezcla ? ", mezcla Team A con no Team A porque no había otra forma de no repetirlo" : ""}) y queda de retén ${Q.nombre}, de la franja ${g}.`);
        });
      });
    });
  }

  // 4) unidades: cada chofer sale con la suya; si falta o no está disponible, una libre y después la de un chofer que queda de retén
  const operativas = flota.filter((u) => operativaEn(u, fecha));
  const duenoDe = {};
  const habitualDe = {};
  flota.forEach((u) => { if (u.choferId) { duenoDe[u.numero] = u.choferId; if (!habitualDe[u.choferId]) habitualDe[u.choferId] = u; } });
  if (ultima) {
    ultima.filas.forEach((f) => {
      if (f.chofer && f.movil && !habitualDe[f.chofer]) {
        const u = flota.find((x) => x.numero === f.movil);
        if (u && !u.choferId) { habitualDe[f.chofer] = u; duenoDe[u.numero] = f.chofer; }
      }
    });
  }
  const presenteCh0 = new Set(presentes("chofer").map((p) => p.id));
  const unidadDe = {}; // slot.key -> unidad
  const tomadas = new Set();
  const sinCarga = !flota.some((u) => u.choferId);
  if (sinCarga) avisos.push("Todavía no asignaste choferes a las unidades (pestaña Unidades): usé la unidad con la que salió cada chofer el día anterior, si la hay.");
  slots.forEach((s) => {
    const ch = equipos[s.key].chofer;
    let u = ch && habitualDe[ch];
    if ((!u || !operativaEn(u, fecha)) && ch && retenAyerMovilDe[ch]) { const ur = flota.find((x) => x.numero === retenAyerMovilDe[ch]); if (ur && operativaEn(ur, fecha) && !tomadas.has(ur.numero) && !(duenoDe[ur.numero] && duenoDe[ur.numero] !== ch && presenteCh0.has(duenoDe[ur.numero]))) u = ur; }
    if (u && operativaEn(u, fecha) && !tomadas.has(u.numero) && habilita(u.especial, s.tipoEsp)) { unidadDe[s.key] = u; tomadas.add(u.numero); }
  });
  const choferesEnRuta = new Set(slots.map((s) => equipos[s.key].chofer).filter(Boolean));
  const presenteCh = new Set(presentes("chofer").map((p) => p.id));
  const porNumero = (a, b) => a.numero.localeCompare(b.numero, undefined, { numeric: true });
  const conPrioridadEsp = [...slots].sort((a, b) => (b.tipoEsp ? 1 : 0) - (a.tipoEsp ? 1 : 0));
  conPrioridadEsp.forEach((s) => {
    if (unidadDe[s.key]) return;
    const libres = operativas.filter((u) => !tomadas.has(u.numero) && habilita(u.especial, s.tipoEsp) && !(duenoDe[u.numero] && presenteCh.has(duenoDe[u.numero]))).sort((a, b) => (slotsRet.includes(s.key) ? (retenAyerMovil.has(b.numero) ? 1 : 0) - (retenAyerMovil.has(a.numero) ? 1 : 0) : 0) || porNumero(a, b));
    const deReten = operativas.filter((u) => !tomadas.has(u.numero) && habilita(u.especial, s.tipoEsp) && duenoDe[u.numero] && presenteCh.has(duenoDe[u.numero]) && !choferesEnRuta.has(duenoDe[u.numero])).sort(porNumero);
    const u = libres[0] || deReten[0];
    if (u) {
      unidadDe[s.key] = u;
      tomadas.add(u.numero);
      const ch = personal.find((p) => p.id === equipos[s.key].chofer);
      const hab = ch && habitualDe[ch.id];
      if (ch) avisos.push(`${ch.nombre} sale con el móvil ${u.numero} (${libres[0] ? "libre" : "de un chofer de retén"})${hab ? `, su móvil ${hab.numero} ${hab.estado !== "Operativa" ? "no está operativo" : "no pudo usarse"}` : ", no tiene unidad asignada"}.`);
    } else if (equipos[s.key].chofer || s.tipoEsp) {
      avisos.push(`Recorrido de las ${s.hora}${s.tipoEsp ? " (" + s.tipoEsp + ")" : ""}: no hay unidad${s.tipoEsp && s.tipoEsp !== "Otro" ? " habilitada" : ""} disponible, quedó sin móvil.`);
    }
  });

  const filas = slots.map((s) => {
    const e = equipos[s.key];
    return {
      movil: unidadDe[s.key] ? unidadDe[s.key].numero : "", hora: s.hora, chofer: e.chofer, portavalor: e.portavalor, cu1: e.cu[0], cu2: e.cu[1],
      detalle: [s.detalle, ...(notasSlot[s.key] || [])].filter(Boolean).join(" · "), rec: s.rec, esp: s.tipoEsp && s.tipoEsp !== "Otro" ? s.tipoEsp : "", ...(s.servId ? { servId: s.servId } : {}),
      exFranja: e.exFr || [],
    };
  });

  // 5) retenes: todos los que no salen, en el horario de retén de su franja
  const retenes = [];
  const conteoRet = { chofer: 0, portavalor: 0, custodio: 0 };
  // en un mismo horario de retén no se repite una persona de la misma categoría (por ejemplo, dos custodios: uno a las 06:00 y otro a las 07:00)
  const POOL_RETEN = ["06:00", "07:00", "08:00", "09:00", "09:30", "06:30", "07:30", "08:30", "10:00", "05:30", "10:30", "11:00"];
  const filasReten = {}; // hora -> fila
  const filaDe = (hora) => (filasReten[hora] = filasReten[hora] || { movil: "", hora, chofer: "", portavalor: "", cu1: "", cu2: "", detalle: "RETEN", rec: "", esp: "" });
  ROLES.forEach((r) => {
    const usadas = new Set();
    retenFijoDe.filter((p) => p.rol === r.key).forEach((p) => {
      conteoRet[r.key]++;
      usadas.add(p.retenFijo);
      const fila = filaDe(p.retenFijo);
      if (r.key === "custodio") fila.cu1 = p.id; else fila[r.key] = p.id;
    });
    // ingreso tarde mandado a retén: a su hora de ingreso, o el primer horario de retén libre después
    personal.filter((p) => p.rol === r.key && retenForz.has(p.id) && retenDesde[p.id]).forEach((p) => {
      conteoRet[r.key]++;
      const d = aMin(retenDesde[p.id]);
      const libres = [retenDesde[p.id], ...POOL_RETEN.filter((h) => aMin(h) > d).sort((a, b) => aMin(a) - aMin(b))];
      const hora = libres.find((h) => !usadas.has(h)) || retenDesde[p.id];
      usadas.add(hora);
      const fila = filaDe(hora);
      if (r.key === "custodio") { if (!fila.cu1) fila.cu1 = p.id; else fila.cu2 = p.id; } else fila[r.key] = p.id;
    });
    [1, 2, 3].forEach((f) => {
      const prefer = HORARIOS_RETEN_F[f];
      const centro = prefer.reduce((a, h) => a + aMin(h), 0) / prefer.length;
      sobra[r.key][f].forEach((p) => {
        conteoRet[r.key]++;
        const hora = [...prefer, ...POOL_RETEN.filter((h) => !prefer.includes(h)).sort((a, b) => Math.abs(aMin(a) - centro) - Math.abs(aMin(b) - centro))].find((h) => !usadas.has(h)) || prefer[0];
        usadas.add(hora);
        const fila = filaDe(hora);
        if (r.key === "custodio") fila.cu1 = p.id; else fila[r.key] = p.id;
      });
    });
  });
  // el retén de las 06:00 siempre tiene que tener un chofer, un portavalor y un custodio: si falta alguno se trae del retén más cercano
  {
    const H6 = "06:00";
    const fila6 = filaDe(H6);
    ROLES.forEach((r) => {
      const campo = r.key === "custodio" ? "cu1" : r.key;
      if (fila6[campo]) return;
      const campos = r.key === "custodio" ? ["cu1", "cu2"] : [r.key];
      const okDosHs = (id, hora) => esLunes || horaAyerPersona[id] === undefined || Math.abs(aMin(hora) - horaAyerPersona[id]) <= MAX_DIF_MIN;
      // los fijos y los que mandaste de retén desde Permisos no se mueven de su horario de retén
      const esFijo = (id) => !!(personal.find((x) => x.id === id) || {}).retenFijo || retenForz.has(id);
      const retRows = Object.values(filasReten).filter((fl) => fl.hora !== H6);
      const retPers = []; // personas de retén de este rol (fuera de las 06:00)
      retRows.forEach((fl) => campos.forEach((c) => { if (fl[c] && !esFijo(fl[c])) retPers.push({ fl, c, id: fl[c] }); }));
      const nombreDe = (id) => { const q = personal.find((x) => x.id === id); return q ? q.nombre : "Un " + r.uno.toLowerCase(); };
      // 1) alguien que ya está de retén y cumple las 2 hs
      const t1 = retPers.filter((x) => okDosHs(x.id, H6)).sort((a, b) => aMin(a.fl.hora) - aMin(b.fl.hora))[0];
      if (t1) {
        fila6[campo] = t1.id; t1.fl[t1.c] = "";
        avisos.push(`${nombreDe(t1.id)} pasa de retén a las ${t1.fl.hora} al de las 06:00, porque en ese horario siempre tiene que haber chofer, portavalor y custodio.`);
        return;
      }
      // 2) alguien que sale en un recorrido y cumple las 2 hs: pasa al retén de las 06:00 y un retén ocupa su lugar en el recorrido
      const rutaFilas = filas.filter((f) => !f.esp);
      const cands = [];
      rutaFilas.forEach((f) => campos.forEach((c) => {
        const id = f[c]; const q = personal.find((x) => x.id === id);
        if (!id || !q || q.retenFijo || q.ventana || (q.franjaFija && frDe[id] !== 1) || !okDosHs(id, H6)) return;
        cands.push({ f, c, id });
      }));
      cands.sort((a, b) => (retenPersonaSemana.has(a.id) ? 1 : 0) - (retenPersonaSemana.has(b.id) ? 1 : 0) || (frDe[a.id] === 1 ? 0 : 1) - (frDe[b.id] === 1 ? 0 : 1) || (retenUltimoDia[a.id] || "").localeCompare(retenUltimoDia[b.id] || "") || (horaAyerPersona[a.id] ?? 1e9) - (horaAyerPersona[b.id] ?? 1e9));
      for (const X of cands) {
        const Y = retPers.filter((y) => okDosHs(y.id, X.f.hora)).sort((a, b) => Math.abs(aMin(a.fl.hora) - aMin(X.f.hora)) - Math.abs(aMin(b.fl.hora) - aMin(X.f.hora)))[0] || retPers.sort((a, b) => Math.abs((horaAyerPersona[a.id] ?? aMin(X.f.hora)) - aMin(X.f.hora)) - Math.abs((horaAyerPersona[b.id] ?? aMin(X.f.hora)) - aMin(X.f.hora)))[0];
        if (!Y) break;
        X.f[X.c] = Y.id; Y.fl[Y.c] = "";
        fila6[campo] = X.id;
        if (r.key === "chofer") {
          const uX = X.f.movil; const uY = habitualDe[Y.id];
          if (uY && operativaEn(uY, fecha) && !tomadas.has(uY.numero)) { X.f.movil = uY.numero; tomadas.add(uY.numero); if (uX) tomadas.delete(uX); }
        }
        const rep = retenPersonaSemana.has(X.id);
        avisos.push(`${nombreDe(X.id)} (recorrido de las ${X.f.hora}) pasa al retén de las 06:00 y ${nombreDe(Y.id)} lo reemplaza en el recorrido, para que a las 06:00 haya ${r.uno.toLowerCase()} respetando las 2 hs.` + (rep ? ` Repite retén (ya fue el ${(retenDiasSemana[X.id] || []).map((d) => fmtFecha(d)).join(", ")}): es el que hace más tiempo.` : ""));
        return;
      }
      // 3) no hay forma de cumplir las 2 hs: se usa al retén más cercano en horario y se avisa
      const t3 = retPers.sort((a, b) => Math.abs((horaAyerPersona[a.id] ?? aMin(H6)) - aMin(H6)) - Math.abs((horaAyerPersona[b.id] ?? aMin(H6)) - aMin(H6)))[0];
      if (!t3) return void avisos.push(`El retén de las 06:00 no tiene ${r.uno.toLowerCase()}: no hay ninguno de retén ni en recorrido para pasar a esa hora.`);
      fila6[campo] = t3.id; t3.fl[t3.c] = "";
      avisos.push(`${nombreDe(t3.id)} pasa de retén a las ${t3.fl.hora} al de las 06:00 aunque no cumple las 2 hs respecto de ayer (${horaAyerPersona[t3.id] !== undefined ? String(Math.floor(horaAyerPersona[t3.id] / 60)).padStart(2, "0") + ":" + String(horaAyerPersona[t3.id] % 60).padStart(2, "0") : "s/d"}): no había nadie que lo cumpliera y a las 06:00 siempre tiene que haber ${r.uno.toLowerCase()}.`);
    });
    Object.keys(filasReten).forEach((h) => { const fl = filasReten[h]; if (!fl.chofer && !fl.portavalor && !fl.cu1 && !fl.cu2) delete filasReten[h]; });
  }
  Object.values(filasReten).forEach((fl) => {
    const notas = [fl.chofer, fl.portavalor, fl.cu1, fl.cu2].filter((id) => id && retenForz.get(id)).map((id) => retenForz.get(id));
    if (notas.length) fl.detalle = ["RETEN", ...notas].join(" · ");
    retenes.push(fl);
  });
  // aviso: quién repite retén en la semana y por qué no se pudo evitar
  Object.values(filasReten).forEach((fl) => {
    [fl.chofer, fl.portavalor, fl.cu1, fl.cu2].filter(Boolean).forEach((id) => {
      const p = personal.find((x) => x.id === id);
      if (!p || p.retenFijo || retenForz.has(id) || !retenPersonaSemana.has(id)) return;
      const fr = frDe[id];
      const frescos = (ruta[p.rol][fr] || []).filter((x) => !retenPersonaSemana.has(x.id) && !x.retenFijo).length;
      const dias = (retenDiasSemana[id] || []).map((d) => fmtFecha(d)).join(", ");
      avisos.push(`${p.nombre} repite retén (ya fue retén el ${dias}). ` + (frescos === 0 ? `En su franja ${fr} no quedó ${ROLES.find((r) => r.key === p.rol).uno.toLowerCase()} que no haya sido retén esta semana: para no repetirlo habría que sacarlo de su franja.` : `Hay ${frescos} de su franja en recorridos que no fueron retén, pero no se pudo cambiar sin romper otra regla (rotación, 2 hs o equipo).`));
    });
  });
  retenes.sort((a, b) => aMin(a.hora) - aMin(b.hora));
  // unidades de los retenes: la suya si está disponible; si no, una libre (sin chofer asignado o con el chofer ausente)
  const retConChofer = retenes.filter((r) => r.chofer);
  retConChofer.forEach((r) => {
    const u = habitualDe[r.chofer];
    if (u && operativaEn(u, fecha) && !tomadas.has(u.numero)) { r.movil = u.numero; tomadas.add(u.numero); }
  });
  retConChofer.filter((r) => !r.movil).forEach((r) => {
    const libre = operativas.filter((u) => !tomadas.has(u.numero) && !(duenoDe[u.numero] && presenteCh.has(duenoDe[u.numero]))).sort(porNumero)[0];
    if (libre) { r.movil = libre.numero; tomadas.add(libre.numero); }
    else avisos.push(`Retén de las ${r.hora}: no quedó ninguna unidad libre para asignarle.`);
  });
  // huecos: los retenes que quedaron sin unidad reciben las unidades operativas que no usó nadie (de choferes ausentes o sin chofer asignado)
  const sobrantes = operativas.filter((u) => !tomadas.has(u.numero) && !(duenoDe[u.numero] && presenteCh.has(duenoDe[u.numero]))).sort(porNumero);
  retenes.filter((r) => !r.movil).forEach((r) => {
    const u = sobrantes.shift();
    if (u) { r.movil = u.numero; tomadas.add(u.numero); }
  });
  if (sobrantes.length) avisos.push(`Quedan ${sobrantes.length} unidad(es) libres sin usar (${sobrantes.map((u) => u.numero).join(", ")}): no hay más retenes donde ponerlas.`);
  avisos.push(`Retenes: ${conteoRet.chofer} choferes, ${conteoRet.portavalor} portavalores, ${conteoRet.custodio} custodios${esLunes ? ". Es lunes: no se aplica la regla de las 2 hs." : "."}`);
  [["chofer", "choferes"], ["portavalor", "portavalores"], ["custodio", "custodios"]].forEach(([k, n]) => {
    if (conteoRet[k] < 2) avisos.push(`Atención: quedan solo ${conteoRet[k]} ${n} de retén (el mínimo es 2).`);
  });

  return { filas, retenes, avisos, base: ayer ? ayer.fecha : null };
}

// "2 hs", "1 h 30 min", "45 min" (el umbral de variación es configurable)
const textoMinutos = (m) => (m % 60 === 0 ? `${m / 60} ${m === 60 ? "h" : "hs"}` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

/**
 * Controles sobre una planilla armada (se recalculan al editar). Devuelve un texto por problema.
 * @param {import("./tipos").Documento} data
 * @param {import("./tipos").FechaISO} fecha
 * @param {import("./tipos").Fila[]} filas
 * @param {import("./tipos").Fila[]} retenes
 * @param {{ ids: Set<string>, filas: Set<string> }} [forz] personas y filas que cambió el usuario a mano
 * @returns {string[]}
 */
function controlar(data, fecha, filas, retenes, forz) {
  const probs = [];
  const FZ = " — lo forzaste vos";
  const px = (id) => (forz && forz.ids.has(id) ? FZ : "");
  const rx = (tag) => (forz && forz.filas.has(tag) ? FZ : "");
  const esLunes = new Date(fecha + "T00:00:00").getDay() === 1;
  const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
  const uniPorNum = Object.fromEntries(data.flota.map((u) => [u.numero, u]));
  const previas = data.citaciones.filter((c) => c.fecha < fecha).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  const ayer = previas[0] && previas[0].fecha === diaHabilAnterior(fecha) ? previas[0] : null;
  const horaAyer = {};
  const equiposAyer = new Set();
  const clave = (f) => [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).sort().join("|");
  if (ayer) {
    ayer.filas.forEach((f) => {
      const m = aMin(f.hora);
      [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => { if (m !== null) horaAyer[id] = m; });
      equiposAyer.add(clave(f));
    });
  }
  const lunes = inicioSemana(fecha);
  const retenSemana = new Set();
  data.citaciones.filter((c) => c.fecha >= lunes && c.fecha < fecha).forEach((c) => c.retenes.forEach((r) => [r.chofer, r.portavalor, r.cu1, r.cu2].filter(Boolean).forEach((id) => retenSemana.add(id))));

  const vistos = {};
  const todas = [...filas.map((f, i) => ({ f, tag: `fila ${i + 1}` })), ...retenes.map((f, i) => ({ f, tag: `retén ${i + 1}` }))];
  todas.forEach(({ f, tag }) => {
    [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => {
      vistos[id] = (vistos[id] || 0) + 1;
      const p = porId[id];
      if (p && !presenteEn(p, fecha)) probs.push(`${p.nombre} figura en ${tag} pero está ${p.estado.toLowerCase()}.${px(id)}`);
    });
    if (f.movil) {
      vistos["u" + f.movil] = (vistos["u" + f.movil] || 0) + 1;
      const u = uniPorNum[f.movil];
      if (u && !operativaEn(u, fecha)) probs.push(`El móvil ${f.movil} (${tag}) está ${u.estado.toLowerCase()}.${rx(tag)}`);
    }
  });
  Object.entries(vistos).forEach(([id, n]) => {
    if (n > 1) {
      if (id.startsWith("u")) probs.push(`El móvil ${id.slice(1)} está repetido en la planilla.`);
      else if (porId[id]) probs.push(`${porId[id].nombre} está repetido en la planilla.${px(id)}`);
    }
  });
  filas.forEach((f, i) => {
    const m = aMin(f.hora);
    const fr = franjaDeHora(f.hora);
    [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => {
      const p = porId[id];
      if (!p) return;
      if (!f.esp && !esLunes && m !== null && horaAyer[id] !== undefined && Math.abs(m - horaAyer[id]) > MAX_DIF_MIN) probs.push(`${p.nombre} (fila ${i + 1}) cambia más de ${textoMinutos(MAX_DIF_MIN)} respecto de ayer.${px(id)}`);
      const fe = franjaEfectiva(p, data, fecha);
      if (fe && m !== null && fe !== fr && !f.esp && !(retenSemana.has(id) && Math.abs(fe - fr) === 1) && !(f.exFranja || []).includes(id)) probs.push(`${p.nombre} (fila ${i + 1}) es de la franja ${fe} y sale a las ${f.hora}.${px(id)}`);
      if (f.esp && !habilita(especialDe(p, fecha), f.esp)) probs.push(`${p.nombre} (fila ${i + 1}) no está habilitado para ${f.esp}.${px(id)}`);
    });
    if (f.esp && f.movil) {
      const u = uniPorNum[f.movil];
      if (u && !habilita(u.especial, f.esp)) probs.push(`El móvil ${f.movil} (fila ${i + 1}) no está habilitado para ${f.esp}.${rx("fila " + (i + 1))}`);
    }
    if (ayer) {
      const m = [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean);
      const rep = ayer.filas.reduce((mx, y) => Math.max(mx, m.filter((id) => [y.chofer, y.portavalor, y.cu1, y.cu2].includes(id)).length), 0);
      if (!f.esp && f.chofer && f.portavalor && ayer.filas.some((y) => y.chofer === f.chofer && y.portavalor === f.portavalor)) probs.push(`El chofer y el portavalor de la fila ${i + 1} ya iban juntos en el mismo equipo ayer (no deberían repetirse, salvo servicio especial o falta de opciones).${rx("fila " + (i + 1))}`);
      if (rep > MAX_REPETIDOS) probs.push(`El equipo de la fila ${i + 1} repite ${rep} personas de un equipo de ayer (tienen que rotar al menos ${Math.max(0, 4 - MAX_REPETIDOS)}).${rx("fila " + (i + 1))}`);
    }
    if ([f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).length < 4 && f.movil) probs.push(`La fila ${i + 1} (móvil ${f.movil}) tiene el equipo incompleto.${rx("fila " + (i + 1))}`);
    if (f.chofer && !f.movil) probs.push(`La fila ${i + 1} no tiene móvil asignado.${rx("fila " + (i + 1))}`);
  });
  if (retenes.length) {
    const r6 = retenes.filter((f) => f.hora === "06:00");
    const falta6 = [["chofer", !r6.some((f) => f.chofer)], ["portavalor", !r6.some((f) => f.portavalor)], ["custodio", !r6.some((f) => f.cu1 || f.cu2)]].filter(([, x]) => x).map(([n]) => n);
    if (falta6.length) probs.push(`El retén de las 06:00 no tiene ${falta6.join(", ")} (siempre tiene que haber un chofer, un portavalor y un custodio).`);
  }
  retenes.forEach((f, i) => {
    [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => {
      const p = porId[id];
      if (!p) return;
      if (p.retenFijo) return; // retén fijo indicado por el usuario: no se controla franja ni repetición
      if (retenSemana.has(id)) probs.push(`${p.nombre} (retén ${i + 1}) ya fue retén esta semana.${px(id)}`);
      const fe = franjaEfectiva(p, data, fecha);
      if (fe && aMin(f.hora) !== null && fe !== franjaDeHora(f.hora)) probs.push(`${p.nombre} (retén ${i + 1}) es de la franja ${fe} y el retén está a las ${f.hora}.${px(id)}`);
    });
  });
  if (filas.length) {
    const cuenta = { chofer: 0, portavalor: 0, custodio: 0 };
    retenes.forEach((f) => { if (f.chofer) cuenta.chofer++; if (f.portavalor) cuenta.portavalor++; if (f.cu1) cuenta.custodio++; if (f.cu2) cuenta.custodio++; });
    if (cuenta.chofer < 2) probs.push(`Hay solo ${cuenta.chofer} choferes de retén (mínimo 2).`);
    if (cuenta.portavalor < 2) probs.push(`Hay solo ${cuenta.portavalor} portavalores de retén (mínimo 2).`);
    if (cuenta.custodio < 2) probs.push(`Hay solo ${cuenta.custodio} custodios de retén (mínimo 2).`);
  }
  return probs;
}

export { etiquetaServicio, revisarPadron, planificar, fueraDeHorario, prepararSlots, armarCitacion, controlar };
