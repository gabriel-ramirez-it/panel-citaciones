// Administración desde la consola (en la PC del servidor). Uso:
//   npm run usuarios -- listar
//   npm run usuarios -- crear <usuario> <dev|admin|supervisor|consulta> ["Nombre y apellido"]
//   npm run usuarios -- blanquear <usuario>          (contraseña temporal nueva; la cambia al entrar)
//   npm run usuarios -- activar <usuario> | desactivar <usuario>
//   npm run usuarios -- rol <usuario> <rol>
//   npm run usuarios -- desbloquear <usuario>  |  desbloquear-ip <ip>
//   npm run usuarios -- restaurar <archivo.json>     (reemplaza los datos del panel por un respaldo)
// Las contraseñas temporales se muestran UNA sola vez en esta consola: entregalas en persona.
import fs from "node:fs";
import { abrirDb, cerrarDb } from "./db.js";
import { ROLES } from "./config.js";
import { CONSOLA, crearUsuario, blanquearClave, actualizarUsuario, listarUsuarios, claveTemporal, desbloquear } from "./auth.js";
import { restaurar, importarArchivosViejos } from "./datos.js";

const [cmd, a1, a2, a3] = process.argv.slice(2);
const fecha = (ms) => (ms ? new Date(ms).toLocaleString("es-AR") : "nunca");

try {
  abrirDb();
  switch (cmd) {
    case "listar": {
      const us = listarUsuarios();
      if (!us.length) console.log("No hay usuarios. Creá el primero con: npm run usuarios -- crear <usuario> dev");
      for (const u of us) console.log(`${u.usuario.padEnd(20)} ${u.rol.padEnd(11)} ${u.activo ? "activo  " : "INACTIVO"} ${u.debeCambiar ? "(clave temporal) " : ""}último ingreso: ${fecha(u.ultimoIngreso)}  ${u.nombre}`);
      break;
    }
    case "crear": {
      if (!a1 || !ROLES.includes(a2)) throw new Error(`Uso: crear <usuario> <${ROLES.join("|")}> ["Nombre"]`);
      const clave = claveTemporal();
      await crearUsuario({ usuario: a1, rol: a2, nombre: a3 || a1, clave, debeCambiar: true }, CONSOLA);
      console.log(`Usuario "${a1}" (${a2}) creado.\nContraseña temporal: ${clave}\nAl entrar por primera vez se le va a pedir que la cambie.`);
      break;
    }
    case "blanquear": {
      if (!a1) throw new Error("Uso: blanquear <usuario>");
      const clave = claveTemporal();
      await blanquearClave(a1, clave, CONSOLA, true);
      console.log(`Contraseña temporal de "${a1}": ${clave}\nSe cerraron sus sesiones; al entrar la tiene que cambiar.`);
      break;
    }
    case "activar":
    case "desactivar":
      if (!a1) throw new Error(`Uso: ${cmd} <usuario>`);
      console.log(actualizarUsuario(a1, { activo: cmd === "activar" }, CONSOLA) ? "Listo." : "No había nada que cambiar.");
      break;
    case "rol":
      if (!a1 || !ROLES.includes(a2)) throw new Error(`Uso: rol <usuario> <${ROLES.join("|")}>`);
      console.log(actualizarUsuario(a1, { rol: a2 }, CONSOLA) ? "Listo (se cerraron sus sesiones)." : "Ya tenía ese rol.");
      break;
    case "desbloquear":
      desbloquear({ usuario: a1 }, CONSOLA); console.log("Listo."); break;
    case "desbloquear-ip":
      desbloquear({ ip: a1 }, CONSOLA); console.log("Listo."); break;
    case "restaurar": {
      if (!a1) throw new Error("Uso: restaurar <archivo.json>");
      importarArchivosViejos();
      const r = restaurar(fs.readFileSync(a1, "utf8"), CONSOLA);
      console.log(`Restaurado (${r.estado}, versión ${r.etag}). Las pantallas abiertas se actualizan solas en menos de un minuto.`);
      break;
    }
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
  }
} catch (e) {
  console.error("ERROR: " + e.message);
  process.exitCode = 1;
} finally {
  cerrarDb();
}
