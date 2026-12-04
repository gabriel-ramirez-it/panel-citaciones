// Pruebas del motor de citación (fuente/dominio) con datos REALES ANONIMIZADOS (tests/fixtures/datos-anonimos.json).
//  1. Reglas que el armado tiene que cumplir siempre, en seis semanas simuladas con feriados.
//  2. Que el resultado no cambie sin querer: se compara con tests/fixtures/motor-esperado.json (huella por día).
//     Si un cambio del motor es a propósito: npm run motor:esperado  (y revisar qué días cambiaron).
//  3. Configuración (feriados, franjas, umbrales) y datos de referencia.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { simular, conAzarFijo, FIXTURE } from "./simular-motor.js";
import * as base from "../fuente/dominio/base.js";
import * as cal from "../fuente/dominio/calendario.js";
import * as datos from "../fuente/dominio/datos.js";
import * as arm from "../fuente/dominio/armado.js";
import * as sem from "../fuente/dominio/semilla.js";
import * as sab from "../fuente/dominio/sabados.js";
import * as ind from "../fuente/dominio/indicadores.js";
import * as hab from "../fuente/dominio/habilitaciones.js";
import * as cfg from "../fuente/dominio/config.js";
import * as mat from "../fuente/exportacion/matrices.js";

const M = Object.assign({}, base, cal, datos, arm, sem, sab, ind, mat);
const ESPERADO = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "motor-esperado.json");
const huella = (x) => crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
after(() => { cfg.aplicarConfig(undefined); sem.cargarSemilla({}); });

cfg.aplicarConfig(undefined);
const R = simular(M);
const doc = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const porId = Object.fromEntries(doc.personal.map((p) => [p.id, p]));
const habiles = R.dias.filter((d) => d.filas);
const personas = (f) => [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean);

test("la simulación arma todos los días hábiles y ninguno feriado ni fin de semana", () => {
  assert.equal(habiles.length, 27);
  for (const d of habiles) {
    assert.ok(cal.esHabil(d.fecha), `${d.fecha} no es hábil`);
    assert.ok(d.filas.length >= 15, `${d.fecha}: solo ${d.filas.length} recorridos`);
  }
  for (const f of ["2026-11-23", "2026-12-07", "2026-12-08"]) assert.ok(!habiles.some((d) => d.fecha === f), `se armó el feriado ${f}`);
  assert.equal(R.dias.filter((d) => d.sabado).length, 5);
});

test("nadie repetido en el mismo día, ni ausentes, ni móviles fuera de servicio", () => {
  for (const d of habiles) {
    const vistos = new Set();
    for (const f of [...d.filas, ...d.retenes]) for (const id of personas(f)) {
      assert.ok(!vistos.has(id), `${d.fecha}: ${id} está dos veces`);
      vistos.add(id);
      assert.ok(porId[id], `${d.fecha}: ${id} no existe en Personal`);
    }
    const prohibidos = d.problemas.filter((p) => /repetido en la planilla|figura en .* pero está|El móvil .* está (en taller|rota)|no está habilitado|equipo incompleto|no tiene móvil asignado/.test(p));
    assert.deepEqual(prohibidos, [], `${d.fecha}: el control encontró ${prohibidos.join(" | ")}`);
  }
});

test("todos los citados tienen horario y cada recorrido tiene chofer, portavalor y dos custodios", () => {
  for (const d of habiles) for (const [i, f] of d.filas.entries()) {
    assert.match(f.hora, /^\d{2}:\d{2}$/, `${d.fecha} fila ${i + 1}: sin horario`);
    assert.ok(f.chofer && f.portavalor && f.cu1 && f.cu2, `${d.fecha} fila ${i + 1}: equipo incompleto`);
    assert.ok(f.movil, `${d.fecha} fila ${i + 1}: sin móvil`);
  }
});

test("regla de las 2 hs y rotación: lo que no se cumple lo informa el control", () => {
  // se recalcula aparte y se exige que cada caso figure entre los problemas del día
  let anterior = null;
  for (const d of habiles) {
    const lunes = new Date(d.fecha + "T00:00:00").getDay() === 1;
    if (anterior && anterior.fecha === cal.diaHabilAnterior(d.fecha)) {
      const horaAyer = {};
      for (const f of anterior.filas) for (const id of personas(f)) horaAyer[id] = base.aMin(f.hora);
      for (const [i, f] of d.filas.entries()) {
        for (const id of personas(f)) {
          const dif = horaAyer[id] === undefined ? 0 : Math.abs(base.aMin(f.hora) - horaAyer[id]);
          if (!lunes && !f.esp && dif > 120) assert.ok(d.problemas.some((p) => p.includes(`(fila ${i + 1}) cambia más de 2 hs`)), `${d.fecha} fila ${i + 1}: varía ${dif} min y el control no lo marca`);
        }
        const rep = Math.max(0, ...anterior.filas.map((y) => personas(f).filter((id) => personas(y).includes(id)).length));
        if (rep > 2) assert.ok(d.problemas.some((p) => p.includes(`fila ${i + 1} repite ${rep}`)), `${d.fecha} fila ${i + 1}: repite ${rep} y el control no lo marca`);
      }
    }
    anterior = d;
  }
});

test("retén de las 06:00 y mínimo de retenes: o se cumple o lo informa el control", () => {
  for (const d of habiles) {
    const r6 = d.retenes.filter((f) => f.hora === "06:00");
    if (!r6.some((f) => f.chofer) || !r6.some((f) => f.portavalor) || !r6.some((f) => f.cu1 || f.cu2)) assert.ok(d.problemas.some((p) => p.startsWith("El retén de las 06:00")), d.fecha);
    const ch = d.retenes.filter((f) => f.chofer).length;
    if (ch < 2) assert.ok(d.problemas.some((p) => p.startsWith(`Hay solo ${ch} choferes`)), d.fecha);
  }
});

test("después de un feriado avisa quiénes vuelven", () => {
  const d = habiles.find((x) => x.fecha === "2026-11-24");
  assert.deepEqual(d.feriado.feriados.map((f) => f.fecha), ["2026-11-23"]);
  const d2 = habiles.find((x) => x.fecha === "2026-12-09");
  assert.deepEqual(d2.feriado.feriados.map((f) => f.fecha).sort(), ["2026-12-07", "2026-12-08"]);
});

test("la exportación tiene una fila por recorrido y retén con los legajos ficticios", () => {
  const d = habiles[0];
  const { weis, sige, wsp } = d.exportacion;
  assert.equal(weis.length - 1, d.filas.length + d.retenes.length);
  assert.equal(sige.length - 1, d.filas.length + d.retenes.length);
  const legajos = new Set(doc.personal.map((p) => String(p.legajo)));
  for (const fila of weis.slice(1)) for (const v of [fila[3], fila[5], fila[7], fila[9]]) if (v) assert.ok(legajos.has(String(v)), `legajo ${v} desconocido`);
  assert.ok(wsp.length > d.filas.length * 3, "la planilla de WhatsApp tiene una fila por persona");
});

test("el resultado del motor no cambió (huella por día)", () => {
  const actual = { dias: Object.fromEntries(R.dias.map((d) => [d.fecha, huella(d)])), resumen: huella(R.resumen), personal: huella(R.personal) };
  if (process.env.ACTUALIZAR_ESPERADO === "1" || !fs.existsSync(ESPERADO)) {
    fs.writeFileSync(ESPERADO, JSON.stringify(actual, null, 1) + "\n");
    console.log("motor-esperado.json actualizado");
    return;
  }
  const esperado = JSON.parse(fs.readFileSync(ESPERADO, "utf8"));
  const distintos = Object.keys({ ...esperado.dias, ...actual.dias }).filter((f) => esperado.dias[f] !== actual.dias[f]);
  assert.deepEqual(distintos, [], `Cambió el armado de: ${distintos.join(", ")}. Si es a propósito: npm run motor:esperado`);
  assert.equal(actual.resumen, esperado.resumen, "cambió el resumen del período (Indicadores)");
  assert.equal(actual.personal, esperado.personal, "cambiaron los vencimientos de ausencias/vacaciones");
});

// ---------- configuración ----------
test("normConfig: valores de fábrica, fuera de rango y franjas al revés", () => {
  const c = cfg.normConfig(undefined);
  assert.equal(c.umbrales.maxDifMin, 120);
  assert.deepEqual(c.franjas, { fin1: "07:15", fin2: "09:00" });
  assert.ok(c.feriados["2026-12-25"]);
  const m = cfg.normConfig({ umbrales: { maxDifMin: 5000, maxRepetidos: "3", habAvisoDias: 30 }, franjas: { fin1: "10:00", fin2: "08:00" }, feriados: { "2027-13-01": "mal", "2027-05-01": " Trabajador ", x: "y" } });
  assert.equal(m.umbrales.maxDifMin, 120, "fuera de rango vuelve al de fábrica");
  assert.equal(m.umbrales.maxRepetidos, 3);
  assert.equal(m.umbrales.habAvisoDias, 30);
  assert.deepEqual(m.franjas, { fin1: "07:15", fin2: "09:00" }, "franjas al revés vuelven a las de fábrica");
  assert.deepEqual(m.feriados, { "2027-05-01": "Trabajador" }, "con lista propia no se mezclan los de fábrica");
  assert.deepEqual(cfg.normConfig({ feriados: {} }).feriados, {}, "se pueden quitar todos los feriados");
});

test("aplicarConfig cambia feriados, franjas y umbrales del motor", () => {
  try {
    assert.equal(cal.esHabil("2026-11-25"), true);
    cfg.aplicarConfig({ feriados: { "2026-11-25": "Prueba" }, franjas: { fin1: "07:00", fin2: "08:30" }, umbrales: { maxDifMin: 60 } });
    assert.equal(cal.esHabil("2026-11-25"), false);
    assert.equal(cal.esHabil("2026-12-25"), true, "la lista propia reemplaza a la de fábrica");
    assert.equal(cal.franjaDeHora("07:15"), 2);
    assert.equal(cal.franjaDeHora("08:45"), 3);
    // el control usa el umbral nuevo y lo dice en el mensaje
    const d = habiles.find((x) => x.fecha === "2026-11-11");
    const data = { ...datos.normalizarDatos(doc), citaciones: [...doc.citaciones, ...habiles.filter((x) => x.fecha < d.fecha).map((x) => ({ id: "c" + x.fecha, fecha: x.fecha, filas: x.filas, retenes: x.retenes }))] };
    const probs = conAzarFijo(() => arm.controlar(data, d.fecha, d.filas, d.retenes, { ids: new Set(), filas: new Set() }));
    assert.ok(probs.some((p) => p.includes("cambia más de 1 h respecto de ayer")), "con 60 min aparecen cambios de horario que antes no");
  } finally {
    cfg.aplicarConfig(undefined);
  }
  assert.equal(cal.esHabil("2026-11-25"), true);
  assert.equal(cal.franjaDeHora("07:15"), 1);
});

test("aviso de habilitaciones usa el umbral configurado", () => {
  const p = { id: "x", nombre: "Apellido, Nombre", hab: { cred: "2026-11-20", eze: "", aep: "", nota: "" } };
  try {
    cfg.aplicarConfig({ umbrales: { habAvisoDias: 5 } });
    assert.equal(hab.habPorVencer([p], "2026-11-09").length, 0);
    cfg.aplicarConfig({ umbrales: { habAvisoDias: 15 } });
    assert.equal(hab.habPorVencer([p], "2026-11-09").length, 1);
  } finally { cfg.aplicarConfig(undefined); }
});

test("normalizarDatos conserva la configuración solo si el documento la trae", () => {
  assert.equal("config" in datos.normalizarDatos(doc), false);
  const n = datos.normalizarDatos({ ...doc, config: { umbrales: { maxRepetidos: 1 } } });
  assert.equal(n.config.umbrales.maxRepetidos, 1);
  assert.equal(n.config.umbrales.maxDifMin, 120);
});

// ---------- datos de referencia ----------
test("cargarSemilla tolera datos vacíos o mal formados", () => {
  try {
    assert.equal(sem.cargarSemilla(null), false);
    assert.equal(sem.cargarSemilla({ personal: "x", legajoPorCodigo: [1, 2], migracionV2: { bajas: "no" } }), true);
    assert.deepEqual(sem.PERSONAL_INICIAL, []);
    assert.deepEqual(sem.LEGAJO_POR_CODIGO, {});
    assert.deepEqual(sem.MIGRACION_V2, { bajas: [], portavalor: null });
    // sin semilla el panel arranca vacío (nunca con datos de ejemplo)
    const d = conAzarFijo(() => datos.datosIniciales());
    assert.equal(d.personal.length, 0);
    assert.equal(d.flota.length, 0);
  } finally { sem.cargarSemilla({}); }
});

test("el motor no usa nada del navegador (puede correr en Node y en el servidor)", () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fuente", "dominio");
  for (const n of fs.readdirSync(dir)) {
    const t = fs.readFileSync(path.join(dir, n), "utf8").replace(/\/\/[^\n]*/g, "");
    assert.ok(!/\b(window|document|localStorage|React)\b/.test(t), `${n} usa el navegador o React`);
    assert.ok(!/from "\.\.\/(pantallas|marco)\//.test(t), `${n} importa pantallas o marco`);
  }
});
