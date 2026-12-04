// Pruebas de la fusión de tres vías del documento y del diff por registro (funciones puras).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fusionar3, diffRegistros, describirConflicto } from "../servidor/fusion-datos.js";

const base = () => ({
  version: 3,
  personal: [
    { id: 1, codigo: "CH1", nombre: "Persona A", estado: "Presente", nota: "" },
    { id: 2, codigo: "CH2", nombre: "Persona B", estado: "Presente", nota: "" },
    { id: 3, codigo: "PV1", nombre: "Persona C", estado: "Presente", nota: "" },
  ],
  flota: [{ id: 10, numero: "101", estado: "Operativa" }],
  partes: { "2026-11-01": { a: 1 } },
  franjaRef: "x",
});

test("cambios en registros distintos se combinan", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal[0].nota = "mía";
  suyo.personal[1].estado = "Vacaciones";
  const r = fusionar3(b, mio, suyo);
  assert.equal(r.ok, true);
  assert.equal(r.resultado.personal[0].nota, "mía");
  assert.equal(r.resultado.personal[1].estado, "Vacaciones");
});

test("campos distintos del mismo registro se combinan", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal[0].nota = "mía";
  suyo.personal[0].estado = "Enfermo";
  const r = fusionar3(b, mio, suyo);
  assert.equal(r.ok, true);
  assert.deepEqual(r.resultado.personal[0], { id: 1, codigo: "CH1", nombre: "Persona A", estado: "Enfermo", nota: "mía" });
});

test("el mismo campo con valores distintos es conflicto", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal[2].estado = "Licencia";
  suyo.personal[2].estado = "Vacaciones";
  const r = fusionar3(b, mio, suyo);
  assert.equal(r.ok, false);
  assert.deepEqual(r.conflictos[0].ruta, ["personal", 3, "estado"]);
  assert.equal(describirConflicto(r.conflictos[0], suyo), "Personal › PV1 Persona C › estado");
});

test("el mismo cambio de los dos lados no es conflicto", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal[2].estado = "Licencia";
  suyo.personal[2].estado = "Licencia";
  assert.equal(fusionar3(b, mio, suyo).ok, true);
});

test("altas de los dos lados se conservan, sin duplicar", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal.push({ id: 4, nombre: "Nueva mía" });
  suyo.personal.push({ id: 5, nombre: "Nueva suya" });
  const r = fusionar3(b, mio, suyo);
  assert.equal(r.ok, true);
  assert.deepEqual(r.resultado.personal.map((p) => p.id), [1, 2, 3, 5, 4]);
});

test("una baja de un lado y un cambio en otro registro del otro lado se combinan", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal.splice(1, 1); // borro a B
  suyo.personal[0].nota = "suya";
  const r = fusionar3(b, mio, suyo);
  assert.equal(r.ok, true);
  assert.deepEqual(r.resultado.personal.map((p) => p.id), [1, 3]);
  assert.equal(r.resultado.personal[0].nota, "suya");
});

test("borrar un registro que el otro modificó es conflicto", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal.splice(1, 1);
  suyo.personal[1].nota = "la modifiqué";
  assert.equal(fusionar3(b, mio, suyo).ok, false);
});

test("objetos por clave (partes) y valores simples", () => {
  const b = base(), mio = base(), suyo = base();
  mio.partes["2026-11-02"] = { a: 2 };
  suyo.partes["2026-11-03"] = { a: 3 };
  suyo.franjaRef = "y";
  const r = fusionar3(b, mio, suyo);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.resultado.partes).sort(), ["2026-11-01", "2026-11-02", "2026-11-03"]);
  assert.equal(r.resultado.franjaRef, "y");
});

test("reordenar de un lado y cambiar del otro mantiene el orden nuevo", () => {
  const b = base(), mio = base(), suyo = base();
  mio.personal.reverse();
  suyo.personal[0].nota = "suya";
  const r = fusionar3(b, mio, suyo);
  assert.equal(r.ok, true);
  assert.deepEqual(r.resultado.personal.map((p) => p.id), [3, 2, 1]);
  assert.equal(r.resultado.personal.find((p) => p.id === 1).nota, "suya");
});

test("diff por registro: alta, baja y cambio con detalle", () => {
  const a = base(), d = base();
  d.personal[0].estado = "Vacaciones";
  d.personal.splice(2, 1);
  d.flota.push({ id: 11, numero: "102", patente: "AA111AA" });
  const c = diffRegistros(a, d);
  assert.deepEqual(c.map((x) => [x.seccion, x.registro, x.accion]).sort(), [
    ["flota", "11", "alta"], ["personal", "1", "cambio"], ["personal", "3", "baja"],
  ]);
  assert.match(c.find((x) => x.registro === "1").detalle, /estado: Presente → Vacaciones/);
  assert.equal(c.find((x) => x.registro === "1").etiqueta, "CH1 Persona A");
});
