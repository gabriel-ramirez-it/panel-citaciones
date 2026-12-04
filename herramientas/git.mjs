// Control de versiones sin instalar Git: usa isomorphic-git (Git en JavaScript, devDependency).
// El repositorio .git es estándar: si más adelante se instala Git, sigue funcionando igual.
//   npm run git -- estado                  qué cambió desde el último guardado
//   npm run git -- guardar "mensaje"       agrega todo (respeta .gitignore) y hace commit
//   npm run git -- etiqueta v2.1.0 "msg"   marca una versión (release)
//   npm run git -- historial [n]           últimos commits
//   npm run git -- diferencias [archivo]   archivos cambiados (o el diff de uno)
// Antes de cada commit revisa que no se cuele nada de datos/, panel.env, claves ni respaldos.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import git from "isomorphic-git";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [, , comando = "estado", ...args] = process.argv;
const autor = () => {
  const usuario = process.env.GIT_AUTOR || process.env.USERNAME || os.userInfo().username;
  return { name: usuario, email: `${usuario}@${(process.env.COMPUTERNAME || os.hostname()).toLowerCase()}` };
};
// Nunca al repositorio, aunque alguien toque el .gitignore
const PROHIBIDO = [/^datos\//, /^logs\//, /(^|\/)panel\.env$/, /\.env$/, /^original\//, /^canal\/claves\//, /\.pem$/i, /\.pfx$/i, /\.db(-wal|-shm)?$/i];
const PERMITIDO = [/^canal\/servidor\/public-key\.pem$/];
const prohibido = (f) => PROHIBIDO.some((r) => r.test(f)) && !PERMITIDO.some((r) => r.test(f));

// apellidos y legajos del padrón real (herramientas/datos-personales.mjs)
import { buscarDatosPersonales } from "./datos-personales.mjs";

async function iniciado() {
  if (!fs.existsSync(path.join(dir, ".git"))) {
    await git.init({ fs, dir, defaultBranch: "main" });
    console.log("Repositorio creado en " + dir);
  }
}
const ESTADOS = { "003": "agregado (parcial)", "020": "nuevo", "022": "nuevo (preparado)", "023": "nuevo (modificado)", "100": "borrado", "101": "borrado", "103": "borrado (modificado)", "110": "borrado (preparado)", "111": "", "120": "modificado", "121": "modificado", "122": "modificado (preparado)", "123": "modificado" };
async function cambios() {
  const m = await git.statusMatrix({ fs, dir });
  return m.filter(([, h, w, s]) => !(h === 1 && w === 1 && s === 1)).map(([f, h, w, s]) => ({ f, h, w, s, txt: ESTADOS[`${h}${w}${s}`] || `${h}${w}${s}` }));
}

await iniciado();
if (comando === "estado") {
  const c = await cambios();
  let rama = "main";
  try { rama = (await git.currentBranch({ fs, dir })) || rama; } catch (_) {}
  console.log(`Rama ${rama}. ${c.length ? c.length + " archivo(s) con cambios:" : "Sin cambios."}`);
  for (const x of c) console.log(`  ${x.txt.padEnd(20)} ${x.f}`);
} else if (comando === "guardar") {
  const mensaje = args.join(" ").trim();
  if (!mensaje) throw new Error('Falta el mensaje: npm run git -- guardar "qué cambió"');
  const c = await cambios();
  const malos = c.filter((x) => x.w !== 0 && prohibido(x.f));
  if (malos.length) throw new Error("Estos archivos no pueden ir al repositorio (datos, claves o configuración):\n  " + malos.map((x) => x.f).join("\n  "));
  if (!c.length) { console.log("No hay cambios para guardar."); process.exit(0); }
  const conDatos = await buscarDatosPersonales(c.filter((x) => x.w !== 0).map((x) => x.f));
  if (conDatos.length) throw new Error("Estos archivos tienen nombres o legajos del padrón real; no se guardan:\n  " + conDatos.join("\n  ") + "\nSacalos (o usá datos anónimos: npm run datos:anonimos) y volvé a intentar.");
  for (const x of c) {
    if (x.w === 0) await git.remove({ fs, dir, filepath: x.f });
    else await git.add({ fs, dir, filepath: x.f });
  }
  const sha = await git.commit({ fs, dir, message: mensaje, author: autor() });
  console.log(`Guardado ${sha.slice(0, 8)}: ${c.length} archivo(s). ${mensaje.split("\n")[0]}`);
} else if (comando === "etiqueta") {
  const [nombre, ...resto] = args;
  if (!/^v?\d+\.\d+\.\d+([.-][\w.]+)?$/.test(nombre || "")) throw new Error("Nombre de versión inválido (ej. v2.1.0)");
  if ((await cambios()).length) throw new Error("Hay cambios sin guardar: primero npm run git -- guardar \"...\"");
  await git.annotatedTag({ fs, dir, ref: nombre, message: resto.join(" ") || nombre, tagger: autor() });
  console.log("Etiqueta " + nombre);
} else if (comando === "historial") {
  const n = Math.max(1, Math.min(200, Number(args[0]) || 15));
  const etiquetas = {};
  for (const t of await git.listTags({ fs, dir })) {
    try { const oid = await git.resolveRef({ fs, dir, ref: t }); const o = await git.readTag({ fs, dir, oid }).catch(() => null); (etiquetas[o ? o.tag.object : oid] ||= []).push(t); } catch (_) {}
  }
  for (const c of await git.log({ fs, dir, depth: n })) {
    const f = new Date(c.commit.author.timestamp * 1000).toLocaleString("es-AR");
    console.log(`${c.oid.slice(0, 8)} ${f} ${c.commit.author.name}${etiquetas[c.oid] ? " [" + etiquetas[c.oid].join(", ") + "]" : ""}\n    ${c.commit.message.split("\n")[0]}`);
  }
} else if (comando === "diferencias") {
  const c = await cambios();
  const archivo = args[0] && args[0].replace(/\\/g, "/");
  if (!archivo) { for (const x of c) console.log(`  ${x.txt.padEnd(20)} ${x.f}`); process.exit(0); }
  let antes = "";
  try {
    const oid = await git.resolveRef({ fs, dir, ref: "HEAD" });
    antes = new TextDecoder().decode((await git.readBlob({ fs, dir, oid, filepath: archivo })).blob);
  } catch (_) {}
  const ahora = fs.existsSync(path.join(dir, archivo)) ? fs.readFileSync(path.join(dir, archivo), "utf8") : "";
  const { diffUnificado } = await import("../servidor/fusion-texto.js");
  const lineas = (t) => t.replace(/\r\n/g, "\n").split("\n");
  console.log(`--- ${archivo} (último guardado)\n+++ ${archivo} (ahora)\n` + diffUnificado(lineas(antes), lineas(ahora)));
} else {
  throw new Error(`Comando desconocido: ${comando}. Usá estado, guardar, etiqueta, historial o diferencias.`);
}
