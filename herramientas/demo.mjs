import { randomBytes } from "node:crypto";
// Carga datos de DEMOSTRACIÓN (ficticios) y crea usuarios de prueba, para ver el panel funcionando.
//   npm run demo                (solo si todavía no hay datos)
//   npm run demo -- --forzar    (borra datos/panel.db y vuelve a empezar)
// Las personas, legajos y patentes son inventados: se generan a partir de tests/fixtures/datos-anonimos.json.
import fs from "node:fs";
import path from "node:path";
import { config, RAIZ } from "../servidor/config.js";
import { abrirDb, cerrarDb } from "../servidor/db.js";
import { CONSOLA, crearUsuario, cantidadUsuarios } from "../servidor/auth.js";
import { restaurar, importarArchivosViejos } from "../servidor/datos.js";

const USUARIOS = [
  { usuario: "admin", nombre: "Usuario Demo", rol: "dev", clave: "Aa7!" + randomBytes(18).toString("base64url") },
  { usuario: "supervisor", nombre: "Supervisor Demo", rol: "supervisor", clave: "Aa7!" + randomBytes(18).toString("base64url") },
  { usuario: "visita", nombre: "Solo Consulta", rol: "consulta", clave: "Aa7!" + randomBytes(18).toString("base64url") },
];

const NOMBRES = ["Carlos", "Diego", "Martín", "Lucas", "Pablo", "Federico", "Nicolás", "Matías", "Hernán", "Ramiro",
  "Gustavo", "Sergio", "Tomás", "Ezequiel", "Facundo", "Leandro", "Mariano", "Rodrigo", "Julián", "Agustín",
  "Laura", "Sofía", "Valeria", "Camila", "Romina", "Natalia", "Paula", "Florencia", "Andrea", "Lorena"];
const APELLIDOS = ["Gómez", "Fernández", "López", "Martínez", "Pereyra", "Sosa", "Acosta", "Benítez", "Medina", "Herrera",
  "Suárez", "Aguirre", "Giménez", "Molina", "Castro", "Ortiz", "Silva", "Núñez", "Luna", "Juárez",
  "Cabrera", "Ríos", "Ferreyra", "Godoy", "Morales", "Domínguez", "Vera", "Ruiz", "Peralta", "Ledesma"];

// "Apellido017, Nombre017" -> "Ríos, Tomás" (siempre el mismo para el mismo número)
const nombreFicticio = (n) => `${APELLIDOS[(n * 7) % APELLIDOS.length]}, ${NOMBRES[(n * 11 + 3) % NOMBRES.length]}`;
const reemplazar = (v) => {
  if (Array.isArray(v)) return v.map(reemplazar);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reemplazar(x)]));
  if (typeof v !== "string") return v;
  return v
    .replace(/Apellido(\d+), Nombre\d+/g, (_, n) => nombreFicticio(Number(n)))
    .replace(/^Planta Herrera$/, "Planta Central")
    .replace(/^(nota|detalle|comentario)$/, "");
};

const forzar = process.argv.includes("--forzar");
const archivoDb = path.join(config.datosDir, "panel.db");
if (fs.existsSync(archivoDb)) {
  if (!forzar) {
    abrirDb();
    if (cantidadUsuarios() > 0) {
      console.log(`Ya hay datos en ${archivoDb}. Para empezar de cero: npm run demo -- --forzar`);
      cerrarDb();
      process.exit(0);
    }
    cerrarDb();
  } else {
    for (const sufijo of ["", "-wal", "-shm"]) fs.rmSync(archivoDb + sufijo, { force: true });
  }
}

const anonimos = JSON.parse(fs.readFileSync(path.join(RAIZ, "tests", "fixtures", "datos-anonimos.json"), "utf8"));
const demo = reemplazar(anonimos);

abrirDb();
importarArchivosViejos();
restaurar(JSON.stringify(demo), { usuario: "(demo)", ip: "" });
for (const u of USUARIOS) await crearUsuario({ ...u, debeCambiar: false }, CONSOLA);
cerrarDb();

console.log("Datos de demostración cargados.\n");
console.log(`  ${demo.personal.length} personas, ${demo.flota.length} unidades, ${demo.citaciones.length} citaciones\n`);
console.log("Usuarios (contraseñas solo para la demo):");
for (const u of USUARIOS) console.log(`  ${u.usuario.padEnd(11)} ${u.clave.padEnd(12)} ${u.rol}`);
console.log("\nArrancá el panel con: npm start   y abrí http://localhost:8080");
