// Dónde se guardan los datos: el servidor propio o, dentro de Claude, la base del artifact.
import { reportarError, textoCodigo } from "./api.js";

// ---------- Guardado en la nube (base de datos del artifact) ----------
// Reemplaza al window.storage del chat: cada clave se guarda partida en documentos de hasta ~120.000 caracteres.
const nubeStorage = (() => {
  const TROZO = 120000;
  const ESPERA_MS = 600;
  let dbPromesa = null;
  const conectar = () => {
    if (!dbPromesa) dbPromesa = window.claude && window.claude.use ? window.claude.use("db") : Promise.resolve(null);
    return dbPromesa;
  };
  const idDe = (k) => String(k).replace(/[^A-Za-z0-9_-]/g, "_");
  const hash = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + "_" + s.length; };
  const ultimos = {}; // clave -> hashes de los trozos ya escritos
  const pendientes = {}; // clave -> { valor, resolvers: [] }
  let corriendo = false;
  let timer = null;
  const reintentar = async (fn) => { try { return await fn(); } catch (e) { if (e && (e.code === "unavailable" || e.code === "resource_exhausted")) { await new Promise((r) => setTimeout(r, 400 + Math.random() * 600)); return fn(); } throw e; } };

  async function escribir(db, clave, valor) {
    const id = idDe(clave);
    const col = db.collection("kv");
    const partes = [];
    for (let i = 0; i < valor.length; i += TROZO) partes.push(valor.slice(i, i + TROZO));
    if (!partes.length) partes.push("");
    const hs = partes.map(hash);
    const antes = ultimos[clave] || [];
    for (let i = 0; i < partes.length; i++) {
      if (antes[i] === hs[i]) continue;
      await reintentar(() => col.doc(id + "__" + i).set({ h: hs[i], s: partes[i] }));
    }
    await reintentar(() => col.doc(id + "__m").set({ n: partes.length, hs, ts: Date.now() }));
    for (let i = partes.length; i < antes.length; i++) { try { await col.doc(id + "__" + i).delete(); } catch (e) {} }
    ultimos[clave] = hs;
  }

  async function vaciar() {
    if (corriendo) return;
    corriendo = true;
    try {
      while (Object.keys(pendientes).length) {
        const clave = Object.keys(pendientes)[0];
        const { valor, resolvers } = pendientes[clave];
        delete pendientes[clave];
        try {
          const db = await conectar();
          if (!db) throw new Error("Sin conexión al guardado en la nube");
          await escribir(db, clave, valor);
          resolvers.forEach((r) => r[0]());
        } catch (e) {
          resolvers.forEach((r) => r[1](e));
        }
      }
    } finally {
      corriendo = false;
    }
  }

  return {
    async get(clave) {
      const db = await conectar();
      if (!db) throw new Error("Sin conexión al guardado en la nube (abrí el panel con tu cuenta de Claude).");
      const id = idDe(clave);
      const col = db.collection("kv");
      for (let intento = 0; intento < 3; intento++) {
        const m = await reintentar(() => col.doc(id + "__m").get());
        if (!m.exists) throw new Error("not found");
        const meta = m.data();
        const docs = await Promise.all(Array.from({ length: meta.n }, (_, i) => reintentar(() => col.doc(id + "__" + i).get())));
        const ok = docs.every((d, i) => d.exists && d.data().h === meta.hs[i]);
        if (ok) {
          ultimos[clave] = meta.hs.slice();
          return { key: clave, value: docs.map((d) => d.data().s).join("") };
        }
        await new Promise((r) => setTimeout(r, 700));
      }
      throw new Error("El guardado está a medio escribir (otra pestaña guardando). Apretá Actualizar en unos segundos.");
    },
    set(clave, valor) {
      return new Promise((res, rej) => {
        const p = pendientes[clave] || { valor, resolvers: [] };
        p.valor = String(valor);
        p.resolvers.push([res, rej]);
        pendientes[clave] = p;
        clearTimeout(timer);
        timer = setTimeout(vaciar, ESPERA_MS);
      });
    },
  };
})();

// ---------- Guardado en un servidor propio (cuando el panel NO corre dentro de Claude) ----------
// Usa la API del server.js que acompaña al panel: GET/PUT api/kv/<clave> (texto JSON), con control de versiones:
// - cada guardado manda la versión (ETag) sobre la que se hicieron los cambios
// - si otra persona guardó antes cosas DISTINTAS, el servidor combina los dos guardados y devuelve el resultado
//   (200 + X-Panel-Fusion): se avisa con el evento "panel:fusion" para que la pantalla lo tome
// - si cambiaron LO MISMO, responde 409 y no pisa nada (error con code "conflicto")
// - los guardados van en fila: uno por vez y, si se acumulan, se manda solo el último. Así nunca llega
//   un estado viejo después de uno nuevo.
// - si la sesión venció (401) se avisa con "panel:sesion" y lo que no se guardó queda para reintentar al volver a entrar
const servidorStorage = (() => {
  const url = (k) => "api/kv/" + encodeURIComponent(k);
  const ESPERA_MS = 400;
  const versiones = {}; // clave -> ETag de la versión sobre la que trabaja esta pantalla
  const pendientes = {}; // clave -> { valor, resolvers: [[res, rej]] }
  const sinSesion = {}; // clave -> valor que no se pudo guardar porque venció la sesión
  let corriendo = null; // promesa del vaciado en curso
  let timer = null;
  const errorCon = (code, msg, extra) => { const e = new Error(msg); e.code = code; Object.assign(e, extra || {}); return e; };
  const avisar = (nombre, detalle) => { try { window.dispatchEvent(new CustomEvent(nombre, { detail: detalle })); } catch (e) {} };
  const leerError = async (r) => { try { return await r.json(); } catch (e) { return {}; } };

  async function escribir(clave, valor) {
    const headers = { "Content-Type": "application/json; charset=utf-8" };
    if (versiones[clave]) headers["If-Match"] = versiones[clave];
    else headers["If-None-Match"] = "*";
    let r;
    try {
      r = await fetch(url(clave), { method: "PUT", headers, body: valor, credentials: "same-origin" });
    } catch (e) {
      // no llegó al servidor (red, servidor caído o reiniciándose): el servidor no se entera, se lo cuenta el navegador
      reportarError("NAV-03", "Sin conexión al guardar " + clave + ": " + (e && e.message), valor.length + " bytes");
      throw errorCon("red", "Sin conexión con el servidor al guardar.", { codigo: "NAV-03" });
    }
    // las respuestas de error del servidor traen código y referencia (ya quedaron registradas allá)
    const conRef = (d) => ({ codigo: d.codigo || "", ref: d.ref || 0 });
    if (r.status === 409) { const d = await leerError(r); throw errorCon("conflicto", "Otra persona cambió lo mismo antes.", { conflictos: d.conflictos || [], ...conRef(d) }); }
    if (r.status === 401) { const d = await leerError(r); sinSesion[clave] = valor; avisar("panel:sesion", { motivo: "vencida" }); throw errorCon("sesion", "Tu sesión venció.", conRef(d)); }
    if (r.status === 403) { const d = await leerError(r); throw errorCon(d.debeCambiar ? "debe-cambiar" : d.config ? "config" : "solo-lectura", d.error || "Sin permiso para guardar.", conRef(d)); }
    if (!r.ok) {
      const d = await leerError(r);
      if (!d.codigo) reportarError("NAV-04", "El servidor respondió " + r.status + " al guardar " + clave, "");
      throw errorCon("http" + r.status, (d.error || "El servidor respondió " + r.status + " al guardar.") + textoCodigo(d), conRef(d));
    }
    delete sinSesion[clave];
    const et = r.headers.get("ETag");
    if (r.status === 200 && r.headers.get("X-Panel-Fusion")) {
      // Se combinó con cambios de otra persona. La versión base NO se mueve hasta que la pantalla adopte el
      // resultado (adoptar), así un guardado que ya estaba en fila se vuelve a combinar bien en el servidor.
      avisar("panel:fusion", { clave, etag: et, texto: await r.text() });
      return;
    }
    if (et) versiones[clave] = et;
  }

  function vaciar() {
    // .finally corre después de la asignación, así "corriendo" nunca queda trabado (aunque la fila esté vacía)
    if (!corriendo) corriendo = trabajar().finally(() => { corriendo = null; });
    return corriendo;
  }
  async function trabajar() {
    while (Object.keys(pendientes).length) {
      const clave = Object.keys(pendientes)[0];
      const { valor, resolvers } = pendientes[clave];
      delete pendientes[clave];
      try {
        await escribir(clave, valor);
        resolvers.forEach((r) => r[0]());
      } catch (e) {
        // con un conflicto, lo que quedó en fila para esa clave tampoco se puede guardar
        if (e.code === "conflicto" && pendientes[clave]) { pendientes[clave].resolvers.forEach((r) => r[1](e)); delete pendientes[clave]; }
        resolvers.forEach((r) => r[1](e));
      }
    }
  }

  return {
    async get(clave) {
      // antes de leer se termina de guardar lo que esté en fila (así "Actualizar" no pierde lo último que cargaste)
      clearTimeout(timer); timer = null;
      try { await vaciar(); } catch (e) {}
      const r = await fetch(url(clave), { cache: "no-store", credentials: "same-origin" });
      if (r.status === 404) { delete versiones[clave]; throw new Error("not found"); }
      if (r.status === 401) { avisar("panel:sesion", { motivo: "vencida" }); throw errorCon("sesion", "Tu sesión venció."); }
      if (!r.ok) throw new Error("El servidor respondió " + r.status + " al leer los datos.");
      versiones[clave] = r.headers.get("ETag") || "";
      return { key: clave, value: await r.text() };
    },
    set(clave, valor) {
      return new Promise((res, rej) => {
        const p = pendientes[clave] || { valor: "", resolvers: [] };
        p.valor = String(valor);
        p.resolvers.push([res, rej]);
        pendientes[clave] = p;
        clearTimeout(timer);
        timer = setTimeout(() => { timer = null; vaciar(); }, ESPERA_MS);
      });
    },
    // true si en el servidor hay una versión distinta de la que tiene esta pantalla (otra persona o pestaña guardó)
    async cambio(clave) {
      if (!versiones[clave]) return false;
      const r = await fetch(url(clave), { cache: "no-store", credentials: "same-origin", headers: { "If-None-Match": versiones[clave] } });
      if (r.status === 401) { avisar("panel:sesion", { motivo: "vencida" }); return false; }
      if (r.status === 304 || !r.ok) return false;
      return (r.headers.get("ETag") || "") !== versiones[clave];
    },
    // true mientras haya guardados en fila o en curso
    ocupado() { return !!corriendo || !!timer || Object.keys(pendientes).length > 0; },
    // lee la versión actual SIN cambiar la base de esta pantalla (para tomarla con adoptar solo si no hay nada pendiente)
    async leerVersion(clave) {
      const r = await fetch(url(clave), { cache: "no-store", credentials: "same-origin" });
      if (r.status === 401) { avisar("panel:sesion", { motivo: "vencida" }); return null; }
      if (!r.ok) return null;
      return { etag: r.headers.get("ETag") || "", texto: await r.text() };
    },
    // la pantalla tomó esa versión (resultado combinado o cambios de otro): desde ahora trabaja sobre ella
    adoptar(clave, etag) { if (etag && !this.ocupado()) { versiones[clave] = etag; return true; } return false; },
    // después de volver a ingresar: se reintenta lo que no se guardó por la sesión vencida
    reintentar() {
      const claves = Object.keys(sinSesion);
      for (const k of claves) { if (!pendientes[k]) this.set(k, sinSesion[k]).catch(() => {}); delete sinSesion[k]; }
      return claves.length;
    },
    pendienteSinSesion() { return Object.keys(sinSesion).length > 0; },
  };
})();

const EN_CLAUDE = !!(window.claude && window.claude.use);

window.storage = EN_CLAUDE ? nubeStorage : servidorStorage;

export { nubeStorage, servidorStorage, EN_CLAUDE };
