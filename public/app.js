(() => {
  // fuente/marco/api.js
  async function apiPanel(ruta, { method = "GET", body, tipo, encabezados } = {}) {
    const headers = { ...encabezados || {} };
    let cuerpo = body;
    if (tipo) headers["Content-Type"] = tipo;
    else if (body !== void 0) {
      headers["Content-Type"] = "application/json";
      cuerpo = JSON.stringify(body);
    }
    const r = await fetch(ruta, { method, headers, body: cuerpo, credentials: "same-origin", cache: "no-store" });
    let d = null;
    try {
      d = await r.json();
    } catch (e) {
    }
    if (r.status === 401 && ruta !== "api/sesion") {
      try {
        window.dispatchEvent(new CustomEvent("panel:sesion", { detail: { motivo: "vencida" } }));
      } catch (e) {
      }
    }
    if (!r.ok) {
      const e = new Error((d && d.error || `El servidor respondió ${r.status}.`) + textoCodigo(d));
      e.status = r.status;
      e.datos = d;
      e.codigo = d && d.codigo;
      e.ref = d && d.ref;
      throw e;
    }
    return d;
  }
  var textoCodigo = (d) => d && d.codigo ? ` (código ${d.codigo}${d.ref ? ` · ref #${d.ref}` : ""})` : "";
  var enviados = {};
  function reportarError(codigo, mensaje, detalle) {
    try {
      if (window.claude && window.claude.use) return;
      const clave = codigo + "|" + mensaje;
      if (enviados[clave] && Date.now() - enviados[clave] < 6e4) return;
      enviados[clave] = Date.now();
      fetch("api/errores", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo, mensaje: String(mensaje || "").slice(0, 1e3), detalle: String(detalle || "").slice(0, 6e3), ruta: String(location.pathname + location.hash).slice(0, 300) })
      }).catch(() => {
      });
    } catch (e) {
    }
  }
  var fmtFechaHora = (ms) => {
    if (!ms) return "—";
    const d = new Date(ms);
    return d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit" }) + " " + d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
  };
  var hace = (ms) => {
    if (!ms) return "—";
    const s = Math.max(0, Math.round((Date.now() - ms) / 1e3));
    if (s < 60) return "recién";
    if (s < 3600) return `hace ${Math.round(s / 60)} min`;
    if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
    return `hace ${Math.round(s / 86400)} d`;
  };

  // fuente/marco/almacen.js
  var nubeStorage = /* @__PURE__ */ (() => {
    const TROZO = 12e4;
    const ESPERA_MS = 600;
    let dbPromesa = null;
    const conectar = () => {
      if (!dbPromesa) dbPromesa = window.claude && window.claude.use ? window.claude.use("db") : Promise.resolve(null);
      return dbPromesa;
    };
    const idDe = (k) => String(k).replace(/[^A-Za-z0-9_-]/g, "_");
    const hash = (s) => {
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(36) + "_" + s.length;
    };
    const ultimos = {};
    const pendientes = {};
    let corriendo = false;
    let timer = null;
    const reintentar = async (fn) => {
      try {
        return await fn();
      } catch (e) {
        if (e && (e.code === "unavailable" || e.code === "resource_exhausted")) {
          await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
          return fn();
        }
        throw e;
      }
    };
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
      for (let i = partes.length; i < antes.length; i++) {
        try {
          await col.doc(id + "__" + i).delete();
        } catch (e) {
        }
      }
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
      }
    };
  })();
  var servidorStorage = /* @__PURE__ */ (() => {
    const url = (k) => "api/kv/" + encodeURIComponent(k);
    const ESPERA_MS = 400;
    const versiones = {};
    const pendientes = {};
    const sinSesion = {};
    let corriendo = null;
    let timer = null;
    const errorCon = (code, msg, extra) => {
      const e = new Error(msg);
      e.code = code;
      Object.assign(e, extra || {});
      return e;
    };
    const avisar = (nombre, detalle) => {
      try {
        window.dispatchEvent(new CustomEvent(nombre, { detail: detalle }));
      } catch (e) {
      }
    };
    const leerError = async (r) => {
      try {
        return await r.json();
      } catch (e) {
        return {};
      }
    };
    async function escribir(clave, valor) {
      const headers = { "Content-Type": "application/json; charset=utf-8" };
      if (versiones[clave]) headers["If-Match"] = versiones[clave];
      else headers["If-None-Match"] = "*";
      let r;
      try {
        r = await fetch(url(clave), { method: "PUT", headers, body: valor, credentials: "same-origin" });
      } catch (e) {
        reportarError("NAV-03", "Sin conexión al guardar " + clave + ": " + (e && e.message), valor.length + " bytes");
        throw errorCon("red", "Sin conexión con el servidor al guardar.", { codigo: "NAV-03" });
      }
      const conRef = (d) => ({ codigo: d.codigo || "", ref: d.ref || 0 });
      if (r.status === 409) {
        const d = await leerError(r);
        throw errorCon("conflicto", "Otra persona cambió lo mismo antes.", { conflictos: d.conflictos || [], ...conRef(d) });
      }
      if (r.status === 401) {
        const d = await leerError(r);
        sinSesion[clave] = valor;
        avisar("panel:sesion", { motivo: "vencida" });
        throw errorCon("sesion", "Tu sesión venció.", conRef(d));
      }
      if (r.status === 403) {
        const d = await leerError(r);
        throw errorCon(d.debeCambiar ? "debe-cambiar" : d.config ? "config" : "solo-lectura", d.error || "Sin permiso para guardar.", conRef(d));
      }
      if (!r.ok) {
        const d = await leerError(r);
        if (!d.codigo) reportarError("NAV-04", "El servidor respondió " + r.status + " al guardar " + clave, "");
        throw errorCon("http" + r.status, (d.error || "El servidor respondió " + r.status + " al guardar.") + textoCodigo(d), conRef(d));
      }
      delete sinSesion[clave];
      const et = r.headers.get("ETag");
      if (r.status === 200 && r.headers.get("X-Panel-Fusion")) {
        avisar("panel:fusion", { clave, etag: et, texto: await r.text() });
        return;
      }
      if (et) versiones[clave] = et;
    }
    function vaciar() {
      if (!corriendo) corriendo = trabajar().finally(() => {
        corriendo = null;
      });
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
          if (e.code === "conflicto" && pendientes[clave]) {
            pendientes[clave].resolvers.forEach((r) => r[1](e));
            delete pendientes[clave];
          }
          resolvers.forEach((r) => r[1](e));
        }
      }
    }
    return {
      async get(clave) {
        clearTimeout(timer);
        timer = null;
        try {
          await vaciar();
        } catch (e) {
        }
        const r = await fetch(url(clave), { cache: "no-store", credentials: "same-origin" });
        if (r.status === 404) {
          delete versiones[clave];
          throw new Error("not found");
        }
        if (r.status === 401) {
          avisar("panel:sesion", { motivo: "vencida" });
          throw errorCon("sesion", "Tu sesión venció.");
        }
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
          timer = setTimeout(() => {
            timer = null;
            vaciar();
          }, ESPERA_MS);
        });
      },
      // true si en el servidor hay una versión distinta de la que tiene esta pantalla (otra persona o pestaña guardó)
      async cambio(clave) {
        if (!versiones[clave]) return false;
        const r = await fetch(url(clave), { cache: "no-store", credentials: "same-origin", headers: { "If-None-Match": versiones[clave] } });
        if (r.status === 401) {
          avisar("panel:sesion", { motivo: "vencida" });
          return false;
        }
        if (r.status === 304 || !r.ok) return false;
        return (r.headers.get("ETag") || "") !== versiones[clave];
      },
      // true mientras haya guardados en fila o en curso
      ocupado() {
        return !!corriendo || !!timer || Object.keys(pendientes).length > 0;
      },
      // lee la versión actual SIN cambiar la base de esta pantalla (para tomarla con adoptar solo si no hay nada pendiente)
      async leerVersion(clave) {
        const r = await fetch(url(clave), { cache: "no-store", credentials: "same-origin" });
        if (r.status === 401) {
          avisar("panel:sesion", { motivo: "vencida" });
          return null;
        }
        if (!r.ok) return null;
        return { etag: r.headers.get("ETag") || "", texto: await r.text() };
      },
      // la pantalla tomó esa versión (resultado combinado o cambios de otro): desde ahora trabaja sobre ella
      adoptar(clave, etag) {
        if (etag && !this.ocupado()) {
          versiones[clave] = etag;
          return true;
        }
        return false;
      },
      // después de volver a ingresar: se reintenta lo que no se guardó por la sesión vencida
      reintentar() {
        const claves = Object.keys(sinSesion);
        for (const k of claves) {
          if (!pendientes[k]) this.set(k, sinSesion[k]).catch(() => {
          });
          delete sinSesion[k];
        }
        return claves.length;
      },
      pendienteSinSesion() {
        return Object.keys(sinSesion).length > 0;
      }
    };
  })();
  var EN_CLAUDE = !!(window.claude && window.claude.use);
  window.storage = EN_CLAUDE ? nubeStorage : servidorStorage;

  // fuente/dominio/semilla.js
  var PERSONAL_INICIAL = [];
  var FLOTA_INICIAL = [];
  var ESPECIAL_UNIDADES = {};
  var ESPECIAL_PERSONAL = [];
  var LEGAJO_POR_CODIGO = {};
  var VENTANA_INICIAL = {};
  var RETEN_FIJO_INICIAL = {};
  var FRANJA_FIJA_INICIAL = {};
  var FRANJA_INICIAL = {};
  var AUSENTES_INICIAL = {};
  var CITACION_LUNES_SEED = [];
  var MIGRACION_V2 = { bajas: [], portavalor: null };
  var LEGAJOS_PLANTA = [];
  var AJUSTE_HABILITADOS = { aChofer: null, agregar: null };
  function cargarSemilla(s) {
    if (!s || typeof s !== "object") return false;
    const lista = (v) => Array.isArray(v) ? v : [];
    const mapa = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
    PERSONAL_INICIAL = lista(s.personal);
    FLOTA_INICIAL = lista(s.flota);
    ESPECIAL_UNIDADES = mapa(s.especialUnidades);
    ESPECIAL_PERSONAL = lista(s.especialPersonal);
    LEGAJO_POR_CODIGO = mapa(s.legajoPorCodigo);
    VENTANA_INICIAL = mapa(s.ventanas);
    RETEN_FIJO_INICIAL = mapa(s.retenFijo);
    FRANJA_FIJA_INICIAL = mapa(s.franjaFija);
    FRANJA_INICIAL = mapa(s.franjas);
    AUSENTES_INICIAL = mapa(s.ausentes);
    CITACION_LUNES_SEED = lista(s.citacionLunes);
    NOMBRES_EXACTOS = mapa(s.nombresExactos);
    HAB_INICIAL = mapa(s.habilitaciones);
    SABADOS_INICIAL = mapa(s.sabados);
    LISTADO_NOMBRES = mapa(s.listadoNombres);
    UNIDADES_FIJAS_INICIAL = mapa(s.unidadesFijas);
    const m = mapa(s.migracionV2);
    MIGRACION_V2 = { bajas: lista(m.bajas).map(String), portavalor: m.portavalor && m.portavalor.nombre ? m.portavalor : null };
    LEGAJOS_PLANTA = lista(s.legajosPlanta).map(String);
    const a = mapa(s.ajusteHabilitados);
    AJUSTE_HABILITADOS = { aChofer: a.aChofer && a.aChofer.nombre ? a.aChofer : null, agregar: a.agregar && a.agregar.nombre ? a.agregar : null };
    return true;
  }
  var NOMBRES_EXACTOS = {};
  var HAB_INICIAL = {};
  var SABADOS_INICIAL = {};
  var LISTADO_NOMBRES = {};
  var UNIDADES_FIJAS_INICIAL = {};

  // fuente/marco/sesion.jsx
  var { useState } = React;
  var NOMBRES_ROL = { dev: "Dev", admin: "Administrador", supervisor: "Supervisor", consulta: "Consulta" };
  var Rol = ({ rol }) => /* @__PURE__ */ React.createElement("span", { className: `pc-rol pc-rol-${rol}` }, NOMBRES_ROL[rol] || rol);
  var Mensaje = ({ m }) => m && m.t ? /* @__PURE__ */ React.createElement("div", { role: m.tipo === "mal" ? "alert" : "status", className: `pc-msg pc-msg-${m.tipo || "info"}` }, m.t) : null;
  function CambiarClave({ sesion, forzada, onListo, onCancelar }) {
    const [actual, setActual] = useState("");
    const [nueva, setNueva] = useState("");
    const [repetir, setRepetir] = useState("");
    const [msg, setMsg] = useState(null);
    const [enviando, setEnviando] = useState(false);
    const min = sesion.minClave || 6;
    const regla = `al menos ${min} caracteres, con una mayúscula, un número y un símbolo`;
    const enviar = async (ev) => {
      ev.preventDefault();
      const completa = /\p{Lu}/u.test(nueva) && /\p{N}/u.test(nueva) && /[^\p{L}\p{N}]/u.test(nueva);
      if (nueva.length < min || !completa) return setMsg({ tipo: "mal", t: `La contraseña nueva tiene que tener ${regla}.` });
      if (nueva !== repetir) return setMsg({ tipo: "mal", t: "Las dos contraseñas nuevas no coinciden." });
      setEnviando(true);
      try {
        await apiPanel("api/sesion/clave", { method: "POST", body: { actual, nueva } });
        onListo();
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
        setEnviando(false);
      }
    };
    const form = /* @__PURE__ */ React.createElement("form", { className: "pc-modal", onSubmit: enviar }, /* @__PURE__ */ React.createElement("h2", null, forzada ? "Elegí tu contraseña" : "Cambiar contraseña"), /* @__PURE__ */ React.createElement("p", { className: "pc-tenue", style: { margin: 0, fontSize: 13 } }, forzada ? `Entraste con una contraseña temporal. Elegí una propia (${regla}) para seguir.` : `Tiene que tener ${regla}. Se cierran tus otras sesiones abiertas.`), /* @__PURE__ */ React.createElement("input", { type: "text", name: "username", autoComplete: "username", value: sesion.usuario, readOnly: true, hidden: true }), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, forzada ? "Contraseña temporal" : "Contraseña actual", /* @__PURE__ */ React.createElement("input", { className: "pc-input", type: "password", autoComplete: "current-password", value: actual, onChange: (e) => setActual(e.target.value), required: true, autoFocus: true })), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Contraseña nueva", /* @__PURE__ */ React.createElement("input", { className: "pc-input", type: "password", autoComplete: "new-password", value: nueva, onChange: (e) => setNueva(e.target.value), required: true, minLength: min })), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Repetí la nueva", /* @__PURE__ */ React.createElement("input", { className: "pc-input", type: "password", autoComplete: "new-password", value: repetir, onChange: (e) => setRepetir(e.target.value), required: true })), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { marginTop: 14, justifyContent: "flex-end" } }, onCancelar && /* @__PURE__ */ React.createElement("button", { type: "button", className: "pc-btn", onClick: onCancelar }, "Cancelar"), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: enviando }, enviando ? "Guardando…" : "Guardar contraseña")));
    return forzada ? /* @__PURE__ */ React.createElement("div", { className: "pc-centro" }, form) : /* @__PURE__ */ React.createElement("div", { className: "pc-velo", role: "dialog", "aria-modal": "true" }, form);
  }
  function Reingreso({ usuario, onListo }) {
    const [clave, setClave] = useState("");
    const [msg, setMsg] = useState(null);
    const [enviando, setEnviando] = useState(false);
    const enviar = async (ev) => {
      ev.preventDefault();
      setEnviando(true);
      try {
        await apiPanel("api/sesion", { method: "POST", body: { usuario, clave } });
        onListo();
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
        setEnviando(false);
        setClave("");
      }
    };
    return /* @__PURE__ */ React.createElement("div", { className: "pc-velo", role: "dialog", "aria-modal": "true" }, /* @__PURE__ */ React.createElement("form", { className: "pc-modal", onSubmit: enviar }, /* @__PURE__ */ React.createElement("h2", null, "Tu sesión venció"), /* @__PURE__ */ React.createElement("p", { className: "pc-tenue", style: { margin: 0, fontSize: 13 } }, "Volvé a escribir tu contraseña para seguir. Lo que cargaste y no se llegó a guardar se guarda apenas entres."), /* @__PURE__ */ React.createElement("input", { type: "text", name: "username", autoComplete: "username", value: usuario, readOnly: true, hidden: true }), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Contraseña de ", /* @__PURE__ */ React.createElement("b", null, usuario), /* @__PURE__ */ React.createElement("input", { className: "pc-input", type: "password", autoComplete: "current-password", value: clave, onChange: (e) => setClave(e.target.value), required: true, autoFocus: true })), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { marginTop: 14, justifyContent: "space-between" } }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "pc-btn", onClick: () => location.replace("login") }, "Entrar con otro usuario"), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: enviando }, enviando ? "Entrando…" : "Entrar"))));
  }
  function BarraSesion({ sesion, vista, setVista, onClave }) {
    const salir = async () => {
      for (let i = 0; i < 20 && window.storage.ocupado && window.storage.ocupado(); i += 1) await new Promise((r) => setTimeout(r, 200));
      try {
        await apiPanel("api/sesion", { method: "DELETE" });
      } catch (e) {
      }
      location.replace("login");
    };
    const b = (id, texto) => /* @__PURE__ */ React.createElement("button", { type: "button", "aria-current": vista === id ? "page" : void 0, onClick: () => setVista(id) }, texto);
    return /* @__PURE__ */ React.createElement("nav", { className: "pc-barra", "aria-label": "Sesión" }, /* @__PURE__ */ React.createElement("span", { className: "pc-quien" }, /* @__PURE__ */ React.createElement("b", null, sesion.nombre), " ", /* @__PURE__ */ React.createElement(Rol, { rol: sesion.rol })), b("panel", "Panel"), sesion.permisos.historial && b("historial", "Historial"), sesion.permisos.usuarios && b("usuarios", "Usuarios"), sesion.permisos.dev && b("dev", "Dev"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: onClave }, "Cambiar contraseña"), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: salir }, "Salir"));
  }

  // fuente/marco/PantallaDev.jsx
  var { useState: useState2, useEffect, useRef, useCallback } = React;
  function PantallaDev({ sesion }) {
    const [tab, setTab] = useState2("usuarios");
    const t = (id, n) => /* @__PURE__ */ React.createElement("button", { type: "button", role: "tab", "aria-selected": tab === id, onClick: () => setTab(id) }, n);
    return /* @__PURE__ */ React.createElement("div", { className: "pc-pagina" }, /* @__PURE__ */ React.createElement("h2", null, "Dev"), /* @__PURE__ */ React.createElement("div", { className: "pc-tabs", role: "tablist" }, t("usuarios", "Usuarios y actividad"), t("sesiones", "Sesiones abiertas"), t("ips", "IPs"), t("registro", "Registro"), t("errores", "Errores"), t("logs", "Log del servidor"), t("actualizaciones", "Actualizaciones")), tab === "usuarios" && /* @__PURE__ */ React.createElement(DevUsuarios, null), tab === "sesiones" && /* @__PURE__ */ React.createElement(DevSesiones, null), tab === "ips" && /* @__PURE__ */ React.createElement(DevIps, null), tab === "registro" && /* @__PURE__ */ React.createElement(DevRegistro, null), tab === "errores" && /* @__PURE__ */ React.createElement(DevErrores, null), tab === "logs" && /* @__PURE__ */ React.createElement(DevLogs, null), tab === "actualizaciones" && /* @__PURE__ */ React.createElement(DevActualizaciones, { sesion }));
  }
  function useCarga(ruta, cadaMs) {
    const [datos, setDatos] = useState2(null);
    const [error, setError] = useState2("");
    const cargar = useCallback(() => apiPanel(ruta).then((d) => {
      setDatos(d);
      setError("");
    }).catch((e) => setError(e.message)), [ruta]);
    useEffect(() => {
      cargar();
      if (!cadaMs) return;
      const id = setInterval(() => {
        if (!document.hidden) cargar();
      }, cadaMs);
      return () => clearInterval(id);
    }, [cargar, cadaMs]);
    return [datos, error, cargar];
  }
  function DevUsuarios() {
    const [d, error, cargar] = useCarga("api/dev/usuarios", 3e4);
    return /* @__PURE__ */ React.createElement(React.Fragment, null, error && /* @__PURE__ */ React.createElement(Mensaje, { m: { tipo: "mal", t: error } }), /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { marginBottom: 8 } }, /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: cargar }, "Actualizar"), /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, "Se actualiza solo cada 30 s.")), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Usuario"), /* @__PURE__ */ React.createElement("th", null, "Rol"), /* @__PURE__ */ React.createElement("th", null, "Ahora"), /* @__PURE__ */ React.createElement("th", null, "Última actividad"), /* @__PURE__ */ React.createElement("th", null, "Último ingreso"), /* @__PURE__ */ React.createElement("th", null, "Última IP"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "IPs distintas"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "Fallidos 24 h"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "Guardados 7 d"), /* @__PURE__ */ React.createElement("th", null, "Último guardado"))), /* @__PURE__ */ React.createElement("tbody", null, (d ? d.usuarios : []).map((u) => /* @__PURE__ */ React.createElement("tr", { key: u.id }, /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, u.usuario), /* @__PURE__ */ React.createElement("div", { className: "pc-tenue" }, u.nombre)), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement(Rol, { rol: u.rol }), !u.activo && /* @__PURE__ */ React.createElement(React.Fragment, null, " ", /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-mal" }, "Desactivado"))), /* @__PURE__ */ React.createElement("td", null, u.sesionesAbiertas ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-ok" }, "En línea", u.sesionesAbiertas > 1 ? ` (${u.sesionesAbiertas})` : "") : /* @__PURE__ */ React.createElement("span", { className: "pc-tenue" }, "—")), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, u.ultimaActividad ? hace(u.ultimaActividad) : "—"), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(u.ultimoIngreso)), /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, u.ultimaIp || "—"), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, u.ipsDistintas), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, u.fallidos24h ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-mal" }, u.fallidos24h) : 0), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, u.guardados7d), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(u.ultimoGuardado))))))));
  }
  function DevSesiones() {
    const [d, error, cargar] = useCarga("api/dev/sesiones", 3e4);
    const [msg, setMsg] = useState2(null);
    const cerrar = async (s) => {
      if (!confirm(`¿Cerrar la sesión de ${s.usuario} (${s.ip})? Va a tener que volver a ingresar.`)) return;
      try {
        await apiPanel(`api/dev/sesiones/${s.id}`, { method: "DELETE" });
        setMsg({ tipo: "ok", t: `Se cerró la sesión de ${s.usuario}.` });
        cargar();
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
    };
    return /* @__PURE__ */ React.createElement(React.Fragment, null, error && /* @__PURE__ */ React.createElement(Mensaje, { m: { tipo: "mal", t: error } }), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Usuario"), /* @__PURE__ */ React.createElement("th", null, "IP"), /* @__PURE__ */ React.createElement("th", null, "Navegador"), /* @__PURE__ */ React.createElement("th", null, "Ingresó"), /* @__PURE__ */ React.createElement("th", null, "Última actividad"), /* @__PURE__ */ React.createElement("th", null, "Vence"), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, (d ? d.sesiones : []).map((s) => /* @__PURE__ */ React.createElement("tr", { key: s.id }, /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, s.usuario), " ", /* @__PURE__ */ React.createElement(Rol, { rol: s.rol }), s.propia && /* @__PURE__ */ React.createElement("span", { className: "pc-tenue" }, " (esta)")), /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, s.ip), /* @__PURE__ */ React.createElement("td", { className: "pc-tenue", style: { maxWidth: 320, overflowWrap: "anywhere", fontSize: 11.5 } }, s.agente), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(s.creada)), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, hace(s.ultima)), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(s.expira)), /* @__PURE__ */ React.createElement("td", null, !s.propia && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico pc-btn-mal", onClick: () => cerrar(s) }, "Cerrar")))), d && !d.sesiones.length && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 7, className: "pc-tenue" }, "No hay sesiones abiertas."))))));
  }
  function DevIps() {
    const [d, error] = useCarga("api/dev/ips", 0);
    const [desb, setDesb] = useState2({ usuario: "", ip: "" });
    const [msg, setMsg] = useState2(null);
    const desbloquear = async (ev) => {
      ev.preventDefault();
      try {
        await apiPanel("api/dev/desbloquear", { method: "POST", body: desb });
        setMsg({ tipo: "ok", t: "Listo: puede volver a intentar." });
        setDesb({ usuario: "", ip: "" });
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
    };
    return /* @__PURE__ */ React.createElement(React.Fragment, null, error && /* @__PURE__ */ React.createElement(Mensaje, { m: { tipo: "mal", t: error } }), /* @__PURE__ */ React.createElement("form", { className: "pc-tarjeta pc-fila", onSubmit: desbloquear }, /* @__PURE__ */ React.createElement("b", { style: { fontSize: 13 } }, "Desbloquear ingreso"), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Usuario", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: desb.usuario, onChange: (e) => setDesb({ ...desb, usuario: e.target.value }) })), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "o IP", /* @__PURE__ */ React.createElement("input", { className: "pc-input pc-mono", value: desb.ip, onChange: (e) => setDesb({ ...desb, ip: e.target.value }) })), /* @__PURE__ */ React.createElement("button", { className: "pc-btn" }, "Desbloquear"), /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, "Se bloquea un usuario tras 5 contraseñas incorrectas (15 min) y una IP tras 20.")), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "IP"), /* @__PURE__ */ React.createElement("th", null, "Usuario"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "Ingresos"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "Fallidos"), /* @__PURE__ */ React.createElement("th", null, "Último intento"))), /* @__PURE__ */ React.createElement("tbody", null, (d ? d.ips : []).map((r, i) => /* @__PURE__ */ React.createElement("tr", { key: i }, /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, r.ip), /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, r.usuario || /* @__PURE__ */ React.createElement("span", { className: "pc-tenue" }, "(vacío)")), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, r.ingresos), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, r.fallidos ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-mal" }, r.fallidos) : 0), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(r.ultimo))))))));
  }
  var NOMBRE_ACCION = {
    ingreso: "Ingreso",
    ingreso_fallido: "Ingreso fallido",
    ingreso_bloqueado: "Ingreso bloqueado",
    salida: "Salida",
    guardado: "Guardado",
    guardado_combinado: "Guardado combinado",
    conflicto: "Conflicto",
    clave_cambiada: "Cambió su contraseña",
    clave_blanqueada: "Contraseña blanqueada",
    usuario_creado: "Usuario creado",
    usuario_modificado: "Usuario modificado",
    usuario_eliminado: "Usuario eliminado",
    sesion_cerrada: "Sesión cerrada",
    ingreso_desbloqueado: "Desbloqueo",
    datos_importados: "Datos importados"
  };
  function DevRegistro() {
    const [f, setF] = useState2({ usuario: "", accion: "", ip: "", buscar: "" });
    const [d, setD] = useState2(null);
    const [msg, setMsg] = useState2(null);
    const consultar = useCallback(async (filtros, desde = 0) => {
      try {
        const r = await apiPanel("api/dev/actividad?" + new URLSearchParams({ ...filtros, limite: "150", desde: String(desde) }));
        setD((prev) => desde && prev ? { ...r, registros: [...prev.registros, ...r.registros] } : r);
        setMsg(null);
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
    }, []);
    useEffect(() => {
      consultar(f);
    }, []);
    const cambiar = (k, v) => {
      const n = { ...f, [k]: v };
      setF(n);
      if (k !== "buscar") consultar(n);
    };
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("form", { className: "pc-tarjeta pc-fila", onSubmit: (ev) => {
      ev.preventDefault();
      consultar(f);
    } }, /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Usuario", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.usuario, onChange: (e) => cambiar("usuario", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Todos"), (d ? d.usuarios : []).map((u) => /* @__PURE__ */ React.createElement("option", { key: u }, u)))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Acción", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.accion, onChange: (e) => cambiar("accion", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Todas"), (d ? d.acciones : []).map((a) => /* @__PURE__ */ React.createElement("option", { key: a, value: a }, NOMBRE_ACCION[a] || a)))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "IP", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.ip, onChange: (e) => cambiar("ip", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Todas"), (d ? d.ips : []).map((x) => /* @__PURE__ */ React.createElement("option", { key: x }, x)))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Buscar en el detalle", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: f.buscar, onChange: (e) => setF({ ...f, buscar: e.target.value }) })), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri" }, "Buscar"), d && /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, d.total, " registros")), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Cuándo"), /* @__PURE__ */ React.createElement("th", null, "Usuario"), /* @__PURE__ */ React.createElement("th", null, "Acción"), /* @__PURE__ */ React.createElement("th", null, "Detalle"), /* @__PURE__ */ React.createElement("th", null, "IP"))), /* @__PURE__ */ React.createElement("tbody", null, (d ? d.registros : []).map((r) => /* @__PURE__ */ React.createElement("tr", { key: r.id }, /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(r.ts)), /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, r.usuario), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, /* @__PURE__ */ React.createElement("span", { className: `pc-chip ${/fallido|bloqueado|conflicto|eliminado/.test(r.accion) ? "pc-chip-mal" : r.accion.startsWith("actualizacion") ? "pc-chip-info" : ""}` }, NOMBRE_ACCION[r.accion] || r.accion)), /* @__PURE__ */ React.createElement("td", { style: { maxWidth: 560, overflowWrap: "anywhere" } }, r.detalle), /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, r.ip)))))), d && d.registros.length < d.total && /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("button", { className: "pc-btn", onClick: () => consultar(f, d.registros.length) }, "Ver más")));
  }
  function DevErrores() {
    const vacio = { codigo: "", nivel: "", origen: "", usuario: "", dias: "7", ref: "", buscar: "" };
    const [f, setF] = useState2(vacio);
    const [d, setD] = useState2(null);
    const [abierto, setAbierto] = useState2(0);
    const [msg, setMsg] = useState2(null);
    const consultar = useCallback(async (filtros, desde = 0) => {
      try {
        const limpios = Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== ""));
        const r = await apiPanel("api/dev/errores?" + new URLSearchParams({ ...limpios, limite: "150", desde: String(desde) }));
        setD((prev) => desde && prev ? { ...r, registros: [...prev.registros, ...r.registros] } : r);
        setMsg(null);
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
    }, []);
    useEffect(() => {
      consultar(f);
    }, []);
    const cambiar = (k, v) => {
      const n = { ...f, [k]: v };
      setF(n);
      if (k !== "buscar" && k !== "ref") consultar(n);
    };
    const desc = (c) => d ? (d.catalogo.find((x) => x.codigo === c) || {}).descripcion || "" : "";
    const chip = (nivel) => nivel === "error" ? "pc-chip-mal" : "pc-chip-ojo";
    const nivelDe = (c) => d ? (d.catalogo.find((x) => x.codigo === c) || {}).nivel : "";
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "pc-tarjeta" }, /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { justifyContent: "space-between" } }, /* @__PURE__ */ React.createElement("b", { style: { fontSize: 13 } }, "Últimos 7 días por código"), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: () => consultar(f) }, "Actualizar")), /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { marginTop: 8, flexWrap: "wrap" } }, d && !d.resumen.length && /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 13 } }, "Sin errores en los últimos 7 días."), (d ? d.resumen : []).map((r) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: r.codigo,
        type: "button",
        className: `pc-chip ${chip(nivelDe(r.codigo))}`,
        style: { cursor: "pointer", border: f.codigo === r.codigo ? "2px solid currentColor" : void 0 },
        title: `${desc(r.codigo)} · último: ${fmtFechaHora(r.ultimo)}`,
        onClick: () => cambiar("codigo", f.codigo === r.codigo ? "" : r.codigo)
      },
      /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, r.codigo),
      " · ",
      r.h24,
      " hoy · ",
      r.d7,
      " en 7 d"
    )))), /* @__PURE__ */ React.createElement("form", { className: "pc-tarjeta pc-fila", onSubmit: (ev) => {
      ev.preventDefault();
      consultar(f);
    } }, /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Código", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.codigo, onChange: (e) => cambiar("codigo", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Todos"), (d ? d.catalogo : []).map((c) => /* @__PURE__ */ React.createElement("option", { key: c.codigo, value: c.codigo }, c.codigo, " · ", c.descripcion)))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Nivel", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.nivel, onChange: (e) => cambiar("nivel", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Todos"), /* @__PURE__ */ React.createElement("option", { value: "error" }, "Error"), /* @__PURE__ */ React.createElement("option", { value: "aviso" }, "Aviso"))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Origen", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.origen, onChange: (e) => cambiar("origen", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Todos"), /* @__PURE__ */ React.createElement("option", { value: "servidor" }, "Servidor"), /* @__PURE__ */ React.createElement("option", { value: "navegador" }, "Navegador"))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Usuario", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.usuario, onChange: (e) => cambiar("usuario", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Todos"), (d ? d.usuarios : []).map((u) => /* @__PURE__ */ React.createElement("option", { key: u }, u)))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Período", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.dias, onChange: (e) => cambiar("dias", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "1" }, "24 h"), /* @__PURE__ */ React.createElement("option", { value: "7" }, "7 días"), /* @__PURE__ */ React.createElement("option", { value: "30" }, "30 días"), /* @__PURE__ */ React.createElement("option", { value: "" }, "Todo"))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Ref. #", /* @__PURE__ */ React.createElement("input", { className: "pc-input pc-mono", style: { width: 80 }, value: f.ref, onChange: (e) => setF({ ...f, ref: e.target.value.replace(/\D/g, "") }) })), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Buscar", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: f.buscar, onChange: (e) => setF({ ...f, buscar: e.target.value }) })), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri" }, "Buscar"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "pc-btn", onClick: () => {
      setF(vacio);
      consultar(vacio);
    } }, "Limpiar"), d && /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, d.total, " registros")), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Ref."), /* @__PURE__ */ React.createElement("th", null, "Cuándo"), /* @__PURE__ */ React.createElement("th", null, "Código"), /* @__PURE__ */ React.createElement("th", null, "Origen"), /* @__PURE__ */ React.createElement("th", null, "Usuario"), /* @__PURE__ */ React.createElement("th", null, "Mensaje"), /* @__PURE__ */ React.createElement("th", null, "Ruta"), /* @__PURE__ */ React.createElement("th", null, "IP"))), /* @__PURE__ */ React.createElement("tbody", null, (d ? d.registros : []).map((r) => /* @__PURE__ */ React.createElement(React.Fragment, { key: r.id }, /* @__PURE__ */ React.createElement("tr", { onClick: () => setAbierto(abierto === r.id ? 0 : r.id), style: { cursor: "pointer" } }, /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, "#", r.id), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(r.ts)), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, /* @__PURE__ */ React.createElement("span", { className: `pc-chip ${chip(r.nivel)}`, title: desc(r.codigo) }, /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, r.codigo))), /* @__PURE__ */ React.createElement("td", null, r.origen === "navegador" ? "Navegador" : "Servidor"), /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, r.usuario || /* @__PURE__ */ React.createElement("span", { className: "pc-tenue" }, "—")), /* @__PURE__ */ React.createElement("td", { style: { maxWidth: 480, overflowWrap: "anywhere" } }, r.mensaje), /* @__PURE__ */ React.createElement("td", { className: "pc-mono pc-tenue", style: { maxWidth: 220, overflowWrap: "anywhere", fontSize: 11.5 } }, r.ruta), /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, r.ip)), abierto === r.id && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 8 }, /* @__PURE__ */ React.createElement("div", { className: "pc-tenue", style: { fontSize: 12, marginBottom: 4 } }, desc(r.codigo)), r.detalle ? /* @__PURE__ */ React.createElement("pre", { className: "pc-log" }, r.detalle) : /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, "Sin detalle."))))), d && !d.registros.length && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 8, className: "pc-tenue" }, "No hay errores con esos filtros."))))), d && d.registros.length < d.total && /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("button", { className: "pc-btn", onClick: () => consultar(f, d.registros.length) }, "Ver más")), /* @__PURE__ */ React.createElement("details", { className: "pc-tarjeta", style: { marginTop: 14 } }, /* @__PURE__ */ React.createElement("summary", { style: { cursor: "pointer", fontWeight: 600, fontSize: 13 } }, "Catálogo de códigos"), /* @__PURE__ */ React.createElement("table", { className: "pc-tabla", style: { marginTop: 8 } }, /* @__PURE__ */ React.createElement("tbody", null, (d ? d.catalogo : []).map((c) => /* @__PURE__ */ React.createElement("tr", { key: c.codigo }, /* @__PURE__ */ React.createElement("td", { className: "pc-mono pc-nowrap" }, /* @__PURE__ */ React.createElement("span", { className: `pc-chip ${chip(c.nivel)}` }, c.codigo)), /* @__PURE__ */ React.createElement("td", null, c.descripcion)))))));
  }
  function DevLogs() {
    const [f, setF] = useState2({ archivo: "", lineas: "300", problemas: "", buscar: "" });
    const [d, setD] = useState2(null);
    const [msg, setMsg] = useState2(null);
    const caja2 = useRef(null);
    const consultar = useCallback(async (filtros) => {
      try {
        const limpios = Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== ""));
        setD(await apiPanel("api/dev/logs?" + new URLSearchParams(limpios)));
        setMsg(null);
        setTimeout(() => {
          if (caja2.current) caja2.current.scrollTop = caja2.current.scrollHeight;
        }, 0);
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
    }, []);
    useEffect(() => {
      consultar(f);
    }, []);
    const cambiar = (k, v) => {
      const n = { ...f, [k]: v };
      setF(n);
      if (k !== "buscar") consultar(n);
    };
    const clase = (l) => /ERROR|FATAL|terminó con código [^0]/.test(l) ? "pc-d-menos" : /AVISO|RECHAZAD/.test(l) ? "pc-d-conf" : /\[lanzador\]/.test(l) ? "pc-d-hunk" : "";
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("form", { className: "pc-tarjeta pc-fila", onSubmit: (ev) => {
      ev.preventDefault();
      consultar(f);
    } }, /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Archivo", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.archivo || (d ? d.archivo : ""), onChange: (e) => cambiar("archivo", e.target.value) }, (d ? d.logs : []).map((l) => /* @__PURE__ */ React.createElement("option", { key: l.archivo, value: l.archivo }, l.archivo, " (", Math.max(1, Math.round(l.bytes / 1024)), " KB)")))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Últimas", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.lineas, onChange: (e) => cambiar("lineas", e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "100" }, "100 líneas"), /* @__PURE__ */ React.createElement("option", { value: "300" }, "300 líneas"), /* @__PURE__ */ React.createElement("option", { value: "1000" }, "1000 líneas"), /* @__PURE__ */ React.createElement("option", { value: "5000" }, "5000 líneas"))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo", style: { flexDirection: "row", alignItems: "center", gap: 6 } }, /* @__PURE__ */ React.createElement("input", { type: "checkbox", checked: f.problemas === "1", onChange: (e) => cambiar("problemas", e.target.checked ? "1" : "") }), " Solo errores y avisos"), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Buscar", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: f.buscar, onChange: (e) => setF({ ...f, buscar: e.target.value }) })), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri" }, "Buscar"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "pc-btn", onClick: () => consultar(f) }, "Actualizar"), d && /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, d.lineas.length, " de ", d.total, " líneas")), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), d && !d.logs.length && /* @__PURE__ */ React.createElement(Mensaje, { m: { t: "No hay archivos de log en esta instalación (los escribe servicio\\iniciar-panel.ps1)." } }), d && d.lineas.length > 0 && /* @__PURE__ */ React.createElement("pre", { className: "pc-diff", ref: caja2, style: { maxHeight: "65vh", overflow: "auto" } }, d.lineas.map((l, i) => /* @__PURE__ */ React.createElement("span", { key: i, className: clase(l) }, l))));
  }
  var ESTADO_PAQ = {
    recibido: ["Recibido", ""],
    fusionado: ["Listo para verificar", "pc-chip-info"],
    requiere_revision: ["Requiere revisión", "pc-chip-ojo"],
    ya_integrado: ["Ya integrado", ""],
    verificando: ["Verificando…", "pc-chip-info"],
    verificado: ["Verificado", "pc-chip-ok"],
    fallo_verificacion: ["Falló la verificación", "pc-chip-mal"],
    aplicando: ["Aplicando…", "pc-chip-info"],
    aplicado: ["Aplicado aquí", "pc-chip-ok"],
    deshaciendo: ["Deshaciendo…", "pc-chip-info"],
    deshecho: ["Deshecho", ""],
    publicando: ["Publicando…", "pc-chip-info"],
    publicado: ["Publicado en producción", "pc-chip-ok"],
    fallo_publicacion: ["Falló la publicación", "pc-chip-mal"]
  };
  var EstadoPaq = ({ e }) => {
    const [n, c] = ESTADO_PAQ[e] || [e, ""];
    return /* @__PURE__ */ React.createElement("span", { className: `pc-chip ${c}` }, n);
  };
  function Diff({ texto }) {
    if (!texto) return /* @__PURE__ */ React.createElement("p", { className: "pc-tenue", style: { fontSize: 12 } }, "Sin diferencias.");
    return /* @__PURE__ */ React.createElement("pre", { className: "pc-diff" }, texto.split("\n").map((l, i) => /* @__PURE__ */ React.createElement("span", { key: i, className: l.startsWith("@@") ? "pc-d-hunk" : /^[+-]?(<<<<<<<|=======|>>>>>>>)/.test(l) ? "pc-d-conf" : l.startsWith("+") ? "pc-d-mas" : l.startsWith("-") ? "pc-d-menos" : "" }, l || " ")));
  }
  function DevActualizaciones() {
    const [d, error, cargar] = useCarga("api/dev/actualizaciones", 0);
    const [sel, setSel] = useState2("");
    const [lote, setLote] = useState2("");
    useEffect(() => {
      if (!lote && d && d.lotes && d.lotes[0] && d.lotes[0].enCurso) setLote(d.lotes[0].id);
    }, [d, lote]);
    const [msg, setMsg] = useState2(null);
    const [subiendo, setSubiendo] = useState2(false);
    const archivo = useRef(null);
    const subir = async (ev) => {
      ev.preventDefault();
      const f = archivo.current && archivo.current.files[0];
      if (!f) return setMsg({ tipo: "mal", t: "Elegí el .zip del paquete." });
      setSubiendo(true);
      try {
        const r = await apiPanel("api/dev/actualizaciones", { method: "POST", body: f, tipo: "application/zip", encabezados: { "X-Nombre-Archivo": encodeURIComponent(f.name) } });
        archivo.current.value = "";
        if (r.lote) {
          setMsg({ tipo: "ok", t: `Lote recibido: ${r.lote.pasos.length} paquetes. Se instalan solos, en orden; seguí el avance abajo.` });
          setLote(r.lote.id);
          setSel("");
        } else {
          setMsg({ tipo: "ok", t: `Paquete recibido: ${r.manifest.titulo}.` });
          setSel(r.id);
        }
        await cargar();
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
      setSubiendo(false);
    };
    if (error) return /* @__PURE__ */ React.createElement(Mensaje, { m: { tipo: "mal", t: error } });
    if (!d) return /* @__PURE__ */ React.createElement(Mensaje, { m: { t: "Cargando…" } });
    const disp = d.disponibilidad;
    const canal = d.canal || {};
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "pc-grid2" }, /* @__PURE__ */ React.createElement("div", { className: "pc-tarjeta" }, /* @__PURE__ */ React.createElement("h3", { style: { marginTop: 0 } }, "Recibir un fix"), disp.habilitado ? /* @__PURE__ */ React.createElement("form", { className: "pc-fila", onSubmit: subir }, /* @__PURE__ */ React.createElement("input", { ref: archivo, type: "file", accept: ".zip,application/zip", className: "pc-input" }), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: subiendo }, subiendo ? "Subiendo…" : "Subir")) : /* @__PURE__ */ React.createElement("div", { className: "pc-msg pc-msg-ojo" }, "No disponible en esta instalación: ", disp.motivo, "."), /* @__PURE__ */ React.createElement("p", { className: "pc-tenue", style: { fontSize: 12, marginBottom: 4 } }, /* @__PURE__ */ React.createElement("b", null, "Varios paquetes juntos:"), " subí el zip que los agrupa (por ejemplo ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "actualizacion-…zip"), " con ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "1-….zip"), ", ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "2-….zip"), "…). Se instalan solos en orden: cada uno se fusiona, se verifica y se aplica antes de pasar al siguiente."), /* @__PURE__ */ React.createElement("p", { className: "pc-tenue", style: { fontSize: 12, marginBottom: 0 } }, "Zip con ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "manifest.json"), " (formato ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "citacion-fix/1"), ") y los archivos de ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "fuente/"), " antes y después del cambio (ver ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "docs/FORMATO-PAQUETE-FIX.md"), "). Se fusiona sobre el código de acá, se compila y se prueban en una copia aparte; nada del zip se ejecuta.")), /* @__PURE__ */ React.createElement("div", { className: "pc-tarjeta" }, /* @__PURE__ */ React.createElement("h3", { style: { marginTop: 0 } }, "Producción"), !disp.canal && /* @__PURE__ */ React.createElement("div", { className: "pc-msg pc-msg-ojo" }, "El canal firmado no está configurado (falta ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "canal/"), " o su clave). Ver ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, "canal/LEEME.md"), "."), canal.configurado ? /* @__PURE__ */ React.createElement("div", { style: { fontSize: 13 } }, /* @__PURE__ */ React.createElement("div", null, "Destino: ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, canal.destino)), canal.error ? /* @__PURE__ */ React.createElement("div", { className: "pc-msg pc-msg-ojo" }, canal.error) : canal.estado && /* @__PURE__ */ React.createElement("div", { style: { marginTop: 6 } }, "Último estado del actualizador: ", /* @__PURE__ */ React.createElement("b", null, canal.estado.estado), canal.estado.id ? /* @__PURE__ */ React.createElement(React.Fragment, null, " · versión ", /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, canal.estado.id)) : null, canal.estado.mensaje && /* @__PURE__ */ React.createElement("div", { className: "pc-tenue" }, canal.estado.mensaje), canal.estado.error && /* @__PURE__ */ React.createElement("div", { className: "pc-msg pc-msg-mal" }, canal.estado.error), /* @__PURE__ */ React.createElement("div", { className: "pc-tenue", style: { fontSize: 12 } }, canal.estado.fecha ? new Date(canal.estado.fecha).toLocaleString("es-AR") : ""))) : /* @__PURE__ */ React.createElement("p", { className: "pc-tenue", style: { fontSize: 13 } }, "Sin canal configurado."), /* @__PURE__ */ React.createElement("p", { style: { marginBottom: 0 } }, /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: cargar }, "Actualizar estado")))), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), lote && /* @__PURE__ */ React.createElement(DetalleLote, { key: lote, id: lote, canalListo: disp.canal, onCambio: cargar, onVerPaquete: setSel, onCerrar: () => setLote("") }), d.lotes && d.lotes.length > 0 && /* @__PURE__ */ React.createElement("details", { className: "pc-tarjeta", style: { marginTop: 10 }, open: !lote }, /* @__PURE__ */ React.createElement("summary", { style: { cursor: "pointer", fontWeight: 600, fontSize: 13 } }, "Lotes recibidos (", d.lotes.length, ")"), /* @__PURE__ */ React.createElement("table", { className: "pc-tabla", style: { marginTop: 8 } }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Recibido"), /* @__PURE__ */ React.createElement("th", null, "Archivo"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "Paquetes"), /* @__PURE__ */ React.createElement("th", null, "Estado"), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, d.lotes.map((l) => /* @__PURE__ */ React.createElement("tr", { key: l.id, style: lote === l.id ? { background: "#f1f5f9" } : void 0 }, /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(l.recibido)), /* @__PURE__ */ React.createElement("td", { className: "pc-mono", style: { fontSize: 12 } }, l.nombreZip || l.id), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, l.pasos.length), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement(EstadoLote, { e: l.estado })), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: () => setLote(lote === l.id ? "" : l.id) }, lote === l.id ? "Cerrar" : "Ver"))))))), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Recibido"), /* @__PURE__ */ React.createElement("th", null, "Título"), /* @__PURE__ */ React.createElement("th", null, "Tipo"), /* @__PURE__ */ React.createElement("th", null, "Estado"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "Conflictos"), /* @__PURE__ */ React.createElement("th", { className: "pc-num" }, "Avisos"), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, d.paquetes.map((p) => /* @__PURE__ */ React.createElement("tr", { key: p.id, style: sel === p.id ? { background: "#f1f5f9" } : void 0 }, /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(p.recibido)), /* @__PURE__ */ React.createElement("td", null, p.titulo, /* @__PURE__ */ React.createElement("div", { className: "pc-tenue pc-mono", style: { fontSize: 11 } }, p.id)), /* @__PURE__ */ React.createElement("td", null, p.tipo === "fix" ? "Fix" : "Mejora"), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement(EstadoPaq, { e: p.estado })), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, p.conflictos ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-mal" }, p.conflictos) : 0), /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, p.advertencias ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-ojo" }, p.advertencias) : 0), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: () => setSel(sel === p.id ? "" : p.id) }, sel === p.id ? "Cerrar" : "Ver")))), !d.paquetes.length && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 7, className: "pc-tenue" }, "Todavía no se recibió ningún paquete."))))), sel && /* @__PURE__ */ React.createElement(DetallePaquete, { key: sel, id: sel, canalListo: disp.canal, onCambio: cargar, onCerrar: () => {
      setSel("");
      cargar();
    } }));
  }
  var ESTADO_LOTE = {
    instalando: ["Instalando…", "pc-chip-info"],
    instalado: ["Instalado aquí", "pc-chip-ok"],
    fallo: ["Se frenó", "pc-chip-mal"],
    publicando: ["Publicando…", "pc-chip-info"],
    publicado: ["Publicado en producción", "pc-chip-ok"],
    fallo_publicacion: ["Falló la publicación", "pc-chip-mal"],
    deshaciendo: ["Deshaciendo…", "pc-chip-info"],
    deshecho: ["Deshecho", ""]
  };
  var EstadoLote = ({ e }) => {
    const [n, c] = ESTADO_LOTE[e] || [e, ""];
    return /* @__PURE__ */ React.createElement("span", { className: `pc-chip ${c}` }, n);
  };
  var PASO = {
    pendiente: ["En espera", "", "○"],
    recibiendo: ["Fusionando…", "pc-chip-info", "◔"],
    verificando: ["Verificando…", "pc-chip-info", "◑"],
    aplicando: ["Aplicando…", "pc-chip-info", "◕"],
    aplicado: ["Aplicado", "pc-chip-ok", "✓"],
    ya_integrado: ["Ya estaba", "", "✓"],
    fallo: ["Falló", "pc-chip-mal", "✗"],
    deshecho: ["Deshecho", "", "↺"]
  };
  var EN_CURSO_LOTE = ["instalando", "publicando", "deshaciendo"];
  function DetalleLote({ id, canalListo, onCambio, onVerPaquete, onCerrar }) {
    const [l, setL] = useState2(null);
    const [msg, setMsg] = useState2(null);
    const [desde] = useState2(Date.now());
    const [, setTic] = useState2(0);
    const anterior = useRef("");
    const cargar = useCallback(() => apiPanel(`api/dev/lotes/${id}`).then((r) => {
      setL(r);
      const firma = r.estado + r.pasos.map((p) => p.estado).join();
      if (firma !== anterior.current) {
        anterior.current = firma;
        onCambio();
      }
    }).catch((e) => setMsg({ tipo: "mal", t: e.message })), [id, onCambio]);
    useEffect(() => {
      cargar();
    }, [cargar]);
    const enCurso = !!l && (l.enCurso || EN_CURSO_LOTE.includes(l.estado));
    useEffect(() => {
      if (!enCurso) return;
      const t = setInterval(() => {
        cargar();
      }, 2e3);
      const r = setInterval(() => setTic((x) => x + 1), 1e3);
      return () => {
        clearInterval(t);
        clearInterval(r);
      };
    }, [enCurso, cargar]);
    const accion = async (a, confirmar) => {
      if (confirmar && !confirm(confirmar)) return;
      setMsg(null);
      try {
        setL(await apiPanel(`api/dev/lotes/${id}/${a}`, { method: "POST" }));
        onCambio();
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
    };
    if (!l) return /* @__PURE__ */ React.createElement("div", { className: "pc-tarjeta", style: { marginTop: 14 } }, /* @__PURE__ */ React.createElement(Mensaje, { m: msg || { t: "Cargando…" } }));
    const hechos = l.pasos.filter((p) => ["aplicado", "ya_integrado", "deshecho"].includes(p.estado)).length;
    const actual = l.pasos.find((p) => ["recibiendo", "verificando", "aplicando"].includes(p.estado));
    const pct2 = Math.round(hechos / l.pasos.length * 100);
    const seg = Math.max(0, Math.round(((l.fin || Date.now()) - (l.recibido || desde)) / 1e3));
    const tiempo = `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")}`;
    return /* @__PURE__ */ React.createElement("div", { className: "pc-tarjeta", style: { marginTop: 14 } }, /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { justifyContent: "space-between" } }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h3", { style: { margin: 0 } }, "Lote de ", l.pasos.length, " paquetes ", /* @__PURE__ */ React.createElement(EstadoLote, { e: l.estado })), /* @__PURE__ */ React.createElement("div", { className: "pc-tenue", style: { fontSize: 12 } }, l.nombreZip, " · recibido ", fmtFechaHora(l.recibido), " por ", l.usuario, " · ", tiempo, " min")), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: onCerrar }, "Cerrar")), /* @__PURE__ */ React.createElement("div", { style: { margin: "10px 0 6px", height: 10, background: "#e2e8f0", borderRadius: 6, overflow: "hidden" }, role: "progressbar", "aria-valuenow": pct2, "aria-valuemin": 0, "aria-valuemax": 100 }, /* @__PURE__ */ React.createElement("div", { style: { width: `${pct2}%`, height: "100%", background: l.estado === "fallo" ? "#dc2626" : "#16a34a", transition: "width .4s" } })), /* @__PURE__ */ React.createElement("div", { className: "pc-tenue", style: { fontSize: 12, marginBottom: 8 } }, hechos, " de ", l.pasos.length, " listos", actual ? ` · ahora: paquete ${actual.orden}, ${PASO[actual.estado][0].toLowerCase()}` : "", actual && actual.estado === "verificando" ? " (compila, eslint y pruebas: tarda 1 o 2 minutos)" : ""), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "#"), /* @__PURE__ */ React.createElement("th", null, "Paquete"), /* @__PURE__ */ React.createElement("th", null, "Estado"), /* @__PURE__ */ React.createElement("th", null, "Detalle"), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, l.pasos.map((p) => {
      const [n, c, icono] = PASO[p.estado] || [p.estado, "", "·"];
      return /* @__PURE__ */ React.createElement("tr", { key: p.orden }, /* @__PURE__ */ React.createElement("td", { className: "pc-num" }, p.orden), /* @__PURE__ */ React.createElement("td", null, p.titulo, /* @__PURE__ */ React.createElement("div", { className: "pc-tenue pc-mono", style: { fontSize: 11 } }, p.archivo)), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, /* @__PURE__ */ React.createElement("span", { className: `pc-chip ${c}` }, icono, " ", n)), /* @__PURE__ */ React.createElement("td", { style: { fontSize: 12.5, maxWidth: 420, overflowWrap: "anywhere" } }, p.detalle), /* @__PURE__ */ React.createElement("td", null, p.paquete && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: () => onVerPaquete(p.paquete) }, "Ver")));
    })))), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), l.detalle && /* @__PURE__ */ React.createElement("div", { className: `pc-msg ${l.estado === "fallo" || l.estado === "fallo_publicacion" ? "pc-msg-mal" : l.estado === "instalado" || l.estado === "publicado" ? "pc-msg-ok" : "pc-msg-info"}` }, l.detalle), /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { margin: "12px 0 0" } }, ["instalado", "deshecho"].includes(l.estado) && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", onClick: () => location.reload() }, "Recargar la página para ver los cambios"), ["instalado", "fallo_publicacion"].includes(l.estado) && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: !canalListo, title: canalListo ? "" : "El canal firmado no está configurado", onClick: () => accion("publicar", `¿Publicar en PRODUCCIÓN los ${l.pasos.length} paquetes juntos? Probalos acá antes. Se firma y se envía al servidor, que lo aplica en unos segundos y vuelve atrás solo si el panel no responde.`) }, "Publicar todo en producción"), l.estado === "fallo" && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", onClick: () => accion("reintentar") }, "Reintentar desde el que falló"), ["instalado", "fallo", "fallo_publicacion", "publicado"].includes(l.estado) && hechos > 0 && /* @__PURE__ */ React.createElement("button", { className: "pc-btn", onClick: () => accion("deshacer", "¿Deshacer en esta copia todo lo que aplicó el lote (del último al primero)?") }, "Deshacer todo")), l.leeme && /* @__PURE__ */ React.createElement("details", { style: { fontSize: 13, marginTop: 10 } }, /* @__PURE__ */ React.createElement("summary", { style: { cursor: "pointer" } }, "LEEME del lote"), /* @__PURE__ */ React.createElement("pre", { className: "pc-log" }, l.leeme)), l.log && /* @__PURE__ */ React.createElement("details", { style: { fontSize: 13, marginTop: 6 } }, /* @__PURE__ */ React.createElement("summary", { style: { cursor: "pointer" } }, "Registro"), /* @__PURE__ */ React.createElement("pre", { className: "pc-log" }, l.log)));
  }
  function DetallePaquete({ id, canalListo, onCambio, onCerrar }) {
    const [p, setP] = useState2(null);
    const [msg, setMsg] = useState2(null);
    const [verDiff, setVerDiff] = useState2("resultado");
    const cargar = useCallback(() => apiPanel(`api/dev/actualizaciones/${id}`).then(setP).catch((e2) => setMsg({ tipo: "mal", t: e2.message })), [id]);
    useEffect(() => {
      cargar();
    }, [cargar]);
    useEffect(() => {
      if (!p || !p.enCurso) return;
      const t = setTimeout(() => {
        cargar();
        onCambio();
      }, 2e3);
      return () => clearTimeout(t);
    }, [p, cargar, onCambio]);
    const accion = async (a, confirmar) => {
      if (confirmar && !confirm(confirmar)) return;
      setMsg(null);
      try {
        if (a === "descartar") {
          await apiPanel(`api/dev/actualizaciones/${id}`, { method: "DELETE" });
          onCerrar();
          return;
        }
        setP(await apiPanel(`api/dev/actualizaciones/${id}/${a}`, { method: "POST" }));
        setTimeout(cargar, 500);
        onCambio();
      } catch (e2) {
        setMsg({ tipo: "mal", t: e2.message });
      }
    };
    if (!p) return /* @__PURE__ */ React.createElement("div", { className: "pc-tarjeta", style: { marginTop: 14 } }, /* @__PURE__ */ React.createElement(Mensaje, { m: msg || { t: "Cargando…" } }));
    const e = p.estado;
    const m = p.manifest;
    return /* @__PURE__ */ React.createElement("div", { className: "pc-tarjeta", style: { marginTop: 14 } }, /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { justifyContent: "space-between" } }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h3", { style: { margin: 0 } }, m.titulo), /* @__PURE__ */ React.createElement("div", { className: "pc-tenue", style: { fontSize: 12 } }, m.tipo === "fix" ? "Fix" : "Mejora", " del ", m.fecha, " · ", p.nombreZip, " · ", /* @__PURE__ */ React.createElement(EstadoPaq, { e }))), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: onCerrar }, "Cerrar")), m.descripcion && /* @__PURE__ */ React.createElement("p", { style: { fontSize: 13, whiteSpace: "pre-wrap" } }, m.descripcion), m.comoProbar.length > 0 && /* @__PURE__ */ React.createElement("div", { style: { fontSize: 13 } }, /* @__PURE__ */ React.createElement("b", null, "Cómo probarlo:"), /* @__PURE__ */ React.createElement("ol", { style: { margin: "4px 0 0", paddingLeft: 20 } }, m.comoProbar.map((x, i) => /* @__PURE__ */ React.createElement("li", { key: i }, x)))), p.alertas.map((a, i) => /* @__PURE__ */ React.createElement("div", { key: i, className: "pc-msg pc-msg-ojo" }, a)), (p.avisos || []).map((a, i) => /* @__PURE__ */ React.createElement("div", { key: "av" + i, className: "pc-msg pc-msg-info" }, a)), p.cambiosTxt && /* @__PURE__ */ React.createElement("details", { style: { fontSize: 13, margin: "6px 0" } }, /* @__PURE__ */ React.createElement("summary", { style: { cursor: "pointer" } }, "CAMBIOS.txt"), /* @__PURE__ */ React.createElement("pre", { className: "pc-log" }, p.cambiosTxt)), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), p.enCurso && /* @__PURE__ */ React.createElement("div", { className: "pc-msg pc-msg-info" }, "En curso: ", p.enCurso.accion, "… (se actualiza solo)"), /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { margin: "12px 0" } }, ["fusionado", "fallo_verificacion", "verificado"].includes(e) && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: !!p.enCurso, onClick: () => accion("verificar") }, "1 · Verificar (compilar y probar)"), e === "verificado" && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: !!p.enCurso, onClick: () => accion("aplicar", "¿Aplicar este paquete en esta copia? Se recompila el panel; después probalo antes de publicar.") }, "2 · Aplicar aquí"), ["aplicado", "fallo_publicacion"].includes(e) && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: !!p.enCurso || !canalListo, title: canalListo ? "" : "El canal firmado no está configurado", onClick: () => accion("publicar", "¿Publicar en PRODUCCIÓN? Se firma y se envía al servidor, que lo aplica en unos segundos y vuelve atrás solo si el panel no responde.") }, "3 · Publicar en producción"), ["aplicado", "publicado", "fallo_publicacion"].includes(e) && /* @__PURE__ */ React.createElement("button", { className: "pc-btn", disabled: !!p.enCurso, onClick: () => accion("deshacer", "¿Deshacer este paquete en esta copia?") }, "Deshacer"), !["aplicado", "aplicando", "publicando", "deshaciendo", "verificando", "publicado"].includes(e) && /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-mal", disabled: !!p.enCurso, onClick: () => accion("descartar", "¿Descartar este paquete?") }, "Descartar")), p.archivos.map((a) => /* @__PURE__ */ React.createElement("div", { key: a.ruta, style: { marginTop: 10 } }, /* @__PURE__ */ React.createElement("div", { className: "pc-fila", style: { justifyContent: "space-between" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: 13 } }, /* @__PURE__ */ React.createElement("span", { className: "pc-mono" }, /* @__PURE__ */ React.createElement("b", null, a.ruta)), a.nuevo && /* @__PURE__ */ React.createElement(React.Fragment, null, " ", /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-info" }, "Nuevo")), " ", a.conflictos.length ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-mal" }, a.conflictos.length, " conflicto", a.conflictos.length > 1 ? "s" : "") : a.sinCambios ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip" }, "Ya estaba") : /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-ok" }, a.aplicados, " cambio", a.aplicados === 1 ? "" : "s", " aplicable", a.aplicados === 1 ? "" : "s"), a.yaPresentes > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, " ", /* @__PURE__ */ React.createElement("span", { className: "pc-chip" }, a.yaPresentes, " ya presente", a.yaPresentes > 1 ? "s" : ""))), /* @__PURE__ */ React.createElement("div", { className: "pc-tabs", style: { margin: 0, border: 0 }, role: "tablist" }, /* @__PURE__ */ React.createElement("button", { type: "button", role: "tab", "aria-selected": verDiff === "resultado", onClick: () => setVerDiff("resultado") }, "Qué cambia acá"), /* @__PURE__ */ React.createElement("button", { type: "button", role: "tab", "aria-selected": verDiff === "paquete", onClick: () => setVerDiff("paquete") }, "Cambio del paquete"))), a.advertencias.map((w, i) => /* @__PURE__ */ React.createElement("div", { key: i, className: "pc-msg pc-msg-ojo" }, "Línea ", w.linea, ": ", w.mensaje)), /* @__PURE__ */ React.createElement(Diff, { texto: verDiff === "resultado" ? a.diffResultado : a.diffPaquete }))), p.log && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("h3", null, "Registro de la operación"), /* @__PURE__ */ React.createElement("pre", { className: "pc-log" }, p.log)), p.historial.length > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("h3", null, "Historia"), /* @__PURE__ */ React.createElement("ul", { style: { fontSize: 12.5, margin: 0, paddingLeft: 18 } }, p.historial.map((h, i) => /* @__PURE__ */ React.createElement("li", { key: i }, fmtFechaHora(h.ts), " · ", h.usuario, " · ", h.accion, h.detalle ? ` — ${h.detalle}` : "")))));
  }

  // fuente/marco/PantallaHistorial.jsx
  var { useState: useState3, useEffect: useEffect2, useCallback: useCallback2 } = React;
  var SECCIONES_HIST = [["", "Todas"], ["personal", "Personal"], ["flota", "Flota"], ["citaciones", "Citaciones"], ["permisos", "Permisos"], ["servicios", "Servicios especiales"], ["partes", "Partes"], ["sabados", "Sábados"], ["unidadesFijas", "Unidades fijas"], ["config", "Configuración"]];
  var NOMBRE_SECCION_HIST = Object.fromEntries(SECCIONES_HIST.filter((s) => s[0]));
  var ACCION_HIST = { alta: ["Alta", "pc-chip-ok"], baja: ["Baja", "pc-chip-mal"], cambio: ["Cambio", "pc-chip-info"] };
  function PantallaHistorial() {
    const [f, setF] = useState3({ seccion: "", buscar: "", usuario: "" });
    const [datos, setDatos] = useState3({ registros: [], total: 0 });
    const [msg, setMsg] = useState3(null);
    const [cargando, setCargando] = useState3(false);
    const consultar = useCallback2(async (filtros, desde = 0) => {
      setCargando(true);
      try {
        const q = new URLSearchParams({ ...filtros, limite: "100", desde: String(desde) });
        const d = await apiPanel("api/historial?" + q);
        setDatos((prev) => desde ? { registros: [...prev.registros, ...d.registros], total: d.total } : d);
        setMsg(null);
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
      }
      setCargando(false);
    }, []);
    useEffect2(() => {
      consultar(f);
    }, []);
    const buscar = (ev) => {
      ev.preventDefault();
      consultar(f);
    };
    return /* @__PURE__ */ React.createElement("div", { className: "pc-pagina" }, /* @__PURE__ */ React.createElement("h2", null, "Historial de cambios"), /* @__PURE__ */ React.createElement("p", { className: "pc-tenue", style: { marginTop: -6, fontSize: 13 } }, "Quién cambió qué y cuándo, registro por registro. «Combinado» = se guardó junto con cambios de otra persona."), /* @__PURE__ */ React.createElement("form", { className: "pc-tarjeta pc-fila", onSubmit: buscar }, /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Sección", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: f.seccion, onChange: (e) => setF({ ...f, seccion: e.target.value }) }, SECCIONES_HIST.map(([id, n]) => /* @__PURE__ */ React.createElement("option", { key: id, value: id }, n)))), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Buscar (nombre, código, patente, fecha, texto)", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: f.buscar, onChange: (e) => setF({ ...f, buscar: e.target.value }), placeholder: "p. ej. CH12, Vacaciones, 2026-11-10", style: { width: 280 } })), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Usuario", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: f.usuario, onChange: (e) => setF({ ...f, usuario: e.target.value.toLowerCase() }), style: { width: 150 } })), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri", disabled: cargando }, "Buscar"), /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, datos.total, " cambio", datos.total === 1 ? "" : "s")), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Cuándo"), /* @__PURE__ */ React.createElement("th", null, "Quién"), /* @__PURE__ */ React.createElement("th", null, "Sección"), /* @__PURE__ */ React.createElement("th", null, "Registro"), /* @__PURE__ */ React.createElement("th", null, "Qué"), /* @__PURE__ */ React.createElement("th", null, "Detalle"))), /* @__PURE__ */ React.createElement("tbody", null, datos.registros.map((r) => /* @__PURE__ */ React.createElement("tr", { key: r.id }, /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(r.ts)), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, r.usuario, /* @__PURE__ */ React.createElement("div", { className: "pc-tenue pc-mono" }, r.ip)), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, NOMBRE_SECCION_HIST[r.seccion] || r.seccion), /* @__PURE__ */ React.createElement("td", null, r.etiqueta || r.registro), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, /* @__PURE__ */ React.createElement("span", { className: `pc-chip ${(ACCION_HIST[r.accion] || [])[1] || ""}` }, (ACCION_HIST[r.accion] || [r.accion])[0]), r.fusion && /* @__PURE__ */ React.createElement(React.Fragment, null, " ", /* @__PURE__ */ React.createElement("span", { className: "pc-chip" }, "Combinado"))), /* @__PURE__ */ React.createElement("td", { style: { maxWidth: 520, overflowWrap: "anywhere" } }, r.detalle))), !datos.registros.length && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 6, className: "pc-tenue" }, cargando ? "Cargando…" : "No hay cambios con esos filtros. (El historial empieza con la Fase 2: lo anterior no tiene detalle por registro.)"))))), datos.registros.length < datos.total && /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("button", { className: "pc-btn", disabled: cargando, onClick: () => consultar(f, datos.registros.length) }, "Ver más")));
  }

  // fuente/marco/PantallaUsuarios.jsx
  var { useState: useState4, useEffect: useEffect3, useCallback: useCallback3 } = React;
  function PantallaUsuarios({ sesion }) {
    const [datos, setDatos] = useState4(null);
    const [msg, setMsg] = useState4(null);
    const [clave, setClave] = useState4(null);
    const [nuevo, setNuevo] = useState4({ usuario: "", nombre: "", rol: "supervisor" });
    const cargar = useCallback3(() => apiPanel("api/usuarios").then(setDatos).catch((e) => setMsg({ tipo: "mal", t: e.message })), []);
    useEffect3(() => {
      cargar();
    }, [cargar]);
    const hacer = async (fn, ok) => {
      setMsg(null);
      try {
        const r = await fn();
        if (ok) setMsg({ tipo: "ok", t: ok });
        await cargar();
        return r;
      } catch (e) {
        setMsg({ tipo: "mal", t: e.message });
        return null;
      }
    };
    const alta = async (ev) => {
      ev.preventDefault();
      const r = await hacer(() => apiPanel("api/usuarios", { method: "POST", body: nuevo }));
      if (r) {
        setClave({ usuario: r.usuario.usuario, clave: r.claveTemporal });
        setNuevo({ usuario: "", nombre: "", rol: nuevo.rol });
      }
    };
    const blanquear = async (u) => {
      if (!confirm(`¿Generar una contraseña temporal nueva para ${u.usuario}? Se le cierran las sesiones abiertas.`)) return;
      const r = await hacer(() => apiPanel(`api/usuarios/${encodeURIComponent(u.usuario)}/blanquear`, { method: "POST" }));
      if (r) setClave({ usuario: u.usuario, clave: r.claveTemporal });
    };
    const modificar = (u, cambios, ok) => hacer(() => apiPanel(`api/usuarios/${encodeURIComponent(u.usuario)}`, { method: "PATCH", body: cambios }), ok);
    const eliminar = (u) => {
      if (!confirm(`¿Eliminar el usuario ${u.usuario} (${u.nombre})? Su historial queda registrado. Si solo querés que no entre más, desactivalo.`)) return;
      hacer(() => apiPanel(`api/usuarios/${encodeURIComponent(u.usuario)}`, { method: "DELETE" }), `Se eliminó ${u.usuario}.`);
    };
    if (!datos) return /* @__PURE__ */ React.createElement("div", { className: "pc-pagina" }, /* @__PURE__ */ React.createElement(Mensaje, { m: msg || { t: "Cargando…" } }));
    return /* @__PURE__ */ React.createElement("div", { className: "pc-pagina" }, /* @__PURE__ */ React.createElement("h2", null, "Usuarios"), /* @__PURE__ */ React.createElement(Mensaje, { m: msg }), clave && /* @__PURE__ */ React.createElement("div", { className: "pc-msg pc-msg-ojo", role: "status" }, "Contraseña temporal de ", /* @__PURE__ */ React.createElement("b", null, clave.usuario), ": ", /* @__PURE__ */ React.createElement("span", { className: "pc-clave" }, clave.clave), /* @__PURE__ */ React.createElement("div", null, "Copiala ahora y entregásela en persona: no se vuelve a mostrar. Al entrar se le pide que elija una propia."), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", style: { marginTop: 6 }, onClick: () => setClave(null) }, "Listo, ya la anoté")), /* @__PURE__ */ React.createElement("form", { className: "pc-tarjeta pc-fila", onSubmit: alta }, /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Usuario", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: nuevo.usuario, onChange: (e) => setNuevo({ ...nuevo, usuario: e.target.value.toLowerCase() }), placeholder: "nombre.apellido", required: true, pattern: "[a-z0-9._\\-]{2,40}", title: "2 a 40 caracteres: letras minúsculas, números, punto, guion" })), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Nombre y apellido", /* @__PURE__ */ React.createElement("input", { className: "pc-input", value: nuevo.nombre, onChange: (e) => setNuevo({ ...nuevo, nombre: e.target.value }), maxLength: 80 })), /* @__PURE__ */ React.createElement("label", { className: "pc-campo" }, "Rol", /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: nuevo.rol, onChange: (e) => setNuevo({ ...nuevo, rol: e.target.value }) }, datos.roles.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.nombre)))), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-pri" }, "Crear usuario"), /* @__PURE__ */ React.createElement("span", { className: "pc-tenue", style: { fontSize: 12 } }, "Supervisor: arma citaciones y carga novedades · Consulta: solo mira y exporta · Administrador: además maneja usuarios", sesion.rol === "dev" ? " · Dev: además ve la actividad y recibe actualizaciones" : "", ".")), /* @__PURE__ */ React.createElement("div", { className: "pc-tabla-caja" }, /* @__PURE__ */ React.createElement("table", { className: "pc-tabla" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Usuario"), /* @__PURE__ */ React.createElement("th", null, "Nombre"), /* @__PURE__ */ React.createElement("th", null, "Rol"), /* @__PURE__ */ React.createElement("th", null, "Estado"), /* @__PURE__ */ React.createElement("th", null, "Último ingreso"), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, datos.usuarios.map((u) => {
      const yo = u.usuario === sesion.usuario;
      return /* @__PURE__ */ React.createElement("tr", { key: u.id }, /* @__PURE__ */ React.createElement("td", { className: "pc-mono" }, u.usuario, yo && /* @__PURE__ */ React.createElement("span", { className: "pc-tenue" }, " (vos)")), /* @__PURE__ */ React.createElement("td", null, u.nombre), /* @__PURE__ */ React.createElement("td", null, yo ? /* @__PURE__ */ React.createElement(Rol, { rol: u.rol }) : /* @__PURE__ */ React.createElement("select", { className: "pc-select", value: u.rol, "aria-label": `Rol de ${u.usuario}`, onChange: (e) => modificar(u, { rol: e.target.value }, `${u.usuario} ahora es ${NOMBRES_ROL[e.target.value]}. Se cerraron sus sesiones.`) }, datos.roles.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.id, value: r.id }, r.nombre)))), /* @__PURE__ */ React.createElement("td", null, u.activo ? /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-ok" }, "Activo") : /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-mal" }, "Desactivado"), u.debeCambiar && /* @__PURE__ */ React.createElement(React.Fragment, null, " ", /* @__PURE__ */ React.createElement("span", { className: "pc-chip pc-chip-ojo", title: "Todavía no eligió su contraseña" }, "Clave temporal"))), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, fmtFechaHora(u.ultimoIngreso)), /* @__PURE__ */ React.createElement("td", { className: "pc-nowrap" }, !yo && /* @__PURE__ */ React.createElement("span", { className: "pc-fila", style: { gap: 6 } }, /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: () => blanquear(u) }, "Blanquear clave"), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico", onClick: () => modificar(u, { activo: !u.activo }, u.activo ? `${u.usuario} quedó desactivado (se cerraron sus sesiones).` : `${u.usuario} quedó activo.`) }, u.activo ? "Desactivar" : "Activar"), /* @__PURE__ */ React.createElement("button", { className: "pc-btn pc-btn-chico pc-btn-mal", onClick: () => eliminar(u) }, "Eliminar"))));
    })))));
  }

  // fuente/dominio/config.js
  var FERIADOS_DEFECTO = {
    "2026-10-12": "Diversidad Cultural",
    "2026-11-23": "Soberanía Nacional",
    "2026-12-07": "Puente turístico (no laborable)",
    "2026-12-08": "Inmaculada Concepción",
    "2026-12-25": "Navidad",
    "2027-01-01": "Año Nuevo",
    "2027-02-08": "Carnaval",
    "2027-02-09": "Carnaval",
    "2027-03-24": "Memoria, Verdad y Justicia",
    "2027-03-25": "Jueves Santo (no laborable)",
    "2027-03-26": "Viernes Santo",
    "2027-04-02": "Malvinas",
    "2027-05-25": "Revolución de Mayo",
    "2027-06-21": "Güemes (trasladado)",
    "2027-07-09": "Independencia",
    "2027-08-16": "San Martín (trasladado)",
    "2027-10-11": "Diversidad Cultural (trasladado)",
    "2027-12-08": "Inmaculada Concepción"
  };
  var UMBRALES = {
    maxRepetidos: { defecto: 2, min: 0, max: 4, texto: "Personas que un equipo puede repetir de un equipo del día anterior (rotan al menos las demás)." },
    maxDifMin: { defecto: 120, min: 30, max: 480, texto: "Minutos que puede variar la hora de citación de una persona respecto del día hábil anterior." },
    habAvisoDias: { defecto: 15, min: 1, max: 90, texto: "Días de anticipación para avisar que vence una habilitación." },
    avisoServDias: { defecto: 2, min: 0, max: 30, texto: "Días de anticipación para avisar de un servicio especial." },
    umbralFaltas: { defecto: 3, min: 1, max: 30, texto: "Faltas en el período a partir de las cuales se marca a una persona en Indicadores." },
    dotacionRef: { defecto: 96, min: 1, max: 1e3, texto: "Dotación de referencia (personas) para los indicadores." },
    flotaRef: { defecto: 27, min: 1, max: 500, texto: "Flota de referencia (unidades) para los indicadores." }
  };
  var FRANJAS_DEFECTO = { fin1: "07:15", fin2: "09:00" };
  var FERIADOS = { ...FERIADOS_DEFECTO };
  var MAX_REPETIDOS = UMBRALES.maxRepetidos.defecto;
  var MAX_DIF_MIN = UMBRALES.maxDifMin.defecto;
  var HAB_AVISO_DIAS = UMBRALES.habAvisoDias.defecto;
  var AVISO_SERV_DIAS = UMBRALES.avisoServDias.defecto;
  var UMBRAL_FALTAS = UMBRALES.umbralFaltas.defecto;
  var DOTACION_REF = UMBRALES.dotacionRef.defecto;
  var FLOTA_REF = UMBRALES.flotaRef.defecto;
  var FRANJA_FIN_1 = 7 * 60 + 15;
  var FRANJA_FIN_2 = 9 * 60;
  var ISO = { test: (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && (() => {
    const [a, m, d] = s.split("-").map(Number);
    const x = new Date(Date.UTC(a, m - 1, d));
    return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
  })() };
  var HORA = /^([01]?\d|2[0-3]):[0-5]\d$/;
  var aMinutos = (h) => {
    const [a, b] = String(h).split(":").map(Number);
    return a * 60 + b;
  };
  function normConfig(raw) {
    const c = (
      /** @type {any} */
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
    );
    const feriados = {};
    if (c.feriados && typeof c.feriados === "object") {
      for (const [f, n] of Object.entries(c.feriados)) if (ISO.test(f) && typeof n === "string" && n.trim()) feriados[f] = n.trim().slice(0, 80);
    }
    const umbrales = (
      /** @type {import("./tipos").Config["umbrales"]} */
      {}
    );
    for (const [k, u] of Object.entries(UMBRALES)) {
      const v = Number(c.umbrales && c.umbrales[k]);
      umbrales[k] = Number.isInteger(v) && v >= u.min && v <= u.max ? v : u.defecto;
    }
    const fr = c.franjas || {};
    let franjas = { fin1: HORA.test(fr.fin1 || "") ? fr.fin1.padStart(5, "0") : FRANJAS_DEFECTO.fin1, fin2: HORA.test(fr.fin2 || "") ? fr.fin2.padStart(5, "0") : FRANJAS_DEFECTO.fin2 };
    if (aMinutos(franjas.fin1) >= aMinutos(franjas.fin2)) franjas = { ...FRANJAS_DEFECTO };
    return { feriados: c.feriados && typeof c.feriados === "object" ? feriados : { ...FERIADOS_DEFECTO }, umbrales, franjas };
  }
  function aplicarConfig(raw) {
    const c = normConfig(raw);
    FERIADOS = c.feriados;
    MAX_REPETIDOS = c.umbrales.maxRepetidos;
    MAX_DIF_MIN = c.umbrales.maxDifMin;
    HAB_AVISO_DIAS = c.umbrales.habAvisoDias;
    AVISO_SERV_DIAS = c.umbrales.avisoServDias;
    UMBRAL_FALTAS = c.umbrales.umbralFaltas;
    DOTACION_REF = c.umbrales.dotacionRef;
    FLOTA_REF = c.umbrales.flotaRef;
    FRANJA_FIN_1 = aMinutos(c.franjas.fin1);
    FRANJA_FIN_2 = aMinutos(c.franjas.fin2);
    return c;
  }

  // fuente/dominio/base.js
  var STORAGE_KEY = "citacion-panel:data";
  var BK_KEY = "citacion-panel:bk1";
  var CONFLICTO_KEY = "citacion-panel:conflicto";
  var ESTADOS_PERSONA = ["Presente", "Ausente", "Vacaciones", "ART", "Enfermo", "Licencia", "Franco", "Otro"];
  var ESTADOS_UNIDAD = ["Operativa", "En taller", "Rota"];
  var ROLES = [
    { key: "chofer", label: "Choferes", corto: "CH", uno: "Chofer" },
    { key: "portavalor", label: "Portavalores", corto: "PV", uno: "Portavalor" },
    { key: "custodio", label: "Custodios", corto: "CU", uno: "Custodio" }
  ];
  var HORARIOS_BASE = [
    "06:00",
    "06:15",
    "06:30",
    "06:45",
    "07:00",
    "07:15",
    "07:30",
    "07:30",
    "08:00",
    "08:00",
    "08:30",
    "08:30",
    "09:00",
    "09:00",
    "09:00",
    "09:15",
    "09:30",
    "10:00",
    "10:00"
  ];
  var RECORRIDOS_BASE = [
    [1, "06:00"],
    [2, "06:15"],
    [3, "06:30"],
    [4, "06:45"],
    [5, "07:00"],
    [6, "07:15"],
    [7, "07:30"],
    [8, "08:00"],
    [9, "08:30"],
    [10, "08:45"],
    [11, "09:00"],
    [12, "09:00"],
    [14, "09:15"],
    [15, "09:15"],
    [16, "09:30"],
    [17, "09:30"],
    [18, "10:00"],
    [19, "10:00"],
    [20, "10:00"]
  ];
  var HORARIOS_RETEN_F = { 1: ["06:00", "07:00"], 2: ["08:00", "09:00"], 3: ["09:30"] };
  var TIPOS_SERVICIO = ["EZE", "AEP", "E+A", "Otro"];
  var uid = (p) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  var pad = (n) => String(n).padStart(2, "0");
  var HORAS_SALIDA = Array.from({ length: 29 }, (_, i) => {
    const m = 6 * 60 + i * 30;
    return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  });
  var etiquetaPermiso = (pm, nombre) => `${pm.tipo === "ingreso" ? "Ingresa" : "Sale temprano"} ${nombre ? nombre + " " : ""}${pm.hora}`;
  var RECORRIDO_OPCIONES = () => RECORRIDOS_BASE.map(([n, h]) => ({ key: "r" + n, rec: String(n), hora: h }));
  var HORAS_OPCIONES = Array.from({ length: 29 }, (_, i) => {
    const m = 5 * 60 + i * 15;
    return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  });
  var isoDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  var todayISO = () => isoDe(/* @__PURE__ */ new Date());
  var fmtFecha = (iso) => {
    if (!iso) return "";
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  };
  function proximoDiaHabil() {
    const d = /* @__PURE__ */ new Date();
    do {
      d.setDate(d.getDate() + 1);
    } while (d.getDay() === 0 || d.getDay() === 6);
    return isoDe(d);
  }
  function aMin(h) {
    const m = String(h || "").match(/^(\d{1,2}):(\d{2})$/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  }
  function inicioSemana(iso) {
    const d = /* @__PURE__ */ new Date(iso + "T00:00:00");
    const dow = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - dow);
    return isoDe(d);
  }
  function normalizar(s) {
    return (s || "").toString().normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  }
  function normFila(f) {
    return {
      movil: f.movil || "",
      hora: f.hora || "",
      chofer: f.chofer || "",
      portavalor: f.portavalor || "",
      cu1: f.cu1 || "",
      cu2: f.cu2 || "",
      detalle: f.detalle || "",
      rec: f.rec ? String(f.rec) : "",
      esp: f.esp || ""
    };
  }
  var claveNombre = (n) => {
    const [ap, ...resto] = normalizar(n).replace(/,/g, " ").split(" ").filter(Boolean);
    return (ap || "") + "|" + (resto[0] || "").slice(0, 3);
  };
  var numerosRuta = (filas) => {
    let n = Math.max(0, ...filas.map((f) => parseInt(f.rec, 10) || 0));
    return filas.map((f) => parseInt(f.rec, 10) ? String(parseInt(f.rec, 10)) : String(++n));
  };

  // fuente/dominio/calendario.js
  function franjaDeHora(h) {
    const m = aMin(h);
    if (m === null) return 0;
    if (m <= FRANJA_FIN_1) return 1;
    if (m <= FRANJA_FIN_2) return 2;
    return 3;
  }
  function diaHabilAnterior(iso) {
    const d = /* @__PURE__ */ new Date(iso + "T00:00:00");
    do {
      d.setDate(d.getDate() - 1);
    } while (d.getDay() === 0 || d.getDay() === 6);
    return isoDe(d);
  }
  function estadoEfectivo(x, fecha, ok) {
    if (x.estado === ok) return ok;
    if (x.desde && fecha < x.desde) return ok;
    if (x.hasta && fecha > x.hasta) return ok;
    return x.estado;
  }
  var presenteEn = (p, fecha) => estadoEfectivo(p, fecha, "Presente") === "Presente" && !(p.vacs || []).some((v) => fecha >= v.desde && fecha <= v.hasta);
  var operativaEn = (u, fecha) => estadoEfectivo(u, fecha, "Operativa") === "Operativa";
  var diaSiguiente = (iso) => {
    const d = /* @__PURE__ */ new Date(iso + "T00:00:00");
    d.setDate(d.getDate() + 1);
    return isoDe(d);
  };
  var esHabil = (iso) => {
    const g = (/* @__PURE__ */ new Date(iso + "T00:00:00")).getDay();
    return g !== 0 && g !== 6 && !FERIADOS[iso];
  };
  var sumarDias = (iso, n) => {
    const d = /* @__PURE__ */ new Date(iso + "T00:00:00");
    d.setDate(d.getDate() + n);
    return isoDe(d);
  };
  function regresantesPorFeriado(data, fecha) {
    if (!esHabil(fecha)) return { feriados: [], personas: [] };
    const feriados = [];
    for (let k = 1; k <= 4; k++) {
      const f = sumarDias(fecha, -k);
      if (FERIADOS[f]) feriados.push({ fecha: f, nombre: FERIADOS[f] });
    }
    if (!feriados.length) return { feriados, personas: [] };
    const personas = [];
    data.personal.forEach((p) => {
      const h = p.estado !== "Presente" && p.hasta ? p.hasta : p.ultimoHasta;
      if (!h || h >= fecha || h < sumarDias(fecha, -10)) return;
      for (let d = sumarDias(h, 1); d < fecha; d = sumarDias(d, 1)) if (esHabil(d)) return;
      if (p.estado !== "Presente" && p.hasta && fecha <= p.hasta) return;
      personas.push({ p, hasta: h, estado: p.estadoUlt || p.estado });
    });
    return { feriados, personas };
  }
  function aplicarVencimientos(d, hoy) {
    let cambio = false;
    const personal = d.personal.map((p0) => {
      let p = p0;
      if (p.estado !== "Presente" && p.hasta && hoy > p.hasta) {
        cambio = true;
        p = { ...p, estadoUlt: p.estado, ultimoHasta: p.hasta, estado: "Presente", nota: "", desde: "", hasta: "" };
      }
      let vs = (p.vacs || []).filter((v) => v.hasta >= hoy);
      if (p.estado === "Vacaciones" && p.nota === "Vacaciones programadas" && p.desde && p.desde > hoy) {
        vs = [...vs, { desde: p.desde, hasta: p.hasta }];
        p = { ...p, estado: "Presente", nota: "", desde: "", hasta: "" };
      }
      vs.sort((x, y) => x.desde.localeCompare(y.desde));
      const vi = p.estado === "Presente" || p.estado === "Vacaciones" && !p.hasta ? vs.findIndex((v) => v.desde <= hoy) : -1;
      if (vi >= 0) {
        const v = vs[vi];
        vs = vs.filter((_, k) => k !== vi);
        p = { ...p, estado: "Vacaciones", desde: v.desde, hasta: v.hasta, nota: "Vacaciones programadas" };
      }
      if (vs.length !== (p0.vacs || []).length || p !== p0) {
        cambio = true;
        p = { ...p, vacs: vs };
      }
      return p;
    });
    const flota = d.flota.map((u) => {
      if (u.estado !== "Operativa" && u.hasta && hoy > u.hasta) {
        cambio = true;
        return { ...u, estado: (
          /** @type {const} */
          "Operativa"
        ), nota: "", desde: "", hasta: "" };
      }
      return u;
    });
    return cambio ? { ...d, personal, flota } : d;
  }
  function semanasEntre(a, b) {
    return Math.round(((/* @__PURE__ */ new Date(b + "T00:00:00")).getTime() - (/* @__PURE__ */ new Date(a + "T00:00:00")).getTime()) / (7 * 864e5));
  }
  function franjaEfectiva(p, data, fecha) {
    if (!p || !p.franja) return 0;
    if (p.franjaFija) return p.franja;
    const k = semanasEntre(data.franjaRef || inicioSemana(fecha), inicioSemana(fecha));
    return ((p.franja - 1 + k) % 3 + 3) % 3 + 1;
  }
  function franjaBaseDesdeEfectiva(f, data, fecha) {
    const k = semanasEntre(data.franjaRef || inicioSemana(fecha), inicioSemana(fecha));
    return ((f - 1 - k) % 3 + 3) % 3 + 1;
  }
  function habilita(valor, tipo) {
    if (!tipo || tipo === "Otro") return true;
    if (!valor) return false;
    return valor === "E+A" || valor === tipo;
  }

  // fuente/exportacion/leer-xlsx.js
  async function inflarEntrada(buf, off, comp, tam) {
    const dv = new DataView(buf);
    const n = dv.getUint16(off + 26, true), m = dv.getUint16(off + 28, true);
    const datos = new Uint8Array(buf, off + 30 + n + m, tam);
    if (comp === 0) return datos;
    const ds = new DecompressionStream("deflate-raw");
    const w = ds.writable.getWriter();
    w.write(datos);
    w.close();
    return new Uint8Array(await new Response(ds.readable).arrayBuffer());
  }
  async function leerZip(buf) {
    const dv = new DataView(buf);
    let e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 101010256) e--;
    if (e < 0) throw new Error("No parece un archivo .xlsx");
    const total = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const dec = new TextDecoder();
    const out = {};
    for (let i = 0; i < total; i++) {
      const comp = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const nombre = dec.decode(new Uint8Array(buf, p + 46, nl));
      out[nombre] = { comp, tam, off };
      p += 46 + nl + el + cl;
    }
    const leer = async (nombre) => out[nombre] ? dec.decode(await inflarEntrada(buf, out[nombre].off, out[nombre].comp, out[nombre].tam)) : "";
    return { leer, nombres: Object.keys(out) };
  }

  // fuente/dominio/sabados.js
  var legajoDe = (p) => String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || (/^\d{3,5}$/.test(String(p.codigo || "").trim()) ? p.codigo : "") || "").trim();
  function normSabados(raw) {
    const ok = (l) => Array.isArray(l) ? l.map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x)) : [];
    const src = raw && typeof raw === "object" && raw.hist ? raw : null;
    const hist = {};
    Object.entries(src ? src.hist : SABADOS_INICIAL).forEach(([f, v]) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(f) && v) hist[f] = { t: ok(v.t), a: ok(v.a), ...v.tipo === "feriado" ? { tipo: "feriado" } : {}, ...Array.isArray(v.na) ? { na: ok(v.na) } : {} };
    });
    const anot = {};
    if (src && src.anot) Object.entries(src.anot).forEach(([f, l]) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(f)) anot[f] = ok(l);
    });
    const cits = {};
    if (src && src.cits) Object.entries(src.cits).forEach(([f, c]) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(f) && c && Array.isArray(c.filas)) cits[f] = { filas: c.filas.map(normFila) };
    });
    return { hist, anot, cits };
  }
  function proximoSabado(desde) {
    let d = sumarDias(desde || todayISO(), 1);
    while ((/* @__PURE__ */ new Date(d + "T00:00:00")).getDay() !== 6 && !FERIADOS[d]) d = sumarDias(d, 1);
    return d;
  }
  function statsSabados(hist, fecha) {
    const st = {};
    Object.keys(hist).filter((f) => f < fecha).sort().forEach((f) => {
      const { t, a } = hist[f];
      t.forEach((l) => {
        const s = st[l] = st[l] || { ultimo: "", veces: 0, anotado: 0 };
        s.ultimo = f;
        s.veces++;
        s.anotado++;
      });
      a.forEach((l) => {
        if (t.includes(l)) return;
        const s = st[l] = st[l] || { ultimo: "", veces: 0, anotado: 0 };
        s.anotado++;
      });
    });
    return st;
  }
  function armarSabado(data, fecha, anotados, horas) {
    const sab = data.sabados || normSabados(null);
    const st = statsSabados(sab.hist, fecha);
    const porLeg = {};
    data.personal.forEach((p) => {
      const l = legajoDe(p);
      if (l) porLeg[l] = p;
    });
    const avisos = [];
    const n = horas.length;
    const necesita = { chofer: n, portavalor: n, custodio: 2 * n };
    const diasHist = Object.keys(sab.hist).filter((f) => f < fecha);
    const semanas = (l) => {
      const u = st[l] && st[l].ultimo;
      return u ? diasHist.filter((f) => f > u).length : Infinity;
    };
    const ranking = [];
    const elegidos = { chofer: [], portavalor: [], custodio: [] };
    ROLES.forEach((r) => {
      const lista = anotados.map((l) => porLeg[l]).filter((p) => p && p.rol === r.key);
      const cands = lista.map((p) => {
        const l = legajoDe(p);
        return { p, l, semanas: semanas(l), ultimo: st[l] && st[l].ultimo || "", anotado: st[l] && st[l].anotado || 0, presente: presenteEn(p, fecha) };
      });
      cands.sort((a, b) => (b.presente ? 1 : 0) - (a.presente ? 1 : 0) || (a.ultimo === b.ultimo ? 0 : a.ultimo < b.ultimo ? -1 : 1) || (b.p.prioridad ? 1 : 0) - (a.p.prioridad ? 1 : 0) || b.anotado - a.anotado || a.p.nombre.localeCompare(b.p.nombre));
      cands.forEach((c, i) => {
        const sale = c.presente && elegidos[r.key].length < necesita[r.key];
        if (sale) elegidos[r.key].push(c.p);
        const sig = cands[i + 1];
        let por = "";
        if (sig && sig.presente && c.presente) por = c.semanas !== sig.semanas ? "sábados sin salir" : !!c.p.prioridad !== !!sig.p.prioridad ? "Team A" : c.anotado !== sig.anotado ? "veces anotado" : "orden alfabético";
        ranking.push({ ...c, rol: r.key, orden: i + 1, sale, por });
        if (!c.presente) avisos.push(`${c.p.nombre.trim()} se anotó pero el ${fmtFecha(fecha)} figura ${estadoEfectivo(c.p, fecha, "Presente") !== "Presente" ? estadoEfectivo(c.p, fecha, "Presente").toLowerCase() : "de vacaciones"}: no se lo cita.`);
      });
      const faltan = necesita[r.key] - elegidos[r.key].length;
      if (faltan > 0) avisos.push(`Faltan ${faltan} ${faltan > 1 ? r.label.toLowerCase() : r.uno.toLowerCase()} anotados para completar ${n} recorrido${n > 1 ? "s" : ""}: completalo a mano.`);
    });
    const noEncontrados = anotados.filter((l) => !porLeg[l]);
    if (noEncontrados.length) avisos.push(`Legajos anotados que no están en Personal: ${noEncontrados.join(", ")}.`);
    const filas = horas.map((h, i) => ({
      movil: "",
      hora: h,
      rec: String(i + 1),
      esp: "",
      detalle: "",
      chofer: (elegidos.chofer[i] || {}).id || "",
      portavalor: (elegidos.portavalor[i] || {}).id || "",
      cu1: (elegidos.custodio[2 * i] || {}).id || "",
      cu2: (elegidos.custodio[2 * i + 1] || {}).id || ""
    }));
    return { filas, ranking, avisos };
  }
  async function leerHojaXlsx(file, reHoja) {
    const zip = await leerZip(await file.arrayBuffer());
    if (!zip.nombres.includes("xl/workbook.xml")) throw new Error("El archivo no es un Excel (.xlsx) legible. Si tiene contraseña, guardalo sin contraseña.");
    const xml = (t2) => new DOMParser().parseFromString(t2, "application/xml");
    const wb = xml(await zip.leer("xl/workbook.xml"));
    const rels = xml(await zip.leer("xl/_rels/workbook.xml.rels"));
    const hojas = [...wb.getElementsByTagName("sheet")].map((h) => ({ nombre: h.getAttribute("name") || "", rid: h.getAttribute("r:id") || h.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") }));
    const relMap = Object.fromEntries([...rels.getElementsByTagName("Relationship")].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
    const hoja = hojas.find((h) => reHoja.test(h.nombre)) || hojas[0];
    if (!hoja) throw new Error("El Excel no tiene hojas.");
    const t = relMap[hoja.rid] || "";
    const ruta = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
    const ssTxt = zip.nombres.includes("xl/sharedStrings.xml") ? await zip.leer("xl/sharedStrings.xml") : "";
    const ss = ssTxt ? [...xml(ssTxt).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((x) => x.textContent).join("")) : [];
    const letraAIdx = (l) => l.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
    const filas = [];
    [...xml(await zip.leer(ruta)).getElementsByTagName("c")].forEach((c) => {
      const m = (c.getAttribute("r") || "").match(/^([A-Z]+)(\d+)$/);
      if (!m) return;
      const tipo = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0];
      let val = null;
      if (tipo === "inlineStr") val = [...c.getElementsByTagName("t")].map((x) => x.textContent).join("");
      else if (v) val = tipo === "s" ? ss[Number(v.textContent)] : v.textContent;
      if (val === null || val === "") return;
      (filas[Number(m[2]) - 1] = filas[Number(m[2]) - 1] || [])[letraAIdx(m[1])] = val;
    });
    return { hoja: hoja.nombre, matriz: Array.from(filas, (f) => f || []) };
  }
  function legajosDeFilas(filas, personal) {
    const porNombre = {};
    personal.forEach((p) => {
      const k = claveNombre(p.nombre);
      (porNombre[k] = porNombre[k] || []).push(p);
    });
    const legs = [], noReconocidos = [];
    filas.forEach((cel) => {
      const txt = cel.filter((x) => x !== void 0 && x !== null).map(String).join(" ").trim();
      if (!txt || /legajo|nombre/i.test(txt) && !/\d{3,5}/.test(txt)) return;
      const m = txt.match(/\b(\d{3,5})\b/);
      if (m) {
        legs.push(m[1]);
        return;
      }
      const c = porNombre[claveNombre(txt)];
      if (c && c.length === 1 && legajoDe(c[0])) legs.push(legajoDe(c[0]));
      else noReconocidos.push(txt);
    });
    return { legs: [...new Set(legs)], noReconocidos };
  }

  // fuente/dominio/datos.js
  var rolDeCodigo = (cod) => {
    const p = String(cod).toUpperCase();
    if (p.startsWith("CH")) return "chofer";
    if (p.startsWith("PV")) return "portavalor";
    if (p.startsWith("CU")) return "custodio";
    return "";
  };
  var DESTINOS_ESP = ["EZE", "AEP", "E+A"];
  var FRANJA_REF = "2026-10-26";
  function datosIniciales() {
    const personal = PERSONAL_INICIAL.map(([codigo, nombre]) => {
      const aus = AUSENTES_INICIAL[codigo];
      return {
        id: uid("per"),
        codigo,
        nombre: NOMBRES_EXACTOS[String(LEGAJO_POR_CODIGO[codigo] || "")] ?? nombre,
        rol: rolDeCodigo(codigo),
        estado: aus ? aus[0] : "Presente",
        nota: aus ? aus[1] : "",
        prioridad: false,
        especial: ESPECIAL_PERSONAL.includes(codigo) ? "E+A" : "",
        legajo: String(LEGAJO_POR_CODIGO[codigo] || ""),
        franja: FRANJA_FIJA_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] || FRANJA_INICIAL[codigo] || 0,
        franjaFija: !!FRANJA_FIJA_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")],
        retenFijo: RETEN_FIJO_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] || "",
        hab: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] ? { cred: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][0], eze: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][1], aep: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][2], nota: HAB_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][3] } : null,
        ventana: VENTANA_INICIAL[String(LEGAJO_POR_CODIGO[codigo] || "")] ? { desde: VENTANA_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][0], hasta: VENTANA_INICIAL[String(LEGAJO_POR_CODIGO[codigo])][1] } : null
      };
    });
    return {
      version: 3,
      nombresExactosV2: true,
      habV1: true,
      franjaRef: FRANJA_REF,
      personal,
      flota: FLOTA_INICIAL.map(([numero, patente]) => ({
        id: uid("uni"),
        numero,
        patente,
        estado: "Operativa",
        nota: "",
        especial: ESPECIAL_UNIDADES[numero] || "",
        hora: "",
        choferId: ""
      })),
      citaciones: [citacionLunesSeed(personal)],
      permisos: [],
      sabados: normSabados(null)
    };
  }
  function citacionLunesSeed(personal) {
    const idDe = (cod) => (personal.find((p) => p.codigo === cod) || {}).id || "";
    const filas = [];
    const retenes = [];
    CITACION_LUNES_SEED.forEach(([rec, reten, hora, ch, pv, c1, c2]) => {
      const f = { movil: "", hora, chofer: idDe(ch), portavalor: idDe(pv), cu1: idDe(c1), cu2: idDe(c2), detalle: reten ? "RETEN" : "", rec: String(rec), esp: "" };
      (reten ? retenes : filas).push(f);
    });
    return { id: uid("cit"), fecha: FRANJA_REF, filas, retenes };
  }
  function normEsp(v) {
    return v === true ? "E+A" : DESTINOS_ESP.includes(v) ? v : "";
  }
  function normalizarDatos(raw) {
    const base = { version: 3, franjaRef: "", personal: [], flota: [], citaciones: [], permisos: [], teamADest: {}, nombresExactosV2: false };
    if (!raw || typeof raw !== "object") return base;
    base.version = raw.version || 1;
    base.franjaRef = /^\d{4}-\d{2}-\d{2}$/.test(raw.franjaRef || "") ? raw.franjaRef : "";
    base.teamADest = {};
    ["F1", "F2", "F3"].forEach((k) => {
      if (raw.teamADest && typeof raw.teamADest[k] === "string" && raw.teamADest[k]) base.teamADest[k] = raw.teamADest[k];
    });
    base.personal = (raw.personal || []).map((p) => ({
      id: p.id || uid("per"),
      codigo: p.codigo || "",
      nombre: p.nombre || "",
      rol: ["chofer", "portavalor", "custodio"].includes(p.rol) ? p.rol : rolDeCodigo(p.codigo) || "custodio",
      estado: ESTADOS_PERSONA.includes(p.estado) ? p.estado : "Presente",
      nota: p.nota || "",
      prioridad: p.prioridad === true,
      especial: normEsp(p.especial),
      hab: p.hab && typeof p.hab === "object" ? { cred: /^\d{4}-\d{2}-\d{2}$/.test(p.hab.cred || "") ? p.hab.cred : "", eze: /^\d{4}-\d{2}-\d{2}$/.test(p.hab.eze || "") ? p.hab.eze : "", aep: /^\d{4}-\d{2}-\d{2}$/.test(p.hab.aep || "") ? p.hab.aep : "", nota: String(p.hab.nota || "") } : null,
      franja: typeof p.franjaFija !== "boolean" && FRANJA_FIJA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] ? FRANJA_FIJA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] : [1, 2, 3].includes(p.franja) ? p.franja : 0,
      legajo: String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || ""),
      desde: /^\d{4}-\d{2}-\d{2}$/.test(p.desde || "") ? p.desde : "",
      hasta: /^\d{4}-\d{2}-\d{2}$/.test(p.hasta || "") ? p.hasta : "",
      ultimoHasta: /^\d{4}-\d{2}-\d{2}$/.test(p.ultimoHasta || "") ? p.ultimoHasta : "",
      estadoUlt: ESTADOS_PERSONA.includes(p.estadoUlt) ? p.estadoUlt : "",
      franjaFija: typeof p.franjaFija === "boolean" ? p.franjaFija : !!FRANJA_FIJA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")],
      retenFijo: p.retenFijo === void 0 ? RETEN_FIJO_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] || "" : /^\d{1,2}:\d{2}$/.test(p.retenFijo || "") ? String(p.retenFijo).padStart(5, "0") : "",
      ventana: p.ventana === void 0 ? VENTANA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")] ? { desde: VENTANA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")][0], hasta: VENTANA_INICIAL[String(p.legajo || LEGAJO_POR_CODIGO[p.codigo] || "")][1] } : null : p.ventana && /^\d{1,2}:\d{2}$/.test(p.ventana.desde || "") && /^\d{1,2}:\d{2}$/.test(p.ventana.hasta || "") ? { desde: p.ventana.desde, hasta: p.ventana.hasta } : null,
      vacs: (Array.isArray(p.vacs) ? p.vacs : []).filter((v) => v && /^\d{4}-\d{2}-\d{2}$/.test(v.desde || "") && /^\d{4}-\d{2}-\d{2}$/.test(v.hasta || "") && v.hasta >= v.desde).map((v) => ({ desde: v.desde, hasta: v.hasta }))
    }));
    base.habV1 = raw.habV1 === true;
    if (!base.habV1 && base.personal.length) {
      base.personal = base.personal.map((p) => !p.hab && HAB_INICIAL[p.legajo] ? { ...p, hab: { cred: HAB_INICIAL[p.legajo][0], eze: HAB_INICIAL[p.legajo][1], aep: HAB_INICIAL[p.legajo][2], nota: HAB_INICIAL[p.legajo][3] } } : p);
      base.habV1 = true;
    }
    base.nombresExactosV2 = raw.nombresExactosV2 === true;
    if (!base.nombresExactosV2 && base.personal.length) {
      base.personal = base.personal.map((p) => NOMBRES_EXACTOS[p.legajo] !== void 0 ? { ...p, nombre: NOMBRES_EXACTOS[p.legajo] } : p);
      base.nombresExactosV2 = true;
    }
    base.flota = (raw.flota || []).map((u) => ({
      id: u.id || uid("uni"),
      numero: String(u.numero || ""),
      patente: u.patente || "",
      estado: ESTADOS_UNIDAD.includes(u.estado) ? u.estado : "Operativa",
      nota: u.nota || "",
      especial: normEsp(u.especial),
      hora: /^\d{1,2}:\d{2}$/.test(u.hora || "") ? u.hora : "",
      choferId: typeof u.choferId === "string" ? u.choferId : "",
      desde: /^\d{4}-\d{2}-\d{2}$/.test(u.desde || "") ? u.desde : "",
      hasta: /^\d{4}-\d{2}-\d{2}$/.test(u.hasta || "") ? u.hasta : ""
    }));
    base.permisos = (raw.permisos || []).filter((x) => x && x.personaId && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha || "")).map((x) => ({ id: x.id || uid("perm"), personaId: x.personaId, fecha: x.fecha, hora: /^\d{1,2}:\d{2}$/.test(x.hora || "") ? x.hora : "", nota: x.nota || "", tipo: x.tipo === "ingreso" ? "ingreso" : "salida", slot: /^r\d+$|^reten$/.test(x.slot || "") ? x.slot : "" }));
    base.sabados = normSabados(raw.sabados);
    base.unidadesFijas = {};
    const ufSrc = raw.unidadesFijas && typeof raw.unidadesFijas === "object" ? raw.unidadesFijas : UNIDADES_FIJAS_INICIAL;
    Object.entries(ufSrc).forEach(([u, m]) => {
      if (String(u).trim() && typeof m === "string") base.unidadesFijas[String(u).trim()] = m;
    });
    base.servicios = (Array.isArray(raw.servicios) ? raw.servicios : []).filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha || "")).map((x) => ({
      id: x.id || uid("srv"),
      fecha: x.fecha,
      hora: /^\d{1,2}:\d{2}$/.test(x.hora || "") ? x.hora : "",
      tipo: TIPOS_SERVICIO.includes(x.tipo) ? x.tipo : "Otro",
      comentario: x.comentario || "",
      equipos: Math.max(1, Number(x.equipos) || 1),
      estado: ["pendiente", "citacion", "cancelado"].includes(x.estado) ? x.estado : "pendiente",
      asignado: Array.isArray(x.asignado) ? x.asignado : null,
      creado: x.creado || ""
    }));
    base.partes = {};
    if (raw.partes && typeof raw.partes === "object") Object.entries(raw.partes).forEach(([f, l]) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(f) && Array.isArray(l)) base.partes[f] = l.filter((x) => Array.isArray(x) && x[3]).map((x) => x.slice(0, 5).map((v) => v === null || v === void 0 ? "" : String(v)));
    });
    base.citaciones = (raw.citaciones || []).map((c) => ({
      id: c.id || uid("cit"),
      fecha: c.fecha || "",
      filas: (c.filas || []).map(normFila),
      retenes: (c.retenes || []).map(normFila),
      ...c.snap && c.snap.dot && c.snap.aus ? { snap: c.snap } : {}
    }));
    if (raw.config && typeof raw.config === "object") base.config = normConfig(raw.config);
    return migrar(base);
  }
  function migrar(d) {
    if (d.version >= 3) return d;
    if (d.version === 2) {
      const citaciones2 = d.citaciones.filter((c) => !(c.fecha === "2026-10-19" && c.filas.every((f) => !f.movil)));
      const con = citaciones2.some((c) => c.fecha === FRANJA_REF) ? citaciones2 : [...citaciones2, citacionLunesSeed(d.personal)].sort((a, b) => a.fecha < b.fecha ? -1 : 1);
      return { ...d, version: 3, franjaRef: FRANJA_REF, citaciones: con };
    }
    const bajas = MIGRACION_V2.bajas.map((b) => normalizar(b) + ",");
    const pv = MIGRACION_V2.portavalor;
    const sinBajas = d.personal.filter((p) => !bajas.some((b) => normalizar(p.nombre).startsWith(b)));
    const personal = sinBajas.map((p) => {
      let q = { ...p };
      if (pv && new RegExp(pv.nombre, "i").test(normalizar(p.nombre))) q = { ...q, rol: "portavalor", codigo: q.codigo === pv.codigoViejo ? pv.codigoNuevo : q.codigo };
      if (!q.franja && FRANJA_INICIAL[q.codigo]) q.franja = FRANJA_INICIAL[q.codigo];
      if (q.estado === "Presente" && AUSENTES_INICIAL[q.codigo]) q = { ...q, estado: AUSENTES_INICIAL[q.codigo][0], nota: q.nota || AUSENTES_INICIAL[q.codigo][1] };
      return q;
    });
    const citaciones = d.citaciones.some((c) => c.fecha === FRANJA_REF) ? d.citaciones : [...d.citaciones, citacionLunesSeed(personal)].sort((a, b) => a.fecha < b.fecha ? -1 : 1);
    return { ...d, version: 3, franjaRef: FRANJA_REF, personal, citaciones };
  }

  // fuente/dominio/habilitaciones.js
  var diasHasta = (iso, desde) => Math.round(((/* @__PURE__ */ new Date(iso + "T00:00:00")).getTime() - (/* @__PURE__ */ new Date(desde + "T00:00:00")).getTime()) / 864e5);
  function habFechas(p) {
    const h = p.hab || {};
    const l = [{ clave: "cred", etiqueta: "credencial", fecha: h.cred || "" }];
    if (p.rol === "chofer") {
      l.push({ clave: "eze", etiqueta: "manejo en pista EZE", fecha: h.eze || "" });
      l.push({ clave: "aep", etiqueta: "manejo en pista AEP", fecha: h.aep || "" });
    }
    return l;
  }
  function habEstado(p, fecha) {
    if (!p.hab) return { cargada: false, eze: false, aep: false };
    const h = p.hab;
    const vig = (d) => !!d && fecha <= d;
    const cred = vig(h.cred);
    const chofer = p.rol === "chofer";
    return { cargada: true, eze: cred && (!chofer || vig(h.eze)), aep: cred && (!chofer || vig(h.aep)) };
  }
  function especialDe(p, fecha) {
    const e = habEstado(p, fecha);
    if (!e.cargada) return p.especial || "";
    return e.eze && e.aep ? "E+A" : e.eze ? "EZE" : e.aep ? "AEP" : "";
  }
  function habPorVencer(personal, hoy) {
    const res = [];
    personal.forEach((p) => {
      if (!p.hab || !p.hab.cred || p.hab.cred < hoy) return;
      habFechas(p).forEach((f) => {
        if (!f.fecha) return;
        const d = diasHasta(f.fecha, hoy);
        if (d >= 0 && d <= HAB_AVISO_DIAS) res.push({ p, etiqueta: f.etiqueta, fecha: f.fecha, dias: d });
      });
    });
    return res.sort((a, b) => a.dias - b.dias || a.p.nombre.localeCompare(b.p.nombre));
  }

  // fuente/dominio/servicios.js
  var TIPO_SERV_TXT = (t) => t === "Otro" ? "Cliente especial" : t;
  function serviciosProximos(data, hoy) {
    const hasta = sumarDias(hoy, AVISO_SERV_DIAS);
    return (data.servicios || []).filter((s) => s.estado === "pendiente" && s.fecha >= hoy && s.fecha <= hasta).sort((a, b) => (a.fecha + (a.hora || "")).localeCompare(b.fecha + (b.hora || "")));
  }

  // fuente/exportacion/logo.js
  var LOGO_EMPRESA = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMDYiIGhlaWdodD0iMTI2IiB2aWV3Qm94PSIwIDAgMjA2IDEyNiI+PHJlY3Qgd2lkdGg9IjIwNiIgaGVpZ2h0PSIxMjYiIHJ4PSIxNCIgZmlsbD0iIzBmMTcyYSIvPjxwYXRoIGQ9Ik00MCA5MiBMNjIgMzQgTDg0IDkyIFoiIGZpbGw9IiMyNTYzZWIiLz48dGV4dCB4PSI5OCIgeT0iNzYiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjMwIiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjZmZmZmZmIj5QQU5FTDwvdGV4dD48L3N2Zz4=";

  // fuente/marco/iconos.jsx
  function mkIcon(paths) {
    return function Icon({ size = 16, className = "" }) {
      return /* @__PURE__ */ React.createElement("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round", className, "aria-hidden": "true" }, paths);
    };
  }
  var Users = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }), /* @__PURE__ */ React.createElement("circle", { cx: "9", cy: "7", r: "4" }), /* @__PURE__ */ React.createElement("path", { d: "M22 21v-2a4 4 0 0 0-3-3.87" }), /* @__PURE__ */ React.createElement("path", { d: "M16 3.13a4 4 0 0 1 0 7.75" })));
  var Truck = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" }), /* @__PURE__ */ React.createElement("path", { d: "M15 18H9" }), /* @__PURE__ */ React.createElement("path", { d: "M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14" }), /* @__PURE__ */ React.createElement("circle", { cx: "17", cy: "18", r: "2" }), /* @__PURE__ */ React.createElement("circle", { cx: "7", cy: "18", r: "2" })));
  var ClipboardList = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("rect", { x: "8", y: "2", width: "8", height: "4", rx: "1" }), /* @__PURE__ */ React.createElement("path", { d: "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" }), /* @__PURE__ */ React.createElement("path", { d: "M12 11h4" }), /* @__PURE__ */ React.createElement("path", { d: "M12 16h4" }), /* @__PURE__ */ React.createElement("path", { d: "M8 11h.01" }), /* @__PURE__ */ React.createElement("path", { d: "M8 16h.01" })));
  var Clock = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "10" }), /* @__PURE__ */ React.createElement("path", { d: "M12 6v6l4 2" })));
  var Save = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" }), /* @__PURE__ */ React.createElement("path", { d: "M17 21v-8H7v8" }), /* @__PURE__ */ React.createElement("path", { d: "M7 3v5h8" })));
  var Plus = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M5 12h14" }), /* @__PURE__ */ React.createElement("path", { d: "M12 5v14" })));
  var Trash2 = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M3 6h18" }), /* @__PURE__ */ React.createElement("path", { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" }), /* @__PURE__ */ React.createElement("path", { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" }), /* @__PURE__ */ React.createElement("path", { d: "M10 11v6" }), /* @__PURE__ */ React.createElement("path", { d: "M14 11v6" })));
  var Copy = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("rect", { x: "8", y: "8", width: "14", height: "14", rx: "2" }), /* @__PURE__ */ React.createElement("path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" })));
  var AlertTriangle = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" }), /* @__PURE__ */ React.createElement("path", { d: "M12 9v4" }), /* @__PURE__ */ React.createElement("path", { d: "M12 17h.01" })));
  var Check = mkIcon(/* @__PURE__ */ React.createElement("path", { d: "M20 6 9 17l-5-5" }));
  var X = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M18 6 6 18" }), /* @__PURE__ */ React.createElement("path", { d: "m6 6 12 12" })));
  var RefreshCw = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" }), /* @__PURE__ */ React.createElement("path", { d: "M21 3v5h-5" }), /* @__PURE__ */ React.createElement("path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" }), /* @__PURE__ */ React.createElement("path", { d: "M8 16H3v5" })));
  var Archive = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("rect", { x: "2", y: "3", width: "20", height: "5", rx: "1" }), /* @__PURE__ */ React.createElement("path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" }), /* @__PURE__ */ React.createElement("path", { d: "M10 12h4" })));
  var CalendarDays = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("rect", { x: "3", y: "4", width: "18", height: "18", rx: "2" }), /* @__PURE__ */ React.createElement("path", { d: "M16 2v4" }), /* @__PURE__ */ React.createElement("path", { d: "M8 2v4" }), /* @__PURE__ */ React.createElement("path", { d: "M3 10h18" }), /* @__PURE__ */ React.createElement("path", { d: "M8 14h.01" }), /* @__PURE__ */ React.createElement("path", { d: "M12 14h.01" }), /* @__PURE__ */ React.createElement("path", { d: "M16 14h.01" }), /* @__PURE__ */ React.createElement("path", { d: "M8 18h.01" }), /* @__PURE__ */ React.createElement("path", { d: "M12 18h.01" })));
  var BarChart3 = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M3 3v18h18" }), /* @__PURE__ */ React.createElement("path", { d: "M18 17V9" }), /* @__PURE__ */ React.createElement("path", { d: "M13 17V5" }), /* @__PURE__ */ React.createElement("path", { d: "M8 17v-3" })));
  var Sun = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("circle", { cx: "12", cy: "12", r: "4" }), /* @__PURE__ */ React.createElement("path", { d: "M12 2v2" }), /* @__PURE__ */ React.createElement("path", { d: "M12 20v2" }), /* @__PURE__ */ React.createElement("path", { d: "m4.93 4.93 1.41 1.41" }), /* @__PURE__ */ React.createElement("path", { d: "m17.66 17.66 1.41 1.41" }), /* @__PURE__ */ React.createElement("path", { d: "M2 12h2" }), /* @__PURE__ */ React.createElement("path", { d: "M20 12h2" }), /* @__PURE__ */ React.createElement("path", { d: "m6.34 17.66-1.41 1.41" }), /* @__PURE__ */ React.createElement("path", { d: "m19.07 4.93-1.41 1.41" })));
  var ShieldCheck = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" }), /* @__PURE__ */ React.createElement("path", { d: "m9 12 2 2 4-4" })));
  var History = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }), /* @__PURE__ */ React.createElement("path", { d: "M3 3v5h5" }), /* @__PURE__ */ React.createElement("path", { d: "M12 7v5l4 2" })));
  var DoorOpen = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M13 4h3a2 2 0 0 1 2 2v14" }), /* @__PURE__ */ React.createElement("path", { d: "M2 20h3" }), /* @__PURE__ */ React.createElement("path", { d: "M13 20h9" }), /* @__PURE__ */ React.createElement("path", { d: "M10 12v.01" }), /* @__PURE__ */ React.createElement("path", { d: "M13 4.56v16.16a1 1 0 0 1-1.24.97L5 20V5.56a2 2 0 0 1 1.52-1.94l4-1A2 2 0 0 1 13 4.56Z" })));
  var Loader2 = mkIcon(/* @__PURE__ */ React.createElement("path", { d: "M21 12a9 9 0 1 1-6.22-8.56" }));
  var Sliders = mkIcon(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M4 21v-7" }), /* @__PURE__ */ React.createElement("path", { d: "M4 10V3" }), /* @__PURE__ */ React.createElement("path", { d: "M12 21v-9" }), /* @__PURE__ */ React.createElement("path", { d: "M12 8V3" }), /* @__PURE__ */ React.createElement("path", { d: "M20 21v-5" }), /* @__PURE__ */ React.createElement("path", { d: "M20 12V3" }), /* @__PURE__ */ React.createElement("path", { d: "M2 14h4" }), /* @__PURE__ */ React.createElement("path", { d: "M10 8h4" }), /* @__PURE__ */ React.createElement("path", { d: "M18 16h4" })));

  // fuente/dominio/importar-habilitaciones.js
  var serialAISO = (n) => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5).toISOString().slice(0, 10);
  async function leerExcelVacaciones(file) {
    const zip = await leerZip(await file.arrayBuffer());
    const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
    const ss = [...xml(await zip.leer("xl/sharedStrings.xml")).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((t) => t.textContent).join(""));
    const hoja = zip.nombres.includes("xl/worksheets/sheet1.xml") ? "xl/worksheets/sheet1.xml" : zip.nombres.filter((x) => /^xl\/worksheets\/[^/]+\.xml$/.test(x)).sort()[0];
    const filas = {};
    [...xml(await zip.leer(hoja)).getElementsByTagName("c")].forEach((c) => {
      const ref = c.getAttribute("r") || "";
      const m = ref.match(/^([A-Z]+)(\d+)$/);
      if (!m) return;
      const v = c.getElementsByTagName("v")[0], f = c.getElementsByTagName("f")[0];
      let val = v ? v.textContent : null;
      if (val !== null && c.getAttribute("t") === "s") val = ss[Number(val)];
      (filas[m[2]] = filas[m[2]] || {})[m[1]] = { v: val, f: f ? f.textContent : "" };
    });
    const cab = filas["1"] || {};
    const col = (re) => Object.keys(cab).find((k) => re.test(String(cab[k].v || "").toLowerCase()));
    const cL = col(/legajo/), cN = col(/nombre/), cD = col(/inicio/), cH = col(/fin/);
    if (!cL || !cD || !cH) throw new Error("No encuentro las columnas Legajo, Fecha Inicio y Fecha Fin");
    const num = (c, fila) => {
      if (!c) return null;
      if (c.v !== null && c.v !== "" && !isNaN(Number(c.v))) return Number(c.v);
      const mm = (c.f || "").match(/^\+?([A-Z]+)(\d+)\+(\d+)$/);
      if (mm && filas[mm[2]] && filas[mm[2]][mm[1]] && !isNaN(Number(filas[mm[2]][mm[1]].v))) return Number(filas[mm[2]][mm[1]].v) + Number(mm[3]);
      return null;
    };
    const res = [];
    Object.keys(filas).map(Number).filter((n) => n > 1).sort((a, b) => a - b).forEach((n) => {
      const r = filas[String(n)];
      const d = num(r[cD], n), h = num(r[cH], n);
      if (!r[cL] || !r[cL].v) return;
      res.push({ fila: n, legajo: String(r[cL].v).trim(), nombre: cN && r[cN] ? r[cN].v : "", desde: d === null ? "" : serialAISO(d), hasta: h === null ? "" : serialAISO(h) });
    });
    return res;
  }
  async function leerHojaHab(file) {
    const zip = await leerZip(await file.arrayBuffer());
    if (!zip.nombres.includes("xl/workbook.xml")) throw new Error("El archivo no es un Excel (.xlsx) legible. Si tiene contraseña, guardalo sin contraseña.");
    const xml = (t2) => new DOMParser().parseFromString(t2, "application/xml");
    const wb = xml(await zip.leer("xl/workbook.xml"));
    const rels = xml(await zip.leer("xl/_rels/workbook.xml.rels"));
    const hojas = [...wb.getElementsByTagName("sheet")].map((h) => ({ nombre: h.getAttribute("name") || "", rid: h.getAttribute("r:id") || h.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") }));
    const relMap = Object.fromEntries([...rels.getElementsByTagName("Relationship")].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
    const hoja = hojas.find((h) => /eze.*aep|aep.*eze/i.test(h.nombre)) || hojas[0];
    if (!hoja) throw new Error("El Excel no tiene hojas.");
    const t = relMap[hoja.rid] || "";
    const ruta = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
    const ssTxt = zip.nombres.includes("xl/sharedStrings.xml") ? await zip.leer("xl/sharedStrings.xml") : "";
    const ss = ssTxt ? [...xml(ssTxt).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((x) => x.textContent).join("")) : [];
    const letraAIdx = (l) => l.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
    const filas = [];
    [...xml(await zip.leer(ruta)).getElementsByTagName("c")].forEach((c) => {
      const m = (c.getAttribute("r") || "").match(/^([A-Z]+)(\d+)$/);
      if (!m) return;
      const tipo = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0];
      let val = null;
      if (tipo === "inlineStr") val = [...c.getElementsByTagName("t")].map((x) => x.textContent).join("");
      else if (v) val = tipo === "s" ? ss[Number(v.textContent)] : tipo === "str" || tipo === "b" || tipo === "e" ? v.textContent : isNaN(Number(v.textContent)) ? v.textContent : Number(v.textContent);
      if (val === null || val === "") return;
      const fi = Number(m[2]) - 1;
      (filas[fi] = filas[fi] || [])[letraAIdx(m[1])] = val;
    });
    return { hoja: hoja.nombre, matriz: Array.from(filas, (f) => f || []) };
  }
  function fechaDeCelda(v) {
    if (v === void 0 || v === null || v === "") return "";
    if (typeof v === "number") return v > 2e4 && v < 8e4 ? serialAISO(v) : "";
    const t = String(v).trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
    if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return "";
  }
  function registrosHab(matriz) {
    const idx = (cel, re) => cel.findIndex((c) => c !== void 0 && re.test(normalizar(c)));
    let cab = -1, col = null;
    for (let i = 0; i < matriz.length && i < 15; i++) {
      const c = { nombre: idx(matriz[i], /apellido|nombre/), cred: idx(matriz[i], /vencimiento.*credencial/), eze: idx(matriz[i], /pista.*eze|eze.*pista/), aep: idx(matriz[i], /pista.*aep|aep.*pista/), obs: idx(matriz[i], /observ/) };
      if (c.nombre >= 0 && c.cred >= 0) {
        cab = i;
        col = c;
        break;
      }
    }
    if (cab < 0) throw new Error("No encuentro la fila de títulos (Apellido y nombre / Vencimiento credencial / Manejo En Pista EZE / Manejo En Pista AEP).");
    const res = [];
    matriz.slice(cab + 1).forEach((r) => {
      const nombre = r[col.nombre];
      if (!nombre || !String(nombre).trim()) return;
      const notas = [];
      const f = (k) => {
        const v = k >= 0 ? r[k] : "";
        const d = fechaDeCelda(v);
        if (!d && v !== void 0 && v !== "" && typeof v === "string" && isNaN(Number(v))) notas.push(v.trim());
        return d;
      };
      const cred = f(col.cred), eze = f(col.eze), aep = f(col.aep);
      if (col.obs >= 0 && typeof r[col.obs] === "string" && r[col.obs].trim() && isNaN(Number(r[col.obs]))) notas.push(r[col.obs].trim());
      res.push({ nombre: String(nombre), cred, eze, aep, nota: notas.join(" · ") });
    });
    return res;
  }
  function aplicarHabilitaciones(personal, registros) {
    const completo = (n) => normalizar(n).replace(/,/g, " ").split(" ").filter(Boolean).join(" ");
    const porNombre = {}, porClave = {};
    personal.forEach((p) => {
      (porNombre[completo(p.nombre)] = porNombre[completo(p.nombre)] || []).push(p);
      (porClave[claveNombre(p.nombre)] = porClave[claveNombre(p.nombre)] || []).push(p);
    });
    const cambios = {}, noEncontrados = [];
    registros.forEach((r) => {
      const a = porNombre[completo(r.nombre)];
      const b = porClave[claveNombre(r.nombre)];
      const p = a && a.length === 1 ? a[0] : b && b.length === 1 ? b[0] : null;
      if (!p) {
        noEncontrados.push(r.nombre.trim());
        return;
      }
      cambios[p.id] = { cred: r.cred, eze: r.eze, aep: r.aep, nota: r.nota };
    });
    return { cambios, noEncontrados };
  }

  // fuente/dominio/indicadores.js
  function tomarFoto(data, fecha) {
    const dot = { chofer: 0, portavalor: 0, custodio: 0 };
    const aus = { chofer: {}, portavalor: {}, custodio: {} };
    const quienes = [];
    data.personal.forEach((p) => {
      if (!Object.prototype.hasOwnProperty.call(dot, p.rol)) return;
      dot[p.rol]++;
      if (presenteEn(p, fecha)) return;
      const enVac = (p.vacs || []).some((v) => fecha >= v.desde && fecha <= v.hasta);
      const m = enVac ? "Vacaciones" : estadoEfectivo(p, fecha, "Presente");
      aus[p.rol][m] = (aus[p.rol][m] || 0) + 1;
      quienes.push([p.id, p.nombre.trim(), p.rol, m]);
    });
    const noOp = {};
    data.flota.forEach((u) => {
      if (!operativaEn(u, fecha)) noOp[u.numero] = estadoEfectivo(u, fecha, "Operativa");
    });
    const perm = (data.permisos || []).filter((x) => x.fecha === fecha).length;
    return { dot, aus, noOp, flota: data.flota.length, perm, quienes };
  }
  function fotoEstimada(data, c) {
    const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    const dot = { chofer: 0, portavalor: 0, custodio: 0 };
    data.personal.forEach((p) => {
      if (Object.prototype.hasOwnProperty.call(dot, p.rol)) dot[p.rol]++;
    });
    const citados = new Set([...c.filas, ...c.retenes].flatMap((f) => [f.chofer, f.portavalor, f.cu1, f.cu2]).filter((id) => id && porId[id]));
    const pres = { chofer: 0, portavalor: 0, custodio: 0 };
    citados.forEach((id) => {
      const r = porId[id].rol;
      if (Object.prototype.hasOwnProperty.call(pres, r)) pres[r]++;
    });
    const motivoPanel = (p) => {
      if ((p.vacs || []).some((v) => c.fecha >= v.desde && c.fecha <= v.hasta)) return "Vacaciones";
      if (p.estado !== "Presente" && p.desde && p.hasta && c.fecha >= p.desde && c.fecha <= p.hasta) return p.estado;
      if (p.estado !== "Presente" && !p.desde && !p.hasta) return p.estado;
      return "Sin dato";
    };
    const aus = { chofer: {}, portavalor: {}, custodio: {} };
    const quienes = data.personal.filter((p) => Object.prototype.hasOwnProperty.call(dot, p.rol) && !citados.has(p.id)).map((p) => [p.id, p.nombre.trim(), p.rol, motivoPanel(p)]);
    quienes.forEach(([, , r, m]) => {
      aus[r][m] = (aus[r][m] || 0) + 1;
    });
    const usadas = new Set([...c.filas, ...c.retenes].map((f) => f.movil).filter(Boolean));
    const noOp = usadas.size ? {} : null;
    if (noOp) data.flota.forEach((u) => {
      if (!usadas.has(u.numero)) {
        const e = u.estado !== "Operativa" && (!u.desde || c.fecha >= u.desde) && (!u.hasta || c.fecha <= u.hasta) ? u.estado : "En taller";
        noOp[u.numero] = e;
      }
    });
    return { dot, aus, noOp, flota: data.flota.length, perm: (data.permisos || []).filter((x) => x.fecha === c.fecha).length, estimada: true, quienes };
  }
  function recorridosDia(c) {
    const base = RECORRIDOS_BASE.map(([n]) => String(n));
    const recs = c.filas.map((f) => String(f.rec || ""));
    const quitados = base.filter((n) => !recs.includes(n));
    const agregados = c.filas.filter((f) => !f.rec || !base.includes(String(f.rec))).length;
    const especiales = c.filas.filter((f) => f.esp || /SERV/i.test(f.detalle || "")).length;
    return { total: c.filas.length, quitados, agregados, especiales };
  }
  function rangoPeriodo(modo, clave) {
    const [a, m] = clave.split("-").map(Number);
    const iso = (y, mm, d) => `${y}-${String(mm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (modo === "mes") return [iso(a, m, 1), iso(a, m, new Date(a, m, 0).getDate())];
    const pa = m === 1 ? a - 1 : a, pm = m === 1 ? 12 : m - 1;
    return [iso(pa, pm, 19), iso(a, m, 20)];
  }
  var MOTIVOS_PARTE = ["Ausente Sin Aviso", "Ausente con Aviso", "Enfermedad", "ART", "Vacaciones", "Médico", "Llegada Tarde", "Suspensión", "Registro", "Donación de Sangre", "Sin Portación", "Servicio en La Plata", "Citación ART"];
  var MOTIVOS_ORDEN = [...MOTIVOS_PARTE, "Ausente", "Enfermo", "Licencia", "Franco", "Otro", "Sin dato"];
  var motivoCanon = (m) => {
    const k = normalizar(String(m || "").trim()).replace(/ò/g, "o");
    return MOTIVOS_ORDEN.find((x) => normalizar(x) === k) || String(m || "").trim();
  };
  var ROL_DE_SERVICIO = (s) => {
    const k = normalizar(s || "");
    return /custodio/.test(k) ? "custodio" : /firma/.test(k) ? "portavalor" : /chofer/.test(k) ? "chofer" : "";
  };
  async function leerLibroXlsx(file) {
    const zip = await leerZip(await file.arrayBuffer());
    if (!zip.nombres.includes("xl/workbook.xml")) throw new Error("El archivo no es un Excel (.xlsx) legible. Si tiene contraseña, guardalo sin contraseña.");
    const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
    const wb = xml(await zip.leer("xl/workbook.xml"));
    const rels = xml(await zip.leer("xl/_rels/workbook.xml.rels"));
    const relMap = Object.fromEntries([...rels.getElementsByTagName("Relationship")].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
    const ssTxt = zip.nombres.includes("xl/sharedStrings.xml") ? await zip.leer("xl/sharedStrings.xml") : "";
    const ss = ssTxt ? [...xml(ssTxt).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((x) => x.textContent).join("")) : [];
    const letraAIdx = (l) => l.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
    const hojas = [];
    for (const h of [...wb.getElementsByTagName("sheet")]) {
      const rid = h.getAttribute("r:id") || h.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
      const t = relMap[rid] || "";
      const ruta = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
      if (!zip.nombres.includes(ruta)) continue;
      const filas = [];
      [...xml(await zip.leer(ruta)).getElementsByTagName("c")].forEach((c) => {
        const m = (c.getAttribute("r") || "").match(/^([A-Z]+)(\d+)$/);
        if (!m) return;
        const tipo = c.getAttribute("t");
        const v = c.getElementsByTagName("v")[0];
        let val = null;
        if (tipo === "inlineStr") val = [...c.getElementsByTagName("t")].map((x) => x.textContent).join("");
        else if (v) val = tipo === "s" ? ss[Number(v.textContent)] : tipo === "str" || tipo === "e" ? v.textContent : isNaN(Number(v.textContent)) ? v.textContent : Number(v.textContent);
        if (val === null || val === "") return;
        (filas[Number(m[2]) - 1] = filas[Number(m[2]) - 1] || [])[letraAIdx(m[1])] = val;
      });
      hojas.push({ nombre: (h.getAttribute("name") || "").trim(), matriz: Array.from(filas, (f) => f || []) });
    }
    return hojas;
  }
  function leerPartes(hojas) {
    const dias = {}, avisos = [];
    const anios = {};
    const porHoja = [];
    hojas.forEach((h) => {
      if (/datos/i.test(h.nombre)) return;
      const M = h.matriz;
      let cab = -1, col = null;
      for (let i = 0; i < M.length && i < 10; i++) {
        const fila = (M[i] || []).map((x) => normalizar(String(x === void 0 ? "" : x)));
        const ix = (re) => fila.findIndex((x) => re.test(x));
        const c = { leg: ix(/^legajo/), nom: ix(/^nombre/), serv: ix(/^servicio|categoria/), mot: ix(/^motivo/), fec: ix(/^fecha/), obs: ix(/^observ/) };
        if (c.leg >= 0 && c.mot >= 0) {
          cab = i;
          col = c;
          break;
        }
      }
      if (cab < 0) return;
      const filas = [];
      const fechas = {};
      M.slice(cab + 1).forEach((r) => {
        const leg = String(r[col.leg] === void 0 ? "" : r[col.leg]).trim();
        const mot = col.mot >= 0 ? String(r[col.mot] || "").trim() : "";
        if (!/^\d{3,5}$/.test(leg) || !mot) return;
        const fv = col.fec >= 0 ? r[col.fec] : void 0;
        const f = typeof fv === "number" ? serialAISO(fv) : fechaDeCelda(fv);
        if (f) {
          fechas[f] = (fechas[f] || 0) + 1;
          anios[f.slice(0, 4)] = (anios[f.slice(0, 4)] || 0) + 1;
        }
        filas.push([leg, String(r[col.nom] || "").trim(), col.serv >= 0 ? String(r[col.serv] || "").trim() : "", motivoCanon(mot), col.obs >= 0 ? String(r[col.obs] || "").trim() : ""]);
      });
      const fHoja = Object.entries(fechas).sort((a, b) => b[1] - a[1])[0];
      porHoja.push({ nombre: h.nombre, filas, fecha: fHoja ? fHoja[0] : "" });
    });
    const anio = (Object.entries(anios).sort((a, b) => b[1] - a[1])[0] || [String((/* @__PURE__ */ new Date()).getFullYear())])[0];
    porHoja.forEach((h) => {
      let f = h.fecha;
      if (!f) {
        const m = h.nombre.match(/^(\d{1,2})[-\/.](\d{1,2})/);
        if (m) f = `${anio}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
      }
      if (!f) {
        if (h.filas.length) avisos.push(`No pude saber la fecha de la hoja "${h.nombre}": no se cargó.`);
        return;
      }
      const vistos = /* @__PURE__ */ new Set();
      dias[f] = [...dias[f] || [], ...h.filas].filter((x) => vistos.has(x[0]) ? false : (vistos.add(x[0]), true));
    });
    return { dias, avisos };
  }
  var CODIGO_MOTIVO = { "Ausente Sin Aviso": 101, "Ausente con Aviso": 102, "Enfermedad": 103, "ART": 104, "Vacaciones": 105, "Médico": 106, "Llegada Tarde": 107, "Suspensión": 108, "Registro": 1, "Donación de Sangre": 2, "Sin Portación": 3, "Servicio en La Plata": 4, "Citación ART": 5 };
  var SERVICIO_DE_ROL = { chofer: "Chofer de Camión Blindado", portavalor: "Chofer con Firma", custodio: "Custodio de Unidad Blindada" };
  var MOTIVO_PARTE_DE_ESTADO = { Enfermo: "Enfermedad", Ausente: "Ausente con Aviso" };
  function hojaParteDia(fecha, filas) {
    const orden = { "Chofer con Firma": 0, "Chofer de Camión Blindado": 1, "Custodio de Unidad Blindada": 2 };
    const servicios = ["Chofer con Firma", "Chofer de Camión Blindado", "Custodio de Unidad Blindada"];
    const cuenta = (sv) => filas.filter((f) => f.servicio === sv).length;
    const resumen = [[{ t: "RESUMEN DIARIO", b: true }, ""], ...servicios.map((sv) => [sv, cuenta(sv)]), [{ t: "TOTAL", b: true }, { t: filas.length, b: true }]];
    const m = [["Legajo", "Nombre", "Servicio", "Motivo", "Codigo", "Fecha", "Observaciones", resumen[0][0], resumen[0][1]]];
    filas.forEach((f, i) => {
      const r = [/^\d+$/.test(f.legajo) ? Number(f.legajo) : f.legajo, f.nombre, f.servicio, f.motivo, CODIGO_MOTIVO[f.motivo] !== void 0 ? CODIGO_MOTIVO[f.motivo] : "", { fecha }, f.obs || ""];
      m.push(r);
    });
    for (let i = 1; i < resumen.length; i++) {
      while (m.length <= i) m.push([]);
      while (m[i].length < 7) m[i].push("");
      m[i][7] = resumen[i][0];
      m[i][8] = resumen[i][1];
    }
    const pie = Math.max(29, m.length + 2);
    while (m.length < pie) m.push([]);
    m.push(["I.6.7 Anexo 1 R2 - Parte de Ausentismo"]);
    return m;
  }
  function fotoDesdeParte(data, fecha, filasParte, base) {
    const porLeg = {};
    data.personal.forEach((p) => {
      const l = legajoDe(p);
      if (l) porLeg[l] = p;
    });
    const dot = base ? { ...base.dot } : { chofer: 0, portavalor: 0, custodio: 0 };
    if (!base) data.personal.forEach((p) => {
      if (Object.prototype.hasOwnProperty.call(dot, p.rol)) dot[p.rol]++;
    });
    const aus = { chofer: {}, portavalor: {}, custodio: {} };
    const quienes = [];
    filasParte.forEach(([l, nombre, serv, m, obs]) => {
      const p = porLeg[l];
      const rol = p ? p.rol : ROL_DE_SERVICIO(serv);
      if (!aus[rol]) return;
      aus[rol][m] = (aus[rol][m] || 0) + 1;
      quienes.push([p ? p.id : "leg" + l, p ? p.nombre.trim() : nombre, rol, m, obs]);
    });
    return { dot, aus, quienes, noOp: base ? base.noOp : null, flota: base ? base.flota : data.flota.length, perm: base ? base.perm : (data.permisos || []).filter((x) => x.fecha === fecha).length, fuente: "parte" };
  }
  var pct = (n, d) => d ? Math.round(n / d * 1e3) / 10 : 0;
  function resumenPeriodo(data, desde, hasta, hoy) {
    const partes = data.partes || {};
    const fijas = data.unidadesFijas || {};
    const fechas = [.../* @__PURE__ */ new Set([...data.citaciones.map((c) => c.fecha), ...Object.keys(partes)])].filter((f) => f >= desde && f <= hasta && f <= hoy).sort();
    const dias = fechas.map((f) => {
      const cit = data.citaciones.find((c) => c.fecha === f);
      const base2 = cit ? cit.snap || fotoEstimada(data, cit) : null;
      const pd = parteDelDia(data, f);
      return { fecha: f, foto: pd ? fotoDesdeParte(data, f, pd, base2) : base2, rec: cit ? recorridosDia(cit) : null };
    });
    const roles = ["chofer", "portavalor", "custodio"];
    const excluidos = data.personal.filter((p) => !presenteEn(p, hoy) && p.estado !== "Vacaciones" && p.nota && estadoEfectivo(p, hoy, "Presente") !== "Presente").map((p) => ({ id: p.id, nombre: p.nombre.trim(), nota: p.nota.trim(), rol: p.rol }));
    const excl = new Set(excluidos.map((x) => x.id));
    const exclRol = { chofer: 0, portavalor: 0, custodio: 0 };
    excluidos.forEach((x) => {
      if (Object.prototype.hasOwnProperty.call(exclRol, x.rol)) exclRol[x.rol]++;
    });
    const porRol = {};
    roles.forEach((r) => {
      let dot = 0, aus = 0;
      const mot = {};
      porRol[r] = { mot };
      dias.forEach((d) => {
        dot += Math.max(0, (d.foto.dot[r] || 0) - exclRol[r]);
        if (d.foto.quienes) d.foto.quienes.forEach(([id, , rol, m]) => {
          if (rol !== r || m === "Vacaciones" || excl.has(id)) return;
          aus++;
          mot[m] = (mot[m] || 0) + 1;
        });
        else Object.entries(d.foto.aus[r] || {}).forEach(([m, n]) => {
          if (m === "Vacaciones") return;
          aus += n;
          mot[m] = (mot[m] || 0) + n;
        });
      });
      const principal = Object.entries(mot).sort((a, b) => b[1] - a[1])[0];
      porRol[r] = { dot, aus, pct: pct(aus, dot), principal: principal ? principal[0] : "", principalN: principal ? principal[1] : 0, mot };
    });
    const dotT = roles.reduce((a, r) => a + porRol[r].dot, 0), ausT = roles.reduce((a, r) => a + porRol[r].aus, 0);
    const serie = dias.map((d) => {
      const dot = roles.reduce((a, r) => a + Math.max(0, (d.foto.dot[r] || 0) - exclRol[r]), 0);
      const aus = d.foto.quienes ? d.foto.quienes.filter(([id, , , m]) => m !== "Vacaciones" && !excl.has(id)).length : roles.reduce((a, r) => a + Object.entries(d.foto.aus[r] || {}).reduce((t, [m, n]) => t + (m === "Vacaciones" ? 0 : n), 0), 0);
      return { f: d.fecha, v: Math.round(pct(dot - aus, dot) * 10) / 10 };
    });
    const motTot = {};
    roles.forEach((r) => Object.entries(porRol[r].mot).forEach(([m, n]) => {
      motTot[m] = (motTot[m] || 0) + n;
    }));
    const motivos = Object.entries(motTot).sort((a, b) => b[1] - a[1]);
    const peor = [...roles].sort((a, b) => porRol[b].pct - porRol[a].pct)[0];
    const pers = {};
    dias.forEach((d) => (d.foto.quienes || []).forEach(([id, nombre, rol, m]) => {
      if (m === "Vacaciones" || excl.has(id)) return;
      const x = pers[id] = pers[id] || { id, nombre, rol, veces: 0, mot: {} };
      x.veces++;
      x.mot[m] = (x.mot[m] || 0) + 1;
    }));
    const top10 = Object.values(pers).sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre)).slice(0, 10).map((x) => ({ ...x, principal: Object.entries(x.mot).sort((a, b) => b[1] - a[1])[0][0] }));
    const muchas = Object.values(pers).filter((x) => x.veces >= UMBRAL_FALTAS).sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre)).map((x) => ({ ...x, principal: Object.entries(x.mot).sort((a, b) => b[1] - a[1])[0][0] }));
    const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    const nFijas = data.flota.filter((u) => fijas[u.numero]).length;
    const diasFlota = dias.filter((d) => d.foto.noOp);
    const flotaPct = pct(diasFlota.reduce((a, d) => a + d.foto.flota - nFijas - Object.keys(d.foto.noOp).filter((u) => !fijas[u]).length, 0), diasFlota.reduce((a, d) => a + d.foto.flota - nFijas, 0));
    const fuera = {};
    diasFlota.forEach((d) => Object.keys(d.foto.noOp).forEach((u) => {
      if (!fijas[u]) fuera[u] = (fuera[u] || 0) + 1;
    }));
    const unidadesFuera = Object.entries(fuera).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], void 0, { numeric: true })).map(([u, n]) => ({ u, n }));
    const unidadesLargas = Object.entries(fuera).filter(([u, n]) => !fijas[u] && diasFlota.length && n / diasFlota.length > 0.5).sort((a, b) => b[1] - a[1]).map(([u, n]) => ({ u, n }));
    const diasRec = dias.filter((d) => d.rec);
    const base = RECORRIDOS_BASE.length;
    const completos = diasRec.filter((d) => d.rec.total >= base && !d.rec.quitados.length).length;
    const conMenos = diasRec.filter((d) => d.rec.total < base || d.rec.quitados.length).map((d) => ({ fecha: d.fecha, total: d.rec.total, quitados: d.rec.quitados }));
    const sab = data.sabados || normSabados(null);
    const diasExtra = Object.keys(sab.hist).filter((f) => f >= desde && f <= hasta);
    const anot = new Set(diasExtra.flatMap((f) => [...sab.hist[f].t, ...sab.hist[f].a]));
    const cuentas = [...anot].map((l) => diasExtra.filter((f) => sab.hist[f].t.includes(l)).length);
    return {
      nDias: dias.length,
      conParte: dias.filter((d) => d.foto.fuente === "parte").length,
      estimados: dias.filter((d) => d.foto.estimada && d.foto.fuente !== "parte").map((d) => d.fecha),
      presPct: pct(dotT - ausT, dotT),
      porRol,
      peor,
      muchas,
      excluidos: excluidos.map(({ nombre, nota }) => ({ nombre, nota })),
      serie,
      motivos,
      top10,
      unidadesFuera,
      flotaPct,
      diasFlota: diasFlota.length,
      unidadesLargas,
      fijas: Object.entries(fijas),
      flotaTotal: data.flota.length - nFijas,
      diasRec: diasRec.length,
      completos,
      conMenos,
      base,
      sabados: diasExtra.length,
      difReparto: cuentas.length ? Math.max(...cuentas) - Math.min(...cuentas) : null
    };
  }
  var ROL_TXT = { chofer: "Choferes", portavalor: "Portavalores", custodio: "Custodios" };
  var n1 = (x) => (Math.round(x * 10) / 10).toLocaleString("es-AR");
  function textoCierre(r, prev, periodoTxt) {
    const sec = [];
    if (!r.nDias) return [{ titulo: "Cierre", lineas: [`No hay días con datos en el período ${periodoTxt}.`] }];
    sec.push({ titulo: "Datos del período", lineas: [
      `Período ${periodoTxt}: ${r.nDias} día${r.nDias > 1 ? "s" : ""} hábil${r.nDias > 1 ? "es" : ""} con datos (${r.conParte} con parte de ausentismo${r.estimados.length ? `, ${r.estimados.length} estimado${r.estimados.length > 1 ? "s" : ""}` : ""}).`,
      ...r.excluidos.length || r.fijas.length ? [`Fuera del análisis: ${[...r.excluidos.map((x) => `${x.nombre} (${x.nota})`), ...r.fijas.length ? [`unidades ${r.fijas.map(([u]) => u).join(" y ")} (${[...new Set(r.fijas.map(([, m]) => m))].join(", ")})`] : []].join("; ")}. No cuentan en el ausentismo, la dotación ni la flota.`] : []
    ] });
    const res = [];
    res.push(`El presentismo fue del ${n1(r.presPct)}% (sin contar vacaciones).`);
    const pr = r.porRol[r.peor];
    res.push(`La categoría más afectada fue ${ROL_TXT[r.peor]}, con ${n1(pr.pct)}% de ausentismo${pr.principal ? `; el motivo principal fue ${pr.principal} (${pr.principalN} persona${pr.principalN > 1 ? "s" : ""}-día)` : ""}.`);
    res.push(`Ausentismo por categoría: ${["chofer", "portavalor", "custodio"].map((k) => `${ROL_TXT[k]} ${n1(r.porRol[k].pct)}%`).join(" · ")}.`);
    if (r.diasRec) res.push(`Se cubrieron los ${r.base} recorridos en ${r.completos} de ${r.diasRec} días con citación guardada.`);
    if (r.diasFlota) res.push(`La flota operativa promedio fue del ${n1(r.flotaPct)}% (sobre ${r.flotaTotal} unidades).` + (r.unidadesLargas.length ? ` ${r.unidadesLargas.length > 1 ? "Las unidades" : "La unidad"} ${r.unidadesLargas.map((x) => x.u).join(", ").replace(/, ([^,]*)$/, " y $1")} ${r.unidadesLargas.length > 1 ? "estuvieron" : "estuvo"} fuera de servicio más de la mitad del período.` : ""));
    if (r.sabados) res.push(`Sábados y feriados: ${r.sabados} trabajado${r.sabados > 1 ? "s" : ""}${r.difReparto !== null ? `; la diferencia de reparto entre anotados es de ${r.difReparto}` : ""}.`);
    sec.push({ titulo: "Resultados principales", lineas: res });
    if (prev && prev.nDias) {
      const comp = [];
      const dif = (a, b) => Math.round((a - b) * 10) / 10;
      const d0 = dif(r.presPct, prev.presPct);
      comp.push(d0 === 0 ? "El presentismo se mantuvo igual que en el período anterior." : `El presentismo ${d0 > 0 ? "subió" : "bajó"} ${n1(Math.abs(d0))} puntos respecto del período anterior (${n1(prev.presPct)}%).`);
      ["chofer", "portavalor", "custodio"].forEach((k) => {
        const d = dif(r.porRol[k].pct, prev.porRol[k].pct);
        if (Math.abs(d) >= 1) comp.push(`El ausentismo de ${ROL_TXT[k].toLowerCase()} ${d > 0 ? "subió" : "bajó"} ${n1(Math.abs(d))} puntos (de ${n1(prev.porRol[k].pct)}% a ${n1(r.porRol[k].pct)}%).`);
      });
      if (r.diasFlota && prev.diasFlota) {
        const d = dif(r.flotaPct, prev.flotaPct);
        if (Math.abs(d) >= 1) comp.push(`La flota operativa ${d > 0 ? "mejoró" : "empeoró"} ${n1(Math.abs(d))} puntos.`);
      }
      sec.push({ titulo: "Comparación con el período anterior", lineas: comp });
    }
    const al = [];
    if (r.muchas.length) al.push(`Personas con ${UMBRAL_FALTAS} faltas o más (sin vacaciones): ${r.muchas.map((x) => `${x.nombre} (${x.veces}, ${x.principal})`).join("; ")}.`);
    r.unidadesLargas.forEach((x) => al.push(`Móvil ${x.u}: fuera de servicio ${x.n} de ${r.diasFlota} días.`));
    if (r.conMenos.length) al.push(`Días con menos recorridos: ${r.conMenos.map((d) => `${fmtFecha(d.fecha).slice(0, 5)} (${d.total}${d.quitados.length ? `, se sacó ${d.quitados.join(", ")}` : ""})`).join("; ")}.`);
    if (r.estimados.length) al.push(`Días estimados, sin parte de ausentismo: ${r.estimados.map((f) => fmtFecha(f).slice(0, 5)).join(", ")}. Conviene subir el parte para tener los motivos reales.`);
    sec.push({ titulo: "Alertas", lineas: al.length ? al : ["Sin alertas en el período."] });
    return sec;
  }
  var MOTIVOS_LARGOS = ["Enfermedad", "ART", "Suspensión", "Vacaciones"];
  function vacacionesComoParte(data, fecha) {
    const res = [];
    data.personal.forEach((p) => {
      if (!SERVICIO_DE_ROL[p.rol]) return;
      const enVac = (p.vacs || []).some((v) => fecha >= v.desde && fecha <= v.hasta) || p.estado === "Vacaciones" && estadoEfectivo(p, fecha, "Presente") === "Vacaciones";
      if (enVac) return void res.push([legajoDe(p), p.nombre.trim(), SERVICIO_DE_ROL[p.rol], "Vacaciones", "", "vac"]);
      const e = estadoEfectivo(p, fecha, "Presente");
      if (e === "Presente") return;
      res.push([legajoDe(p), p.nombre.trim(), SERVICIO_DE_ROL[p.rol], MOTIVO_PARTE_DE_ESTADO[e] || e, (p.nota || "").trim(), "fs"]);
    });
    return res;
  }
  function parteDelDia(data, fecha) {
    const rows = (data.partes || {})[fecha];
    if (!rows) return null;
    const ya = new Set(rows.map((r) => String(r[0])));
    return [...rows, ...vacacionesComoParte(data, fecha).filter((r) => r[0] && !ya.has(String(r[0])))];
  }

  // fuente/exportacion/xlsx.js
  var CRC_TABLA = (() => {
    const tb = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
      tb[n] = c >>> 0;
    }
    return tb;
  })();
  function crc32(bytes) {
    let c = 4294967295;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLA[(c ^ bytes[i]) & 255] ^ c >>> 8;
    return (c ^ 4294967295) >>> 0;
  }
  function zipSinCompresion(archivos) {
    const enc = new TextEncoder();
    const partes = [];
    const central = [];
    let offset = 0;
    archivos.forEach((a) => {
      const nombre = enc.encode(a.nombre);
      const datos = enc.encode(a.texto);
      const crc = crc32(datos);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 67324752, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 2048, true);
      lh.setUint16(8, 0, true);
      lh.setUint16(10, 0, true);
      lh.setUint16(12, 33, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, datos.length, true);
      lh.setUint32(22, datos.length, true);
      lh.setUint16(26, nombre.length, true);
      lh.setUint16(28, 0, true);
      partes.push(new Uint8Array(lh.buffer), nombre, datos);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 33639248, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 2048, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, 0, true);
      ch.setUint16(14, 33, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, datos.length, true);
      ch.setUint32(24, datos.length, true);
      ch.setUint16(28, nombre.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nombre);
      offset += 30 + nombre.length + datos.length;
    });
    const tamCentral = central.reduce((s, p) => s + p.length, 0);
    const fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 101010256, true);
    fin.setUint16(8, archivos.length, true);
    fin.setUint16(10, archivos.length, true);
    fin.setUint32(12, tamCentral, true);
    fin.setUint32(16, offset, true);
    return new Blob([...partes, ...central, new Uint8Array(fin.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  var escXml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  function colLetra(i) {
    let s = "";
    let n = i + 1;
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
  function crearXlsx(nombreHoja, matriz) {
    return crearLibroXlsx([{ nombre: nombreHoja, matriz }]);
  }
  function hojaXml(matriz) {
    const filasXml = matriz.map((fila, r) => {
      const celdas = fila.map((v, c) => {
        const ref = colLetra(c) + (r + 1);
        const negrita = r === 0 || v && typeof v === "object" && v.b;
        if (v && typeof v === "object" && v.fecha) {
          const [a, m, d] = v.fecha.split("-").map(Number);
          const n = Math.round((Date.UTC(a, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5);
          return `<c r="${ref}" s="2"><v>${n}</v></c>`;
        }
        if (v && typeof v === "object") v = v.t;
        const estilo = negrita ? ' s="1"' : "";
        if (typeof v === "number") return `<c r="${ref}"${estilo}><v>${v}</v></c>`;
        return `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${escXml(v === void 0 || v === null ? "" : v)}</t></is></c>`;
      }).join("");
      return `<row r="${r + 1}">${celdas}</row>`;
    }).join("");
    const nCols = matriz.reduce((m, f) => Math.max(m, f.length), 0);
    const txt = (x) => x === void 0 || x === null ? "" : typeof x === "object" ? x.fecha ? "00/00/0000" : String(x.t || "") : String(x);
    const anchos = Array.from({ length: nCols }, (_, i) => {
      const max = matriz.reduce((m, f) => Math.max(m, txt(f[i]).length), 6);
      return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(40, max + 3)}" customWidth="1"/>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${anchos}</cols><sheetData>${filasXml}</sheetData></worksheet>`;
  }
  function crearLibroXlsx(hojas) {
    const usados = /* @__PURE__ */ new Set();
    const nombres = hojas.map((h, i) => {
      let n = String(h.nombre || "Hoja" + (i + 1)).replace(/[\\/?*\[\]:]/g, " ").slice(0, 31);
      while (usados.has(n)) n = n.slice(0, 28) + " " + (i + 1);
      usados.add(n);
      return n;
    });
    return zipSinCompresion([
      { nombre: "[Content_Types].xml", texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { nombre: "_rels/.rels", texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { nombre: "xl/workbook.xml", texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nombres.map((n, i) => `<sheet name="${escXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
      { nombre: "xl/_rels/workbook.xml.rels", texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") + `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { nombre: "xl/styles.xml", texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>' },
      ...hojas.map((h, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, texto: hojaXml(h.matriz) }))
    ]);
  }
  async function descargarLibro(nombreArchivo, hojas) {
    const blob = crearLibroXlsx(hojas);
    const dl = window.claude && window.claude.use ? await window.claude.use("downloads") : null;
    if (dl) {
      try {
        await dl.save({ filename: nombreArchivo + ".xlsx", data: blob });
        return "ok";
      } catch (e) {
        return e && e.code === "declined" ? "declinado" : "error";
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nombreArchivo + ".xlsx";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3e3);
    return "ok";
  }
  async function descargarXlsx(nombreArchivo, nombreHoja, matriz) {
    const blob = crearXlsx(nombreHoja, matriz);
    const dl = window.claude && window.claude.use ? await window.claude.use("downloads") : null;
    if (dl) {
      try {
        await dl.save({ filename: nombreArchivo + ".xlsx", data: blob });
        return "ok";
      } catch (e) {
        return e && e.code === "declined" ? "declinado" : "error";
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nombreArchivo + ".xlsx";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3e3);
  }

  // fuente/pantallas/comun.jsx
  var inputCls = "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300";
  function colorEstado(e) {
    if (e === "Presente" || e === "Operativa") return "border-emerald-300 bg-emerald-50 text-emerald-800";
    if (e === "Vacaciones" || e === "Licencia") return "border-sky-300 bg-sky-50 text-sky-800";
    if (e === "ART" || e === "Enfermo" || e === "En taller") return "border-orange-300 bg-orange-50 text-orange-800";
    if (e === "Franco" || e === "Otro") return "border-slate-300 bg-slate-100 text-slate-700";
    return "border-red-300 bg-red-50 text-red-700";
  }
  function EstiloTitileo() {
    return /* @__PURE__ */ React.createElement("style", null, `
      @keyframes cit-titila { 0%, 100% { background-color: transparent; } 50% { background-color: #fecaca; } }
      .cit-titila { animation: cit-titila 1.2s ease-in-out infinite; }
    `);
  }
  function EtiquetaEsp({ valor }) {
    if (!valor) return null;
    const txt = valor === true ? "ESP" : valor;
    const col = txt === "AEP" ? "bg-violet-100 text-violet-800" : txt === "EZE" ? "bg-sky-100 text-sky-800" : "bg-indigo-100 text-indigo-800";
    return /* @__PURE__ */ React.createElement("span", { className: `inline-block rounded px-1 text-[10px] font-extrabold leading-4 ${col}`, title: "Habilitado para servicios especiales" }, txt);
  }
  function franjaDe(h) {
    return franjaDeHora(h) - 1;
  }

  // fuente/pantallas/AusenciasTab.jsx
  var { useState: useState5 } = React;
  function AusenciasTab({ data, persist }) {
    const hoy = todayISO();
    const [fecha, setFecha] = useState5(esHabil(hoy) ? hoy : proximoDiaHabil());
    const vacio = { leg: "", motivo: "Ausente con Aviso", obs: "" };
    const [f, setF] = useState5(vacio);
    const [editIdx, setEditIdx] = useState5(-1);
    const [msg, setMsg] = useState5("");
    const [busca, setBusca] = useState5("");
    const porLeg = {};
    data.personal.forEach((p) => {
      const l = legajoDe(p);
      if (l) porLeg[l] = p;
    });
    const guardadas = (data.partes || {})[fecha] || [];
    const ya = new Set(guardadas.map((r) => String(r[0])));
    const autos = vacacionesComoParte(data, fecha).filter((r) => r[0] && !ya.has(String(r[0])));
    const filas = [...guardadas.map((r, i) => ({ r, i, auto: false })), ...autos.map((r) => ({ r, i: -1, auto: true }))];
    const orden = { "Chofer con Firma": 0, "Chofer de Camión Blindado": 1, "Custodio de Unidad Blindada": 2 };
    filas.sort((a, b) => (orden[a.r[2]] ?? 9) - (orden[b.r[2]] ?? 9) || String(a.r[1]).localeCompare(String(b.r[1])));
    const setDia = (lista) => persist((prev) => ({ ...prev, partes: { ...prev.partes || {}, [fecha]: lista } }));
    const guardar = () => {
      const p = porLeg[f.leg];
      if (!p) return setMsg("Elegí la persona.");
      const fila = [legajoDe(p), p.nombre.trim(), SERVICIO_DE_ROL[p.rol] || "", f.motivo, f.obs.trim()];
      if (editIdx >= 0) {
        setDia(guardadas.map((r, k) => k === editIdx ? fila : r));
        setMsg(`Se actualizó la ausencia de ${p.nombre.trim()}.`);
      } else {
        if (guardadas.some((r) => String(r[0]) === fila[0])) return setMsg(`${p.nombre.trim()} ya figura en el parte del ${fmtFecha(fecha)}: editalo en la lista.`);
        setDia([...guardadas, fila]);
        setMsg(`${p.nombre.trim()} cargado: ${f.motivo} (${CODIGO_MOTIVO[f.motivo]}).`);
      }
      setF(vacio);
      setEditIdx(-1);
      setBusca("");
    };
    const editar = (i) => {
      const r = guardadas[i];
      setEditIdx(i);
      setF({ leg: String(r[0]), motivo: r[3], obs: r[4] || "" });
      setMsg("");
    };
    const eliminar = (i) => {
      const r = guardadas[i];
      setDia(guardadas.filter((_, k) => k !== i));
      setMsg(`Se sacó a ${r[1]} del parte.`);
    };
    const anterior = (() => {
      let d = sumarDias(fecha, -1);
      for (let k = 0; k < 10 && !esHabil(d); k++) d = sumarDias(d, -1);
      return d;
    })();
    const traerAnterior = () => {
      const prev = ((data.partes || {})[anterior] || []).filter((r) => MOTIVOS_LARGOS.includes(r[3]) && r[3] !== "Vacaciones");
      const nuevos = prev.filter((r) => !ya.has(String(r[0]))).map((r) => [r[0], r[1], r[2], r[3], r[4] || ""]);
      if (!nuevos.length) return setMsg(prev.length ? "Las ausencias largas del día anterior ya están cargadas." : `El ${fmtFecha(anterior)} no tiene ausencias largas cargadas (enfermedad, ART o suspensión).`);
      setDia([...guardadas, ...nuevos]);
      setMsg(`Se trajeron ${nuevos.length} ausencia(s) del ${fmtFecha(anterior)}: ${nuevos.map((r) => `${r[1]} (${r[3]})`).join(", ")}. Revisá si alguno ya volvió.`);
    };
    const servicios = ["Chofer con Firma", "Chofer de Camión Blindado", "Custodio de Unidad Blindada"];
    const cuenta = (sv) => filas.filter((x) => x.r[2] === sv).length;
    const filasDe = (f2) => {
      const g = (data.partes || {})[f2] || [];
      const y = new Set(g.map((r) => String(r[0])));
      const todas = [...g, ...vacacionesComoParte(data, f2).filter((r) => r[0] && !y.has(String(r[0])))];
      return todas.sort((a, b) => (orden[a[2]] ?? 9) - (orden[b[2]] ?? 9) || String(a[1]).localeCompare(String(b[1]))).map((r) => ({ legajo: String(r[0]), nombre: r[1], servicio: r[2], motivo: r[3], obs: r[4] || "" }));
    };
    const hojaDatos = () => {
      const datosM = [["Legajo", "CATEGORIA", "Empleado", "", "Motivo", "Codigo"]];
      const pers = [...data.personal].filter((p) => SERVICIO_DE_ROL[p.rol]).sort((a, b) => a.nombre.localeCompare(b.nombre));
      const motivos = Object.entries(CODIGO_MOTIVO);
      for (let i = 0; i < Math.max(pers.length, motivos.length); i++) {
        const p = pers[i], mo = motivos[i];
        const l = p ? legajoDe(p) : "";
        datosM.push([p ? /^\d+$/.test(l) ? Number(l) : l : "", p ? SERVICIO_DE_ROL[p.rol] : "", p ? p.nombre.trim() : "", "", mo ? mo[0] : "", mo ? mo[1] : ""]);
      }
      return { nombre: "DATOS", matriz: datosM };
    };
    const bajar = (nombre, hojas, detalle) => {
      setMsg(`Preparando "${nombre}.xlsx"...`);
      descargarLibro(nombre, hojas).then((r) => setMsg(r === "declinado" ? `No se guardó "${nombre}.xlsx".` : r === "error" ? "No se pudo descargar el Excel desde acá." : `Se generó "${nombre}.xlsx" ${detalle}.`)).catch(() => setMsg("No se pudo generar el Excel."));
    };
    const nombreHoja = (f2) => `${f2.slice(8, 10)}-${f2.slice(5, 7)}`;
    const exportarDia = () => {
      if (!filas.length) return setMsg("No hay ausencias para exportar en este día.");
      bajar(`Parte de Ausentismo ${fecha.split("-").reverse().join("-")}`, [{ nombre: nombreHoja(fecha), matriz: hojaParteDia(fecha, filasDe(fecha)) }, hojaDatos()], `con ${filas.length} ausencias`);
    };
    const [rDesde, setRDesde] = useState5(() => {
      const d = /* @__PURE__ */ new Date();
      return isoDe(new Date(d.getFullYear(), d.getMonth(), 1));
    });
    const [rHasta, setRHasta] = useState5(hoy);
    const exportarRango = () => {
      if (!rDesde || !rHasta || rHasta < rDesde) return setMsg('Revisá las fechas: el "hasta" no puede ser anterior al "desde".');
      const dias = [];
      for (let d = rDesde; d <= rHasta && dias.length < 400; d = sumarDias(d, 1)) if (esHabil(d)) dias.push(d);
      if (!dias.length) return setMsg("No hay días hábiles en ese rango.");
      if (new Set(dias.map(nombreHoja)).size !== dias.length) return setMsg("El rango es de más de un año: elegí uno más corto.");
      const total = dias.reduce((a, d) => a + filasDe(d).length, 0);
      bajar(`Parte de Ausentismo ${rDesde.split("-").reverse().join("-")} al ${rHasta.split("-").reverse().join("-")}`, [...dias.map((d) => ({ nombre: nombreHoja(d), matriz: hojaParteDia(d, filasDe(d)) })), hojaDatos()], `con ${dias.length} días hábiles y ${total} ausencias`);
    };
    const personasOrden = [...data.personal].filter((p) => SERVICIO_DE_ROL[p.rol] && legajoDe(p)).sort((a, b) => a.nombre.localeCompare(b.nombre));
    const filtradas = busca.trim() ? personasOrden.filter((p) => normalizar(p.nombre).includes(normalizar(busca.trim())) || legajoDe(p).includes(busca.trim())) : personasOrden;
    return /* @__PURE__ */ React.createElement("div", { className: "space-y-4" }, /* @__PURE__ */ React.createElement("p", { className: "text-xs text-slate-600" }, 'Parte de ausentismo del día. Alimenta los Indicadores y el "Exportar parte de ausentismo"; no cambia el estado de nadie en Personal ni en la citación. Las vacaciones y las ausencias cargadas en Fuera de servicio para ese día se suman solas.'), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs" }, /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Día", /* @__PURE__ */ React.createElement("input", { id: "aus-fecha", type: "date", value: fecha, onChange: (e) => {
      if (e.target.value) {
        setFecha(e.target.value);
        setEditIdx(-1);
        setF(vacio);
        setMsg("");
      }
    }, className: inputCls + " mt-0.5 block w-40" })), !esHabil(fecha) && /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-amber-800" }, FERIADOS[fecha] ? `Feriado (${FERIADOS[fecha]})` : "No es día hábil"), /* @__PURE__ */ React.createElement("button", { onClick: traerAnterior, className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 font-semibold hover:bg-slate-50" }, "Traer ausencias largas del ", fmtFecha(anterior).slice(0, 5)), /* @__PURE__ */ React.createElement("span", { className: "text-slate-500" }, "Copia enfermedad, ART y suspensión del día hábil anterior."), /* @__PURE__ */ React.createElement("button", { onClick: exportarDia, disabled: !filas.length, className: "ml-auto flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-40" }, /* @__PURE__ */ React.createElement(Archive, { size: 13 }), " Exportar Excel del día"), /* @__PURE__ */ React.createElement("div", { className: "flex w-full flex-wrap items-end gap-2 border-t border-slate-100 pt-2" }, /* @__PURE__ */ React.createElement("span", { className: "self-center font-semibold text-slate-700" }, "Exportar varios días:"), /* @__PURE__ */ React.createElement("label", { className: "text-slate-600" }, "Desde", /* @__PURE__ */ React.createElement("input", { id: "aus-desde", type: "date", value: rDesde, onChange: (e) => setRDesde(e.target.value), className: inputCls + " mt-0.5 block w-40" })), /* @__PURE__ */ React.createElement("label", { className: "text-slate-600" }, "Hasta", /* @__PURE__ */ React.createElement("input", { id: "aus-hasta", type: "date", value: rHasta, min: rDesde, onChange: (e) => setRHasta(e.target.value), className: inputCls + " mt-0.5 block w-40" })), /* @__PURE__ */ React.createElement("button", { onClick: exportarRango, className: "flex items-center gap-1 rounded-md border border-emerald-700 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100" }, /* @__PURE__ */ React.createElement(Archive, { size: 13 }), " Exportar Excel del rango"), /* @__PURE__ */ React.createElement("span", { className: "self-center text-slate-500" }, "Una hoja por día hábil (DD-MM), como el parte mensual."))), /* @__PURE__ */ React.createElement("div", { className: "rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, editIdx >= 0 ? "Editar ausencia" : "Cargar ausencia"), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-3 text-xs" }, /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Buscar", /* @__PURE__ */ React.createElement("input", { id: "aus-buscar", value: busca, onChange: (e) => setBusca(e.target.value), placeholder: "Apellido o legajo", className: inputCls + " mt-0.5 block w-40" })), /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Persona", /* @__PURE__ */ React.createElement("select", { id: "aus-persona", value: f.leg, onChange: (e) => setF({ ...f, leg: e.target.value }), className: inputCls + " mt-0.5 block w-64" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Elegir persona…"), filtradas.map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: legajoDe(p) }, p.nombre.trim(), " · ", legajoDe(p))))), /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Motivo", /* @__PURE__ */ React.createElement("select", { id: "aus-motivo", value: f.motivo, onChange: (e) => setF({ ...f, motivo: e.target.value }), className: inputCls + " mt-0.5 block w-52" }, MOTIVOS_PARTE.map((m) => /* @__PURE__ */ React.createElement("option", { key: m, value: m }, m, " (", CODIGO_MOTIVO[m], ")")))), /* @__PURE__ */ React.createElement("label", { className: "min-w-0 flex-1 font-semibold text-slate-700" }, "Observaciones", /* @__PURE__ */ React.createElement("input", { id: "aus-obs", value: f.obs, onChange: (e) => setF({ ...f, obs: e.target.value }), placeholder: "Ej.: Reposo médico hasta el 10/11", className: inputCls + " mt-0.5 block w-full min-w-[12rem]" })), /* @__PURE__ */ React.createElement("button", { onClick: guardar, className: "flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900" }, editIdx >= 0 ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Save, { size: 14 }), " Guardar cambios") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Plus, { size: 14 }), " Agregar")), editIdx >= 0 && /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setEditIdx(-1);
      setF(vacio);
    }, className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm" }, "Cancelar")), f.leg && porLeg[f.leg] && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-[11px] text-slate-600" }, SERVICIO_DE_ROL[porLeg[f.leg].rol], " · código ", CODIGO_MOTIVO[f.motivo]), msg && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-emerald-700" }, msg)), /* @__PURE__ */ React.createElement("div", { className: "grid gap-3 lg:grid-cols-[1fr_auto]" }, /* @__PURE__ */ React.createElement("div", { className: "min-w-0 overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Legajo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nombre"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Servicio"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Motivo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Código"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Observaciones"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, !filas.length && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 7, className: "px-2 py-4 text-center text-xs text-slate-500" }, "Sin ausencias cargadas para el ", fmtFecha(fecha), ".")), filas.map(({ r, i, auto }) => /* @__PURE__ */ React.createElement("tr", { key: (auto ? "a" : "m") + r[0], className: `border-t border-slate-100 ${auto ? r[5] === "fs" ? "bg-rose-50/40" : "bg-sky-50/50" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums" }, r[0]), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-semibold" }, r[1]), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, r[2]), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, r[3]), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums text-xs" }, CODIGO_MOTIVO[r[3]] ?? ""), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs text-slate-700" }, r[4]), /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1 text-right text-xs" }, auto ? r[5] === "fs" ? /* @__PURE__ */ React.createElement("span", { className: "rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800", title: "Sale de la solapa Fuera de servicio; se corrige ahí" }, "desde Fuera de servicio") : /* @__PURE__ */ React.createElement("span", { className: "rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800", title: "Sale de la solapa Vacaciones; se corrige ahí" }, "desde Vacaciones") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { onClick: () => editar(i), className: "mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50" }, "Editar"), /* @__PURE__ */ React.createElement("button", { onClick: () => eliminar(i), className: "rounded border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-700" }, "Sacar")))))))), /* @__PURE__ */ React.createElement("div", { className: "h-fit rounded-lg border border-slate-200 bg-white p-3 text-xs" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Resumen diario"), servicios.map((sv) => /* @__PURE__ */ React.createElement("p", { key: sv, className: "flex justify-between gap-4" }, /* @__PURE__ */ React.createElement("span", null, sv), /* @__PURE__ */ React.createElement("b", { className: "tabular-nums" }, cuenta(sv)))), /* @__PURE__ */ React.createElement("p", { className: "mt-1 flex justify-between gap-4 border-t border-slate-200 pt-1 font-bold" }, /* @__PURE__ */ React.createElement("span", null, "TOTAL"), /* @__PURE__ */ React.createElement("span", { className: "tabular-nums" }, filas.length)))), !guardadas.length && autos.length > 0 && /* @__PURE__ */ React.createElement("p", { className: "text-[11px] text-slate-500" }, "Las ausencias que vienen del panel (vacaciones y fuera de servicio) se cuentan en los indicadores desde que cargues la primera ausencia del día a mano (o si subís el parte en Excel)."));
  }

  // fuente/dominio/armado.js
  var etiquetaServicio = (tipo) => tipo === "Otro" ? "SERV. ESPECIAL" : "SERV. ESP. " + tipo;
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
  function planificar(data, fecha) {
    const pres = (rol) => data.personal.filter((p) => p.rol === rol && presenteEn(p, fecha));
    const nCh = pres("chofer").length, nPv = pres("portavalor").length, nCu = pres("custodio").length;
    const uOp = data.flota.filter((u) => operativaEn(u, fecha)).length;
    const fijoR = (rol) => data.personal.filter((p) => p.rol === rol && p.retenFijo && presenteEn(p, fecha)).length;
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
      rec: RECORRIDOS_BASE.filter(([, h]) => franjaDeHora(h) === f).length
    }));
    const sinFranja = data.personal.filter((p) => presenteEn(p, fecha) && !franjaEfectiva(p, data, fecha)).length;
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
  function prepararSlots(o) {
    const quitar = new Set((o.quitar || []).map(String));
    const slots = RECORRIDOS_BASE.filter(([n]) => !quitar.has(String(n))).map(([n, h]) => ({ key: "r" + n, rec: String(n), hora: h, tipoEsp: "", detalle: "" }));
    (o.extras || []).forEach((h, i) => {
      if (aMin(h) !== null) slots.push({ key: "x" + i, rec: "", hora: h, tipoEsp: "", detalle: "" });
    });
    (o.especiales || []).forEach((s, i) => {
      if (aMin(s.hora) === null) return;
      let mejor = null;
      let dist = 1e9;
      if (s.reemplaza && s.reemplaza !== "ninguno") mejor = slots.find((x) => x.key === s.reemplaza && !x.tipoEsp) || null;
      else if (!s.reemplaza) slots.filter((x) => !x.tipoEsp).forEach((x) => {
        const d = Math.abs(aMin(x.hora) - aMin(s.hora));
        if (d < dist) {
          dist = d;
          mejor = x;
        }
      });
      const det = (s.detalle || "").trim() || etiquetaServicio(s.tipo);
      if (mejor) {
        mejor.hora = s.hora;
        mejor.tipoEsp = s.tipo;
        mejor.detalle = det;
        mejor.servId = s.servId || "";
      } else slots.push({ key: "e" + i, rec: "", hora: s.hora, tipoEsp: s.tipo, detalle: det, servId: s.servId || "" });
    });
    slots.forEach((s) => {
      s.franja = franjaDeHora(s.hora);
    });
    return slots.sort((a, b) => aMin(a.hora) - aMin(b.hora));
  }
  function armarCitacion(data, fecha, opts) {
    const o = { quitar: [], extras: [], especiales: [], prioridades: {}, ...opts || {} };
    const avisos = [];
    const { personal, flota, citaciones } = data;
    const previas = citaciones.filter((c) => c.fecha < fecha).sort((a, b) => a.fecha < b.fecha ? 1 : -1);
    const ultima = previas[0] || null;
    const ayer = ultima && ultima.fecha === diaHabilAnterior(fecha) ? ultima : null;
    if (!ultima) avisos.push("No hay una citación anterior guardada: no se pueden aplicar las reglas de 'no repetir equipo' ni de las 2 horas.");
    else if (!ayer) avisos.push(`La última citación guardada es del ${fmtFecha(ultima.fecha)}, no del día hábil anterior (${fmtFecha(diaHabilAnterior(fecha))}): no se aplican las reglas de las 2 horas ni de rotación de equipos. Guardá la citación del día anterior para que se apliquen.`);
    const esLunes = (/* @__PURE__ */ new Date(fecha + "T00:00:00")).getDay() === 1;
    const horaAyerPersona = {};
    const equiposAyer = /* @__PURE__ */ new Set();
    const clave = (f) => [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).sort().join("|");
    if (ayer) {
      ayer.filas.forEach((f) => {
        const m = aMin(f.hora);
        [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => {
          if (m !== null) horaAyerPersona[id] = m;
        });
        equiposAyer.add(clave(f));
      });
    }
    const ayerEquipos = ayer ? ayer.filas.map((f) => new Set([f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean))) : [];
    const paresAyer = new Set(ayer ? ayer.filas.filter((f) => f.chofer && f.portavalor).map((f) => f.chofer + "|" + f.portavalor) : []);
    const parRepetido = (e) => e.chofer && e.portavalor && paresAyer.has(e.chofer + "|" + e.portavalor) ? 1 : 0;
    const solapeMax = (m) => ayerEquipos.reduce((mx, s) => Math.max(mx, m.filter((id) => s.has(id)).length), 0);
    const lunes = inicioSemana(fecha);
    const retenPersonaSemana = /* @__PURE__ */ new Set();
    const retenDiasSemana = {};
    const retenUltimoDia = {};
    citaciones.filter((c) => c.fecha >= lunes && c.fecha < fecha).forEach((c) => {
      c.retenes.forEach((r) => [r.chofer, r.portavalor, r.cu1, r.cu2].filter(Boolean).forEach((id) => {
        retenPersonaSemana.add(id);
        (retenDiasSemana[id] = retenDiasSemana[id] || []).push(c.fecha);
        if (!retenUltimoDia[id] || c.fecha > retenUltimoDia[id]) retenUltimoDia[id] = c.fecha;
      }));
    });
    const idsPersonal = new Set(personal.map((p) => p.id));
    const idsHuerfanos = /* @__PURE__ */ new Set();
    citaciones.filter((c) => c.fecha >= lunes && c.fecha < fecha).forEach((c) => [...c.filas, ...c.retenes].forEach((r) => [r.chofer, r.portavalor, r.cu1, r.cu2].filter(Boolean).forEach((id) => {
      if (!idsPersonal.has(id)) idsHuerfanos.add(id);
    })));
    if (idsHuerfanos.size) avisos.push(`Atención: en las citaciones guardadas de esta semana hay ${idsHuerfanos.size} persona(s) que ya no figuran en Personal (se cargó o restauró la lista de nuevo). Para ellas no se pueden aplicar las reglas de retén y rotación.`);
    const slots = prepararSlots(o);
    const presentes = (rol) => personal.filter((p) => p.rol === rol && presenteEn(p, fecha));
    const frDe = {};
    ROLES.forEach((r) => {
      const lista = presentes(r.key);
      const cuenta = { 1: 0, 2: 0, 3: 0 };
      lista.forEach((p) => {
        const f = franjaEfectiva(p, data, fecha);
        if (f) {
          cuenta[f]++;
          frDe[p.id] = f;
        }
      });
      lista.filter((p) => !frDe[p.id]).forEach((p) => {
        const f = [1, 2, 3].sort((a, b) => cuenta[a] - cuenta[b])[0];
        cuenta[f]++;
        frDe[p.id] = f;
        if (!p.retenFijo) avisos.push(`${p.nombre} no tiene franja cargada: lo puse en la franja ${f} (cambiala en Personal).`);
      });
    });
    const cmp = (a, b) => (retenPersonaSemana.has(b.id) ? 1 : 0) - (retenPersonaSemana.has(a.id) ? 1 : 0) || // si hay que repetir un retén, que sea el que fue retén hace más tiempo: los de retén más reciente salen primero a recorrido
    (retenUltimoDia[a.id] === retenUltimoDia[b.id] ? 0 : (retenUltimoDia[a.id] || "") < (retenUltimoDia[b.id] || "") ? 1 : -1) || (b.prioridad ? 1 : 0) - (a.prioridad ? 1 : 0) || (horaAyerPersona[a.id] ?? 1e9) - (horaAyerPersona[b.id] ?? 1e9) || (a.codigo || "~").localeCompare(b.codigo || "~", void 0, { numeric: true });
    const usados = /* @__PURE__ */ new Set();
    const retenForz = new Map((o.retenForzado || []).map((x) => [x.id, x.nota || ""]));
    const retenDesde = Object.fromEntries((o.retenForzado || []).filter((x) => x.desde).map((x) => [x.id, x.desde]));
    personal.filter((p) => retenForz.has(p.id)).forEach((p) => {
      if (!presenteEn(p, fecha)) {
        avisos.push(`${p.nombre} tiene permiso y lo mandaste de retén, pero está ${p.estado.toLowerCase()}: no se lo cita.`);
        retenForz.delete(p.id);
        return;
      }
      usados.add(p.id);
    });
    const retenFijoDe = personal.filter((p) => p.retenFijo && presenteEn(p, fecha));
    retenFijoDe.forEach((p) => usados.add(p.id));
    const equipoEsp = {};
    slots.filter((s) => s.tipoEsp && s.tipoEsp !== "Otro").forEach((s) => {
      const eq = { chofer: "", portavalor: "", cu: [] };
      const traer = (rol, n) => {
        const cand = personal.filter((p) => p.rol === rol && presenteEn(p, fecha) && !usados.has(p.id) && habilita(especialDe(p, fecha), s.tipoEsp)).sort((a, b) => Math.abs(frDe[a.id] - s.franja) - Math.abs(frDe[b.id] - s.franja) || cmp(a, b));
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
    const comunes = slots.filter((s) => !equipoEsp[s.key]);
    const horasDeFranja = (f) => {
      const h = slots.filter((s) => s.franja === f).map((s) => aMin(s.hora));
      return h.length ? h : [{ 1: 6 * 60, 2: 8 * 60, 3: 9.5 * 60 }[f]];
    };
    const distFranja = (id, hora) => {
      const f = frDe[id];
      const m = aMin(hora);
      if (!f || m === null || franjaDeHora(hora) === f) return 0;
      return Math.min(...horasDeFranja(f).map((x) => Math.abs(m - x)));
    };
    const cupo = { 1: 0, 2: 0, 3: 0 };
    comunes.forEach((s) => {
      cupo[s.franja]++;
    });
    const forzados = {};
    const quitadosCupo = { chofer: { 1: 0, 2: 0, 3: 0 }, portavalor: { 1: 0, 2: 0, 3: 0 }, custodio: { 1: 0, 2: 0, 3: 0 } };
    const notasSlot = {};
    const retirosUsuario = o.retiros || [];
    const retirosAuto = [];
    const ocupa = {};
    const contar = (k) => ocupa[k] = (ocupa[k] || 0) + 1;
    retirosUsuario.forEach((rt) => {
      const p = personal.find((x) => x.id === rt.id);
      if (p && rt.slot) contar(rt.slot + "|" + p.rol);
    });
    const yaIndicados = new Set(retirosUsuario.map((r) => r.id));
    personal.filter((p) => p.ventana && presenteEn(p, fecha) && !yaIndicados.has(p.id)).sort((a, b) => (a.codigo || "~").localeCompare(b.codigo || "~", void 0, { numeric: true })).forEach((p) => {
      const d = aMin(p.ventana.desde), h = aMin(p.ventana.hasta);
      const cap = p.rol === "custodio" ? 2 : 1;
      const cands = comunes.filter((s) => {
        const m = aMin(s.hora);
        return m !== null && d !== null && h !== null && m >= d && m <= h && (ocupa[s.key + "|" + p.rol] || 0) < cap;
      });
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
      const e = forzados[s.key] = forzados[s.key] || { chofer: "", portavalor: "", cu: [] };
      if (p.rol === "custodio" ? e.cu.length >= 2 : e[p.rol]) return void avisos.push(`${p.nombre} se retira antes pero el recorrido de las ${s.hora} ya tiene otro ${p.rol} indicado: lo dejé sin forzar.`);
      if (p.rol === "custodio") e.cu.push(p.id);
      else e[p.rol] = p.id;
      usados.add(p.id);
      quitadosCupo[p.rol][s.franja]++;
      if (rt.nota) notasSlot[s.key] = [...notasSlot[s.key] || [], rt.nota];
      if (frDe[p.id] !== s.franja && !rt.auto) avisos.push(`${p.nombre} es de la franja ${frDe[p.id]} y lo pusiste en el recorrido de las ${s.hora}.`);
    });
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
            if (Math.abs(g - f) === 2) {
              const medio = 2;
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
    personal.filter((p) => retenForz.has(p.id)).forEach((p) => {
      const f = frDe[p.id] || 1;
      if (!retenDesde[p.id]) sobra[p.rol][f] = [...sobra[p.rol][f] || [], p];
      avisos.push(`${p.nombre} queda de retén porque lo elegiste así en Permisos.` + (retenPersonaSemana.has(p.id) ? ` Ya fue retén el ${(retenDiasSemana[p.id] || []).map((d) => fmtFecha(d)).join(", ")}.` : ""));
    });
    const equipos = {};
    comunes.forEach((s) => {
      equipos[s.key] = { chofer: "", portavalor: "", cu: ["", ""] };
    });
    [1, 2, 3].forEach((f) => {
      const sf = comunes.filter((s) => s.franja === f);
      const aDeFranja = ROLES.map((r) => ({ r, lista: ruta[r.key][f].filter((p) => p.prioridad && !usados.has(p.id)) }));
      const kA = Math.min(sf.filter((s) => !forzados[s.key]).length, Math.max(0, ...aDeFranja.map(({ r, lista }) => Math.ceil(lista.length / (r.key === "custodio" ? 2 : 1)))));
      const horasA = aDeFranja.flatMap(({ lista }) => lista.map((p) => horaAyerPersona[p.id])).filter((x) => x !== void 0);
      const objA = horasA.length ? horasA.reduce((a, b) => a + b, 0) / horasA.length : null;
      const capR = (r) => r.key === "custodio" ? 2 : 1;
      const libresF = sf.filter((s) => !forzados[s.key]).sort((a, b) => aMin(a.hora) - aMin(b.hora));
      const movBajo = Math.max(0, ...ROLES.map((r) => Math.ceil(ruta[r.key][f].filter((p) => !p.prioridad && frDe[p.id] < f).length / capR(r))));
      const movAlto = Math.max(0, ...ROLES.map((r) => Math.ceil(ruta[r.key][f].filter((p) => !p.prioridad && frDe[p.id] > f).length / capR(r))));
      const borde = new Set([...libresF.slice(0, movBajo), ...libresF.slice(Math.max(movBajo, libresF.length - movAlto))].map((s) => s.key));
      const slotsA = new Set(sf.filter((s) => !forzados[s.key]).sort((a, b) => (borde.has(a.key) ? 1 : 0) - (borde.has(b.key) ? 1 : 0) || (objA === null ? aMin(a.hora) - aMin(b.hora) : Math.abs(aMin(a.hora) - objA) - Math.abs(aMin(b.hora) - objA))).slice(0, kA).map((s) => s.key));
      ROLES.forEach((r) => {
        const cap = r.key === "custodio" ? 2 : 1;
        const posiciones = [];
        sf.forEach((s) => {
          for (let i = 0; i < cap; i++) posiciones.push({ s, i, ocupado: null });
        });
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
        const lado = (p) => frDe[p.id] && frDe[p.id] < f ? -1 : frDe[p.id] && frDe[p.id] > f ? 1 : 0;
        const prio = personas.filter((p) => p.prioridad).sort((a, b) => lado(a) - lado(b));
        const resto = personas.filter((p) => !p.prioridad).sort((a, b) => lado(a) - lado(b) || (horaAyerPersona[a.id] ?? 7.5 * 60) - (horaAyerPersona[b.id] ?? 7.5 * 60) || (a.codigo || "~").localeCompare(b.codigo || "~", void 0, { numeric: true }));
        prio.forEach((p) => {
          const pos = posiciones.find((x) => !x.ocupado && slotsA.has(x.s.key)) || posiciones.find((x) => !x.ocupado);
          if (pos) pos.ocupado = p;
        });
        resto.forEach((p) => {
          const pos = posiciones.find((x) => !x.ocupado && !slotsA.has(x.s.key)) || posiciones.find((x) => !x.ocupado);
          if (pos) pos.ocupado = p;
        });
        posiciones.forEach((pos) => {
          const e = equipos[pos.s.key];
          const id = pos.ocupado ? pos.ocupado.id : "";
          if (r.key === "custodio") e.cu[pos.i] = id;
          else e[r.key] = id;
        });
      });
      sf.forEach((s) => {
        const e = equipos[s.key];
        const ids = [e.chofer, e.portavalor, e.cu[0], e.cu[1]];
        const a = ids.filter((id) => (personal.find((p) => p.id === id) || {}).prioridad).length;
        if (a > 0 && a < 4) avisos.push(`Team A (recorrido ${s.rec || s.hora}): salen ${a} de 4 del Team A (no alcanzan para completar el equipo); el resto se completó con otras personas.`);
      });
      if (ayer) {
        const ids = sf.map((s) => s.key);
        const esA = (id) => !!(personal.find((p) => p.id === id) || {}).prioridad;
        const forzadosIds = new Set(Object.values(forzados).flatMap((e) => [e.chofer, e.portavalor, ...e.cu]).filter(Boolean));
        const fijo = (id) => forzadosIds.has(id);
        let separarA = true;
        const idsDe = (e) => [e.chofer, e.portavalor, e.cu[0], e.cu[1]].filter(Boolean);
        const penal = (e) => {
          const m = idsDe(e);
          return Math.max(0, solapeMax(m) - MAX_REPETIDOS) + parRepetido(e);
        };
        const celdas = (e) => [["chofer", null], ["portavalor", null], ["cu", 0], ["cu", 1]];
        const leer = (e, [c, k]) => k === null ? e[c] : e.cu[k];
        const poner = (e, [c, k], v) => {
          if (k === null) e[c] = v;
          else e.cu[k] = v;
        };
        const slotDe = Object.fromEntries(sf.map((s) => [s.key, s]));
        const puedeIr = (id, nueva, vieja) => {
          if (franjaDeHora(nueva) === frDe[id] && franjaDeHora(vieja) !== frDe[id]) return true;
          const ayerMin = horaAyerPersona[id];
          if (!esLunes && ayerMin !== void 0 && Math.abs(aMin(nueva) - ayerMin) > MAX_DIF_MIN) return false;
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
                    if (separarA && esA(pa) !== esA(pb)) continue;
                    if (!puedeIr(pa, hb, ha) || !puedeIr(pb, ha, hb)) continue;
                    const antes = penal(ea) + penal(eb);
                    poner(ea, ca, pb);
                    poner(eb, cb, pa);
                    if (penal(ea) + penal(eb) < antes) {
                      mejora = true;
                    } else {
                      poner(ea, ca, pa);
                      poner(eb, cb, pb);
                    }
                  }
                }
              }
            }
          }
        }
      }
    });
    slots.filter((s) => equipoEsp[s.key]).forEach((s) => {
      equipos[s.key] = { chofer: equipoEsp[s.key].chofer, portavalor: equipoEsp[s.key].portavalor, cu: [equipoEsp[s.key].cu[0] || "", equipoEsp[s.key].cu[1] || ""] };
    });
    const retenAyerCh = /* @__PURE__ */ new Set(), retenAyerMovil = /* @__PURE__ */ new Set(), retenAyerMovilDe = {};
    if (ayer) (ayer.retenes || []).forEach((rt) => {
      if (rt.movil && rt.chofer) {
        retenAyerMovil.add(rt.movil);
        retenAyerCh.add(rt.chofer);
        retenAyerMovilDe[rt.chofer] = rt.movil;
      }
    });
    const slotsRet = ["r8", "r9"];
    const unidadPropiaOp = (id) => {
      const u = flota.find((x) => x.choferId === id);
      return u && operativaEn(u, fecha) ? u : null;
    };
    const ligadoReten = (id) => !!id && !!unidadPropiaOp(id) && retenAyerMovil.has(unidadPropiaOp(id).numero);
    if (ayer && retenAyerMovil.size) {
      const idsE = (e) => [e.chofer, e.portavalor, e.cu[0], e.cu[1]].filter(Boolean);
      const penE = (e) => Math.max(0, solapeMax(idsE(e)) - MAX_REPETIDOS) + parRepetido(e);
      const okIr = (id, nueva, vieja) => {
        if (franjaDeHora(nueva) === frDe[id] && franjaDeHora(vieja) !== frDe[id]) return true;
        const am = horaAyerPersona[id];
        if (!esLunes && am !== void 0 && Math.abs(aMin(nueva) - am) > MAX_DIF_MIN) return false;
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
        const ok2hs = (id, nueva) => {
          const am = horaAyerPersona[id];
          return esLunes || am === void 0 || Math.abs(aMin(nueva) - am) <= MAX_DIF_MIN;
        };
        let hecho = false;
        for (const pasada of [1, 2]) {
          const lista = pasada === 1 ? candidatos : [...candidatos].sort((a, b) => {
            const d = (t) => {
              const c = equipos[t.key].chofer;
              return c ? distFranja(c, sl.hora) + distFranja(actual, t.hora) : 1e9;
            };
            return d(a) - d(b);
          });
          for (const t of lista) {
            const c = equipos[t.key].chofer;
            if (!c || !ligadoReten(c) || bloqueado.has(c) || bloqueado.has(actual)) continue;
            if (pasada === 1 ? !okIr(c, sl.hora, t.hora) || !okIr(actual, t.hora, sl.hora) : !ok2hs(c, sl.hora) || !ok2hs(actual, t.hora)) continue;
            const antes = penE(equipos[k]) + penE(equipos[t.key]);
            equipos[k].chofer = c;
            equipos[t.key].chofer = actual;
            if (penE(equipos[k]) + penE(equipos[t.key]) > antes) {
              equipos[k].chofer = actual;
              equipos[t.key].chofer = c;
              continue;
            }
            if (pasada > 1) {
              const rompe = [[c, sl.hora], [actual, t.hora]].filter(([id, h]) => franjaDeHora(h) !== frDe[id]);
              rompe.forEach(([id]) => {
                [equipos[k], equipos[t.key]].forEach((e) => {
                  e.exFr = [...e.exFr || [], id];
                });
              });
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
    {
      const esAid2 = (id) => !!(personal.find((p) => p.id === id) || {}).prioridad;
      const idsE2 = (e) => [e.chofer, e.portavalor, e.cu[0], e.cu[1]].filter(Boolean);
      const penE2 = (e) => Math.max(0, solapeMax(idsE2(e)) - MAX_REPETIDOS) + parRepetido(e);
      const celdaDe = (e, rol, id) => rol === "chofer" ? e.chofer === id ? ["chofer", null] : null : rol === "portavalor" ? e.portavalor === id ? ["portavalor", null] : null : e.cu[0] === id ? ["cu", 0] : e.cu[1] === id ? ["cu", 1] : null;
      const poner2 = (e, [c, k], v) => {
        if (k === null) e[c] = v;
        else e.cu[k] = v;
      };
      ROLES.forEach((r) => {
        [1, 2, 3].forEach((f) => {
          const repetidos = sobra[r.key][f].filter((p) => retenPersonaSemana.has(p.id) && !p.retenFijo && !p.ventana && !retenForz.has(p.id));
          repetidos.sort((a, b) => (retenUltimoDia[b.id] || "") > (retenUltimoDia[a.id] || "") ? 1 : -1);
          repetidos.forEach((P) => {
            const ayerMin = horaAyerPersona[P.id];
            const opciones = [];
            [f, f - 1, f + 1].filter((g2) => g2 >= 1 && g2 <= 3 && (g2 === f || !P.franjaFija)).forEach((g2) => {
              comunes.filter((sl2) => sl2.franja === g2 && !forzados[sl2.key] && equipos[sl2.key]).forEach((sl2) => {
                sobra[r.key][g2].length;
                const e = equipos[sl2.key];
                [r.key === "custodio" ? ["cu", 0] : [r.key, null], ...r.key === "custodio" ? [["cu", 1]] : []].forEach((cel2) => {
                  const q = cel2[1] === null ? e[cel2[0]] : e.cu[cel2[1]];
                  if (!q) return;
                  const Q2 = personal.find((x) => x.id === q);
                  if (!Q2 || retenPersonaSemana.has(Q2.id) || Q2.retenFijo || Q2.ventana || frDe[Q2.id] !== g2) return;
                  if (Q2.franjaFija && g2 !== f) return;
                  {
                    const qAyer = horaAyerPersona[Q2.id];
                    if (!esLunes && qAyer !== void 0 && !(HORARIOS_RETEN_F[g2] || []).some((h) => Math.abs(aMin(h) - qAyer) <= MAX_DIF_MIN)) return;
                  }
                  const mezcla2 = esAid2(Q2.id) !== esAid2(P.id);
                  if (!esLunes && ayerMin !== void 0 && Math.abs(aMin(sl2.hora) - ayerMin) > MAX_DIF_MIN) return;
                  const antes = penE2(e);
                  poner2(e, cel2, P.id);
                  const despues = penE2(e);
                  poner2(e, cel2, Q2.id);
                  if (despues > antes) return;
                  opciones.push({ mezcla: mezcla2, g: g2, sl: sl2, cel: cel2, Q: Q2, dist: ayerMin === void 0 ? 0 : Math.abs(aMin(sl2.hora) - ayerMin) });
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
    const operativas = flota.filter((u) => operativaEn(u, fecha));
    const duenoDe = {};
    const habitualDe = {};
    flota.forEach((u) => {
      if (u.choferId) {
        duenoDe[u.numero] = u.choferId;
        if (!habitualDe[u.choferId]) habitualDe[u.choferId] = u;
      }
    });
    if (ultima) {
      ultima.filas.forEach((f) => {
        if (f.chofer && f.movil && !habitualDe[f.chofer]) {
          const u = flota.find((x) => x.numero === f.movil);
          if (u && !u.choferId) {
            habitualDe[f.chofer] = u;
            duenoDe[u.numero] = f.chofer;
          }
        }
      });
    }
    const presenteCh0 = new Set(presentes("chofer").map((p) => p.id));
    const unidadDe = {};
    const tomadas = /* @__PURE__ */ new Set();
    const sinCarga = !flota.some((u) => u.choferId);
    if (sinCarga) avisos.push("Todavía no asignaste choferes a las unidades (pestaña Unidades): usé la unidad con la que salió cada chofer el día anterior, si la hay.");
    slots.forEach((s) => {
      const ch = equipos[s.key].chofer;
      let u = ch && habitualDe[ch];
      if ((!u || !operativaEn(u, fecha)) && ch && retenAyerMovilDe[ch]) {
        const ur = flota.find((x) => x.numero === retenAyerMovilDe[ch]);
        if (ur && operativaEn(ur, fecha) && !tomadas.has(ur.numero) && !(duenoDe[ur.numero] && duenoDe[ur.numero] !== ch && presenteCh0.has(duenoDe[ur.numero]))) u = ur;
      }
      if (u && operativaEn(u, fecha) && !tomadas.has(u.numero) && habilita(u.especial, s.tipoEsp)) {
        unidadDe[s.key] = u;
        tomadas.add(u.numero);
      }
    });
    const choferesEnRuta = new Set(slots.map((s) => equipos[s.key].chofer).filter(Boolean));
    const presenteCh = new Set(presentes("chofer").map((p) => p.id));
    const porNumero = (a, b) => a.numero.localeCompare(b.numero, void 0, { numeric: true });
    const conPrioridadEsp = [...slots].sort((a, b) => (b.tipoEsp ? 1 : 0) - (a.tipoEsp ? 1 : 0));
    conPrioridadEsp.forEach((s) => {
      if (unidadDe[s.key]) return;
      const libres = operativas.filter((u2) => !tomadas.has(u2.numero) && habilita(u2.especial, s.tipoEsp) && !(duenoDe[u2.numero] && presenteCh.has(duenoDe[u2.numero]))).sort((a, b) => (slotsRet.includes(s.key) ? (retenAyerMovil.has(b.numero) ? 1 : 0) - (retenAyerMovil.has(a.numero) ? 1 : 0) : 0) || porNumero(a, b));
      const deReten = operativas.filter((u2) => !tomadas.has(u2.numero) && habilita(u2.especial, s.tipoEsp) && duenoDe[u2.numero] && presenteCh.has(duenoDe[u2.numero]) && !choferesEnRuta.has(duenoDe[u2.numero])).sort(porNumero);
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
        movil: unidadDe[s.key] ? unidadDe[s.key].numero : "",
        hora: s.hora,
        chofer: e.chofer,
        portavalor: e.portavalor,
        cu1: e.cu[0],
        cu2: e.cu[1],
        detalle: [s.detalle, ...notasSlot[s.key] || []].filter(Boolean).join(" · "),
        rec: s.rec,
        esp: s.tipoEsp && s.tipoEsp !== "Otro" ? s.tipoEsp : "",
        ...s.servId ? { servId: s.servId } : {},
        exFranja: e.exFr || []
      };
    });
    const retenes = [];
    const conteoRet = { chofer: 0, portavalor: 0, custodio: 0 };
    const POOL_RETEN = ["06:00", "07:00", "08:00", "09:00", "09:30", "06:30", "07:30", "08:30", "10:00", "05:30", "10:30", "11:00"];
    const filasReten = {};
    const filaDe = (hora) => filasReten[hora] = filasReten[hora] || { movil: "", hora, chofer: "", portavalor: "", cu1: "", cu2: "", detalle: "RETEN", rec: "", esp: "" };
    ROLES.forEach((r) => {
      const usadas = /* @__PURE__ */ new Set();
      retenFijoDe.filter((p) => p.rol === r.key).forEach((p) => {
        conteoRet[r.key]++;
        usadas.add(p.retenFijo);
        const fila = filaDe(p.retenFijo);
        if (r.key === "custodio") fila.cu1 = p.id;
        else fila[r.key] = p.id;
      });
      personal.filter((p) => p.rol === r.key && retenForz.has(p.id) && retenDesde[p.id]).forEach((p) => {
        conteoRet[r.key]++;
        const d = aMin(retenDesde[p.id]);
        const libres = [retenDesde[p.id], ...POOL_RETEN.filter((h) => aMin(h) > d).sort((a, b) => aMin(a) - aMin(b))];
        const hora = libres.find((h) => !usadas.has(h)) || retenDesde[p.id];
        usadas.add(hora);
        const fila = filaDe(hora);
        if (r.key === "custodio") {
          if (!fila.cu1) fila.cu1 = p.id;
          else fila.cu2 = p.id;
        } else fila[r.key] = p.id;
      });
      [1, 2, 3].forEach((f) => {
        const prefer = HORARIOS_RETEN_F[f];
        const centro = prefer.reduce((a, h) => a + aMin(h), 0) / prefer.length;
        sobra[r.key][f].forEach((p) => {
          conteoRet[r.key]++;
          const hora = [...prefer, ...POOL_RETEN.filter((h) => !prefer.includes(h)).sort((a, b) => Math.abs(aMin(a) - centro) - Math.abs(aMin(b) - centro))].find((h) => !usadas.has(h)) || prefer[0];
          usadas.add(hora);
          const fila = filaDe(hora);
          if (r.key === "custodio") fila.cu1 = p.id;
          else fila[r.key] = p.id;
        });
      });
    });
    {
      const H6 = "06:00";
      const fila6 = filaDe(H6);
      ROLES.forEach((r) => {
        const campo = r.key === "custodio" ? "cu1" : r.key;
        if (fila6[campo]) return;
        const campos = r.key === "custodio" ? ["cu1", "cu2"] : [r.key];
        const okDosHs = (id, hora) => esLunes || horaAyerPersona[id] === void 0 || Math.abs(aMin(hora) - horaAyerPersona[id]) <= MAX_DIF_MIN;
        const esFijo = (id) => !!(personal.find((x) => x.id === id) || {}).retenFijo || retenForz.has(id);
        const retRows = Object.values(filasReten).filter((fl) => fl.hora !== H6);
        const retPers = [];
        retRows.forEach((fl) => campos.forEach((c) => {
          if (fl[c] && !esFijo(fl[c])) retPers.push({ fl, c, id: fl[c] });
        }));
        const nombreDe = (id) => {
          const q = personal.find((x) => x.id === id);
          return q ? q.nombre : "Un " + r.uno.toLowerCase();
        };
        const t1 = retPers.filter((x) => okDosHs(x.id, H6)).sort((a, b) => aMin(a.fl.hora) - aMin(b.fl.hora))[0];
        if (t1) {
          fila6[campo] = t1.id;
          t1.fl[t1.c] = "";
          avisos.push(`${nombreDe(t1.id)} pasa de retén a las ${t1.fl.hora} al de las 06:00, porque en ese horario siempre tiene que haber chofer, portavalor y custodio.`);
          return;
        }
        const rutaFilas = filas.filter((f) => !f.esp);
        const cands = [];
        rutaFilas.forEach((f) => campos.forEach((c) => {
          const id = f[c];
          const q = personal.find((x) => x.id === id);
          if (!id || !q || q.retenFijo || q.ventana || q.franjaFija && frDe[id] !== 1 || !okDosHs(id, H6)) return;
          cands.push({ f, c, id });
        }));
        cands.sort((a, b) => (retenPersonaSemana.has(a.id) ? 1 : 0) - (retenPersonaSemana.has(b.id) ? 1 : 0) || (frDe[a.id] === 1 ? 0 : 1) - (frDe[b.id] === 1 ? 0 : 1) || (retenUltimoDia[a.id] || "").localeCompare(retenUltimoDia[b.id] || "") || (horaAyerPersona[a.id] ?? 1e9) - (horaAyerPersona[b.id] ?? 1e9));
        for (const X2 of cands) {
          const Y = retPers.filter((y) => okDosHs(y.id, X2.f.hora)).sort((a, b) => Math.abs(aMin(a.fl.hora) - aMin(X2.f.hora)) - Math.abs(aMin(b.fl.hora) - aMin(X2.f.hora)))[0] || retPers.sort((a, b) => Math.abs((horaAyerPersona[a.id] ?? aMin(X2.f.hora)) - aMin(X2.f.hora)) - Math.abs((horaAyerPersona[b.id] ?? aMin(X2.f.hora)) - aMin(X2.f.hora)))[0];
          if (!Y) break;
          X2.f[X2.c] = Y.id;
          Y.fl[Y.c] = "";
          fila6[campo] = X2.id;
          if (r.key === "chofer") {
            const uX = X2.f.movil;
            const uY = habitualDe[Y.id];
            if (uY && operativaEn(uY, fecha) && !tomadas.has(uY.numero)) {
              X2.f.movil = uY.numero;
              tomadas.add(uY.numero);
              if (uX) tomadas.delete(uX);
            }
          }
          const rep = retenPersonaSemana.has(X2.id);
          avisos.push(`${nombreDe(X2.id)} (recorrido de las ${X2.f.hora}) pasa al retén de las 06:00 y ${nombreDe(Y.id)} lo reemplaza en el recorrido, para que a las 06:00 haya ${r.uno.toLowerCase()} respetando las 2 hs.` + (rep ? ` Repite retén (ya fue el ${(retenDiasSemana[X2.id] || []).map((d) => fmtFecha(d)).join(", ")}): es el que hace más tiempo.` : ""));
          return;
        }
        const t3 = retPers.sort((a, b) => Math.abs((horaAyerPersona[a.id] ?? aMin(H6)) - aMin(H6)) - Math.abs((horaAyerPersona[b.id] ?? aMin(H6)) - aMin(H6)))[0];
        if (!t3) return void avisos.push(`El retén de las 06:00 no tiene ${r.uno.toLowerCase()}: no hay ninguno de retén ni en recorrido para pasar a esa hora.`);
        fila6[campo] = t3.id;
        t3.fl[t3.c] = "";
        avisos.push(`${nombreDe(t3.id)} pasa de retén a las ${t3.fl.hora} al de las 06:00 aunque no cumple las 2 hs respecto de ayer (${horaAyerPersona[t3.id] !== void 0 ? String(Math.floor(horaAyerPersona[t3.id] / 60)).padStart(2, "0") + ":" + String(horaAyerPersona[t3.id] % 60).padStart(2, "0") : "s/d"}): no había nadie que lo cumpliera y a las 06:00 siempre tiene que haber ${r.uno.toLowerCase()}.`);
      });
      Object.keys(filasReten).forEach((h) => {
        const fl = filasReten[h];
        if (!fl.chofer && !fl.portavalor && !fl.cu1 && !fl.cu2) delete filasReten[h];
      });
    }
    Object.values(filasReten).forEach((fl) => {
      const notas = [fl.chofer, fl.portavalor, fl.cu1, fl.cu2].filter((id) => id && retenForz.get(id)).map((id) => retenForz.get(id));
      if (notas.length) fl.detalle = ["RETEN", ...notas].join(" · ");
      retenes.push(fl);
    });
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
    const retConChofer = retenes.filter((r) => r.chofer);
    retConChofer.forEach((r) => {
      const u = habitualDe[r.chofer];
      if (u && operativaEn(u, fecha) && !tomadas.has(u.numero)) {
        r.movil = u.numero;
        tomadas.add(u.numero);
      }
    });
    retConChofer.filter((r) => !r.movil).forEach((r) => {
      const libre = operativas.filter((u) => !tomadas.has(u.numero) && !(duenoDe[u.numero] && presenteCh.has(duenoDe[u.numero]))).sort(porNumero)[0];
      if (libre) {
        r.movil = libre.numero;
        tomadas.add(libre.numero);
      } else avisos.push(`Retén de las ${r.hora}: no quedó ninguna unidad libre para asignarle.`);
    });
    const sobrantes = operativas.filter((u) => !tomadas.has(u.numero) && !(duenoDe[u.numero] && presenteCh.has(duenoDe[u.numero]))).sort(porNumero);
    retenes.filter((r) => !r.movil).forEach((r) => {
      const u = sobrantes.shift();
      if (u) {
        r.movil = u.numero;
        tomadas.add(u.numero);
      }
    });
    if (sobrantes.length) avisos.push(`Quedan ${sobrantes.length} unidad(es) libres sin usar (${sobrantes.map((u) => u.numero).join(", ")}): no hay más retenes donde ponerlas.`);
    avisos.push(`Retenes: ${conteoRet.chofer} choferes, ${conteoRet.portavalor} portavalores, ${conteoRet.custodio} custodios${esLunes ? ". Es lunes: no se aplica la regla de las 2 hs." : "."}`);
    [["chofer", "choferes"], ["portavalor", "portavalores"], ["custodio", "custodios"]].forEach(([k, n]) => {
      if (conteoRet[k] < 2) avisos.push(`Atención: quedan solo ${conteoRet[k]} ${n} de retén (el mínimo es 2).`);
    });
    return { filas, retenes, avisos, base: ayer ? ayer.fecha : null };
  }
  var textoMinutos = (m) => m % 60 === 0 ? `${m / 60} ${m === 60 ? "h" : "hs"}` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
  function controlar(data, fecha, filas, retenes, forz) {
    const probs = [];
    const FZ = " — lo forzaste vos";
    const px = (id) => forz && forz.ids.has(id) ? FZ : "";
    const rx = (tag) => forz && forz.filas.has(tag) ? FZ : "";
    const esLunes = (/* @__PURE__ */ new Date(fecha + "T00:00:00")).getDay() === 1;
    const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    const uniPorNum = Object.fromEntries(data.flota.map((u) => [u.numero, u]));
    const previas = data.citaciones.filter((c) => c.fecha < fecha).sort((a, b) => a.fecha < b.fecha ? 1 : -1);
    const ayer = previas[0] && previas[0].fecha === diaHabilAnterior(fecha) ? previas[0] : null;
    const horaAyer = {};
    const equiposAyer = /* @__PURE__ */ new Set();
    const clave = (f) => [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).sort().join("|");
    if (ayer) {
      ayer.filas.forEach((f) => {
        const m = aMin(f.hora);
        [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => {
          if (m !== null) horaAyer[id] = m;
        });
        equiposAyer.add(clave(f));
      });
    }
    const lunes = inicioSemana(fecha);
    const retenSemana = /* @__PURE__ */ new Set();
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
        if (!f.esp && !esLunes && m !== null && horaAyer[id] !== void 0 && Math.abs(m - horaAyer[id]) > MAX_DIF_MIN) probs.push(`${p.nombre} (fila ${i + 1}) cambia más de ${textoMinutos(MAX_DIF_MIN)} respecto de ayer.${px(id)}`);
        const fe = franjaEfectiva(p, data, fecha);
        if (fe && m !== null && fe !== fr && !f.esp && !(retenSemana.has(id) && Math.abs(fe - fr) === 1) && !(f.exFranja || []).includes(id)) probs.push(`${p.nombre} (fila ${i + 1}) es de la franja ${fe} y sale a las ${f.hora}.${px(id)}`);
        if (f.esp && !habilita(especialDe(p, fecha), f.esp)) probs.push(`${p.nombre} (fila ${i + 1}) no está habilitado para ${f.esp}.${px(id)}`);
      });
      if (f.esp && f.movil) {
        const u = uniPorNum[f.movil];
        if (u && !habilita(u.especial, f.esp)) probs.push(`El móvil ${f.movil} (fila ${i + 1}) no está habilitado para ${f.esp}.${rx("fila " + (i + 1))}`);
      }
      if (ayer) {
        const m2 = [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean);
        const rep = ayer.filas.reduce((mx, y) => Math.max(mx, m2.filter((id) => [y.chofer, y.portavalor, y.cu1, y.cu2].includes(id)).length), 0);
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
        if (p.retenFijo) return;
        if (retenSemana.has(id)) probs.push(`${p.nombre} (retén ${i + 1}) ya fue retén esta semana.${px(id)}`);
        const fe = franjaEfectiva(p, data, fecha);
        if (fe && aMin(f.hora) !== null && fe !== franjaDeHora(f.hora)) probs.push(`${p.nombre} (retén ${i + 1}) es de la franja ${fe} y el retén está a las ${f.hora}.${px(id)}`);
      });
    });
    if (filas.length) {
      const cuenta = { chofer: 0, portavalor: 0, custodio: 0 };
      retenes.forEach((f) => {
        if (f.chofer) cuenta.chofer++;
        if (f.portavalor) cuenta.portavalor++;
        if (f.cu1) cuenta.custodio++;
        if (f.cu2) cuenta.custodio++;
      });
      if (cuenta.chofer < 2) probs.push(`Hay solo ${cuenta.chofer} choferes de retén (mínimo 2).`);
      if (cuenta.portavalor < 2) probs.push(`Hay solo ${cuenta.portavalor} portavalores de retén (mínimo 2).`);
      if (cuenta.custodio < 2) probs.push(`Hay solo ${cuenta.custodio} custodios de retén (mínimo 2).`);
    }
    return probs;
  }

  // fuente/dominio/importar-citacion.js
  function importarCitacion(data, hojas) {
    const claveNom = (s) => normalizar(String(s || "")).replace(/\s*,\s*/g, ", ").replace(/[.]/g, "").trim();
    const sinComa = (s) => claveNom(s).replace(/,/g, "").replace(/\s+/g, " ");
    const porNom = {}, porSinComa = {}, porLeg = {};
    data.personal.forEach((p) => {
      porNom[claveNom(p.nombre)] = p;
      porSinComa[sinComa(p.nombre)] = p;
      if (p.legajo) porLeg[String(p.legajo).trim()] = p;
    });
    const horaTxt = (v) => {
      if (typeof v === "number") {
        const m2 = Math.round(v % 1 * 1440);
        return `${pad(Math.floor(m2 / 60))}:${pad(m2 % 60)}`;
      }
      const m = String(v || "").match(/(\d{1,2})[:.](\d{2})/);
      return m ? `${pad(Number(m[1]))}:${m[2]}` : "";
    };
    for (const h of hojas) {
      const M = h.matriz;
      for (let i = 0; i < Math.min(M.length, 10); i++) {
        const cab = (M[i] || []).map((x) => normalizar(String(x === void 0 || x === null ? "" : x)));
        const ix = (re) => cab.findIndex((x) => re.test(x));
        const col = {
          rec: ix(/^recorrido|^ord/),
          hora: ix(/^hora/),
          ub: ix(/^(ub|movil|unidad)$/),
          ch: ix(/^(nombre de )?chofer$/),
          pv: ix(/^(nombre de )?portavalor$/),
          c1: ix(/^(nombre de )?custodio ?1$/),
          c2: ix(/^(nombre de )?custodio ?2$/),
          lch: ix(/^legajo chofer/),
          lpv: ix(/^legajo portavalor/),
          lc1: ix(/^legajo custodio ?1/),
          lc2: ix(/^legajo custodio ?2/)
        };
        if (col.ch < 0 || col.pv < 0 || col.hora < 0) continue;
        const faltan = [];
        const persona = (fila, cn, cl, donde) => {
          const nom = cn >= 0 ? fila[cn] : "";
          const leg = cl >= 0 && fila[cl] !== void 0 && fila[cl] !== null ? String(fila[cl]).trim() : "";
          if (!String(nom || "").trim() && !leg) return "";
          const p = leg && porLeg[leg] || porNom[claveNom(nom)] || porSinComa[sinComa(nom)];
          if (!p) {
            faltan.push(`${String(nom || leg).trim()} (${donde})`);
            return "";
          }
          return p.id;
        };
        const filas = [], retenes = [];
        let ultima = -1, enRetenes = false;
        const usadosBase = /* @__PURE__ */ new Set();
        M.slice(i + 1).forEach((fila) => {
          if (!fila || !fila.some((x) => x !== void 0 && x !== null && String(x).trim() !== "")) return;
          const hora = horaTxt(fila[col.hora]);
          const etiqueta = col.rec >= 0 ? String(fila[col.rec] ?? "").trim() : "";
          const mins = aMin(hora);
          if (/^z/i.test(etiqueta)) enRetenes = true;
          else if (col.rec < 0 && mins !== null && ultima >= 0 && mins < ultima) enRetenes = true;
          if (mins !== null) ultima = mins;
          const donde = `${hora || "sin hora"}${fila[col.ub] ? " UB " + fila[col.ub] : ""}`;
          const f = {
            movil: col.ub >= 0 && fila[col.ub] !== void 0 && fila[col.ub] !== null ? String(fila[col.ub]).trim() : "",
            hora,
            chofer: persona(fila, col.ch, col.lch, donde),
            portavalor: persona(fila, col.pv, col.lpv, donde),
            cu1: persona(fila, col.c1, col.lc1, donde),
            cu2: persona(fila, col.c2, col.lc2, donde),
            detalle: enRetenes ? "RETEN" : "",
            rec: "",
            esp: ""
          };
          if (enRetenes) {
            retenes.push(f);
            return;
          }
          const nRuta = (etiqueta.match(/^(?:ruta\s*)?(\d+)$/i) || [])[1];
          if (nRuta && RECORRIDOS_BASE.some(([n]) => String(n) === nRuta)) f.rec = nRuta;
          else {
            const b = RECORRIDOS_BASE.find(([n, hh]) => hh === hora && !usadosBase.has(n));
            if (b) f.rec = String(b[0]);
          }
          if (f.rec) usadosBase.add(Number(f.rec));
          f.esp = (data.flota.find((u) => u.numero === f.movil) || {}).especial || "";
          filas.push(f);
        });
        if (filas.length || retenes.length) return { filas, retenes, faltan, hoja: h.nombre };
      }
    }
    return null;
  }
  var fechaDeNombreArchivo = (n) => {
    const m = String(n || "").match(/(\d{1,2})[-_.](\d{1,2})[-_.](\d{2,4})/);
    if (!m) return "";
    const a = m[3].length === 2 ? "20" + m[3] : m[3];
    return `${a}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
  };

  // fuente/exportacion/matrices.js
  function matricesExportacion(data, filas, retenes, fecha) {
    const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    const nombre = (id) => porId[id] ? NOMBRES_EXACTOS[String(porId[id].legajo || "").trim()] !== void 0 ? porId[id].nombre : porId[id].nombre.replace(/\s+/g, " ").trim() : "";
    const legajo = (id) => {
      const l = porId[id] ? String(porId[id].legajo || "").trim() : "";
      return /^\d+$/.test(l) ? Number(l) : l;
    };
    const ub = (m) => /^\d+$/.test(String(m || "")) ? Number(m) : m || "";
    const vacia = (f) => !f.movil && !f.chofer && !f.portavalor && !f.cu1 && !f.cu2;
    const nums = numerosRuta(filas);
    let n = Math.max(0, ...nums.map(Number));
    const todas = [
      ...filas.map((f, i) => ({ f, etiqueta: "Ruta " + nums[i] })).filter((x) => !vacia(x.f)),
      ...retenes.filter((f) => !vacia(f)).map((f) => ({ f, etiqueta: "ZReten " + ++n }))
    ];
    const weis = [["Recorrido", "Hora", "UB", "Legajo portavalor", "Nombre de portavalor", "Legajo custodio 1", "Nombre de custodio 1", "Legajo custodio 2", "Nombre de custodio 2", "Legajo chofer", "Nombre de chofer"]];
    const sige = [["UB", "Chofer", "Portavalor", "Custodio 1", "Custodio 2", "Horario"]];
    todas.forEach(({ f, etiqueta }) => {
      weis.push([etiqueta, f.hora, ub(f.movil), legajo(f.portavalor), nombre(f.portavalor), legajo(f.cu1), nombre(f.cu1), legajo(f.cu2), nombre(f.cu2), legajo(f.chofer), nombre(f.chofer)]);
      sige.push([ub(f.movil), nombre(f.chofer), nombre(f.portavalor), nombre(f.cu1), nombre(f.cu2), f.hora]);
    });
    const ROL_PLANILLA = { chofer: "Chofer de Camión Blindado", portavalor: "Chofer con Firma", custodio: "Custodio de Unidad Blindada" };
    const personas = {};
    [...filas, ...retenes].forEach((f) => {
      [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => {
        if (porId[id] && f.hora && !personas[id]) personas[id] = f.hora;
      });
    });
    const wsp = [["Legajo", "CATEGORIA", "Empleado", "Fecha_Citación", "Horario"]];
    Object.keys(personas).sort((x, y) => nombre(x).localeCompare(nombre(y), "es", { sensitivity: "base" })).forEach((id) => {
      const p = porId[id];
      const rol = LEGAJOS_PLANTA.includes(String(p.legajo)) ? "Custodio de Planta" : ROL_PLANILLA[p.rol] || "";
      wsp.push([legajo(id), rol, nombre(id), fecha ? fmtFecha(fecha) : "", personas[id]]);
    });
    return { weis, sige, wsp };
  }

  // fuente/pantallas/CitacionTab.jsx
  var { useState: useState6, useEffect: useEffect4, useMemo, useRef: useRef2 } = React;
  function CitacionTab({ data, persist }) {
    const [fecha, setFecha] = useState6(proximoDiaHabil());
    const [filas, setFilas] = useState6([]);
    const [retenes, setRetenes] = useState6([]);
    const [avisos, setAvisos] = useState6([]);
    const [armada, setArmada] = useState6(false);
    const [base, setBase] = useState6(null);
    const [textoCopia, setTextoCopia] = useState6("");
    const [msg, setMsg] = useState6("");
    const porId = useMemo(() => Object.fromEntries(data.personal.map((p) => [p.id, p])), [data.personal]);
    const yaGuardada = data.citaciones.find((c) => c.fecha === fecha);
    const [asistente, setAsistente] = useState6(null);
    const [confirmada, setConfirmada] = useState6(false);
    const [original, setOriginal] = useState6(null);
    const [retirosIds, setRetirosIds] = useState6([]);
    const [vuelven, setVuelven] = useState6({});
    const alertaFeriado = useMemo(() => regresantesPorFeriado(data, fecha), [data, fecha]);
    const sinResponder = alertaFeriado.personas.filter((x) => !vuelven[fecha + "|" + x.p.id]).length;
    const dataEf = useMemo(() => {
      const no = new Set(alertaFeriado.personas.filter((x) => vuelven[fecha + "|" + x.p.id] === "no").map((x) => x.p.id));
      if (!no.size) return data;
      return { ...data, personal: data.personal.map((p) => no.has(p.id) ? { ...p, estado: "Ausente", nota: "No vuelve (confirmado)", desde: fecha, hasta: fecha } : p) };
    }, [data, fecha, alertaFeriado, vuelven]);
    const plan = useMemo(() => planificar(dataEf, fecha), [dataEf, fecha]);
    const servDia = (data.servicios || []).filter((x) => x.fecha === fecha && x.estado === "pendiente").sort((a, b) => a.hora.localeCompare(b.hora));
    const abrirAsistente = () => {
      const pre = {};
      (data.permisos || []).filter((x) => x.fecha === fecha && x.slot).forEach((x) => {
        pre[x.id] = x.slot;
      });
      setAsistente({ quitar: [], extras: Array.from({ length: Math.max(0, plan.dif) }, () => ""), especiales: [], prioridades: {}, retiros: [], permisoSlots: pre });
    };
    const slotsAsistente = useMemo(
      () => asistente ? prepararSlots({ quitar: asistente.quitar, extras: asistente.extras, especiales: asistente.especiales }) : [],
      [asistente]
    );
    const prioritarios = data.personal.filter((p) => p.prioridad && presenteEn(p, fecha));
    const faltanQuitar = asistente ? asistente.sinQuitar ? 0 : Math.max(0, -plan.dif) - asistente.quitar.length : 0;
    const extrasOk = asistente ? asistente.extras.every((h) => aMin(h) !== null) : true;
    const especialesOk = asistente ? asistente.especiales.every((s) => s.reemplaza && aMin(s.hora) !== null) : true;
    const retirosOk = asistente ? (asistente.retiros || []).every((r) => r.id && r.slot) : true;
    const permisosDia = useMemo(() => (data.permisos || []).filter((x) => x.fecha === fecha), [data.permisos, fecha]);
    const permisosActivos = permisosDia.filter((pm) => {
      const p = porId[pm.personaId];
      return p && presenteEn(p, fecha);
    });
    const slotValido = (k) => k === "reten" || !!k && slotsAsistente.some((s) => s.key === k && !(s.tipoEsp && s.tipoEsp !== "Otro"));
    const permisosOk = asistente ? permisosActivos.every((pm) => slotValido((asistente.permisoSlots || {})[pm.id])) : true;
    const puedeGenerar = asistente && sinResponder === 0 && faltanQuitar === 0 && extrasOk && especialesOk && retirosOk && permisosOk;
    const setA = (campos) => setAsistente((a) => ({ ...a, ...campos }));
    const armar = () => {
      const deLosPermisos = permisosActivos.filter((pm) => asistente && slotValido((asistente.permisoSlots || {})[pm.id])).map((pm) => ({ id: pm.personaId, slot: asistente.permisoSlots[pm.id], nota: etiquetaPermiso(pm, (porId[pm.personaId].nombre.split(",")[0] || "").trim()) }));
      const ingresoDe = Object.fromEntries(permisosActivos.filter((pm) => pm.tipo === "ingreso").map((pm) => [pm.personaId, pm.hora]));
      const opcionesArmado = asistente ? { ...asistente, retiros: [...asistente.retiros || [], ...deLosPermisos.filter((x) => x.slot !== "reten")], retenForzado: deLosPermisos.filter((x) => x.slot === "reten").map((x) => ({ ...x, desde: ingresoDe[x.id] || "" })) } : {};
      const r = armarCitacion(dataEf, fecha, opcionesArmado);
      setConfirmada(false);
      setOriginal({ filas: r.filas, retenes: r.retenes });
      setRetirosIds([...opcionesArmado.retiros || [], ...opcionesArmado.retenForzado || []].map((x) => x.id).filter(Boolean));
      setAsistente(null);
      setFilas(r.filas);
      setRetenes(r.retenes);
      setAvisos(r.avisos);
      setBase(r.base);
      setArmada(true);
      setTextoCopia("");
      setMsg("");
    };
    const importarRef = useRef2(null);
    const importarExcel = async (file) => {
      if (!file) return;
      try {
        const r = importarCitacion(data, await leerLibroXlsx(file));
        if (!r) {
          setMsg("No reconocí el formato: el Excel tiene que tener columnas Chofer, Portavalor, Custodio 1, Custodio 2 y Horario (como el de Sigestion o el de Weis).");
          return;
        }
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
          ...r.faltan.length ? [`No encontré en Personal a: ${r.faltan.join(" · ")}. Esos lugares quedaron vacíos: completalos a mano.`] : []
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
    const cambiarFila = (lista, setLista, i, campos) => setLista(lista.map((f, k) => k === i ? { ...f, ...campos } : f));
    const forz = useMemo(() => {
      const ids = new Set(retirosIds);
      const tagsFilas = /* @__PURE__ */ new Set();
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
    useEffect4(() => {
      setConfirmada(false);
    }, [filas, retenes, fecha]);
    const probs = armada ? controlar(data, fecha, filas, retenes, forz) : [];
    const [textoExport, setTextoExport] = useState6("");
    const [msgExport, setMsgExport] = useState6("");
    const exportar = (cual) => {
      const { weis, sige, wsp } = matricesExportacion(data, filas, retenes, fecha);
      const m = cual === "weis" ? weis : cual === "wsp" ? wsp : sige;
      const [aa, mm, dd] = String(fecha || "").split("-");
      const sufijo = dd ? ` ${dd}-${mm}-${aa}` : "";
      const nombreArchivo = (cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion WhatsApp" : "citacion Sigestion") + sufijo;
      setMsgExport(`Preparando "${nombreArchivo}.xlsx"...`);
      descargarXlsx(nombreArchivo, cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion" : "Citacion Sigestion", m).then((r) => setMsgExport(r === "declinado" ? `No se guardó "${nombreArchivo}.xlsx" (cancelaste la descarga).` : r === "error" ? "No se pudo descargar el archivo desde acá. Usá el texto de abajo para pegar en Excel." : `Se generó "${nombreArchivo}.xlsx". Si no se descargó, usá el texto de abajo para pegar en Excel.`)).catch(() => setMsgExport("No se pudo generar el archivo desde acá. Usá el texto de abajo para pegar en Excel."));
      setTextoExport(m.map((f) => f.join("	")).join("\n"));
    };
    const guardarCit = () => {
      const nueva = { id: yaGuardada ? yaGuardada.id : uid("cit"), fecha, filas, retenes, snap: tomarFoto(data, fecha) };
      persist((prev) => ({
        ...prev,
        citaciones: [...prev.citaciones.filter((c) => c.fecha !== fecha), nueva].sort((a, b) => a.fecha < b.fecha ? -1 : 1)
      }));
      const nombreCorto = (id) => porId[id] ? porId[id].nombre.trim() : "";
      const usadas = /* @__PURE__ */ new Set();
      const asignados = {};
      (data.servicios || []).filter((x) => x.fecha === fecha && x.estado === "pendiente").forEach((sv) => {
        const n = sv.equipos || 1;
        const porId2 = filas.map((fl, i) => ({ fl, i })).filter(({ fl, i }) => !usadas.has(i) && fl.servId === sv.id);
        const cand = porId2.length ? porId2 : filas.map((fl, i) => ({ fl, i })).filter(({ fl, i }) => !usadas.has(i) && (!sv.hora || fl.hora === sv.hora) && (fl.esp === sv.tipo && sv.comentario && (fl.detalle || "").includes(sv.comentario) || sv.comentario && (fl.detalle || "").includes(sv.comentario)));
        if (cand.length >= 1) {
          cand.slice(0, n).forEach(({ i }) => usadas.add(i));
          asignados[sv.id] = cand.slice(0, n).map(({ fl }) => ({ hora: fl.hora, movil: fl.movil, chofer: nombreCorto(fl.chofer), rec: fl.rec }));
        }
      });
      const pendientesSin = (data.servicios || []).filter((x) => x.fecha === fecha && x.estado === "pendiente" && !asignados[x.id]);
      if (Object.keys(asignados).length) persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((x) => asignados[x.id] ? { ...x, estado: "citacion", asignado: asignados[x.id] } : x) }));
      setConfirmada(true);
      setMsg(`Citación del ${fmtFecha(fecha)} guardada en el historial.` + (Object.keys(asignados).length ? ` ${Object.keys(asignados).length} servicio(s) especial(es) quedaron como "En citación".` : "") + (pendientesSin.length ? ` Atención: ${pendientesSin.length} servicio(s) especial(es) de este día no figuran en la citación y siguen pendientes (${pendientesSin.map((x) => `${TIPO_SERV_TXT(x.tipo)}${x.comentario ? " – " + x.comentario : ""}`).join(", ")}).` : ""));
    };
    const nombreDe = (id) => porId[id] ? porId[id].nombre : "";
    const copiar = () => {
      const lineas = [["Ord", "Móvil", "Horario", "Chofer", "Portavalor", "Custodio 1", "Custodio 2", "Detalle"].join("	")];
      filas.forEach((f, i) => lineas.push([i + 1, f.movil, f.hora, nombreDe(f.chofer), nombreDe(f.portavalor), nombreDe(f.cu1), nombreDe(f.cu2), f.detalle].join("	")));
      if (retenes.length) {
        lineas.push("");
        lineas.push(["RETENES", "", "", "", "", "", "", ""].join("	"));
      }
      retenes.forEach((f, i) => lineas.push(["R" + (i + 1), f.movil, f.hora, nombreDe(f.chofer), nombreDe(f.portavalor), nombreDe(f.cu1), nombreDe(f.cu2), f.detalle || "RETEN"].join("	")));
      setTextoCopia(lineas.join("\n"));
    };
    const opciones = (rol) => data.personal.filter((p) => p.rol === rol).sort((a, b) => a.nombre.localeCompare(b.nombre));
    const CRUCE = { portavalor: ["chofer", "custodio"], custodio: ["chofer", "portavalor"] };
    const CORTO = { chofer: "CH", portavalor: "PV", custodio: "CU" };
    const enRecorrido = new Set(filas.flatMap((f) => [f.chofer, f.portavalor, f.cu1, f.cu2]).filter(Boolean));
    const retenDe = {};
    retenes.forEach((f, k) => [f.chofer, f.portavalor, f.cu1, f.cu2].forEach((id) => {
      if (id) retenDe[id] = k;
    }));
    const opcionesCruce = (rol, actual) => (CRUCE[rol] || []).map((r) => ({
      r,
      lista: data.personal.filter((p) => p.rol === r && (p.id === actual || presenteEn(p, fecha) && !enRecorrido.has(p.id))).sort((a, b) => a.nombre.localeCompare(b.nombre))
    })).filter((g) => g.lista.length);
    const elegirCruzado = (lista, setLista, i, campo, id) => {
      const esR = setLista === setRetenes;
      const sacar = (f, k) => {
        const g = { ...f };
        ["chofer", "portavalor", "cu1", "cu2"].forEach((c) => {
          if (g[c] === id && !(esR && k === i && c === campo)) g[c] = "";
        });
        return g;
      };
      if (esR) setRetenes(retenes.map((f, k) => {
        const g = sacar(f, k);
        if (k === i) g[campo] = id;
        return g;
      }));
      else {
        cambiarFila(lista, setLista, i, { [campo]: id });
        if (retenDe[id] !== void 0) setRetenes(retenes.map(sacar));
      }
    };
    const unidadPropia = (choferId) => choferId ? data.flota.find((u) => u.choferId === choferId) : null;
    const conOtraUnidad = (f) => {
      const propia = unidadPropia(f.chofer);
      return !!(propia && f.movil && propia.numero !== f.movil);
    };
    const elegirChofer = (lista, setLista, i, id) => {
      const enReten = setLista === setRetenes;
      const vieja = lista[i].movil;
      const propia = unidadPropia(id);
      if (!id || !propia || !operativaEn(propia, fecha) || propia.numero === vieja) return cambiarFila(lista, setLista, i, { chofer: id });
      const nueva = propia.numero;
      let otra = null;
      const pasar = (arr, esR) => arr.map((f, k) => {
        if (esR === enReten && k === i) return { ...f, chofer: id, movil: nueva };
        if (f.movil === nueva) {
          otra = (esR ? "retén de las " : "recorrido de las ") + f.hora;
          return { ...f, movil: vieja };
        }
        return f;
      });
      setFilas(pasar(filas, false));
      setRetenes(pasar(retenes, true));
      const p = porId[id];
      setMsg(`${p ? p.nombre.trim() : "El chofer"} sale con su móvil ${nueva}` + (otra ? ` (estaba en el ${otra}, que ahora queda con el ${vieja || "sin móvil"}).` : "."));
    };
    const [cambio, setCambio] = useState6(null);
    const contexto = useMemo(() => {
      const previas = data.citaciones.filter((c) => c.fecha < fecha).sort((a, b) => a.fecha < b.fecha ? 1 : -1);
      const ayer = previas[0] && previas[0].fecha === diaHabilAnterior(fecha) ? previas[0] : null;
      const horaAyer = {};
      if (ayer) ayer.filas.forEach((f) => {
        const m = aMin(f.hora);
        [f.chofer, f.portavalor, f.cu1, f.cu2].filter(Boolean).forEach((id) => {
          if (m !== null) horaAyer[id] = m;
        });
      });
      const lunes = inicioSemana(fecha);
      const retenSemana = /* @__PURE__ */ new Set();
      data.citaciones.filter((c) => c.fecha >= lunes && c.fecha < fecha).forEach((c) => c.retenes.forEach((r) => [r.chofer, r.portavalor, r.cu1, r.cu2].filter(Boolean).forEach((id) => retenSemana.add(id))));
      return { horaAyer, retenSemana, esLunes: (/* @__PURE__ */ new Date(fecha + "T00:00:00")).getDay() === 1 };
    }, [data.citaciones, fecha]);
    const camposDeRol = (rol) => rol === "custodio" ? ["cu1", "cu2"] : [rol];
    const avisosPara = (p, destino) => {
      const out = [];
      if (!p) return out;
      if (!presenteEn(p, fecha)) out.push({ t: `está ${p.estado.toLowerCase()}`, grave: true });
      if (destino.reten) {
        if (contexto.retenSemana.has(p.id) && !p.retenFijo) out.push({ t: "ya fue retén esta semana" });
      } else {
        const m = aMin(destino.hora);
        const fe = franjaEfectiva(p, data, fecha);
        if (!destino.esp && fe && m !== null && fe !== franjaDeHora(destino.hora)) out.push({ t: `es de la franja ${fe}` });
        if (!destino.esp && !contexto.esLunes && m !== null && contexto.horaAyer[p.id] !== void 0 && Math.abs(m - contexto.horaAyer[p.id]) > MAX_DIF_MIN) out.push({ t: "más de 2 hs respecto de ayer" });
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
        const id = f[c];
        if (!id || pX && id === pX.id) return;
        const Y = porId[id];
        if (!Y) return;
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
        if (A.esR === esR && A.k === k) g = { ...g, [A.c]: idB, ...esChofer ? { movil: movB } : {} };
        if (B.esR === esR && B.k === k) g = { ...g, [B.c]: idA, ...esChofer ? { movil: movA } : {} };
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
      return /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1" }, /* @__PURE__ */ React.createElement(
        "select",
        {
          value: v,
          onChange: (e) => {
            const nv = e.target.value;
            const q = porId[nv];
            if (campo === "chofer") elegirChofer(lista, setLista, i, nv);
            else if (q && q.rol !== rol) elegirCruzado(lista, setLista, i, campo, nv);
            else cambiarFila(lista, setLista, i, { [campo]: nv });
          },
          className: `w-full min-w-[9.5rem] rounded border px-1 py-0.5 text-xs ${malo ? "border-red-400 bg-red-50 text-red-700" : otraUb ? "border-orange-500 bg-orange-100 font-bold text-orange-900" : p && p.prioridad ? "border-violet-400 bg-violet-100 font-semibold text-violet-900" : "border-slate-300 bg-white"}`,
          title: otraUb ? `Sale con el móvil ${lista[i].movil}; su unidad es la ${propia.numero}` : p && p.prioridad ? "Team A" : void 0
        },
        /* @__PURE__ */ React.createElement("option", { value: "" }, "—"),
        opciones(rol).map((o) => /* @__PURE__ */ React.createElement("option", { key: o.id, value: o.id }, o.nombre, !presenteEn(o, fecha) ? ` (${o.estado})` : "")),
        opcionesCruce(rol, v).map((g) => /* @__PURE__ */ React.createElement("optgroup", { key: g.r, label: `${(ROLES.find((r) => r.key === g.r) || {}).label} (como ${(ROLES.find((r) => r.key === rol) || {}).uno.toLowerCase()})` }, g.lista.map((o) => /* @__PURE__ */ React.createElement("option", { key: o.id, value: o.id }, o.nombre, " (", CORTO[g.r], o.id !== v && retenDe[o.id] !== void 0 ? ` · retén Z${retenDe[o.id] + 1}` : "", ")"))))
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          onClick: () => setCambio({ esReten: setLista === setRetenes, i, campo, rol }),
          title: `Cambiar ${p ? p.nombre.trim() : "este lugar"} por otro ${(ROLES.find((r) => r.key === rol) || {}).uno.toLowerCase()} de la citación`,
          "aria-label": "Cambiar por otra persona",
          className: "shrink-0 rounded border border-slate-300 bg-white px-1 text-xs font-bold leading-5 text-slate-600 hover:border-sky-600 hover:bg-sky-50 hover:text-sky-800"
        },
        "⇄"
      ), p && p.rol !== rol && /* @__PURE__ */ React.createElement("span", { className: "whitespace-nowrap rounded bg-slate-700 px-1 text-[10px] font-extrabold leading-4 text-white", title: `${p.nombre.trim()} es ${(ROLES.find((r) => r.key === p.rol) || {}).uno.toLowerCase()} y cubre de ${(ROLES.find((r) => r.key === rol) || {}).uno.toLowerCase()}` }, CORTO[p.rol]), otraUb && /* @__PURE__ */ React.createElement("span", { className: "whitespace-nowrap rounded bg-orange-500 px-1 text-[10px] font-extrabold leading-4 text-white", title: `Su unidad es la ${propia.numero}` }, "UB ", propia.numero), p && especialDe(p, fecha) && /* @__PURE__ */ React.createElement(EtiquetaEsp, { valor: especialDe(p, fecha) }));
    };
    const ventanaCambio = () => {
      if (!cambio) return null;
      const origen = (cambio.esReten ? retenes : filas)[cambio.i];
      if (!origen) return null;
      const pX = porId[origen[cambio.campo]];
      const rolTxt = (ROLES.find((r) => r.key === cambio.rol) || {}).uno.toLowerCase();
      const cands = candidatosCambio();
      const grupo = (esR) => cands.filter((c) => c.esR === esR);
      const Fila = ({ c }) => /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => hacerCambio(c), className: `flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded border px-2 py-1.5 text-left text-xs hover:border-sky-600 hover:bg-sky-50 ${c.grave ? "border-red-200 bg-red-50/40" : c.nAv ? "border-amber-200 bg-white" : "border-emerald-300 bg-emerald-50/50"}` }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-slate-900" }, c.Y.nombre.trim()), c.Y.prioridad && /* @__PURE__ */ React.createElement("span", { className: "rounded bg-violet-100 px-1 text-[10px] font-semibold text-violet-900" }, "Team A"), /* @__PURE__ */ React.createElement("span", { className: "text-slate-500" }, c.esR ? "retén" : `recorrido ${c.fila.rec || ""}`, " · ", c.fila.hora, cambio.rol === "chofer" && c.fila.movil ? ` · móvil ${c.fila.movil}` : ""), !c.nAv && /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-emerald-700" }, "✓ cumple las reglas"), c.avY.map((a, k) => /* @__PURE__ */ React.createElement("span", { key: "y" + k, className: `rounded px-1 text-[10px] font-semibold ${a.grave ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}` }, c.Y.nombre.split(",")[0].trim(), ": ", a.t)), c.avX.map((a, k) => /* @__PURE__ */ React.createElement("span", { key: "x" + k, className: `rounded px-1 text-[10px] font-semibold ${a.grave ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}` }, pX ? pX.nombre.split(",")[0].trim() : "", ": ", a.t)));
      return /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-16", onClick: () => setCambio(null), role: "dialog", "aria-label": "Cambiar persona" }, /* @__PURE__ */ React.createElement("div", { className: "w-full max-w-xl rounded-lg bg-white p-4 shadow-xl", onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex items-start justify-between gap-2" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "text-sm font-bold text-slate-900" }, "Cambiar a ", pX ? pX.nombre.trim() : "este lugar vacío"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-slate-600" }, rolTxt, " · ", cambio.esReten ? "retén" : `recorrido ${origen.rec || ""}`, " · ", origen.hora, origen.esp ? ` · servicio ${origen.esp}` : "", ". Elegí por quién:")), /* @__PURE__ */ React.createElement("button", { onClick: () => setCambio(null), className: "rounded p-1 text-slate-500 hover:text-slate-900", "aria-label": "Cerrar" }, /* @__PURE__ */ React.createElement(X, { size: 16 }))), !cands.length && /* @__PURE__ */ React.createElement("p", { className: "rounded border border-dashed border-slate-300 p-3 text-center text-xs text-slate-600" }, "No hay otros ", rolTxt === "chofer" ? "choferes" : rolTxt + "es", " en la citación para cambiar. Usá el desplegable para poner a alguien que no está."), grupo(true).length > 0 && /* @__PURE__ */ React.createElement("p", { className: "mb-1 mt-2 text-[11px] font-bold uppercase tracking-wider text-slate-600" }, "De retén (", grupo(true).length, ")"), /* @__PURE__ */ React.createElement("div", { className: "space-y-1" }, grupo(true).map((c) => /* @__PURE__ */ React.createElement(Fila, { key: "r" + c.k + c.c, c }))), grupo(false).length > 0 && /* @__PURE__ */ React.createElement("p", { className: "mb-1 mt-3 text-[11px] font-bold uppercase tracking-wider text-slate-600" }, "En otros recorridos: se intercambian (", grupo(false).length, ")"), /* @__PURE__ */ React.createElement("div", { className: "max-h-72 space-y-1 overflow-y-auto pr-1" }, grupo(false).map((c) => /* @__PURE__ */ React.createElement(Fila, { key: "f" + c.k + c.c, c }))), /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-[11px] text-slate-500" }, "Verde: no rompe ninguna regla. Ámbar: rompe alguna (se puede igual y queda marcado como cambio tuyo). Rojo: no está presente o no está habilitado.", cambio.rol === "chofer" ? " Los choferes se cambian cada uno con su móvil." : "")));
    };
    const tabla = (lista, setLista, esReten) => /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Ord"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Móvil"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Horario"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Chofer"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Portavalor"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Custodio 1"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Custodio 2"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Detalle"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, lista.map((f, i) => {
      const fr = franjaDe(f.hora);
      const cambioFranja = !esReten && i > 0 && fr !== franjaDe(lista[i - 1].hora);
      const tinte = esReten ? "bg-yellow-50" : fr % 2 === 1 ? "bg-slate-50" : "bg-white";
      return /* @__PURE__ */ React.createElement("tr", { key: i, className: `border-b border-slate-100 last:border-0 ${tinte} ${cambioFranja ? "border-t-2 border-t-slate-400" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1 text-xs text-slate-500" }, esReten ? "Z" + (i + 1) : "Ruta " + numerosRuta(lista)[i]), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1" }, /* @__PURE__ */ React.createElement("select", { value: f.movil, onChange: (e) => cambiarFila(lista, setLista, i, { movil: e.target.value }), className: `w-20 rounded border px-1 py-0.5 text-xs ${conOtraUnidad(f) ? "border-orange-500 bg-orange-100 font-bold text-orange-900" : "border-slate-300 bg-white"}` }, /* @__PURE__ */ React.createElement("option", { value: "" }, "—"), [...data.flota].sort((a, b) => a.numero.localeCompare(b.numero, void 0, { numeric: true })).map((u) => /* @__PURE__ */ React.createElement("option", { key: u.id, value: u.numero }, u.numero, !operativaEn(u, fecha) ? ` (${u.estado})` : ""))), /* @__PURE__ */ React.createElement(EtiquetaEsp, { valor: (data.flota.find((u) => u.numero === f.movil) || {}).especial }))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: f.hora, onChange: (e) => cambiarFila(lista, setLista, i, { hora: e.target.value }), className: "w-16 rounded border border-slate-300 px-1 py-0.5 text-center text-xs", placeholder: "06:00" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celdaPersona(lista, setLista, i, "chofer", "chofer")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celdaPersona(lista, setLista, i, "portavalor", "portavalor")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celdaPersona(lista, setLista, i, "cu1", "custodio")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celdaPersona(lista, setLista, i, "cu2", "custodio")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: f.detalle, onChange: (e) => cambiarFila(lista, setLista, i, { detalle: e.target.value }), className: "w-24 rounded border border-slate-200 px-1 py-0.5 text-xs", placeholder: "ATM, etc." })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => {
        setLista(lista.filter((_, k) => k !== i));
        setOriginal((o) => o ? { ...o, [esReten ? "retenes" : "filas"]: o[esReten ? "retenes" : "filas"].filter((_, k) => k !== i) } : o);
      }, className: "rounded p-1 text-slate-400 hover:text-red-600", title: "Quitar fila" }, /* @__PURE__ */ React.createElement(X, { size: 13 }))));
    }))));
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "mb-3 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", { className: "mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Citación para el día"), /* @__PURE__ */ React.createElement("input", { type: "date", value: fecha, onChange: (e) => setFecha(e.target.value), className: inputCls }), FERIADOS[fecha] && /* @__PURE__ */ React.createElement("span", { className: "rounded bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800" }, fmtFecha(fecha), " es feriado (", FERIADOS[fecha], '): la citación se arma en la solapa "Sábados y feriados".')), /* @__PURE__ */ React.createElement("button", { onClick: abrirAsistente, className: "rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900" }, "Armar citación"), /* @__PURE__ */ React.createElement("button", { onClick: enBlanco, className: "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50" }, "Planilla en blanco"), /* @__PURE__ */ React.createElement("button", { onClick: () => importarRef.current && importarRef.current.click(), className: "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50", title: "Cargar una citación armada a mano (Excel de Sigestion o de Weis)" }, "Importar citación desde Excel"), /* @__PURE__ */ React.createElement("input", { ref: importarRef, type: "file", accept: ".xlsx", style: { display: "none" }, onChange: (e) => importarExcel(e.target.files && e.target.files[0]) }), yaGuardada && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-sky-800" }, "Ya hay una citación guardada para este día; si guardás, la reemplaza."), !armada && msg && /* @__PURE__ */ React.createElement("span", { className: "text-xs font-semibold text-red-700" }, msg)), asistente && /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded-lg border-2 border-slate-700 bg-white p-3 text-sm" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-sm font-bold" }, "Antes de armar la citación del ", fmtFecha(fecha)), alertaFeriado.personas.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border-2 border-amber-500 bg-amber-50 p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold text-amber-900" }, "⚠ Aviso por feriado (", alertaFeriado.feriados.map((f) => fmtFecha(f.fecha) + " " + f.nombre).join(", "), "): estas personas terminaron su ausencia o vacaciones y su regreso cae el ", fmtFecha(fecha), ". Confirmá si vuelven."), /* @__PURE__ */ React.createElement("div", { className: "space-y-1" }, alertaFeriado.personas.map((x) => {
      const k = fecha + "|" + x.p.id;
      const v = vuelven[k];
      return /* @__PURE__ */ React.createElement("div", { key: x.p.id, className: "flex flex-wrap items-center gap-2 text-xs" }, /* @__PURE__ */ React.createElement("span", { className: "min-w-[14rem] font-semibold" }, x.p.nombre, " ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-600" }, "(", x.p.codigo, x.estado ? " · " + x.estado : "", " hasta ", fmtFecha(x.hasta), ")")), /* @__PURE__ */ React.createElement("button", { onClick: () => setVuelven({ ...vuelven, [k]: "si" }), className: "rounded border px-2 py-0.5 font-semibold " + (v === "si" ? "border-emerald-600 bg-emerald-600 text-white" : "border-emerald-300 bg-white text-emerald-700") }, "Vuelve"), /* @__PURE__ */ React.createElement("button", { onClick: () => setVuelven({ ...vuelven, [k]: "no" }), className: "rounded border px-2 py-0.5 font-semibold " + (v === "no" ? "border-red-600 bg-red-600 text-white" : "border-red-300 bg-white text-red-700") }, "No vuelve"));
    })), sinResponder > 0 && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-[11px] font-semibold text-amber-900" }, "Falta responder ", sinResponder, " para poder armar la citación.")), /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-xs text-slate-700" }, "Presentes: ", plan.nCh, " choferes · ", plan.nPv, " portavalores · ", plan.nCu, " custodios · ", plan.uOp, " unidades operativas. Dejando 2 choferes, 2 portavalores y 2 custodios de retén alcanza para ", /* @__PURE__ */ React.createElement("b", null, plan.R, " recorridos"), " (la base es de ", plan.base, ").", plan.sinFranja > 0 && /* @__PURE__ */ React.createElement("span", { className: "text-amber-800" }, " ", plan.sinFranja, " presente(s) sin franja cargada (ver Personal).")), /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex flex-wrap gap-2 text-[11px]" }, plan.porFranja.map((x) => /* @__PURE__ */ React.createElement("span", { key: x.f, className: "rounded border border-slate-200 bg-slate-50 px-2 py-1" }, /* @__PURE__ */ React.createElement("b", null, "Franja ", x.f), ": ", x.ch, " CH · ", x.pv, " PV · ", x.cu, " CU · ", x.rec, " recorridos base"))), (() => {
      const N0 = plan.base + Math.max(1, (asistente.extras || []).length);
      const filas2 = Array.from({ length: N0 - plan.base + 4 }, (_, k) => k).map((k) => {
        const n = N0 - k;
        return { k, n, ch: plan.nCh - plan.fijoCh - n, pv: plan.nPv - plan.fijoPv - n, cu: plan.nCu - plan.fijoCu - 2 * n, un: plan.uOp - n };
      }).filter((x) => x.n >= 0);
      const celda = (v) => /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center font-bold " + (v >= 2 ? "text-emerald-700" : v >= 0 ? "text-amber-700" : "text-red-700") }, v >= 0 ? v : "faltan " + -v);
      return /* @__PURE__ */ React.createElement("div", { className: "mb-3 overflow-x-auto rounded border border-slate-200 bg-slate-50 p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold" }, "Retenes que quedarían según cuántos recorridos se agreguen o se saquen (mínimo 2 de cada categoría; con 3 o más en las tres te propongo agregar uno)"), /* @__PURE__ */ React.createElement("table", { className: "text-xs" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "text-slate-600" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1 text-left" }, "Recorridos"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Choferes"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Portavalores"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Custodios"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Unidades libres"))), /* @__PURE__ */ React.createElement("tbody", null, filas2.map((x) => /* @__PURE__ */ React.createElement("tr", { key: x.k, className: "border-t border-slate-200" }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-semibold" }, x.n, " ", x.n === plan.base ? "(base)" : x.n > plan.base ? "(agrego " + (x.n - plan.base) + ")" : "(saco " + (plan.base - x.n) + ")"), celda(x.ch), celda(x.pv), celda(x.cu), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center text-slate-700" }, x.un >= 0 ? x.un : "faltan " + -x.un))))), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-[11px] text-slate-500" }, "Cada recorrido usa 1 chofer, 1 portavalor y 2 custodios; lo que sobra queda de retén.", plan.fijoCh + plan.fijoPv + plan.fijoCu > 0 ? ` No incluye a ${plan.fijoCh + plan.fijoPv + plan.fijoCu} persona(s) de retén fijo (${plan.fijoCh} chofer, ${plan.fijoPv} portavalor, ${plan.fijoCu} custodio), que no cuentan para el mínimo.` : "", " Verde = 2 o más, naranja = menos de 2, rojo = no alcanza para los recorridos."));
    })(), plan.dif < 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border border-amber-300 bg-amber-50 p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold text-amber-900" }, "Alcanza para ", -plan.dif, " recorrido(s) menos. Elegí cuáles quitar (", asistente.quitar.length, " de ", -plan.dif, ")", plan.limita.length ? " — limita: " + plan.limita.join(", ") : "", ":"), /* @__PURE__ */ React.createElement("label", { className: "mb-2 flex cursor-pointer items-start gap-2 rounded border border-red-300 bg-white p-2 text-xs font-semibold text-red-800" }, /* @__PURE__ */ React.createElement("input", { type: "checkbox", className: "mt-0.5", checked: !!asistente.sinQuitar, onChange: (e) => setA({ sinQuitar: e.target.checked, quitar: e.target.checked ? [] : asistente.quitar }) }), /* @__PURE__ */ React.createElement("span", null, "Avanzar sin quitar recorridos, aunque no se cumpla el mínimo de 2 retenes por categoría. Los retenes quedan con lo que sobre (puede ser menos de 2 o ninguno)", (() => {
      const m = Math.min(plan.nCh - plan.fijoCh, plan.nPv - plan.fijoPv, Math.floor((plan.nCu - plan.fijoCu) / 2), plan.uOp);
      return m < plan.base ? ". OJO: ni siquiera sin retén alcanza para los " + plan.base + " recorridos (máximo " + m + "): algunos quedarán incompletos" : "";
    })(), ".")), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-1 " + (asistente.sinQuitar ? "pointer-events-none opacity-40" : "") }, RECORRIDOS_BASE.map(([n, h]) => {
      const on = asistente.quitar.includes(String(n));
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          key: n,
          onClick: () => setA({ quitar: on ? asistente.quitar.filter((x) => x !== String(n)) : asistente.quitar.length < -plan.dif ? [...asistente.quitar, String(n)] : asistente.quitar }),
          className: `rounded border px-2 py-0.5 text-xs font-semibold ${on ? "border-red-500 bg-red-100 text-red-800 line-through" : "border-slate-300 bg-white"}`
        },
        n,
        " · ",
        h
      );
    }))), plan.dif > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border border-sky-300 bg-sky-50 p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold text-sky-900" }, "Quedan 3 o más de retén en choferes, portavalores y custodios: podés agregar ", plan.dif, " recorrido", plan.dif > 1 ? "s" : "", ". ¿En qué horario va cada uno? (queda en la franja de ese horario). Si no lo querés agregar, sacalo con la ✕."), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, asistente.extras.map((h, i) => /* @__PURE__ */ React.createElement("label", { key: i, className: "flex items-center gap-1 text-xs" }, "Adicional ", i + 1, /* @__PURE__ */ React.createElement("select", { value: h, onChange: (e) => setA({ extras: asistente.extras.map((x, k) => k === i ? e.target.value : x) }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Horario…"), HORAS_OPCIONES.map((x) => /* @__PURE__ */ React.createElement("option", { key: x, value: x }, x))), h && aMin(h) !== null && /* @__PURE__ */ React.createElement("span", { className: "text-slate-500" }, "franja ", franjaDeHora(h)), /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setA({ extras: asistente.extras.filter((_, k) => k !== i) }), title: "No agregar este recorrido", className: "rounded p-0.5 text-slate-400 hover:text-red-600" }, /* @__PURE__ */ React.createElement(X, { size: 12 })))), !asistente.extras.length && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-slate-600" }, "No se agrega ningún recorrido."), asistente.extras.length < plan.dif && /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => setA({ extras: [...asistente.extras, ""] }), className: "text-xs text-blue-600 underline" }, "+ Volver a agregar"))), servDia.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border-2 border-indigo-500 bg-white p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold text-indigo-900" }, "Tenés ", servDia.length, " servicio", servDia.length > 1 ? "s" : "", " especial", servDia.length > 1 ? "es" : "", " cargado", servDia.length > 1 ? "s" : "", " para el ", fmtFecha(fecha), ". ¿Lo", servDia.length > 1 ? "s" : "", " agrego a la citación? Si decís que sí, abajo elegís en qué recorrido va."), servDia.map((sv) => {
      const dentro = asistente.especiales.some((x) => x.servId === sv.id);
      const dijoNo = (asistente.servNo || []).includes(sv.id);
      return /* @__PURE__ */ React.createElement("div", { key: sv.id, className: "mb-1 flex flex-wrap items-center gap-2 text-xs" }, /* @__PURE__ */ React.createElement("span", { className: "rounded bg-indigo-100 px-1.5 py-0.5 font-bold text-indigo-900" }, TIPO_SERV_TXT(sv.tipo)), (sv.equipos || 1) > 1 && /* @__PURE__ */ React.createElement("span", null, sv.equipos, " equipos"), /* @__PURE__ */ React.createElement("span", { className: "text-slate-700" }, sv.comentario || "Sin comentario"), dentro ? /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-emerald-700" }, "✓ Agregado") : dijoNo ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "text-slate-500" }, "Queda pendiente"), /* @__PURE__ */ React.createElement("button", { onClick: () => setA({ servNo: (asistente.servNo || []).filter((x) => x !== sv.id) }), className: "text-blue-600 underline" }, "Cambiar")) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { onClick: () => setA({ especiales: [...asistente.especiales, ...Array.from({ length: sv.equipos || 1 }, () => ({ tipo: sv.tipo, hora: sv.hora || "", detalle: sv.comentario || "", servId: sv.id }))] }), className: "rounded bg-indigo-700 px-2 py-0.5 font-semibold text-white" }, "Sí, agregar"), /* @__PURE__ */ React.createElement("button", { onClick: () => setA({ servNo: [...asistente.servNo || [], sv.id] }), className: "rounded border border-slate-300 bg-white px-2 py-0.5" }, "Ahora no")));
    })), /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border border-indigo-200 bg-indigo-50 p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold text-indigo-900" }, "Servicios especiales de este día (opcional)"), /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] text-indigo-900/80" }, 'EZE, AEP y E+A usan unidad y 4 personas habilitadas para ese destino (se prioriza la franja del horario, si no hay se trae la más cercana). "Otro" es un cliente en especial y no pide habilitación. Elegí en qué recorrido va (toma su horario) o si sale como equipo adicional en otro horario.'), asistente.especiales.map((s, i) => /* @__PURE__ */ React.createElement("div", { key: i, className: `mb-1 flex flex-wrap items-center gap-1 ${!s.reemplaza ? "rounded bg-amber-50 p-1" : ""}` }, s.servId && /* @__PURE__ */ React.createElement("span", { className: "rounded bg-indigo-100 px-1 text-[10px] font-bold text-indigo-900", title: "Viene de la solapa Servicios especiales" }, "CARGADO"), /* @__PURE__ */ React.createElement("select", { value: s.tipo, onChange: (e) => setA({ especiales: asistente.especiales.map((x, k) => k === i ? { ...x, tipo: e.target.value } : x) }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold" }, TIPOS_SERVICIO.map((x) => /* @__PURE__ */ React.createElement("option", { key: x, value: x }, x))), /* @__PURE__ */ React.createElement("input", { value: s.detalle, onChange: (e) => setA({ especiales: asistente.especiales.map((x, k) => k === i ? { ...x, detalle: e.target.value } : x) }), placeholder: "Detalle / cliente (opc.)", className: "w-44 rounded border border-slate-300 px-1 py-0.5 text-xs" }), /* @__PURE__ */ React.createElement(
      "select",
      {
        "aria-label": "En qué recorrido va",
        value: s.reemplaza || "",
        onChange: (e) => {
          const v = e.target.value;
          const rb = RECORRIDOS_BASE.find(([n]) => "r" + n === v);
          setA({ especiales: asistente.especiales.map((x, k) => k === i ? { ...x, reemplaza: v, hora: rb ? rb[1] : v === "ninguno" ? x.reemplaza === "ninguno" ? x.hora : "" : "" } : x) });
        },
        className: `rounded border px-1 py-0.5 text-xs font-semibold ${!s.reemplaza ? "border-amber-500 bg-amber-50 text-amber-900" : "border-slate-300 bg-white"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "¿En qué recorrido lo pongo?"),
      RECORRIDOS_BASE.filter(([n]) => !asistente.quitar.map(String).includes(String(n))).filter(([n]) => !asistente.especiales.some((x, k) => k !== i && x.reemplaza === "r" + n)).map(([n, h]) => /* @__PURE__ */ React.createElement("option", { key: n, value: "r" + n }, "Recorrido ", n, " · ", h)),
      /* @__PURE__ */ React.createElement("option", { value: "ninguno" }, "Equipo adicional (otro horario)")
    ), s.reemplaza === "ninguno" && /* @__PURE__ */ React.createElement("input", { "aria-label": "Horario del equipo adicional", type: "time", value: s.hora, onChange: (e) => setA({ especiales: asistente.especiales.map((x, k) => k === i ? { ...x, hora: e.target.value } : x) }), className: `w-24 rounded border px-1 py-0.5 text-xs ${aMin(s.hora) === null ? "border-amber-500 bg-amber-50" : "border-slate-300 bg-white"}` }), /* @__PURE__ */ React.createElement("button", { onClick: () => setA({ especiales: asistente.especiales.filter((_, k) => k !== i) }), className: "rounded p-1 text-slate-500 hover:text-red-600" }, /* @__PURE__ */ React.createElement(X, { size: 13 })))), /* @__PURE__ */ React.createElement("button", { onClick: () => setA({ especiales: [...asistente.especiales, { tipo: "EZE", hora: "", detalle: "" }] }), className: "text-xs text-blue-600 underline" }, "+ Agregar servicio especial")), prioritarios.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700" }, /* @__PURE__ */ React.createElement("b", null, "Team A (", prioritarios.length, " presentes):"), " armo recorridos solo con Team A y otros solo con el resto; los horarios y los equipos los pongo con los criterios de siempre (franja, 2 hs, rotación). Si para cumplir otro criterio (rotación, 2 hs, franja) hay que mezclarlos con gente que no es Team A, lo hago."), permisosDia.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border-2 border-rose-400 bg-rose-50 p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold text-rose-900" }, "Permisos de este día (salida temprana o ingreso tarde): ¿en qué recorrido los pongo?"), permisosDia.map((pm) => {
      const p = porId[pm.personaId];
      if (!p) return null;
      const disponible = presenteEn(p, fecha);
      const fp = franjaEfectiva(p, data, fecha);
      const opciones2 = slotsAsistente.filter((s) => !(s.tipoEsp && s.tipoEsp !== "Otro"));
      return /* @__PURE__ */ React.createElement("div", { key: pm.id, className: "mb-1 flex flex-wrap items-center gap-2 text-xs" }, /* @__PURE__ */ React.createElement("span", { className: "w-64 font-semibold" }, p.nombre, " ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-600" }, "(", (ROLES.find((r) => r.key === p.rol) || {}).corto, fp ? ", F" + fp : "", ") ", pm.tipo === "ingreso" ? "ingresa" : "sale", " ", pm.hora)), disponible ? /* @__PURE__ */ React.createElement("select", { value: slotValido((asistente.permisoSlots || {})[pm.id]) ? asistente.permisoSlots[pm.id] : "", onChange: (e) => setA({ permisoSlots: { ...asistente.permisoSlots || {}, [pm.id]: e.target.value } }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Elegir recorrido…"), /* @__PURE__ */ React.createElement("option", { value: "reten" }, "Retén"), opciones2.map((s) => /* @__PURE__ */ React.createElement("option", { key: s.key, value: s.key }, s.rec ? "Recorrido " + s.rec : "Adicional", " · ", s.hora, fp && s.franja === fp ? " (su franja)" : "", pm.tipo === "ingreso" && aMin(s.hora) < aMin(pm.hora) ? " (antes de su ingreso)" : ""))) : /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-red-700" }, "Ese día figura ", p.estado.toLowerCase(), ": no se cita."), pm.nota && /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-slate-500" }, pm.nota));
    })), /* @__PURE__ */ React.createElement("div", { className: "mb-3 rounded border border-rose-200 bg-rose-50 p-2" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs font-bold text-rose-900" }, "Otras personas que se tienen que retirar antes (opcional, solo para este armado)"), /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] text-rose-900/80" }, "Elegí la persona y el recorrido donde la pongo. Ese lugar queda fijo y el resto se arma alrededor."), (asistente.retiros || []).map((rt, i) => {
      const p = data.personal.find((x) => x.id === rt.id);
      const opciones2 = slotsAsistente.filter((s) => !(s.tipoEsp && s.tipoEsp !== "Otro"));
      return /* @__PURE__ */ React.createElement("div", { key: i, className: "mb-1 flex flex-wrap items-center gap-1" }, /* @__PURE__ */ React.createElement(
        "select",
        {
          value: rt.id,
          onChange: (e) => {
            const per = data.personal.find((x) => x.id === e.target.value);
            const fp = per ? franjaEfectiva(per, data, fecha) : 0;
            const primero = opciones2.find((s) => s.franja === fp) || opciones2[0];
            setA({ retiros: asistente.retiros.map((x, k) => k === i ? { id: e.target.value, slot: primero ? primero.key : "" } : x) });
          },
          className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs"
        },
        /* @__PURE__ */ React.createElement("option", { value: "" }, "Elegir persona…"),
        ROLES.map((r) => /* @__PURE__ */ React.createElement("optgroup", { key: r.key, label: r.label }, data.personal.filter((x) => x.rol === r.key && presenteEn(x, fecha)).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((x) => /* @__PURE__ */ React.createElement("option", { key: x.id, value: x.id }, x.nombre))))
      ), /* @__PURE__ */ React.createElement("select", { value: rt.slot, onChange: (e) => setA({ retiros: asistente.retiros.map((x, k) => k === i ? { ...x, slot: e.target.value } : x) }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Recorrido…"), opciones2.map((s) => /* @__PURE__ */ React.createElement("option", { key: s.key, value: s.key }, s.rec ? "Recorrido " + s.rec : "Adicional", " · ", s.hora))), p && /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-slate-500" }, ROLES.find((r) => r.key === p.rol).corto, franjaEfectiva(p, data, fecha) ? " · franja " + franjaEfectiva(p, data, fecha) : ""), /* @__PURE__ */ React.createElement("button", { onClick: () => setA({ retiros: asistente.retiros.filter((_, k) => k !== i) }), className: "rounded p-1 text-slate-500 hover:text-red-600" }, /* @__PURE__ */ React.createElement(X, { size: 13 })));
    }), /* @__PURE__ */ React.createElement("button", { onClick: () => setA({ retiros: [...asistente.retiros || [], { id: "", slot: "" }] }), className: "text-xs text-blue-600 underline" }, "+ Agregar persona que se retira antes")), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: armar, disabled: !puedeGenerar, className: "rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40" }, "Generar citación"), /* @__PURE__ */ React.createElement("button", { onClick: () => setAsistente(null), className: "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50" }, "Cancelar"), faltanQuitar > 0 && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-amber-800" }, "Elegí ", faltanQuitar, " recorrido(s) más para quitar."), !extrasOk && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-amber-800" }, "Completá el horario de los adicionales (HH:MM)."), !permisosOk && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-amber-800" }, "Elegí el recorrido de cada permiso del día (si sacaste el recorrido que tenía cargado, elegí otro)."), !retirosOk && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-amber-800" }, "Completá persona y recorrido de los que se retiran antes."), !especialesOk && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-amber-800" }, "Elegí en qué recorrido va cada servicio especial (si es equipo adicional, poné el horario)."))), !armada && !asistente && /* @__PURE__ */ React.createElement("p", { className: "rounded-md border border-dashed border-slate-300 bg-white/60 p-6 text-center text-sm text-slate-700" }, "Antes de armar, revisá en ", /* @__PURE__ */ React.createElement("b", null, "Personal"), " y ", /* @__PURE__ */ React.createElement("b", null, "Unidades"), ' quiénes están ausentes y qué unidades no salen. Después elegí la fecha y apretá "Armar citación".'), armada && /* @__PURE__ */ React.createElement(React.Fragment, null, base && /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs text-slate-600" }, "Armada tomando como base la citación del ", fmtFecha(base), "."), avisos.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-2 rounded-md border border-sky-300 bg-sky-50 p-2 text-xs text-sky-900" }, avisos.map((a, i) => /* @__PURE__ */ React.createElement("p", { key: i }, "• ", a))), probs.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-2 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-800" }, /* @__PURE__ */ React.createElement("p", { className: "mb-0.5 flex items-center gap-1 font-bold" }, /* @__PURE__ */ React.createElement(AlertTriangle, { size: 12 }), " Revisar (", probs.length, ")"), probs.slice(0, 12).map((a, i) => /* @__PURE__ */ React.createElement("p", { key: i }, "• ", a)), probs.length > 12 && /* @__PURE__ */ React.createElement("p", null, "… y ", probs.length - 12, " más.")), /* @__PURE__ */ React.createElement("div", { className: "mb-1 flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("p", { className: "text-sm font-bold" }, "Citación del ", fmtFecha(fecha), " — ", filas.length, " equipos"), ventanaCambio(), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 text-[11px] text-slate-600" }, /* @__PURE__ */ React.createElement("span", { className: "rounded border border-violet-400 bg-violet-100 px-1.5 font-semibold text-violet-900" }, "Team A"), /* @__PURE__ */ React.createElement("span", { className: "rounded border border-orange-500 bg-orange-100 px-1.5 font-bold text-orange-900" }, "Sale con otra unidad"), /* @__PURE__ */ React.createElement("span", { className: "rounded border border-red-400 bg-red-50 px-1.5 text-red-700" }, "No está presente"))), tabla(filas, setFilas, false), /* @__PURE__ */ React.createElement("button", { onClick: () => setFilas([...filas, { movil: "", hora: "", chofer: "", portavalor: "", cu1: "", cu2: "", detalle: "" }]), className: "mt-1 text-xs text-blue-600 underline" }, "+ Agregar fila"), /* @__PURE__ */ React.createElement("div", { className: "mb-1 mt-5 flex items-center justify-between rounded-md bg-amber-500 px-3 py-1.5 text-white" }, /* @__PURE__ */ React.createElement("span", { className: "text-sm font-extrabold uppercase tracking-widest" }, "Retenes"), /* @__PURE__ */ React.createElement("span", { className: "text-xs font-semibold" }, retenes.length, " ", retenes.length === 1 ? "retén" : "retenes")), retenes.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-slate-500" }, "No sobró personal ni unidades.") : tabla(retenes, setRetenes, true), /* @__PURE__ */ React.createElement("button", { onClick: () => setRetenes([...retenes, { movil: "", hora: "", chofer: "", portavalor: "", cu1: "", cu2: "", detalle: "RETEN" }]), className: "mt-1 text-xs text-blue-600 underline" }, "+ Agregar retén"), /* @__PURE__ */ React.createElement("div", { className: "mt-4 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: guardarCit, className: "flex items-center gap-1 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700" }, /* @__PURE__ */ React.createElement(Save, { size: 14 }), " Guardar en el historial"), /* @__PURE__ */ React.createElement("button", { onClick: copiar, className: "flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50" }, /* @__PURE__ */ React.createElement(Copy, { size: 14 }), " Texto para pegar en Excel"), msg && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-emerald-700" }, msg)), confirmada && /* @__PURE__ */ React.createElement("div", { className: "mt-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-sm font-bold text-emerald-900" }, "Citación confirmada: archivos para exportar"), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: () => exportar("weis"), className: "rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800" }, 'Descargar "Citacion Weis"'), /* @__PURE__ */ React.createElement("button", { onClick: () => exportar("sige"), className: "rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800" }, 'Descargar "citacion Sigestion"'), /* @__PURE__ */ React.createElement("button", { onClick: () => exportar("wsp"), className: "rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800" }, 'Descargar "Planilla de citacion WhatsApp"')), msgExport && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-emerald-900" }, msgExport), textoExport && /* @__PURE__ */ React.createElement("div", { className: "mt-2" }, /* @__PURE__ */ React.createElement("p", { className: "text-[11px] text-slate-600" }, "Copiar para pegar en Excel (clic adentro, Ctrl+A, Ctrl+C):"), /* @__PURE__ */ React.createElement("textarea", { readOnly: true, value: textoExport, onFocus: (e) => e.target.select(), className: "h-32 w-full rounded border border-slate-300 p-1 font-mono text-[10px]" }))), textoCopia && /* @__PURE__ */ React.createElement("div", { className: "mt-2" }, /* @__PURE__ */ React.createElement("p", { className: "text-[11px] text-slate-600" }, "Hacé clic adentro, Ctrl+A, Ctrl+C y pegalo en Excel:"), /* @__PURE__ */ React.createElement("textarea", { readOnly: true, value: textoCopia, onFocus: (e) => e.target.select(), className: "h-40 w-full rounded border border-slate-300 p-1 font-mono text-[10px]" })), /* @__PURE__ */ React.createElement("p", { className: "mt-3 text-[11px] text-slate-500" }, "Es una propuesta: revisala y ajustala a mano antes de usarla. Guardala en el historial para que el armado de mañana sepa de dónde partir.")));
  }

  // fuente/pantallas/FlotaTab.jsx
  var { useState: useState7 } = React;
  function FlotaTab({ data, persist, irAFuera }) {
    const [numero, setNumero] = useState7("");
    const [patente, setPatente] = useState7("");
    const [bloque, setBloque] = useState7("");
    const [bloqueAbierto, setBloqueAbierto] = useState7(false);
    const [msg, setMsg] = useState7("");
    const cambiar = (id, campos) => persist((prev) => ({ ...prev, flota: prev.flota.map((u) => u.id === id ? { ...u, ...campos } : u) }));
    const asignarChofer = (id, choferId) => persist((prev) => ({
      ...prev,
      flota: prev.flota.map((u) => u.id === id ? { ...u, choferId } : choferId && u.choferId === choferId ? { ...u, choferId: "" } : u)
    }));
    const choferes = data.personal.filter((p) => p.rol === "chofer").sort((a, b) => a.nombre.localeCompare(b.nombre));
    const padron = revisarPadron(data, "chofer");
    const agregar = () => {
      if (!numero.trim()) return;
      if (data.flota.some((u) => u.numero === numero.trim())) return setMsg("Ese número de móvil ya existe.");
      persist((prev) => ({ ...prev, flota: [...prev.flota, { id: uid("uni"), numero: numero.trim(), patente: patente.trim().toUpperCase().replace(/\s+/g, ""), estado: "Operativa", nota: "", especial: "", hora: "", choferId: "" }] }));
      setNumero("");
      setPatente("");
      setMsg("");
    };
    const aplicarBloque = () => {
      const lineas = bloque.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const filas = [];
      const fallidas = [];
      const reP = /^([A-Z]{3}[\s-]*\d{3}|[A-Z]{2}[\s-]*\d{3}[\s-]*[A-Z]{2})(?![A-Z0-9])/;
      lineas.forEach((l) => {
        const u = l.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\b(MOVIL|UNIDAD|INTERNO|INT|NRO|NUM|N°|Nº)\b\.?/g, " ");
        const principal = u.match(/^\s*(?:[A-Z]{1,8}[\s.:-]*)?(\d{2,4})[\s.,;:-]*(.*)$/);
        if (principal) {
          const pp = principal[2].match(reP);
          if (pp) return filas.push({ numero: principal[1], patente: pp[1].replace(/[\s-]+/g, "") });
        }
        const pm = u.match(/([A-Z]{3})[\s-]*(\d{3})(?!\d)/) || u.match(/([A-Z]{2})[\s-]*(\d{3})[\s-]*([A-Z]{2})(?![A-Z])/);
        if (!pm) return fallidas.push(l);
        const resto = u.slice(0, pm.index) + " " + u.slice(pm.index + pm[0].length);
        const nm = resto.match(/(?:^|[^0-9A-Z])(\d{2,4})(?![0-9A-Z])/);
        if (!nm) return fallidas.push(l);
        filas.push({ numero: nm[1], patente: pm[0].replace(/[\s-]+/g, "") });
      });
      if (!filas.length) return setMsg(`No pude leer ninguna línea (${lineas.length}). Cada línea tiene que tener el número de móvil y la patente, por ejemplo: 114 OJO 946`);
      persist((prev) => {
        let flota = [...prev.flota];
        filas.forEach((f) => {
          const i = flota.findIndex((u) => u.numero === f.numero);
          if (i >= 0) flota[i] = { ...flota[i], patente: f.patente };
          else flota.push({ id: uid("uni"), numero: f.numero, patente: f.patente, estado: "Operativa", nota: "", especial: ESPECIAL_UNIDADES[f.numero] || "" });
        });
        return { ...prev, flota };
      });
      setMsg(
        `${filas.length} unidad(es) cargada(s) o actualizada(s).` + (fallidas.length ? ` No pude leer ${fallidas.length} línea(s): ${fallidas.slice(0, 5).join(" | ")}${fallidas.length > 5 ? " ..." : ""}` : "")
      );
      setBloque("");
    };
    const [confirmarId, setConfirmarId] = useState7(null);
    const [confirmarTodas, setConfirmarTodas] = useState7(false);
    const quitar = (u) => {
      if (confirmarId !== u.id) return setConfirmarId(u.id);
      setConfirmarId(null);
      persist((prev) => ({ ...prev, flota: prev.flota.filter((x) => x.id !== u.id) }));
    };
    const borrarTodas = () => {
      if (!confirmarTodas) return setConfirmarTodas(true);
      setConfirmarTodas(false);
      persist((prev) => ({ ...prev, flota: [] }));
      setMsg("Se borraron todas las unidades. Ahora pegá la flota completa.");
    };
    const ordenada = [...data.flota].filter((u) => operativaEn(u, todayISO())).sort((a, b) => a.numero.localeCompare(b.numero, void 0, { numeric: true }));
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(EstiloTitileo, null), data.flota.some((u) => !operativaEn(u, todayISO())) && /* @__PURE__ */ React.createElement("button", { onClick: irAFuera, className: "mb-3 rounded-md border border-red-300 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100" }, data.flota.filter((u) => !operativaEn(u, todayISO())).length, ' unidad(es) fuera de servicio: ver en "Fuera de servicio"'), /* @__PURE__ */ React.createElement("div", { className: "mb-4 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Agregar unidad"), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement("input", { value: numero, onChange: (e) => setNumero(e.target.value), placeholder: "N° de móvil", inputMode: "numeric", className: inputCls + " w-32" }), /* @__PURE__ */ React.createElement("input", { value: patente, onChange: (e) => setPatente(e.target.value), onKeyDown: (e) => e.key === "Enter" && agregar(), placeholder: "Patente (opc.)", className: inputCls + " w-40 uppercase" }), /* @__PURE__ */ React.createElement("button", { onClick: agregar, className: "flex items-center gap-1 rounded-md bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800" }, /* @__PURE__ */ React.createElement(Plus, { size: 14 }), " Agregar")), /* @__PURE__ */ React.createElement("button", { onClick: () => setBloqueAbierto(!bloqueAbierto), className: "mt-2 text-xs text-blue-600 underline" }, bloqueAbierto ? "Cerrar carga en bloque" : "Pegar la flota completa (con patentes)"), bloqueAbierto && /* @__PURE__ */ React.createElement("div", { className: "mt-2" }, /* @__PURE__ */ React.createElement("p", { className: "text-[11px] text-slate-600" }, "Una por línea: ", /* @__PURE__ */ React.createElement("b", null, "114 OJO 946"), ". Si el móvil ya existe, se completa la patente."), /* @__PURE__ */ React.createElement("textarea", { value: bloque, onChange: (e) => setBloque(e.target.value), rows: 5, className: "w-full rounded border border-slate-300 p-1 text-xs" }), /* @__PURE__ */ React.createElement("button", { onClick: aplicarBloque, className: "mt-1 rounded bg-slate-800 px-3 py-1 text-xs font-semibold text-white" }, "Cargar")), msg && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-700" }, msg), /* @__PURE__ */ React.createElement(
      "button",
      {
        onClick: () => {
          persist((prev) => ({ ...prev, flota: prev.flota.map((u) => ({ ...u, especial: ESPECIAL_UNIDADES[u.numero] || "" })) }));
          setMsg(`Se cargaron las ${Object.keys(ESPECIAL_UNIDADES).length} unidades habilitadas para Ezeiza / Aeroparque. Las demás quedaron sin marca.`);
        },
        className: "mt-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
      },
      "Cargar habilitadas Ezeiza / Aeroparque (lista)"
    ), data.flota.length === 0 && /* @__PURE__ */ React.createElement(
      "button",
      {
        onClick: () => persist((prev) => ({
          ...prev,
          flota: FLOTA_INICIAL.map(([numero2, patente2]) => ({ id: uid("uni"), numero: numero2, patente: patente2, estado: "Operativa", nota: "", especial: ESPECIAL_UNIDADES[numero2] || "" }))
        })),
        className: "mt-2 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700"
      },
      "Cargar las ",
      FLOTA_INICIAL.length,
      " unidades de la lista"
    ), /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex items-center gap-2" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        onClick: borrarTodas,
        disabled: data.flota.length === 0,
        className: `rounded-md px-3 py-1 text-xs font-semibold disabled:opacity-40 ${confirmarTodas ? "bg-red-600 text-white" : "border border-red-300 text-red-600 hover:bg-red-50"}`
      },
      confirmarTodas ? `¿Seguro? Se borran las ${data.flota.length} unidades` : "Borrar todas las unidades"
    ), confirmarTodas && /* @__PURE__ */ React.createElement("button", { onClick: () => setConfirmarTodas(false), className: "text-xs text-slate-600 underline" }, "Cancelar"))), /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs text-slate-600" }, data.flota.filter((u) => choferes.some((c) => c.id === u.choferId)).length, " de ", data.flota.length, " unidades tienen chofer asignado.", " ", "Los choferes sin unidad fija: ", choferes.filter((c) => !data.flota.some((u) => u.choferId === c.id)).length, ".", " ", "Choferes cargados en el panel: ", choferes.length, " (", choferes.filter((c) => c.estado === "Presente").length, " presentes).", (padron.faltan.length > 0 || padron.rolMal.length > 0) && /* @__PURE__ */ React.createElement(
      "button",
      {
        onClick: () => persist((prev) => {
          const rev = revisarPadron(prev, "chofer");
          const personal = prev.personal.map((p) => {
            const m = rev.rolMal.find(([x]) => x.id === p.id);
            return m ? { ...p, rol: m[1] } : p;
          });
          const nuevos = rev.faltan.map(([codigo, nombre]) => {
            const aus = AUSENTES_INICIAL[codigo];
            return { id: uid("per"), codigo, nombre, rol: "chofer", estado: aus ? aus[0] : "Presente", nota: aus ? aus[1] : "", prioridad: false, especial: ESPECIAL_PERSONAL.includes(codigo) ? "E+A" : "", franja: FRANJA_INICIAL[codigo] || 0 };
          });
          return { ...prev, personal: [...personal, ...nuevos] };
        }),
        className: "ml-2 rounded-md bg-amber-500 px-2 py-0.5 font-semibold text-white hover:bg-amber-600"
      },
      "Completar choferes que faltan (",
      padron.faltan.length + padron.rolMal.length,
      ")"
    )), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Móvil"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Patente"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Chofer que sale siempre con esta unidad" }, "Chofer asignado"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Estado"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nota"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Horario fijo de salida de la unidad (si lo dejás vacío, toma los horarios base)" }, "Salida"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Habilitada para: EZE = Ezeiza, AEP = Aeroparque, E+A = ambos" }, "Esp."), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, ordenada.map((u) => /* @__PURE__ */ React.createElement("tr", { key: u.id, className: "border-b border-slate-100 last:border-0" }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-bold" }, u.numero), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: u.patente, onChange: (e) => cambiar(u.id, { patente: e.target.value.toUpperCase() }), className: "w-28 rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-xs uppercase hover:border-slate-300", placeholder: "—" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        value: choferes.some((c) => c.id === u.choferId) ? u.choferId : "",
        onChange: (e) => asignarChofer(u.id, e.target.value),
        className: "w-full min-w-[10rem] rounded border border-slate-300 bg-white px-1 py-0.5 text-xs"
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "— sin chofer fijo —"),
      choferes.map((c) => {
        const otra = data.flota.find((x) => x.id !== u.id && x.choferId === c.id);
        return /* @__PURE__ */ React.createElement("option", { key: c.id, value: c.id }, c.nombre, c.estado !== "Presente" ? ` (${c.estado})` : "", otra ? ` · ya en UB ${otra.numero}` : "");
      })
    )), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("select", { value: u.estado, onChange: (e) => cambiar(u.id, { estado: e.target.value }), className: `rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(u.estado)}` }, ESTADOS_UNIDAD.map((e) => /* @__PURE__ */ React.createElement("option", { key: e, value: e }, e))), u.estado !== "Operativa" && /* @__PURE__ */ React.createElement("p", { className: "text-[10px] font-semibold text-amber-700" }, "Programada", u.desde ? " desde el " + fmtFecha(u.desde) : "", u.hasta ? " hasta el " + fmtFecha(u.hasta) : "")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: u.nota, onChange: (e) => cambiar(u.id, { nota: e.target.value }), placeholder: "Ej: caja de cambios", className: "w-full min-w-[8rem] rounded border border-slate-200 px-1 py-0.5 text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1" }, /* @__PURE__ */ React.createElement("input", { type: "time", value: u.hora || "", onChange: (e) => cambiar(u.id, { hora: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }), u.hora && /* @__PURE__ */ React.createElement("button", { onClick: () => cambiar(u.id, { hora: "" }), className: "rounded p-0.5 text-slate-400 hover:text-red-600", title: "Borrar horario" }, /* @__PURE__ */ React.createElement(X, { size: 13 })))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement("select", { value: u.especial || "", onChange: (e) => cambiar(u.id, { especial: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "—"), DESTINOS_ESP.map((d) => /* @__PURE__ */ React.createElement("option", { key: d, value: d }, d)))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => quitar(u), className: confirmarId === u.id ? "rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white" : "rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600", title: "Eliminar" }, confirmarId === u.id ? "¿Seguro?" : /* @__PURE__ */ React.createElement(Trash2, { size: 14 })))))))));
  }

  // fuente/pantallas/FueraTab.jsx
  var { useState: useState8 } = React;
  function FueraTab({ data, persist }) {
    const rolDe = (r) => (ROLES.find((x) => x.key === r) || { uno: r }).uno;
    const personas = data.personal.filter((p) => p.estado !== "Presente" && p.estado !== "Vacaciones").sort((a, b) => a.rol.localeCompare(b.rol) || (a.codigo || "~").localeCompare(b.codigo || "~", void 0, { numeric: true }));
    const unidades = data.flota.filter((u) => u.estado !== "Operativa").sort((a, b) => a.numero.localeCompare(b.numero, void 0, { numeric: true }));
    const cambiarP = (id, campos) => persist((prev) => ({ ...prev, personal: prev.personal.map((p) => p.id === id ? { ...p, ...campos } : p) }));
    const cambiarU = (id, campos) => persist((prev) => ({ ...prev, flota: prev.flota.map((u) => u.id === id ? { ...u, ...campos } : u) }));
    const [prog, setProg] = useState8({ tipo: "persona", id: "", estado: "Ausente", desde: "", hasta: "", nota: "" });
    const [msgProg, setMsgProg] = useState8("");
    const hoy = todayISO();
    const candidatos = prog.tipo === "persona" ? [...data.personal].sort((a, b) => a.nombre.localeCompare(b.nombre)) : data.flota.filter((u) => u.estado === "Operativa").sort((a, b) => a.numero.localeCompare(b.numero, void 0, { numeric: true }));
    const programar = () => {
      if (!prog.id || !prog.desde) return setMsgProg("Elegí quién o qué unidad y la fecha Desde.");
      if (prog.hasta && prog.hasta < prog.desde) return setMsgProg("La fecha Hasta no puede ser anterior a Desde.");
      const campos = { estado: prog.estado, desde: prog.desde, hasta: prog.hasta, nota: prog.nota };
      if (prog.tipo === "persona") cambiarP(prog.id, campos);
      else cambiarU(prog.id, campos);
      setMsgProg(`Programado: ${prog.estado} desde el ${fmtFecha(prog.desde)}${prog.hasta ? " hasta el " + fmtFecha(prog.hasta) : ""}. Hasta esa fecha sigue disponible para armar la citación.`);
      setProg({ ...prog, id: "", nota: "" });
    };
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(EstiloTitileo, null), /* @__PURE__ */ React.createElement("div", { className: "mb-4 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Programar una ausencia o baja de unidad con fecha"), /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] text-slate-600" }, 'Para algo que ya sabés (por ejemplo, "no viene el miércoles"). Hasta la fecha Desde sigue disponible; cuando pasa la fecha Hasta vuelve solo.'), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-2" }, /* @__PURE__ */ React.createElement("select", { value: prog.tipo, onChange: (e) => setProg({ ...prog, tipo: e.target.value, id: "", estado: e.target.value === "persona" ? "Ausente" : "En taller" }), className: inputCls + " w-28" }, /* @__PURE__ */ React.createElement("option", { value: "persona" }, "Persona"), /* @__PURE__ */ React.createElement("option", { value: "unidad" }, "Unidad")), /* @__PURE__ */ React.createElement("select", { value: prog.id, onChange: (e) => setProg({ ...prog, id: e.target.value }), className: inputCls + " w-56" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Elegir…"), candidatos.map((x) => /* @__PURE__ */ React.createElement("option", { key: x.id, value: x.id }, prog.tipo === "persona" ? x.nombre + (x.estado !== "Presente" ? " (" + x.estado + ")" : "") : "Móvil " + x.numero))), /* @__PURE__ */ React.createElement("select", { value: prog.estado, onChange: (e) => setProg({ ...prog, estado: e.target.value }), className: inputCls + " w-32" }, (prog.tipo === "persona" ? ESTADOS_PERSONA.filter((x) => x !== "Presente") : ESTADOS_UNIDAD.filter((x) => x !== "Operativa")).map((x) => /* @__PURE__ */ React.createElement("option", { key: x, value: x }, x))), /* @__PURE__ */ React.createElement("label", { className: "text-[11px] text-slate-600" }, "Desde", /* @__PURE__ */ React.createElement("input", { type: "date", value: prog.desde, min: hoy, onChange: (e) => setProg({ ...prog, desde: e.target.value, hasta: prog.hasta && prog.hasta < e.target.value ? e.target.value : prog.hasta }), className: inputCls + " mt-0.5 w-36" })), /* @__PURE__ */ React.createElement("label", { className: "text-[11px] text-slate-600" }, "Hasta (último día)", /* @__PURE__ */ React.createElement("input", { type: "date", value: prog.hasta, min: prog.desde || hoy, onChange: (e) => setProg({ ...prog, hasta: e.target.value }), className: inputCls + " mt-0.5 w-36" })), /* @__PURE__ */ React.createElement("input", { value: prog.nota, onChange: (e) => setProg({ ...prog, nota: e.target.value }), placeholder: "Nota (opc.)", className: inputCls + " w-40" }), /* @__PURE__ */ React.createElement("button", { onClick: programar, className: "rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900" }, "Programar")), msgProg && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-700" }, msgProg)), /* @__PURE__ */ React.createElement("p", { className: "mb-3 text-xs text-slate-600" }, "Acá aparecen solas las personas que marcás como no disponibles en ", /* @__PURE__ */ React.createElement("b", null, "Personal"), " y las unidades que marcás En taller o Rota en ", /* @__PURE__ */ React.createElement("b", null, "Unidades"), ". Al volver a Presente / Operativa regresan a su lista. Si cargás la fecha ", /* @__PURE__ */ React.createElement("b", null, "Hasta"), " (último día fuera), vuelven solos al día siguiente; y si armás una citación para un día posterior a esa fecha, ya cuentan como disponibles."), /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Personal no disponible ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(", personas.length, ")")), personas.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "mb-5 rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600" }, "Hoy no hay personal ausente.") : /* @__PURE__ */ React.createElement("div", { className: "mb-5 overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Cód."), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nombre"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Rol"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Estado"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Primer día fuera (opcional)" }, "Desde"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Último día fuera: al día siguiente vuelve solo a Presente" }, "Hasta"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nota"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, personas.map((p) => /* @__PURE__ */ React.createElement("tr", { key: p.id, className: `border-b border-slate-100 last:border-0 ${presenteEn(p, todayISO()) ? "bg-amber-50" : "bg-red-50"}` }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-mono text-xs text-slate-500" }, p.codigo), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-medium" }, p.nombre), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs text-slate-600" }, rolDe(p.rol)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("select", { value: p.estado, onChange: (e) => cambiarP(p.id, { estado: e.target.value }), className: `rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(p.estado)}` }, ESTADOS_PERSONA.map((e) => /* @__PURE__ */ React.createElement("option", { key: e, value: e }, e))), presenteEn(p, todayISO()) && /* @__PURE__ */ React.createElement("p", { className: "text-[10px] font-semibold text-amber-700" }, "Programada: hoy todavía trabaja")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { type: "date", value: p.desde || "", onChange: (e) => cambiarP(p.id, { desde: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { type: "date", value: p.hasta || "", onChange: (e) => cambiarP(p.id, { hasta: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }), p.hasta && /* @__PURE__ */ React.createElement("p", { className: "text-[10px] text-emerald-700" }, "vuelve el ", fmtFecha(diaSiguiente(p.hasta)))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: p.nota, onChange: (e) => cambiarP(p.id, { nota: e.target.value }), placeholder: "Ej: hasta el 20/10", className: "w-full min-w-[8rem] rounded border border-slate-200 bg-white px-1 py-0.5 text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => cambiarP(p.id, { estado: "Presente", nota: "", desde: "", hasta: "" }), className: "rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100" }, "Volver a presente"))))))), /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Unidades fuera de servicio ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(", unidades.length, ")")), unidades.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600" }, "Todas las unidades están operativas.") : /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Móvil"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Patente"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Estado"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Primer día fuera (opcional)" }, "Desde"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Último día fuera: al día siguiente vuelve sola a Operativa" }, "Hasta"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nota"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, unidades.map((u) => /* @__PURE__ */ React.createElement("tr", { key: u.id, className: `border-b border-slate-100 last:border-0 ${operativaEn(u, todayISO()) ? "bg-amber-50" : "bg-red-50"}` }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-bold" }, u.numero), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-mono text-xs" }, u.patente), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("select", { value: u.estado, onChange: (e) => cambiarU(u.id, { estado: e.target.value }), className: `rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(u.estado)}` }, ESTADOS_UNIDAD.map((e) => /* @__PURE__ */ React.createElement("option", { key: e, value: e }, e))), operativaEn(u, todayISO()) && /* @__PURE__ */ React.createElement("p", { className: "text-[10px] font-semibold text-amber-700" }, "Programada: hoy todavía sale")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { type: "date", value: u.desde || "", onChange: (e) => cambiarU(u.id, { desde: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { type: "date", value: u.hasta || "", onChange: (e) => cambiarU(u.id, { hasta: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }), u.hasta && /* @__PURE__ */ React.createElement("p", { className: "text-[10px] text-emerald-700" }, "vuelve el ", fmtFecha(diaSiguiente(u.hasta)))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: u.nota, onChange: (e) => cambiarU(u.id, { nota: e.target.value }), placeholder: "Ej: caja de cambios", className: "w-full min-w-[8rem] rounded border border-slate-200 bg-white px-1 py-0.5 text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => cambiarU(u.id, { estado: "Operativa", desde: "", hasta: "" }), className: "rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100" }, "Volver a operativa"))))))));
  }

  // fuente/pantallas/HabilitacionesTab.jsx
  var { useState: useState9 } = React;
  function HabilitacionesTab({ data, persist }) {
    const hoy = todayISO();
    const ref = sumarDias(hoy, 1);
    const [filtro, setFiltro] = useState9("todos");
    const [q, setQ] = useState9("");
    const [texto, setTexto] = useState9("");
    const [msg, setMsg] = useState9(null);
    const [verImport, setVerImport] = useState9(false);
    const rolDe = (r) => (ROLES.find((x) => x.key === r) || { uno: r }).uno;
    const orden = { chofer: 0, portavalor: 1, custodio: 2 };
    const estadoAero = (p, cual) => {
      const e = habEstado(p, ref);
      if (!e.cargada) return "SIN CARGAR";
      if (!e[cual]) return "VENC";
      const prox = habFechas(p).filter((f) => f.clave === "cred" || f.clave === cual).some((f) => f.fecha && diasHasta(f.fecha, hoy) <= HAB_AVISO_DIAS);
      return prox ? "POR VENCER" : "OK";
    };
    const cambiar = (id, campo, valor) => persist((prev) => ({ ...prev, personal: prev.personal.map((p) => p.id === id ? { ...p, hab: { ...p.hab || { cred: "", eze: "", aep: "", nota: "" }, [campo]: valor } } : p) }));
    const quitar = (id) => persist((prev) => ({ ...prev, personal: prev.personal.map((p) => p.id === id ? { ...p, hab: null } : p) }));
    const filas = data.personal.map((p) => ({ p, eze: estadoAero(p, "eze"), aep: estadoAero(p, "aep") })).filter(({ p, eze, aep }) => {
      if (q && !normalizar(p.nombre).includes(normalizar(q))) return false;
      if (filtro === "todos") return !!p.hab;
      if (filtro === "sin") return !p.hab;
      if (filtro === "vencer") return eze === "POR VENCER" || aep === "POR VENCER";
      if (filtro === "venc") return !!p.hab && (eze === "VENC" || aep === "VENC");
      if (filtro === "ok") return eze === "OK" && aep === "OK";
      return true;
    }).sort((a, b) => (orden[a.p.rol] ?? 9) - (orden[b.p.rol] ?? 9) || a.p.nombre.localeCompare(b.p.nombre));
    const cuenta = (f) => data.personal.filter((p) => {
      const e = estadoAero(p, "eze"), a = estadoAero(p, "aep");
      return f === "todos" ? !!p.hab : f === "sin" ? !p.hab : f === "vencer" ? e === "POR VENCER" || a === "POR VENCER" : f === "venc" ? !!p.hab && (e === "VENC" || a === "VENC") : e === "OK" && a === "OK";
    }).length;
    const importar = (registros, origen) => {
      const { cambios, noEncontrados } = aplicarHabilitaciones(data.personal, registros);
      const n = Object.keys(cambios).length;
      if (!n) {
        setMsg({ ok: false, t: `No pude cruzar ninguna persona (${registros.length} filas leídas).` });
        return;
      }
      persist((prev) => ({ ...prev, personal: prev.personal.map((p) => cambios[p.id] ? { ...p, hab: cambios[p.id] } : p) }));
      setMsg({ ok: true, t: `Se cargaron las habilitaciones de ${n} persona(s) desde ${origen}.` + (noEncontrados.length ? ` No encontré en Personal a: ${noEncontrados.join(", ")}.` : "") });
    };
    const desdeArchivo = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const { hoja, matriz } = await leerHojaHab(file);
        importar(registrosHab(matriz), `la hoja "${hoja}"`);
      } catch (err) {
        setMsg({ ok: false, t: err.message || "No pude leer el archivo." });
      }
    };
    const desdeTexto = () => {
      try {
        importar(registrosHab(texto.split(/\r?\n/).map((l) => l.split("	"))), "el texto pegado");
        setTexto("");
      } catch (err) {
        setMsg({ ok: false, t: err.message });
      }
    };
    const [verManual, setVerManual] = useState9(false);
    const [man, setMan] = useState9({ id: "", cred: "", eze: "", aep: "", nota: "" });
    const personaMan = data.personal.find((p) => String(p.id) === String(man.id));
    const elegirPersona = (id) => {
      const p = data.personal.find((x) => String(x.id) === String(id));
      const h = p && p.hab || {};
      setMan({ id, cred: h.cred || "", eze: h.eze || "", aep: h.aep || "", nota: h.nota || "" });
    };
    const abrirManual = (id) => {
      setVerManual(true);
      setVerImport(false);
      elegirPersona(id || "");
    };
    const guardarManual = () => {
      if (!personaMan) {
        setMsg({ ok: false, t: "Elegí una persona." });
        return;
      }
      const esCh = personaMan.rol === "chofer";
      const nuevo = { cred: man.cred, eze: esCh ? man.eze : "", aep: esCh ? man.aep : "", nota: man.nota.trim() };
      const yaEstaba = !!personaMan.hab;
      persist((prev) => ({ ...prev, personal: prev.personal.map((p) => p.id === personaMan.id ? { ...p, hab: nuevo } : p) }));
      setMsg({ ok: true, t: `${yaEstaba ? "Se actualizaron" : "Se cargaron"} las habilitaciones de ${personaMan.nombre.trim()}.` });
      setMan({ id: "", cred: "", eze: "", aep: "", nota: "" });
    };
    const personalOrdenado = [...data.personal].sort((a, b) => (orden[a.rol] ?? 9) - (orden[b.rol] ?? 9) || a.nombre.localeCompare(b.nombre));
    const colorEstado2 = { OK: "bg-emerald-100 text-emerald-800", VENC: "bg-red-100 text-red-700", "POR VENCER": "bg-amber-200 text-amber-900", "SIN CARGAR": "bg-slate-100 text-slate-500" };
    const claseFecha = (f) => !f ? "border-red-300 bg-red-50" : f < ref ? "border-red-300 bg-red-50 text-red-700" : diasHasta(f, hoy) <= HAB_AVISO_DIAS ? "border-amber-400 bg-amber-50" : "border-slate-300 bg-white";
    return /* @__PURE__ */ React.createElement("div", { className: "space-y-3" }, /* @__PURE__ */ React.createElement("div", { className: "rounded-md border border-slate-200 bg-white p-3 text-sm" }, /* @__PURE__ */ React.createElement("p", { className: "font-semibold" }, "Habilitaciones EZE / AEP del personal"), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-600" }, "Se calcula para mañana (", fmtFecha(ref), "), igual que tu Excel. ", /* @__PURE__ */ React.createElement("b", null, "Choferes:"), " EZE está OK si la credencial y el manejo en pista EZE están vigentes; AEP igual con la pista AEP.", /* @__PURE__ */ React.createElement("b", null, " Portavalores y custodios:"), " cuenta solo la credencial. Fecha vacía = vencida. Si hay vencimientos en los próximos ", HAB_AVISO_DIAS, " días, el aviso titila arriba de todo. Quien está en esta lista usa lo calculado acá; quien no está, sigue con lo cargado a mano en Personal."), /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: () => verManual ? setVerManual(false) : abrirManual(""), className: `rounded px-3 py-1 text-xs font-semibold ${verManual ? "bg-slate-800 text-white" : "border border-slate-300 bg-white text-slate-700"}` }, /* @__PURE__ */ React.createElement(Plus, { size: 12, className: "mr-1 inline" }), "Carga manual"), /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setVerImport(!verImport);
      setVerManual(false);
    }, className: `rounded px-3 py-1 text-xs font-semibold ${verImport ? "bg-slate-800 text-white" : "border border-slate-300 bg-white text-slate-700"}` }, "Cargar / actualizar desde tu Excel")), verManual && /* @__PURE__ */ React.createElement("div", { className: "mt-2 space-y-2 rounded border border-blue-200 bg-blue-50 p-2 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-3" }, /* @__PURE__ */ React.createElement("label", { className: "flex flex-col gap-0.5" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, "Persona"), /* @__PURE__ */ React.createElement("select", { id: "hab-man-persona", value: man.id, onChange: (e) => elegirPersona(e.target.value), className: "max-w-[260px] rounded border border-slate-300 bg-white px-1 py-1" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Elegí una persona…"), personalOrdenado.map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: p.id }, p.nombre.trim(), " · ", rolDe(p.rol), p.hab ? " (ya cargado)" : "")))), /* @__PURE__ */ React.createElement("label", { className: "flex flex-col gap-0.5" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, "Vto. credencial"), /* @__PURE__ */ React.createElement("input", { id: "hab-man-cred", type: "date", value: man.cred, onChange: (e) => setMan({ ...man, cred: e.target.value }), className: `rounded border px-1 py-0.5 ${claseFecha(man.cred)}` })), (!personaMan || personaMan.rol === "chofer") && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("label", { className: "flex flex-col gap-0.5" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, "Manejo en pista EZE"), /* @__PURE__ */ React.createElement("input", { id: "hab-man-eze", type: "date", value: man.eze, disabled: !personaMan, onChange: (e) => setMan({ ...man, eze: e.target.value }), className: `rounded border px-1 py-0.5 disabled:opacity-50 ${claseFecha(man.eze)}` })), /* @__PURE__ */ React.createElement("label", { className: "flex flex-col gap-0.5" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, "Manejo en pista AEP"), /* @__PURE__ */ React.createElement("input", { id: "hab-man-aep", type: "date", value: man.aep, disabled: !personaMan, onChange: (e) => setMan({ ...man, aep: e.target.value }), className: `rounded border px-1 py-0.5 disabled:opacity-50 ${claseFecha(man.aep)}` }))), /* @__PURE__ */ React.createElement("label", { className: "flex flex-col gap-0.5" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold" }, "Nota"), /* @__PURE__ */ React.createElement("input", { id: "hab-man-nota", value: man.nota, onChange: (e) => setMan({ ...man, nota: e.target.value }), placeholder: "Ej.: perdió la credencial", className: "w-48 rounded border border-slate-300 bg-white px-1 py-0.5" })), /* @__PURE__ */ React.createElement("button", { onClick: guardarManual, disabled: !personaMan, className: "rounded bg-blue-700 px-3 py-1 font-semibold text-white disabled:opacity-40" }, /* @__PURE__ */ React.createElement(Save, { size: 12, className: "mr-1 inline" }), personaMan && personaMan.hab ? "Actualizar" : "Guardar")), /* @__PURE__ */ React.createElement("p", { className: "text-[11px] text-slate-600" }, personaMan && personaMan.rol !== "chofer" ? "Para portavalores y custodios solo cuenta la credencial." : "En choferes cuentan la credencial y el manejo en pista de cada aeropuerto.", " Una fecha vacía se toma como vencida. Si la persona ya estaba cargada, se reemplazan sus fechas.")), verImport && /* @__PURE__ */ React.createElement("div", { className: "mt-2 space-y-2 rounded border border-slate-200 bg-slate-50 p-2" }, /* @__PURE__ */ React.createElement("div", { className: "text-xs" }, /* @__PURE__ */ React.createElement("b", null, "Opción 1:"), " elegí el archivo (.xlsx ", /* @__PURE__ */ React.createElement("u", null, "sin contraseña"), '). Lee la hoja "EZE AEP" (o la primera si no existe).', /* @__PURE__ */ React.createElement("input", { type: "file", accept: ".xlsx", onChange: desdeArchivo, className: "mt-1 block text-xs" })), /* @__PURE__ */ React.createElement("div", { className: "text-xs" }, /* @__PURE__ */ React.createElement("b", null, "Opción 2:"), " copiá las filas desde tu Excel (con la fila de títulos) y pegalas acá.", /* @__PURE__ */ React.createElement("textarea", { value: texto, onChange: (e) => setTexto(e.target.value), rows: 3, className: "mt-1 w-full rounded border border-slate-300 p-1 font-mono text-[11px]", placeholder: "Apellido y nombre	Cargo	Vencimiento credencial	...	Manejo En Pista EZE	Manejo En Pista AEP" }), /* @__PURE__ */ React.createElement("button", { onClick: desdeTexto, disabled: !texto.trim(), className: "rounded bg-slate-800 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40" }, "Cargar texto pegado"))), msg && /* @__PURE__ */ React.createElement("p", { className: `mt-2 text-xs ${msg.ok ? "text-emerald-700" : "text-red-600"}` }, msg.t)), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 text-xs" }, [["todos", "Todos"], ["vencer", "Por vencer"], ["venc", "Con algo vencido"], ["ok", "Vigentes"], ["sin", "Sin cargar"]].map(([k, l]) => /* @__PURE__ */ React.createElement("button", { key: k, onClick: () => setFiltro(k), className: `rounded-full border px-3 py-1 font-semibold ${filtro === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}` }, l, " (", cuenta(k), ")")), /* @__PURE__ */ React.createElement("input", { value: q, onChange: (e) => setQ(e.target.value), placeholder: "Buscar persona", className: "rounded border border-slate-300 px-2 py-1" })), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-md border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "min-w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Persona"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Cargo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Vto. credencial"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Pista EZE"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Pista AEP"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5 text-center" }, "EZE"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5 text-center" }, "AEP"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nota"), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, filas.map(({ p, eze, aep }) => {
      const h = p.hab;
      const esCh = p.rol === "chofer";
      return /* @__PURE__ */ React.createElement("tr", { key: p.id, className: "border-t border-slate-100" }, /* @__PURE__ */ React.createElement("td", { className: "whitespace-pre px-2 py-1 font-semibold" }, p.nombre), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, rolDe(p.rol)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, h ? /* @__PURE__ */ React.createElement("input", { type: "date", value: h.cred || "", onChange: (e) => cambiar(p.id, "cred", e.target.value), className: `rounded border px-1 py-0.5 ${claseFecha(h.cred)}` }) : "—"), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, h && esCh ? /* @__PURE__ */ React.createElement("input", { type: "date", value: h.eze || "", onChange: (e) => cambiar(p.id, "eze", e.target.value), className: `rounded border px-1 py-0.5 ${claseFecha(h.eze)}` }) : /* @__PURE__ */ React.createElement("span", { className: "text-slate-400" }, h ? "no aplica" : "—")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, h && esCh ? /* @__PURE__ */ React.createElement("input", { type: "date", value: h.aep || "", onChange: (e) => cambiar(p.id, "aep", e.target.value), className: `rounded border px-1 py-0.5 ${claseFecha(h.aep)}` }) : /* @__PURE__ */ React.createElement("span", { className: "text-slate-400" }, h ? "no aplica" : "—")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement("span", { className: `rounded px-1.5 py-0.5 font-bold ${colorEstado2[eze]}` }, eze)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement("span", { className: `rounded px-1.5 py-0.5 font-bold ${colorEstado2[aep]}` }, aep)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, h ? /* @__PURE__ */ React.createElement("input", { value: h.nota || "", onChange: (e) => cambiar(p.id, "nota", e.target.value), className: "w-44 rounded border border-slate-300 px-1 py-0.5" }) : ""), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, h ? /* @__PURE__ */ React.createElement("button", { onClick: () => quitar(p.id), title: "Sacar de la lista (vuelve a valer lo cargado a mano en Personal)", className: "text-slate-400 hover:text-red-600" }, /* @__PURE__ */ React.createElement(Trash2, { size: 13 })) : /* @__PURE__ */ React.createElement("button", { onClick: () => abrirManual(p.id), className: "text-blue-600 underline" }, "Agregar")));
    }), !filas.length && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 9, className: "px-2 py-4 text-center text-slate-500" }, "No hay personas para este filtro."))))));
  }

  // fuente/pantallas/HistorialTab.jsx
  var { useState: useState10 } = React;
  function HistorialTab({ data, persist }) {
    const [abierta, setAbierta] = useState10(null);
    const nombre = (id) => (data.personal.find((p) => p.id === id) || {}).nombre || "";
    const lista = [...data.citaciones].sort((a, b) => a.fecha < b.fecha ? 1 : -1);
    const [confirmarId, setConfirmarId] = useState10(null);
    const quitar = (c) => {
      if (confirmarId !== c.id) return setConfirmarId(c.id);
      setConfirmarId(null);
      persist((prev) => ({ ...prev, citaciones: prev.citaciones.filter((x) => x.id !== c.id) }));
    };
    if (lista.length === 0)
      return /* @__PURE__ */ React.createElement("p", { className: "rounded-md border border-dashed border-slate-300 bg-white/60 p-6 text-center text-sm text-slate-700" }, "Todavía no hay citaciones guardadas.");
    return /* @__PURE__ */ React.createElement("div", { className: "space-y-2" }, lista.map((c) => /* @__PURE__ */ React.createElement("div", { key: c.id, className: "rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between px-3 py-2" }, /* @__PURE__ */ React.createElement("button", { onClick: () => setAbierta(abierta === c.id ? null : c.id), className: "text-sm font-semibold" }, fmtFecha(c.fecha), " — ", c.filas.length, " equipos", c.retenes.length ? `, ${c.retenes.length} retén(es)` : ""), /* @__PURE__ */ React.createElement("button", { onClick: () => quitar(c), className: confirmarId === c.id ? "rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white" : "rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600" }, confirmarId === c.id ? "¿Seguro?" : /* @__PURE__ */ React.createElement(Trash2, { size: 14 }))), abierta === c.id && /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto border-t border-slate-100" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "bg-slate-50 text-left font-bold uppercase text-slate-600" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Ord"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Móvil"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Hora"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Chofer"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Portavalor"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Custodio 1"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Custodio 2"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Detalle"))), /* @__PURE__ */ React.createElement("tbody", null, [...c.filas, ...c.retenes].map((f, i) => /* @__PURE__ */ React.createElement("tr", { key: i, className: `border-t border-slate-100 ${i >= c.filas.length ? "bg-yellow-50" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1" }, i >= c.filas.length ? "Z" + (i - c.filas.length + 1) : "Ruta " + numerosRuta(c.filas)[i]), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, f.movil), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, f.hora), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, nombre(f.chofer)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, nombre(f.portavalor)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, nombre(f.cu1)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, nombre(f.cu2)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, f.detalle)))))))));
  }

  // fuente/pantallas/IndicadoresTab.jsx
  var { useState: useState11, useEffect: useEffect5, useRef: useRef3 } = React;
  function Medidor({ valor, etiqueta }) {
    const v = Math.max(0, Math.min(100, valor));
    return /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2", title: etiqueta }, /* @__PURE__ */ React.createElement("div", { className: "h-2 w-24 overflow-hidden rounded-full bg-slate-200" }, /* @__PURE__ */ React.createElement("div", { className: "h-full rounded-full bg-sky-700", style: { width: v + "%" } })), /* @__PURE__ */ React.createElement("span", { className: "tabular-nums text-xs font-semibold text-slate-800" }, valor.toLocaleString("es-AR"), "%"));
  }
  function Tarjeta({ titulo: titulo2, valor, detalle, alerta }) {
    return /* @__PURE__ */ React.createElement("div", { className: `rounded-lg border bg-white p-3 ${alerta ? "border-amber-400" : "border-slate-200"}` }, /* @__PURE__ */ React.createElement("p", { className: "text-[11px] font-bold uppercase tracking-wider text-slate-600" }, titulo2), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-2xl font-bold tabular-nums text-slate-900" }, valor), detalle && /* @__PURE__ */ React.createElement("p", { className: "mt-0.5 text-[11px] text-slate-600" }, detalle));
  }
  var PRES_AZUL = "#0b5f8a";
  var PRES_PISTA = "#e2e8f0";
  function BarrasH({ items, sufijo = "", max, alto = 26, ancho = 640, etiquetaAncho = 230 }) {
    const mx = max || Math.max(1, ...items.map((x) => x.valor));
    const W = ancho - etiquetaAncho - 70;
    return /* @__PURE__ */ React.createElement("svg", { viewBox: `0 0 ${ancho} ${items.length * (alto + 10) + 4}`, className: "h-auto w-full", role: "img" }, items.map((x, i) => {
      const y = i * (alto + 10) + 2;
      const w = Math.max(x.valor > 0 ? 4 : 0, x.valor / mx * W);
      return /* @__PURE__ */ React.createElement("g", { key: x.etiqueta + i }, /* @__PURE__ */ React.createElement("title", null, `${x.etiqueta}: ${x.valor.toLocaleString("es-AR")}${sufijo}${x.detalle ? " · " + x.detalle : ""}`), /* @__PURE__ */ React.createElement("rect", { x: 0, y: y - 2, width: ancho, height: alto + 4, fill: "transparent" }), /* @__PURE__ */ React.createElement("text", { x: etiquetaAncho - 10, y: y + alto / 2 + 5, textAnchor: "end", fontSize: "15", fill: "#1e293b" }, x.etiqueta.length > 30 ? x.etiqueta.slice(0, 29) + "…" : x.etiqueta), /* @__PURE__ */ React.createElement("rect", { x: etiquetaAncho, y, width: W, height: alto, rx: 4, fill: PRES_PISTA }), /* @__PURE__ */ React.createElement("rect", { x: etiquetaAncho, y, width: w, height: alto, rx: 4, fill: x.color || PRES_AZUL }), /* @__PURE__ */ React.createElement("text", { x: etiquetaAncho + w + 8, y: y + alto / 2 + 5, fontSize: "15", fontWeight: "700", fill: "#0f172a" }, x.valor.toLocaleString("es-AR"), sufijo));
    }));
  }
  function LineaPresentismo({ puntos }) {
    if (!puntos.length) return /* @__PURE__ */ React.createElement("p", { className: "text-slate-500" }, "Sin datos.");
    const W = 640, H = 260, L = 46, R = 20, T = 16, B = 34;
    const minV = Math.max(0, Math.floor((Math.min(...puntos.map((p) => p.v)) - 5) / 5) * 5);
    const x = (i) => L + (puntos.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (puntos.length - 1));
    const y = (v) => T + (100 - v) * (H - T - B) / (100 - minV || 1);
    const ticks = [];
    for (let v = minV; v <= 100; v += minV >= 80 ? 5 : 10) ticks.push(v);
    const cada = Math.ceil(puntos.length / 8);
    const path = puntos.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.v)}`).join(" ");
    const ult = puntos[puntos.length - 1];
    return /* @__PURE__ */ React.createElement("svg", { viewBox: `0 0 ${W} ${H}`, className: "h-auto w-full", role: "img" }, ticks.map((v) => /* @__PURE__ */ React.createElement("g", { key: v }, /* @__PURE__ */ React.createElement("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "#e2e8f0", strokeWidth: "1" }), /* @__PURE__ */ React.createElement("text", { x: L - 8, y: y(v) + 4, textAnchor: "end", fontSize: "12", fill: "#64748b" }, v, "%"))), /* @__PURE__ */ React.createElement("path", { d: `${path} L${x(puntos.length - 1)},${H - B} L${x(0)},${H - B} Z`, fill: PRES_AZUL, opacity: "0.08" }), /* @__PURE__ */ React.createElement("path", { d: path, fill: "none", stroke: PRES_AZUL, strokeWidth: "2.5", strokeLinejoin: "round" }), puntos.map((p, i) => /* @__PURE__ */ React.createElement("g", { key: p.f }, /* @__PURE__ */ React.createElement("title", null, `${fmtFecha(p.f)}: ${p.v.toLocaleString("es-AR")}% presente`), /* @__PURE__ */ React.createElement("rect", { x: x(i) - 12, y: T, width: 24, height: H - T - B, fill: "transparent" }), /* @__PURE__ */ React.createElement("circle", { cx: x(i), cy: y(p.v), r: i === puntos.length - 1 ? 5 : 3.5, fill: i === puntos.length - 1 ? PRES_AZUL : "#fff", stroke: PRES_AZUL, strokeWidth: "2" }), (i % cada === 0 || i === puntos.length - 1) && /* @__PURE__ */ React.createElement("text", { x: x(i), y: H - 12, textAnchor: i === puntos.length - 1 && puntos.length > 1 ? "end" : "middle", fontSize: "12", fill: "#64748b" }, p.f.slice(8, 10), "/", p.f.slice(5, 7)))), /* @__PURE__ */ React.createElement("text", { x: x(puntos.length - 1) - 8, y: y(ult.v) < T + 20 ? y(ult.v) + 20 : y(ult.v) - 10, textAnchor: "end", fontSize: "13", fontWeight: "700", fill: "#0f172a" }, ult.v.toLocaleString("es-AR"), "%"));
  }
  function Presentacion({ r, prev, periodoTxt, ia, onRedactar, onCerrar }) {
    const [i, setI] = useState11(0);
    const caja2 = useRef3(null);
    const total = 6;
    useEffect5(() => {
      const k = (e) => {
        if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
          e.preventDefault();
          setI((x) => Math.min(total - 1, x + 1));
        } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
          e.preventDefault();
          setI((x) => Math.max(0, x - 1));
        } else if (e.key === "Escape") onCerrar();
      };
      window.addEventListener("keydown", k);
      return () => window.removeEventListener("keydown", k);
    }, []);
    const pantallaCompleta = () => {
      try {
        const el = caja2.current;
        if (document.fullscreenElement) document.exitFullscreen();
        else if (el && el.requestFullscreen) el.requestFullscreen().catch(() => {
        });
      } catch (e) {
      }
    };
    const n = (v) => (Math.round(v * 10) / 10).toLocaleString("es-AR");
    const flecha = (a, b) => a === null || b === null ? "" : a > b ? "▲" : a < b ? "▼" : "=";
    const Titulo = ({ k, t, sub }) => /* @__PURE__ */ React.createElement("div", { className: "mb-5" }, /* @__PURE__ */ React.createElement("p", { className: "text-xs font-bold uppercase tracking-[0.2em] text-sky-800" }, k), /* @__PURE__ */ React.createElement("h2", { className: "mt-1 text-3xl font-bold text-slate-900" }, t), sub && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-base text-slate-600" }, sub));
    const kpis = [
      { t: "Presentismo", v: r.nDias ? `${n(r.presPct)}%` : "—", s: prev && prev.nDias ? `${flecha(r.presPct, prev.presPct)} ${n(Math.abs(r.presPct - prev.presPct))} pts vs. período anterior` : "sin vacaciones" },
      { t: "Categoría más afectada", v: r.nDias ? ROL_TXT[r.peor] : "—", s: r.nDias ? `${n(r.porRol[r.peor].pct)}% de ausentismo` : "" },
      { t: "Recorridos cubiertos", v: r.diasRec ? `${n(pct(r.completos, r.diasRec))}%` : "—", s: r.diasRec ? `${r.completos} de ${r.diasRec} días con los ${r.base}` : "sin citaciones" },
      { t: "Flota operativa", v: r.diasFlota ? `${n(r.flotaPct)}%` : "—", s: r.diasFlota ? `sobre ${r.flotaTotal} unidades` : "sin dato" }
    ];
    const diapos = [
      // 1. Portada
      /* @__PURE__ */ React.createElement("div", { key: "p", className: "flex h-full flex-col justify-between" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between gap-4" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "text-xs font-bold uppercase tracking-[0.2em] text-sky-800" }, "Operaciones · Citación"), /* @__PURE__ */ React.createElement("h1", { className: "mt-2 text-4xl font-bold leading-tight text-slate-900" }, "Cierre del período"), /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-xl text-slate-600" }, periodoTxt)), /* @__PURE__ */ React.createElement("img", { src: LOGO_EMPRESA, alt: "Logo", className: "h-16 w-auto rounded" })), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-4 md:grid-cols-4" }, kpis.map((k) => /* @__PURE__ */ React.createElement("div", { key: k.t, className: "rounded-xl border border-slate-200 bg-slate-50 p-4" }, /* @__PURE__ */ React.createElement("p", { className: "text-xs font-bold uppercase tracking-wider text-slate-600" }, k.t), /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-3xl font-bold tabular-nums text-slate-900" }, k.v), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-sm text-slate-600" }, k.s)))), /* @__PURE__ */ React.createElement("p", { className: "text-sm text-slate-500" }, r.nDias, " días hábiles con datos · ", r.conParte, " con parte de ausentismo", r.estimados.length ? ` · ${r.estimados.length} estimados` : "", ". Vacaciones, situaciones largas y unidades con asignación fija fuera del análisis.")),
      // 2. Ausentismo
      /* @__PURE__ */ React.createElement("div", { key: "a" }, /* @__PURE__ */ React.createElement(Titulo, { k: "Ausentismo", t: `${ROL_TXT[r.peor]}, la categoría más corta`, sub: "Porcentaje de ausentismo por categoría y presentismo día por día (sin vacaciones)" }), /* @__PURE__ */ React.createElement("div", { className: "grid gap-6 md:grid-cols-2" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-sm font-semibold text-slate-700" }, "Ausentismo por categoría"), /* @__PURE__ */ React.createElement(BarrasH, { items: ["chofer", "portavalor", "custodio"].map((k) => ({ etiqueta: ROL_TXT[k], valor: Math.round(r.porRol[k].pct * 10) / 10, detalle: prev && prev.nDias ? `período anterior ${n(prev.porRol[k].pct)}%` : "" })), sufijo: "%", etiquetaAncho: 150 }), prev && prev.nDias ? /* @__PURE__ */ React.createElement("p", { className: "mt-3 text-sm text-slate-600" }, "Período anterior: ", ["chofer", "portavalor", "custodio"].map((k) => `${ROL_TXT[k]} ${n(prev.porRol[k].pct)}%`).join(" · ")) : null), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-sm font-semibold text-slate-700" }, "Presentismo por día"), /* @__PURE__ */ React.createElement(LineaPresentismo, { puntos: r.serie })))),
      // 3. Motivos
      /* @__PURE__ */ React.createElement("div", { key: "m" }, /* @__PURE__ */ React.createElement(Titulo, { k: "Motivos", t: r.motivos.length ? `${r.motivos[0][0]} es el motivo más frecuente` : "Motivos de ausencia", sub: "Personas-día por motivo en el período (sin vacaciones)" }), r.motivos.length ? /* @__PURE__ */ React.createElement(BarrasH, { items: r.motivos.slice(0, 8).map(([m, v]) => ({ etiqueta: m, valor: v })) }) : /* @__PURE__ */ React.createElement("p", { className: "text-slate-500" }, "Sin ausencias en el período.")),
      // 4. Top 10
      /* @__PURE__ */ React.createElement("div", { key: "t" }, /* @__PURE__ */ React.createElement(Titulo, { k: "Personas", t: "Los 10 que más faltaron", sub: `Días de ausencia en el período, sobre ${r.nDias} días con datos (sin vacaciones)` }), r.top10.length ? /* @__PURE__ */ React.createElement(BarrasH, { items: r.top10.map((x) => ({ etiqueta: x.nombre, valor: x.veces, detalle: `${ROL_TXT[x.rol]} · ${x.principal}` })), alto: 22 }) : /* @__PURE__ */ React.createElement("p", { className: "text-slate-500" }, "Sin ausencias en el período.")),
      // 5. Flota y recorridos
      /* @__PURE__ */ React.createElement("div", { key: "f" }, /* @__PURE__ */ React.createElement(Titulo, { k: "Flota y recorridos", t: r.unidadesFuera.length ? `${r.unidadesFuera.length} unidad${r.unidadesFuera.length > 1 ? "es" : ""} fuera de servicio en el período` : "Flota completa en el período", sub: r.diasFlota ? `Días fuera de servicio por unidad, sobre ${r.diasFlota} días con dato` : "Sin datos de flota" }), /* @__PURE__ */ React.createElement("div", { className: "grid gap-6 md:grid-cols-[3fr_2fr]" }, /* @__PURE__ */ React.createElement("div", null, r.unidadesFuera.length ? /* @__PURE__ */ React.createElement(BarrasH, { items: r.unidadesFuera.map((x) => ({ etiqueta: `Móvil ${x.u}`, valor: x.n, detalle: `${x.n} de ${r.diasFlota} días` })), max: r.diasFlota, etiquetaAncho: 130 }) : /* @__PURE__ */ React.createElement("p", { className: "text-slate-500" }, "Todas las unidades estuvieron operativas.")), /* @__PURE__ */ React.createElement("div", { className: "rounded-xl border border-slate-200 bg-slate-50 p-4" }, /* @__PURE__ */ React.createElement("p", { className: "text-xs font-bold uppercase tracking-wider text-slate-600" }, "Recorridos cubiertos"), /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-4xl font-bold tabular-nums text-slate-900" }, r.diasRec ? `${n(pct(r.completos, r.diasRec))}%` : "—"), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-sm text-slate-600" }, r.diasRec ? `${r.completos} de ${r.diasRec} días se armaron los ${r.base} recorridos` : "Sin citaciones guardadas"), r.conMenos.length > 0 && /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-sm text-amber-800" }, "Con menos: ", r.conMenos.map((d) => fmtFecha(d.fecha).slice(0, 5)).join(", ")), r.fijas.length > 0 && /* @__PURE__ */ React.createElement("p", { className: "mt-3 text-xs text-slate-500" }, "No incluye ", r.fijas.map(([u, m]) => `${u} (${m})`).join(", "), ".")))),
      // 6. Conclusiones
      /* @__PURE__ */ React.createElement("div", { key: "c", className: "flex h-full flex-col" }, /* @__PURE__ */ React.createElement(Titulo, { k: "Cierre", t: "Conclusiones y sugerencias" }), ia.estado === "listo" ? /* @__PURE__ */ React.createElement("div", { className: "min-h-0 flex-1 overflow-auto whitespace-pre-wrap text-base leading-relaxed text-slate-800" }, ia.texto) : ia.estado === "pensando" || ia.estado === "escribiendo" ? /* @__PURE__ */ React.createElement("div", { className: "min-h-0 flex-1 overflow-auto whitespace-pre-wrap text-base leading-relaxed text-slate-800" }, ia.texto || "Redactando…") : /* @__PURE__ */ React.createElement("div", { className: "flex-1" }, /* @__PURE__ */ React.createElement("ul", { className: "list-disc space-y-2 pl-5 text-base text-slate-800" }, (textoCierre(r, prev, periodoTxt).find((s) => s.titulo === "Alertas") || { lineas: ["Sin datos en el período."] }).lineas.map((l, k) => /* @__PURE__ */ React.createElement("li", { key: k }, l))), onRedactar && /* @__PURE__ */ React.createElement("button", { onClick: onRedactar, className: "mt-6 rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900" }, "Redactar conclusiones con Claude")))
    ];
    return /* @__PURE__ */ React.createElement("div", { ref: caja2, className: "fixed inset-0 z-50 flex flex-col bg-slate-900", style: { paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }, role: "dialog", "aria-label": "Presentación del cierre" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-between gap-2 px-4 py-2 text-xs text-slate-300" }, /* @__PURE__ */ React.createElement("span", null, "Diapositiva ", i + 1, " de ", total, " · usá las flechas del teclado"), /* @__PURE__ */ React.createElement("div", { className: "flex gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: pantallaCompleta, className: "rounded border border-slate-600 px-2 py-1 hover:bg-slate-800" }, "Pantalla completa"), /* @__PURE__ */ React.createElement("button", { onClick: onCerrar, className: "flex items-center gap-1 rounded border border-slate-600 px-2 py-1 hover:bg-slate-800" }, /* @__PURE__ */ React.createElement(X, { size: 12 }), " Cerrar"))), /* @__PURE__ */ React.createElement("div", { className: "flex min-h-0 flex-1 items-center justify-center px-4 pb-2" }, /* @__PURE__ */ React.createElement("div", { className: "relative flex aspect-[16/9] max-h-full w-full max-w-[1200px] flex-col overflow-hidden rounded-xl bg-white p-8 shadow-2xl md:p-10" }, /* @__PURE__ */ React.createElement("div", { className: "min-h-0 flex-1 overflow-auto" }, diapos[i]), /* @__PURE__ */ React.createElement("div", { className: "mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-400" }, /* @__PURE__ */ React.createElement("span", null, "Panel de Citación · ", periodoTxt), /* @__PURE__ */ React.createElement("span", { className: "tabular-nums" }, i + 1, " / ", total)))), /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-center gap-3 pb-3" }, /* @__PURE__ */ React.createElement("button", { onClick: () => setI(Math.max(0, i - 1)), disabled: i === 0, className: "rounded-full border border-slate-600 px-4 py-1.5 text-sm text-white disabled:opacity-30" }, "‹ Anterior"), /* @__PURE__ */ React.createElement("div", { className: "flex gap-1.5" }, Array.from({ length: total }, (_, k) => /* @__PURE__ */ React.createElement("button", { key: k, onClick: () => setI(k), "aria-label": `Ir a la diapositiva ${k + 1}`, className: `h-2 w-2 rounded-full ${k === i ? "bg-white" : "bg-slate-600"}` }))), /* @__PURE__ */ React.createElement("button", { onClick: () => setI(Math.min(total - 1, i + 1)), disabled: i === total - 1, className: "rounded-full border border-slate-600 px-4 py-1.5 text-sm text-white disabled:opacity-30" }, "Siguiente ›")));
  }
  function CierrePeriodo({ data, desde, hasta, hoy, desdeAnt, hastaAnt, periodoTxt, onTexto }) {
    const r = resumenPeriodo(data, desde, hasta, hoy);
    const prev = resumenPeriodo(data, desdeAnt, hastaAnt, hoy);
    const sec = textoCierre(r, prev, periodoTxt);
    const plano = sec.map((s) => `${s.titulo.toUpperCase()}
${s.lineas.map((l) => "- " + l).join("\n")}`).join("\n\n");
    const [copiado, setCopiado] = useState11("");
    const [ia, setIa] = useState11({ estado: "", texto: "" });
    const [hayIa, setHayIa] = useState11(!!(window.claude && window.claude.use));
    const [presentando, setPresentando] = useState11(false);
    const ctlRef = useRef3(null);
    const areaRef = useRef3(null);
    useEffect5(() => {
      onTexto && onTexto(plano, ia.estado === "listo" ? ia.texto : "");
    });
    useEffect5(() => {
      setIa({ estado: "", texto: "" });
    }, [desde, hasta]);
    const copiar = (txt) => {
      const ok = () => {
        setCopiado("Copiado.");
        setTimeout(() => setCopiado(""), 2e3);
      };
      try {
        navigator.clipboard.writeText(txt).then(ok, () => {
          if (areaRef.current) {
            areaRef.current.hidden = false;
            areaRef.current.value = txt;
            areaRef.current.select();
          }
          setCopiado("Seleccioné el texto: copialo con Ctrl+C.");
        });
      } catch (e) {
        setCopiado("Seleccioné el texto: copialo con Ctrl+C.");
      }
    };
    const redactar = async () => {
      const sample = window.claude && window.claude.use ? await window.claude.use("sample") : null;
      if (!sample) {
        setHayIa(false);
        return;
      }
      const ctl = new AbortController();
      ctlRef.current = ctl;
      setIa({ estado: "pensando", texto: "" });
      const prompt = `Sos un analista de operaciones de una empresa de transporte de caudales (camiones blindados). Con los datos de abajo, redactá en español rioplatense un cierre del período para el supervisor de operaciones: 1 párrafo de situación general, luego 3 a 5 conclusiones concretas y 2 o 3 sugerencias operativas (dotación por categoría y franja, taller, cobertura de recorridos, reparto de sábados). No inventes datos que no estén abajo; si un dato es estimado o falta, decilo. Las personas y unidades indicadas como "Fuera del análisis" ya están excluidas de los números: no las menciones ni hagas sugerencias sobre ellas. Sin títulos grandes ni emojis; usá viñetas simples para conclusiones y sugerencias. Máximo 250 palabras.

CIERRE AUTOMÁTICO:
${plano}

DATOS (JSON):
${JSON.stringify({ periodo: periodoTxt, actual: { ...r, fijas: void 0, excluidos: void 0 }, anterior: prev && prev.nDias ? { presPct: prev.presPct, porRol: prev.porRol, flotaPct: prev.flotaPct } : null })}`;
      try {
        const { text } = await sample(prompt, { signal: ctl.signal, onText: ({ text: t }) => setIa({ estado: "escribiendo", texto: t }) });
        setIa({ estado: "listo", texto: text });
      } catch (e) {
        if (e && e.code === "cancelled") return setIa({ estado: e.text ? "listo" : "", texto: e.text || "" });
        if (e && (e.code === "not_granted" || e.code === "unavailable" || e.code === "capability_disabled")) {
          setHayIa(false);
          return setIa({ estado: "", texto: "" });
        }
        setIa({ estado: "error", texto: e && e.code === "rate_limited" ? "Hay muchas consultas en curso: probá de nuevo en un rato." : "No se pudo redactar el cierre ahora. El cierre automático de arriba sigue disponible." });
      }
    };
    return /* @__PURE__ */ React.createElement("section", { className: "rounded-lg border border-slate-300 bg-white p-4" }, /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("h3", { className: "text-base font-bold text-slate-900" }, "Cierre del período ", /* @__PURE__ */ React.createElement("span", { className: "text-sm font-normal text-slate-600" }, periodoTxt)), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: () => setPresentando(true), disabled: !r.nDias, className: "rounded-md border border-sky-700 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-40" }, "Ver como presentación"), /* @__PURE__ */ React.createElement("button", { onClick: () => copiar(plano), className: "flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50" }, /* @__PURE__ */ React.createElement(Copy, { size: 12 }), " Copiar cierre"), hayIa && (ia.estado === "pensando" || ia.estado === "escribiendo" ? /* @__PURE__ */ React.createElement("button", { onClick: () => ctlRef.current && ctlRef.current.abort(), className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold" }, "Detener") : /* @__PURE__ */ React.createElement("button", { onClick: redactar, disabled: !r.nDias, className: "rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-40" }, ia.estado === "listo" ? "Volver a redactar con Claude" : "Redactar cierre con Claude")))), copiado && /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs text-emerald-700" }, copiado), /* @__PURE__ */ React.createElement("textarea", { ref: areaRef, hidden: true, readOnly: true, rows: 4, className: "mb-2 w-full rounded border border-slate-300 p-1 font-mono text-[11px]" }), /* @__PURE__ */ React.createElement("div", { className: "grid gap-3 md:grid-cols-2" }, sec.map((s) => /* @__PURE__ */ React.createElement("div", { key: s.titulo, className: `min-w-0 ${s.titulo === "Alertas" ? "rounded-md border border-amber-300 bg-amber-50 p-2" : ""}` }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600" }, s.titulo), /* @__PURE__ */ React.createElement("ul", { className: "list-disc space-y-0.5 pl-4 text-xs text-slate-800" }, s.lineas.map((l, i) => /* @__PURE__ */ React.createElement("li", { key: i }, l)))))), ia.estado && /* @__PURE__ */ React.createElement("div", { className: "mt-3 rounded-md border border-violet-200 bg-violet-50 p-3" }, /* @__PURE__ */ React.createElement("div", { className: "mb-1 flex items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("p", { className: "text-[11px] font-bold uppercase tracking-wider text-violet-900" }, "Cierre redactado por Claude"), ia.estado === "listo" && /* @__PURE__ */ React.createElement("button", { onClick: () => copiar(ia.texto), className: "flex items-center gap-1 rounded border border-violet-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-violet-900" }, /* @__PURE__ */ React.createElement(Copy, { size: 11 }), " Copiar")), ia.estado === "pensando" ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-violet-900" }, "Pensando… (la primera vez te pide permiso para usar Claude)") : ia.estado === "error" ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-red-700" }, ia.texto) : /* @__PURE__ */ React.createElement("p", { className: "whitespace-pre-wrap text-xs leading-relaxed text-slate-800" }, ia.texto)), presentando && /* @__PURE__ */ React.createElement(Presentacion, { r, prev, periodoTxt, ia, onRedactar: hayIa ? redactar : null, onCerrar: () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen();
      } catch (e) {
      }
      setPresentando(false);
    } }), /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-[10px] text-slate-500" }, 'El cierre se arma con el período elegido arriba. Las vacaciones no cuentan como ausencia. Quedan fuera del análisis las personas con una situación larga cargada (etiqueta ámbar) y las unidades con asignación fija. "Muchas faltas" = ', UMBRAL_FALTAS, " o más en el período. La comparación es contra el período anterior del mismo tipo."));
  }
  function IndicadoresTab({ data, persist }) {
    const hoy = todayISO();
    const [msgParte, setMsgParte] = useState11(null);
    const [seguroBorrar, setSeguroBorrar] = useState11(false);
    const [modo, setModo] = useState11("p20");
    const claveHoy = (() => {
      const [a, m, d] = hoy.split("-").map(Number);
      if (modo === "p20" && d > 20) return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
      return `${a}-${String(m).padStart(2, "0")}`;
    })();
    const [clave, setClave] = useState11(claveHoy);
    const opcionesPeriodo = Array.from({ length: 8 }, (_, i) => {
      const [a, m] = claveHoy.split("-").map(Number);
      const t = a * 12 + (m - 1) - i;
      return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`;
    });
    const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
    const nombrePeriodo = (k) => {
      const [a, m] = k.split("-").map(Number);
      const [d, h] = rangoPeriodo(modo, k);
      return modo === "mes" ? `${MESES[m - 1]} ${a}` : `${fmtFecha(d)} al ${fmtFecha(h)}`;
    };
    const [desde, hasta] = rangoPeriodo(modo, clave);
    const claveAnt = (() => {
      const [a, m] = clave.split("-").map(Number);
      const t = a * 12 + (m - 1) - 1;
      return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`;
    })();
    const rangoAnt = rangoPeriodo(modo, claveAnt);
    const cierreRef = useRef3({ a: "", b: "" });
    const rolTxt = { chofer: "Choferes", portavalor: "Portavalores", custodio: "Custodios" };
    const partes = data.partes || {};
    const armarDias = (d0, h0) => [.../* @__PURE__ */ new Set([...data.citaciones.map((c) => c.fecha), ...Object.keys(partes)])].filter((f) => f >= d0 && f <= h0 && f <= hoy).sort().map((f) => {
      const cit = data.citaciones.find((c2) => c2.fecha === f);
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
      dias.forEach((d) => Object.entries(d.foto.aus[r] || {}).forEach(([k, v]) => {
        if (sinVac && k === "Vacaciones") return;
        mot[k] = (mot[k] || 0) + v;
      }));
      const dot = dias.reduce((a, d) => a + d.foto.dot[r], 0), aus = Object.values(mot).reduce((a, b) => a + b, 0);
      return { r, dotProm: nDias ? Math.round(dot / nDias * 10) / 10 : 0, ausProm: nDias ? Math.round(aus / nDias * 10) / 10 : 0, ausPct: pct(aus, dot), mot };
    });
    const resumenRol = resumenDe(false);
    const [conVacCat, setConVacCat] = useState11(false);
    const sinVacCat = !conVacCat;
    const resumenCat = resumenDe(sinVacCat);
    const presPct = pct(dias.reduce((a, d) => a + dotTot(d.foto) - ausTot(d.foto), 0), dias.reduce((a, d) => a + dotTot(d.foto), 0));
    const peor = [...resumenDe(true)].sort((a, b) => b.ausPct - a.ausPct)[0];
    const motivosUsados = [...MOTIVOS_ORDEN.filter((m) => resumenRol.some((x) => x.mot[m])), ...[...new Set(resumenRol.flatMap((x) => Object.keys(x.mot)))].filter((m) => !MOTIVOS_ORDEN.includes(m))];
    const ausentesRol = { chofer: {}, portavalor: {}, custodio: {} };
    dias.forEach((d) => (d.foto.quienes || []).forEach(([id, nombre, rol, m]) => {
      if (!ausentesRol[rol]) return;
      const x = ausentesRol[rol][id] = ausentesRol[rol][id] || { id, nombre, dias: 0, mot: {}, fechas: [] };
      x.dias++;
      x.mot[m] = (x.mot[m] || 0) + 1;
      x.fechas.push(d.fecha);
    }));
    const listaAus = (rol) => Object.values(ausentesRol[rol]).sort((a, b) => b.dias - a.dias || a.nombre.localeCompare(b.nombre));
    const listaAusCat = (rol) => !sinVacCat ? listaAus(rol) : Object.values(ausentesRol[rol]).map((a) => {
      const vacF = new Set(dias.filter((d) => (d.foto.quienes || []).some((q) => q[0] === a.id && q[3] === "Vacaciones")).map((d) => d.fecha));
      const mot = Object.fromEntries(Object.entries(a.mot).filter(([m]) => m !== "Vacaciones"));
      return { ...a, mot, dias: a.dias - (a.mot.Vacaciones || 0), fechas: a.fechas.filter((f) => !vacF.has(f)) };
    }).filter((a) => a.dias > 0).sort((a, b) => b.dias - a.dias || a.nombre.localeCompare(b.nombre));
    const [conVacDia, setConVacDia] = useState11(false);
    const ausDia = (foto, rol) => Object.entries(foto.aus[rol] || {}).reduce((a, [m, n]) => a + (!conVacDia && m === "Vacaciones" ? 0 : n), 0);
    const ausTotDia = (foto) => ausDia(foto, "chofer") + ausDia(foto, "portavalor") + ausDia(foto, "custodio");
    const motivosCat = motivosUsados.filter((m) => !(sinVacCat && m === "Vacaciones"));
    const [abierto, setAbierto] = useState11("");
    const fijas = data.unidadesFijas || {};
    const [nuevaFija, setNuevaFija] = useState11({ u: "", m: "" });
    const agregarFija = () => {
      const u = nuevaFija.u, m = nuevaFija.m.trim();
      if (!u || !m) return;
      persist((prev) => ({ ...prev, unidadesFijas: { ...prev.unidadesFijas || {}, [u]: m } }));
      setNuevaFija({ u: "", m: "" });
    };
    const quitarFija = (u) => persist((prev) => {
      const f = { ...prev.unidadesFijas || {} };
      delete f[u];
      return { ...prev, unidadesFijas: f };
    });
    const porIdInd = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    const situacion = (id) => {
      const p = porIdInd[id];
      if (!p || presenteEn(p, hoy) || p.estado === "Vacaciones" || !p.nota) return "";
      return estadoEfectivo(p, hoy, "Presente") !== "Presente" ? p.nota.trim() : "";
    };
    const Marca = ({ id }) => {
      const t = situacion(id);
      return t ? /* @__PURE__ */ React.createElement("span", { className: "ml-1 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900", title: "Situación cargada en el panel" }, t) : null;
    };
    const [conVac, setConVac] = useState11(false);
    const top10 = ["chofer", "portavalor", "custodio"].flatMap((r) => Object.values(ausentesRol[r]).map((a) => {
      const mot = Object.entries(a.mot).filter(([m]) => conVac || m !== "Vacaciones");
      const veces = mot.reduce((t, [, n]) => t + n, 0);
      const principal = mot.sort((x, y) => y[1] - x[1])[0];
      return { ...a, rol: r, veces, principal: principal ? principal[0] : "", motivos: mot };
    })).filter((a) => a.veces > 0).sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre)).slice(0, 10);
    const [diaAbierto, setDiaAbierto] = useState11("");
    const estimados = dias.filter((d) => d.foto.estimada && d.foto.fuente !== "parte").length;
    const conParte = dias.filter((d) => d.foto.fuente === "parte").length;
    const ROLES_VAC = ["chofer", "portavalor", "custodio"];
    const vacDe = (ds) => {
      const r = {};
      let vT = 0, dT = 0;
      ROLES_VAC.forEach((rol) => {
        const v = ds.reduce((a, d) => a + ((d.foto.aus[rol] || {}).Vacaciones || 0), 0);
        const dt = ds.reduce((a, d) => a + (d.foto.dot[rol] || 0), 0);
        r[rol] = { v, pct: pct(v, dt), prom: ds.length ? Math.round(v / ds.length * 10) / 10 : 0 };
        vT += v;
        dT += dt;
      });
      r.tot = { v: vT, pct: pct(vT, dT), prom: ds.length ? Math.round(vT / ds.length * 10) / 10 : 0 };
      return r;
    };
    const vac = vacDe(dias);
    const vacAnt = diasAnt.length ? vacDe(diasAnt) : null;
    const difTxt = (a, b) => {
      const d = Math.round((a - b) * 10) / 10;
      return d === 0 ? "igual que el anterior" : `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toLocaleString("es-AR")} pts vs anterior`;
    };
    const claveSig = (() => {
      const [a, m] = claveHoy.split("-").map(Number);
      const t = a * 12 + m;
      return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`;
    })();
    const [sigD, sigH] = rangoPeriodo(modo, claveSig);
    const proxVac = (() => {
      const habiles = [];
      for (let f = sigD; f <= sigH; f = sumarDias(f, 1)) if (esHabil(f)) habiles.push(f);
      const porRol = {};
      const porDia = {};
      ROLES_VAC.forEach((rol) => {
        porRol[rol] = { dot: 0, diasP: 0, personas: [], pico: 0, picoF: "" };
      });
      data.personal.forEach((p) => {
        if (!porRol[p.rol]) return;
        porRol[p.rol].dot++;
        const rs = [...p.vacs || []];
        if (p.estado === "Vacaciones" && p.desde && p.hasta) rs.push({ desde: p.desde, hasta: p.hasta });
        const fs = habiles.filter((f) => rs.some((v) => f >= v.desde && f <= v.hasta));
        if (!fs.length) return;
        porRol[p.rol].diasP += fs.length;
        porRol[p.rol].personas.push({ id: p.id, nombre: p.nombre.trim(), desde: fs[0], hasta: fs[fs.length - 1], dias: fs.length, prioridad: p.prioridad });
        fs.forEach((f) => {
          porDia[p.rol + f] = (porDia[p.rol + f] || 0) + 1;
        });
      });
      ROLES_VAC.forEach((rol) => {
        const x = porRol[rol];
        habiles.forEach((f) => {
          if ((porDia[rol + f] || 0) > x.pico) {
            x.pico = porDia[rol + f];
            x.picoF = f;
          }
        });
        x.pct = pct(x.diasP, x.dot * habiles.length);
        x.personas.sort((a, b) => a.desde.localeCompare(b.desde) || a.nombre.localeCompare(b.nombre));
      });
      const dTot = ROLES_VAC.reduce((a, r) => a + porRol[r].dot, 0) * habiles.length;
      return { habiles: habiles.length, porRol, pct: pct(ROLES_VAC.reduce((a, r) => a + porRol[r].diasP, 0), dTot), personas: ROLES_VAC.reduce((a, r) => a + porRol[r].personas.length, 0) };
    })();
    const PICO_ALERTA = { chofer: 3, portavalor: 3, custodio: 4 };
    const diasFlota = dias.filter((d) => d.foto.noOp);
    const nFijasT = data.flota.filter((u) => fijas[u.numero]).length;
    const flotaPct = pct(diasFlota.reduce((a, d) => a + d.foto.flota - nFijasT - Object.keys(d.foto.noOp).filter((u) => !fijas[u]).length, 0), diasFlota.reduce((a, d) => a + d.foto.flota - nFijasT, 0));
    const diasFuera = {};
    diasFlota.forEach((d) => Object.entries(d.foto.noOp).forEach(([u, e0]) => {
      const e = e0 === "En taller" || e0 === "Sin dato" ? "Taller" : e0;
      const x = diasFuera[u] = diasFuera[u] || { dias: 0, motivos: {} };
      x.dias++;
      x.motivos[e] = (x.motivos[e] || 0) + 1;
    }));
    const unidadesFuera = Object.entries(diasFuera).sort((a, b) => b[1].dias - a[1].dias || a[0].localeCompare(b[0], void 0, { numeric: true }));
    const diasRec = dias.filter((d) => d.rec);
    const con19 = diasRec.filter((d) => d.rec.total === RECORRIDOS_BASE.length && !d.rec.quitados.length).length;
    const menos = diasRec.filter((d) => d.rec.total < RECORRIDOS_BASE.length).length;
    const mas = diasRec.filter((d) => d.rec.total > RECORRIDOS_BASE.length).length;
    const sab = data.sabados || normSabados(null);
    const porLeg = {};
    data.personal.forEach((p) => {
      const l = legajoDe(p);
      if (l) porLeg[l] = p;
    });
    const diasExtra = Object.keys(sab.hist).filter((f) => f >= desde && f <= hasta).sort();
    const anotoEnPeriodo = new Set(diasExtra.flatMap((f) => [...sab.hist[f].t, ...sab.hist[f].a, ...sab.anot[f] || []]));
    const reparto = [...anotoEnPeriodo].filter((l) => porLeg[l]).map((l) => ({ l, p: porLeg[l], n: diasExtra.filter((f) => sab.hist[f].t.includes(l)).length })).sort((a, b) => b.n - a.n || a.p.nombre.localeCompare(b.p.nombre));
    const maxN = reparto.length ? reparto[0].n : 0, minN = reparto.length ? reparto[reparto.length - 1].n : 0;
    const st = statsSabados(sab.hist, sumarDias(hoy, 1));
    const histFechas = Object.keys(sab.hist).filter((f) => f <= hoy);
    const ultimosAnot = new Set(histFechas.sort().slice(-8).flatMap((f) => [...sab.hist[f].t, ...sab.hist[f].a]));
    const esperando = [...ultimosAnot].filter((l) => porLeg[l]).map((l) => ({ l, p: porLeg[l], ultimo: st[l] && st[l].ultimo || "", sin: st[l] && st[l].ultimo ? histFechas.filter((f) => f > st[l].ultimo).length : Infinity })).sort((a, b) => a.ultimo === b.ultimo ? a.p.nombre.localeCompare(b.p.nombre) : a.ultimo < b.ultimo ? -1 : 1).slice(0, 12);
    const conDato = diasExtra.filter((f) => Array.isArray(sab.hist[f].na));
    const soloAnot = conDato.filter((f) => !sab.hist[f].na.length).length;
    const subirParte = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const { dias: nuevos, avisos } = leerPartes(await leerLibroXlsx(file));
        const fs = Object.keys(nuevos).sort();
        if (!fs.length) return setMsgParte({ ok: false, t: "No encontré hojas con Legajo y Motivo en ese archivo." });
        const porLeg2 = {};
        data.personal.forEach((p) => {
          const l = legajoDe(p);
          if (l) porLeg2[l] = p;
        });
        const fuera = [...new Set(fs.flatMap((f) => nuevos[f].filter((x) => !porLeg2[x[0]]).map((x) => `${x[1] || x[0]}`)))];
        persist((prev) => ({ ...prev, partes: { ...prev.partes || {}, ...nuevos } }));
        const total = fs.reduce((a, f) => a + nuevos[f].length, 0);
        setMsgParte({ ok: true, t: `Se cargó el parte de "${file.name}": ${fs.length} día(s), del ${fmtFecha(fs[0])} al ${fmtFecha(fs[fs.length - 1])}, ${total} ausencias.` + (fuera.length ? ` No están en Personal (se cuentan por su categoría del parte): ${fuera.join(", ")}.` : "") + (avisos.length ? " " + avisos.join(" ") : "") });
      } catch (err) {
        setMsgParte({ ok: false, t: err.message || "No pude leer el archivo." });
      }
    };
    const borrarPartes = () => persist((prev) => {
      const pt = { ...prev.partes || {} };
      Object.keys(pt).forEach((f) => {
        if (f >= desde && f <= hasta) delete pt[f];
      });
      return { ...prev, partes: pt };
    });
    const exportarParte = () => {
      const porLeg2 = {};
      data.personal.forEach((p) => {
        const l = legajoDe(p);
        if (l) porLeg2[l] = p;
      });
      const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
      if (!dias.length) return setMsgParte({ ok: false, t: "No hay días con datos en el período elegido." });
      const hojas = dias.map(({ fecha, foto }) => {
        let filas;
        if (partes[fecha]) {
          filas = parteDelDia(data, fecha).map(([l, nombre2, serv, m, obs]) => {
            const p = porLeg2[l];
            return { legajo: l, nombre: nombre2 || (p ? p.nombre.trim() : ""), servicio: serv || (p ? SERVICIO_DE_ROL[p.rol] : ""), motivo: m, obs };
          });
        } else {
          filas = (foto.quienes || []).map(([id, nombre2, rol, m]) => {
            const p = porId[id];
            const leg = p ? legajoDe(p) : String(id).replace(/^leg/, "");
            return { legajo: leg, nombre: p ? p.nombre.trim() : nombre2, servicio: SERVICIO_DE_ROL[rol] || rol, motivo: MOTIVO_PARTE_DE_ESTADO[m] || m, obs: p && p.nota && m !== "Vacaciones" && estadoEfectivo(p, fecha, "Presente") === m ? p.nota : "" };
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
        datosM.push([p ? /^\d+$/.test(l) ? Number(l) : l : "", p ? SERVICIO_DE_ROL[p.rol] : "", p ? p.nombre.trim() : "", "", mo ? mo[0] : "", mo ? mo[1] : ""]);
      }
      hojas.push({ nombre: "DATOS", matriz: datosM });
      const cierreHoja = [["Cierre del período " + nombrePeriodo(clave)], ...String(cierreRef.current.a || "").split("\n").map((l) => [l])];
      if (cierreRef.current.b) cierreHoja.push([""], ["CIERRE REDACTADO POR CLAUDE"], ...cierreRef.current.b.split("\n").map((l) => [l]));
      hojas.push({ nombre: "Cierre", matriz: cierreHoja });
      const [d1, h1] = [desde, hasta].map((f) => f.split("-").reverse().join("-"));
      const nombre = `Parte de Ausentismo ${d1} al ${h1}`;
      const sinParte = dias.filter((d) => !partes[d.fecha]).length;
      setMsgParte({ ok: true, t: `Preparando "${nombre}.xlsx"...` });
      descargarLibro(nombre, hojas).then((r) => setMsgParte(r === "declinado" ? { ok: false, t: `No se guardó "${nombre}.xlsx".` } : r === "error" ? { ok: false, t: "No se pudo descargar el Excel desde acá." } : { ok: true, t: `Se generó "${nombre}.xlsx" con ${dias.length} día(s)` + (sinParte ? `; ${sinParte} sin parte cargado salen con los datos del panel.` : ".") })).catch(() => setMsgParte({ ok: false, t: "No se pudo generar el Excel." }));
    };
    const th = "px-2 py-1.5";
    const td = "px-2 py-1";
    return /* @__PURE__ */ React.createElement("div", { className: "space-y-5" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs" }, /* @__PURE__ */ React.createElement("div", { className: "flex gap-1", role: "radiogroup", "aria-label": "Tipo de período" }, [["p20", "Del 19 al 20"], ["mes", "Mes calendario"]].map(([k, l]) => /* @__PURE__ */ React.createElement("button", { key: k, role: "radio", "aria-checked": modo === k, onClick: () => {
      setModo(k);
    }, className: `rounded-full border px-3 py-1 font-semibold ${modo === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}` }, l))), /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Período", /* @__PURE__ */ React.createElement("select", { id: "ind-periodo", value: opcionesPeriodo.includes(clave) ? clave : claveHoy, onChange: (e) => setClave(e.target.value), className: inputCls + " mt-0.5 block w-56" }, opcionesPeriodo.map((k) => /* @__PURE__ */ React.createElement("option", { key: k, value: k }, nombrePeriodo(k))))), /* @__PURE__ */ React.createElement("span", { className: "text-slate-600" }, nDias, " día", nDias === 1 ? "" : "s", " hábil", nDias === 1 ? "" : "es", " con datos (", conParte, " con parte de ausentismo) · ", diasExtra.length, " sábado", diasExtra.length === 1 ? "" : "s", "/feriado", diasExtra.length === 1 ? "" : "s")), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs" }, /* @__PURE__ */ React.createElement("label", { className: "cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-semibold hover:bg-slate-100" }, "Adjuntar parte de ausentismo (.xlsx)", /* @__PURE__ */ React.createElement("input", { type: "file", accept: ".xlsx", className: "hidden", onChange: subirParte })), /* @__PURE__ */ React.createElement("button", { onClick: exportarParte, className: "rounded-md bg-slate-800 px-3 py-1.5 font-semibold text-white hover:bg-slate-900" }, "Exportar parte de ausentismo"), conParte > 0 && (seguroBorrar ? /* @__PURE__ */ React.createElement("span", { className: "flex items-center gap-1" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-red-700" }, "¿Borrar los ", conParte, " partes de este período?"), /* @__PURE__ */ React.createElement("button", { onClick: () => {
      borrarPartes();
      setSeguroBorrar(false);
    }, className: "rounded border border-red-600 bg-red-600 px-2 py-0.5 font-semibold text-white" }, "Sí"), /* @__PURE__ */ React.createElement("button", { onClick: () => setSeguroBorrar(false), className: "rounded border border-slate-300 bg-white px-2 py-0.5" }, "No")) : /* @__PURE__ */ React.createElement("button", { onClick: () => setSeguroBorrar(true), className: "rounded-md border border-red-300 bg-red-50 px-3 py-1.5 font-semibold text-red-700" }, "Borrar partes del período")), /* @__PURE__ */ React.createElement("span", { className: "text-slate-600" }, "El parte reemplaza los ausentes de cada día que trae (una hoja por día). Si un día ya tenía parte, se pisa con el nuevo."), msgParte && /* @__PURE__ */ React.createElement("p", { className: `w-full ${msgParte.ok ? "text-emerald-700" : "text-red-700"}` }, msgParte.t)), estimados > 0 && /* @__PURE__ */ React.createElement("p", { className: "rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" }, estimados, " día", estimados > 1 ? "s" : "", " se guardaron antes de que existiera este tablero (marcados EST.). Para esos días, ausentes = personal que no figura en la planilla, y unidades fuera = móviles que no figuran en la planilla (puede incluir alguna que estaba operativa pero no se usó); ninguno tiene motivo. Desde ahora, cada citación que confirmás guarda los datos completos."), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" }, /* @__PURE__ */ React.createElement(Tarjeta, { titulo: "Presentismo", valor: nDias ? `${presPct.toLocaleString("es-AR")}%` : "—", detalle: `Personal presente sobre la dotación (${data.personal.length} personas)` }), /* @__PURE__ */ React.createElement(Tarjeta, { titulo: "Vacaciones del período", valor: nDias ? `${vac.tot.pct.toLocaleString("es-AR")}%` : "—", detalle: nDias ? `≈ ${vac.tot.prom.toLocaleString("es-AR")} personas por día · ${vacAnt ? difTxt(vac.tot.pct, vacAnt.tot.pct) + ` (${vacAnt.tot.pct.toLocaleString("es-AR")}%)` : "sin datos del período anterior"}` : "" }), /* @__PURE__ */ React.createElement(Tarjeta, { titulo: "Categoría más corta", valor: nDias && peor ? rolTxt[peor.r] : "—", detalle: nDias && peor ? `${peor.ausPct.toLocaleString("es-AR")}% de ausentismo (sin vacaciones)` : "", alerta: nDias && peor && peor.ausPct >= 10 }), /* @__PURE__ */ React.createElement(Tarjeta, { titulo: "Flota operativa", valor: nDias ? `${flotaPct.toLocaleString("es-AR")}%` : "—", detalle: `Unidades operativas sobre ${data.flota.length - nFijasT}${nFijasT ? ` (sin ${Object.keys(fijas).join(" y ")}, asignación fija)` : ""}` }), (() => {
      const base = RECORRIDOS_BASE.length;
      const cumpl = diasRec.length ? pct(diasRec.filter((d) => d.rec.total >= base && !d.rec.quitados.length).length, diasRec.length) : 0;
      const diasMenos = diasRec.filter((d) => d.rec.total < base || d.rec.quitados.length);
      const alerta = diasRec.length && cumpl < 100;
      const Chip = ({ color, texto, n, tip }) => /* @__PURE__ */ React.createElement("span", { className: "flex items-center gap-1 text-[11px] text-slate-700", title: tip }, /* @__PURE__ */ React.createElement("span", { className: `inline-block h-2 w-2 rounded-full ${color}` }), texto, ": ", /* @__PURE__ */ React.createElement("b", { className: "tabular-nums text-slate-900" }, n));
      return /* @__PURE__ */ React.createElement("div", { className: `rounded-lg border bg-white p-3 ${alerta ? "border-amber-400" : "border-slate-200"}` }, /* @__PURE__ */ React.createElement("p", { className: "text-[11px] font-bold uppercase tracking-wider text-slate-600" }, "Recorridos cubiertos"), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-2xl font-bold tabular-nums text-slate-900" }, diasRec.length ? `${cumpl.toLocaleString("es-AR")}%` : "—"), /* @__PURE__ */ React.createElement("p", { className: "mt-0.5 text-[11px] text-slate-600" }, diasRec.length ? `${con19} de ${diasRec.length} días se armaron los ${base} recorridos` : "Sin citaciones guardadas en el período"), diasRec.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mt-1.5 flex flex-wrap gap-x-3 gap-y-1" }, /* @__PURE__ */ React.createElement(Chip, { color: "bg-emerald-600", texto: "Completos", n: con19, tip: `Días con los ${base} recorridos` }), /* @__PURE__ */ React.createElement(Chip, { color: "bg-amber-500", texto: "Con menos", n: menos, tip: "Días en que hubo que sacar recorridos" }), /* @__PURE__ */ React.createElement(Chip, { color: "bg-sky-600", texto: "Con más", n: mas, tip: "Días con recorridos adicionales o servicios especiales" })), diasMenos.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mt-1.5 border-t border-slate-100 pt-1 text-[11px] text-amber-900" }, diasMenos.map((d) => /* @__PURE__ */ React.createElement("p", { key: d.fecha }, fmtFecha(d.fecha).slice(0, 5), ": ", d.rec.total, " recorridos", d.rec.quitados.length ? ` (se ${d.rec.quitados.length > 1 ? "sacaron los" : "sacó el"} ${d.rec.quitados.join(", ")})` : ""))), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-[10px] text-slate-500" }, "Solo días con citación guardada. Base: ", base, " recorridos."));
    })()), /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Vacaciones"), /* @__PURE__ */ React.createElement("div", { className: "grid gap-3 lg:grid-cols-2" }, /* @__PURE__ */ React.createElement("div", { className: "min-w-0 overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("p", { className: "border-b border-slate-100 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600" }, "Por categoría en el período"), !nDias ? /* @__PURE__ */ React.createElement("p", { className: "p-3 text-center text-xs text-slate-500" }, "Sin días con datos en el período.") : /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "text-left text-[11px] text-slate-500" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: th }, "Categoría"), /* @__PURE__ */ React.createElement("th", { className: th + " text-right" }, "% de vacaciones"), /* @__PURE__ */ React.createElement("th", { className: th + " text-right" }, "Personas por día"), /* @__PURE__ */ React.createElement("th", { className: th + " text-right" }, "Días-persona"), /* @__PURE__ */ React.createElement("th", { className: th + " text-right" }, "Período anterior"))), /* @__PURE__ */ React.createElement("tbody", null, [...ROLES_VAC, "tot"].map((r) => /* @__PURE__ */ React.createElement("tr", { key: r, className: `border-t border-slate-100 ${r === "tot" ? "font-bold" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: td + " font-semibold" }, r === "tot" ? "Total" : rolTxt[r]), /* @__PURE__ */ React.createElement("td", { className: td + " text-right tabular-nums" }, vac[r].pct.toLocaleString("es-AR"), "%"), /* @__PURE__ */ React.createElement("td", { className: td + " text-right tabular-nums" }, vac[r].prom.toLocaleString("es-AR")), /* @__PURE__ */ React.createElement("td", { className: td + " text-right tabular-nums" }, vac[r].v), /* @__PURE__ */ React.createElement("td", { className: td + " text-right tabular-nums text-slate-600" }, vacAnt ? /* @__PURE__ */ React.createElement(React.Fragment, null, vacAnt[r].pct.toLocaleString("es-AR"), "% ", /* @__PURE__ */ React.createElement("span", { className: vac[r].pct > vacAnt[r].pct ? "text-amber-700" : "text-emerald-700" }, vac[r].pct === vacAnt[r].pct ? "=" : vac[r].pct > vacAnt[r].pct ? "▲" : "▼")) : "—"))))), /* @__PURE__ */ React.createElement("p", { className: "border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500" }, "Días-persona de vacaciones sobre la dotación de cada día hábil con datos. No cambia el presentismo. Período anterior: ", fmtFecha(rangoAnt[0]), " al ", fmtFecha(rangoAnt[1]), ".")), /* @__PURE__ */ React.createElement("div", { className: "min-w-0 overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("p", { className: "border-b border-slate-100 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600" }, "Lo que viene: ", nombrePeriodo(claveSig)), !proxVac.personas ? /* @__PURE__ */ React.createElement("p", { className: "p-3 text-center text-xs text-slate-500" }, "No hay vacaciones cargadas para ese período.") : /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "text-left text-[11px] text-slate-500" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: th }, "Categoría"), /* @__PURE__ */ React.createElement("th", { className: th + " text-right" }, "Personas"), /* @__PURE__ */ React.createElement("th", { className: th + " text-right" }, "% previsto"), /* @__PURE__ */ React.createElement("th", { className: th }, "Pico (mismo día)"))), /* @__PURE__ */ React.createElement("tbody", null, ROLES_VAC.map((r) => {
      const x = proxVac.porRol[r];
      const alerta = x.pico >= PICO_ALERTA[r];
      return /* @__PURE__ */ React.createElement(React.Fragment, { key: r }, /* @__PURE__ */ React.createElement("tr", { className: "border-t border-slate-100" }, /* @__PURE__ */ React.createElement("td", { className: td + " font-semibold" }, x.personas.length ? /* @__PURE__ */ React.createElement("button", { onClick: () => setAbierto(abierto === "vac" + r ? "" : "vac" + r), className: "font-semibold underline decoration-dotted", "aria-expanded": abierto === "vac" + r }, rolTxt[r]) : rolTxt[r]), /* @__PURE__ */ React.createElement("td", { className: td + " text-right tabular-nums" }, x.personas.length), /* @__PURE__ */ React.createElement("td", { className: td + " text-right tabular-nums" }, x.pct.toLocaleString("es-AR"), "%"), /* @__PURE__ */ React.createElement("td", { className: td }, x.pico ? /* @__PURE__ */ React.createElement("span", { className: alerta ? "rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900" : "" }, x.pico, " el ", fmtFecha(x.picoF).slice(0, 5), alerta ? " · revisar" : "") : "—")), abierto === "vac" + r && x.personas.map((pp) => /* @__PURE__ */ React.createElement("tr", { key: pp.id, className: "bg-slate-50 text-slate-700" }, /* @__PURE__ */ React.createElement("td", { className: td + " pl-5", colSpan: 2 }, pp.nombre, pp.prioridad && /* @__PURE__ */ React.createElement("span", { className: "ml-1 rounded bg-violet-100 px-1 text-[10px] font-semibold text-violet-900" }, "A")), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums", colSpan: 2 }, fmtFecha(pp.desde).slice(0, 5), " al ", fmtFecha(pp.hasta).slice(0, 5), " · ", pp.dias, " día", pp.dias === 1 ? "" : "s", " hábil", pp.dias === 1 ? "" : "es"))));
    }))), /* @__PURE__ */ React.createElement("p", { className: "border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500" }, proxVac.habiles, " días hábiles. Sale de las vacaciones cargadas en el panel; tocá la categoría para ver quiénes. Se marca el pico si se juntan ", PICO_ALERTA.chofer, "+ choferes o portavalores, o ", PICO_ALERTA.custodio, "+ custodios el mismo día.")))), /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("div", { className: "mb-1 flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("h3", { className: "text-sm font-bold text-slate-800" }, "Los 10 que más faltan en el período"), /* @__PURE__ */ React.createElement("label", { className: "flex items-center gap-1 text-xs text-slate-700" }, /* @__PURE__ */ React.createElement("input", { id: "ind-convac", type: "checkbox", checked: conVac, onChange: (e) => setConVac(e.target.checked) }), " Contar vacaciones")), !top10.length ? /* @__PURE__ */ React.createElement("p", { className: "rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600" }, "No hay ausencias ", conVac ? "" : "(sin contar vacaciones) ", "en este período.") : /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "#"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Apellido y nombre"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Categoría"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Veces que faltó"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Motivos"))), /* @__PURE__ */ React.createElement("tbody", null, top10.map((a, i) => /* @__PURE__ */ React.createElement("tr", { key: a.nombre + a.rol, className: "border-t border-slate-100" }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums text-slate-500" }, i + 1), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-semibold" }, a.nombre, /* @__PURE__ */ React.createElement(Marca, { id: a.id })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, (ROLES.find((r) => r.key === a.rol) || {}).uno), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2", title: `${a.veces} de ${nDias} días` }, /* @__PURE__ */ React.createElement("div", { className: "h-2 w-24 overflow-hidden rounded-full bg-slate-200" }, /* @__PURE__ */ React.createElement("div", { className: "h-full rounded-full bg-sky-700", style: { width: Math.min(100, a.veces / Math.max(1, top10[0].veces) * 100) + "%" } })), /* @__PURE__ */ React.createElement("span", { className: "tabular-nums font-bold text-slate-900" }, a.veces), /* @__PURE__ */ React.createElement("span", { className: "text-slate-500" }, "de ", nDias))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-slate-700" }, a.motivos.map(([m, n]) => a.motivos.length > 1 ? `${m} (${n})` : m).join(" · ")))))), /* @__PURE__ */ React.createElement("p", { className: "border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500" }, "Cuenta los días hábiles del período en que figura ausente", conVac ? "" : ", sin contar vacaciones", '. En los días EST. el motivo es "Sin dato".'))), /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("div", { className: "mb-1 flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("h3", { className: "text-sm font-bold text-slate-800" }, "Ausentismo por categoría", sinVacCat ? " (sin vacaciones)" : ""), /* @__PURE__ */ React.createElement("label", { className: "flex items-center gap-1 text-xs text-slate-700" }, /* @__PURE__ */ React.createElement("input", { id: "ind-convac-cat", type: "checkbox", checked: conVacCat, onChange: (e) => setConVacCat(e.target.checked) }), " Contar vacaciones")), !nDias ? /* @__PURE__ */ React.createElement("p", { className: "rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600" }, "No hay citaciones guardadas en este período.") : /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: th }, "Categoría"), /* @__PURE__ */ React.createElement("th", { className: th }, "Dotación"), /* @__PURE__ */ React.createElement("th", { className: th }, "Ausentes por día"), /* @__PURE__ */ React.createElement("th", { className: th }, "Ausentismo"), motivosCat.map((m) => /* @__PURE__ */ React.createElement("th", { key: m, className: th }, m)))), /* @__PURE__ */ React.createElement("tbody", null, resumenCat.map((x) => [
      /* @__PURE__ */ React.createElement("tr", { key: x.r, className: "border-t border-slate-100" }, /* @__PURE__ */ React.createElement("td", { className: td + " font-semibold" }, /* @__PURE__ */ React.createElement("button", { onClick: () => setAbierto(abierto === x.r ? "" : x.r), "aria-expanded": abierto === x.r, className: "flex items-center gap-1 text-left font-semibold text-sky-800 underline decoration-dotted underline-offset-2" }, abierto === x.r ? "▾" : "▸", " ", rolTxt[x.r])), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, x.dotProm.toLocaleString("es-AR")), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, x.ausProm.toLocaleString("es-AR")), /* @__PURE__ */ React.createElement("td", { className: td }, /* @__PURE__ */ React.createElement(Medidor, { valor: x.ausPct, etiqueta: `${rolTxt[x.r]}: ${x.ausPct}% de ausentismo` })), motivosCat.map((m) => /* @__PURE__ */ React.createElement("td", { key: m, className: td + " tabular-nums" }, x.mot[m] || ""))),
      abierto === x.r && /* @__PURE__ */ React.createElement("tr", { key: x.r + "-det", className: "bg-slate-50/70" }, /* @__PURE__ */ React.createElement("td", { colSpan: 4 + motivosCat.length, className: "px-2 py-2" }, !listaAusCat(x.r).length ? /* @__PURE__ */ React.createElement("p", { className: "text-slate-500" }, "Sin ausentes en el período.") : /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "text-left text-[11px] text-slate-500" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Apellido y nombre"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Días ausente"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Motivo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1" }, "Días"))), /* @__PURE__ */ React.createElement("tbody", null, listaAusCat(x.r).map((a) => /* @__PURE__ */ React.createElement("tr", { key: a.nombre, className: "border-t border-slate-200" }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-semibold" }, a.nombre, /* @__PURE__ */ React.createElement(Marca, { id: a.id })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums" }, a.dias, " de ", nDias), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, Object.entries(a.mot).map(([m, n]) => Object.keys(a.mot).length > 1 ? `${m} (${n})` : m).join(" · ")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-slate-600" }, a.fechas.length === nDias ? "todo el período" : a.fechas.map((f) => f.slice(8, 10) + "/" + f.slice(5, 7)).join(", "))))))))
    ]))), /* @__PURE__ */ React.createElement("p", { className: "border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500" }, 'Tocá una categoría para ver los ausentes con nombre y apellido. Los motivos se cuentan en personas-día (una persona ausente 3 días suma 3). En los días EST., "ausente" es quien no figura en la planilla.'))), nDias > 0 && /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("div", { className: "mb-1 flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("h3", { className: "text-sm font-bold text-slate-800" }, "Día por día", conVacDia ? "" : " (sin vacaciones)"), /* @__PURE__ */ React.createElement("label", { className: "flex items-center gap-1 text-xs text-slate-700" }, /* @__PURE__ */ React.createElement("input", { id: "ind-convac-dia", type: "checkbox", checked: conVacDia, onChange: (e) => setConVacDia(e.target.checked) }), " Contar vacaciones")), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: th }, "Día"), /* @__PURE__ */ React.createElement("th", { className: th }, "Presentismo"), /* @__PURE__ */ React.createElement("th", { className: th }, "Aus. CH"), /* @__PURE__ */ React.createElement("th", { className: th }, "Aus. PV"), /* @__PURE__ */ React.createElement("th", { className: th }, "Aus. CU"), /* @__PURE__ */ React.createElement("th", { className: th }, "Permisos"), /* @__PURE__ */ React.createElement("th", { className: th, title: "Unidades fuera de servicio ese día (taller o rota). Pasá el mouse por el número para ver cuáles." }, "Unidades fuera de servicio"), /* @__PURE__ */ React.createElement("th", { className: th }, "Recorridos"), /* @__PURE__ */ React.createElement("th", { className: th }, "Sacados"), /* @__PURE__ */ React.createElement("th", { className: th }, "Agregados"))), /* @__PURE__ */ React.createElement("tbody", null, dias.map(({ c, foto, rec }) => [
      /* @__PURE__ */ React.createElement("tr", { key: c.fecha, className: "border-t border-slate-100" }, /* @__PURE__ */ React.createElement("td", { className: td + " whitespace-nowrap font-semibold" }, /* @__PURE__ */ React.createElement("button", { onClick: () => setDiaAbierto(diaAbierto === c.fecha ? "" : c.fecha), "aria-expanded": diaAbierto === c.fecha, className: "text-sky-800 underline decoration-dotted underline-offset-2" }, diaAbierto === c.fecha ? "▾" : "▸", " ", fmtFecha(c.fecha)), foto.fuente === "parte" && /* @__PURE__ */ React.createElement("span", { className: "ml-1 rounded bg-emerald-100 px-1 text-[10px] font-bold text-emerald-800", title: "Ausentes según el parte de ausentismo" }, "PARTE"), foto.estimada && foto.fuente !== "parte" && /* @__PURE__ */ React.createElement("span", { className: "ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800", title: "Estimado: guardado antes del tablero" }, "EST.")), /* @__PURE__ */ React.createElement("td", { className: td }, /* @__PURE__ */ React.createElement(Medidor, { valor: pct(dotTot(foto) - ausTotDia(foto), dotTot(foto)), etiqueta: `${dotTot(foto) - ausTotDia(foto)} presentes de ${dotTot(foto)}${conVacDia ? "" : " (las vacaciones no cuentan como ausencia)"}` })), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, ausDia(foto, "chofer")), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, ausDia(foto, "portavalor")), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, ausDia(foto, "custodio")), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, foto.perm || ""), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums", title: foto.noOp ? Object.keys(foto.noOp).join(", ") || "Ninguna" : "La planilla de ese día no tiene móviles cargados" }, foto.noOp ? Object.keys(foto.noOp).length : "s/d"), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums font-semibold" }, rec ? rec.total : "—"), /* @__PURE__ */ React.createElement("td", { className: td }, rec && rec.quitados.length ? rec.quitados.join(", ") : ""), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, rec && rec.agregados ? rec.agregados : "")),
      diaAbierto === c.fecha && /* @__PURE__ */ React.createElement("tr", { key: c.fecha + "-det", className: "bg-slate-50/70" }, /* @__PURE__ */ React.createElement("td", { colSpan: 10, className: "px-2 py-2" }, /* @__PURE__ */ React.createElement("div", { className: "grid gap-3 md:grid-cols-3" }, ["chofer", "portavalor", "custodio"].map((r) => {
        const l = (foto.quienes || []).filter((q) => q[2] === r && (conVacDia || q[3] !== "Vacaciones")).sort((a, b) => a[1].localeCompare(b[1]));
        return /* @__PURE__ */ React.createElement("div", { key: r, className: "min-w-0" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600" }, rolTxt[r], " (", l.length, ")"), !l.length ? /* @__PURE__ */ React.createElement("p", { className: "text-slate-500" }, "—") : l.map((q) => /* @__PURE__ */ React.createElement("p", { key: q[0] }, /* @__PURE__ */ React.createElement("b", null, q[1]), /* @__PURE__ */ React.createElement(Marca, { id: q[0] }), " ", /* @__PURE__ */ React.createElement("span", { className: "text-slate-500" }, "· ", q[3], q[4] ? ` (${q[4]})` : ""))));
      })), !foto.quienes && /* @__PURE__ */ React.createElement("p", { className: "text-slate-500" }, "Este día se guardó sin el detalle de nombres.")))
    ]))))), nDias > 0 && /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Unidades fuera de servicio en el período"), /* @__PURE__ */ React.createElement("div", { className: "mb-2 rounded-md border border-sky-300 bg-sky-50 p-2 text-xs text-sky-900" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 font-bold" }, "Unidades no operativas para recorridos"), !Object.keys(fijas).length ? /* @__PURE__ */ React.createElement("p", { className: "text-sky-800" }, "No hay unidades con asignación fija.") : /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, Object.entries(fijas).sort((a, b) => a[0].localeCompare(b[0], void 0, { numeric: true })).map(([u, m]) => /* @__PURE__ */ React.createElement("span", { key: u, className: "flex items-center gap-1 rounded-full border border-sky-300 bg-white px-2 py-0.5" }, /* @__PURE__ */ React.createElement("b", null, "Móvil ", u), " · ", m, /* @__PURE__ */ React.createElement("button", { onClick: () => quitarFija(u), title: "Sacar del cartel", className: "text-slate-400 hover:text-red-600" }, /* @__PURE__ */ React.createElement(X, { size: 11 }))))), /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("select", { id: "uf-unidad", value: nuevaFija.u, onChange: (e) => setNuevaFija({ ...nuevaFija, u: e.target.value }), className: "rounded border border-sky-300 bg-white px-1 py-0.5" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Unidad…"), [...data.flota].sort((a, b) => a.numero.localeCompare(b.numero, void 0, { numeric: true })).filter((x) => !fijas[x.numero]).map((x) => /* @__PURE__ */ React.createElement("option", { key: x.id, value: x.numero }, x.numero))), /* @__PURE__ */ React.createElement("input", { id: "uf-motivo", value: nuevaFija.m, onChange: (e) => setNuevaFija({ ...nuevaFija, m: e.target.value }), placeholder: "Motivo (ej. Planta Herrera)", className: "w-48 rounded border border-sky-300 bg-white px-1 py-0.5" }), /* @__PURE__ */ React.createElement("button", { onClick: agregarFija, disabled: !nuevaFija.u || !nuevaFija.m.trim(), className: "rounded bg-sky-800 px-2 py-0.5 font-semibold text-white disabled:opacity-40" }, "Agregar"))), !unidadesFuera.length ? /* @__PURE__ */ React.createElement("p", { className: "text-xs text-slate-600" }, "Todas las unidades estuvieron operativas.") : /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: th }, "Unidad"), /* @__PURE__ */ React.createElement("th", { className: th }, "Días fuera"), /* @__PURE__ */ React.createElement("th", { className: th }, "% del período"), /* @__PURE__ */ React.createElement("th", { className: th }, "Motivo"))), /* @__PURE__ */ React.createElement("tbody", null, unidadesFuera.map(([u, x]) => /* @__PURE__ */ React.createElement("tr", { key: u, className: "border-t border-slate-100" }, /* @__PURE__ */ React.createElement("td", { className: td + " font-semibold" }, u), /* @__PURE__ */ React.createElement("td", { className: td + " tabular-nums" }, x.dias, " de ", diasFlota.length), /* @__PURE__ */ React.createElement("td", { className: td }, /* @__PURE__ */ React.createElement(Medidor, { valor: pct(x.dias, diasFlota.length), etiqueta: `Móvil ${u}: ${x.dias} de ${diasFlota.length} días fuera de servicio` })), /* @__PURE__ */ React.createElement("td", { className: td }, fijas[u] ? /* @__PURE__ */ React.createElement("span", { className: "rounded bg-sky-100 px-1.5 py-0.5 font-semibold text-sky-900" }, fijas[u]) : Object.entries(x.motivos).map(([m, n]) => `${m} (${n})`).join(" · ")))))), /* @__PURE__ */ React.createElement("p", { className: "border-t border-slate-100 px-2 py-1 text-[11px] text-slate-500" }, "Se cuentan los días hábiles con citación guardada. Para el detalle de reparaciones, ver TallerPro."))), /* @__PURE__ */ React.createElement("section", null, /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Equidad en sábados y feriados"), /* @__PURE__ */ React.createElement("div", { className: "grid grid-cols-2 gap-3 md:grid-cols-3" }, /* @__PURE__ */ React.createElement(Tarjeta, { titulo: "Sábados y feriados", valor: diasExtra.length, detalle: "Con citación en el historial" }), /* @__PURE__ */ React.createElement(Tarjeta, { titulo: "Diferencia de reparto", valor: reparto.length ? `${maxN - minN}` : "—", detalle: reparto.length ? `Entre el que más salió (${maxN}) y el que menos (${minN}), entre los anotados` : "", alerta: reparto.length && maxN - minN >= 2 }), /* @__PURE__ */ React.createElement(Tarjeta, { titulo: "Anotados en el período", valor: reparto.length, detalle: "Personas que se anotaron al menos una vez" }))), /* @__PURE__ */ React.createElement(CierrePeriodo, { data, desde, hasta, hoy, desdeAnt: rangoAnt[0], hastaAnt: rangoAnt[1], periodoTxt: nombrePeriodo(clave), onTexto: (a, b) => {
      cierreRef.current = { a, b };
    } }));
  }

  // fuente/pantallas/PermisosTab.jsx
  var { useState: useState12 } = React;
  function PermisosTab({ data, persist }) {
    const hoy = todayISO();
    const [f, setF] = useState12({ personaId: "", fecha: "", hora: "", nota: "", tipo: "salida", slot: "" });
    const recOpc = RECORRIDO_OPCIONES();
    const recLabel = (k) => {
      if (k === "reten") return "Retén";
      const r = recOpc.find((x) => x.key === k);
      return r ? `Rec. ${r.rec} · ${r.hora}` : "";
    };
    const antesDeIngreso = (tipo, hora, r) => tipo === "ingreso" && hora && aMin(r.hora) < aMin(hora);
    const cambiarSlot = (id, slot) => persist((prev) => ({ ...prev, permisos: (prev.permisos || []).map((x) => x.id === id ? { ...x, slot } : x) }));
    const [msg, setMsg] = useState12("");
    const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    const permisos = [...data.permisos || []].sort((a, b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.hora < b.hora ? -1 : 1);
    const proximos = permisos.filter((x) => x.fecha >= hoy);
    const pasados = permisos.filter((x) => x.fecha < hoy).reverse().slice(0, 15);
    const agregar = () => {
      if (!f.personaId || !f.fecha || !f.hora) return setMsg(`Elegí la persona, el día y el horario de ${f.tipo === "ingreso" ? "ingreso" : "salida"}.`);
      persist((prev) => ({ ...prev, permisos: [...prev.permisos || [], { id: uid("perm"), personaId: f.personaId, fecha: f.fecha, hora: f.hora, nota: f.nota.trim(), tipo: f.tipo, slot: f.slot }] }));
      const quien = porId[f.personaId] ? porId[f.personaId].nombre.trim() : "";
      setMsg(`Permiso cargado: ${quien} el ${fmtFecha(f.fecha)} ${f.tipo === "ingreso" ? "ingresa" : "sale"} a las ${f.hora}. ` + (f.slot === "reten" ? "Queda de retén ese día (lo podés cambiar al armar)." : f.slot ? `Va en el ${recLabel(f.slot)} (lo podés cambiar al armar).` : "Al armar la citación de ese día te pregunto en qué recorrido lo pongo."));
      setF({ ...f, personaId: "", nota: "", slot: "" });
    };
    const quitar = (id) => persist((prev) => ({ ...prev, permisos: (prev.permisos || []).filter((x) => x.id !== id) }));
    const fila = (x, pasado) => {
      const p = porId[x.personaId];
      return /* @__PURE__ */ React.createElement("tr", { key: x.id, className: `border-b border-slate-100 last:border-0 ${pasado ? "text-slate-500" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-semibold" }, fmtFecha(x.fecha)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-medium" }, p ? p.nombre : "(persona eliminada)"), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, p ? (ROLES.find((r) => r.key === p.rol) || {}).uno : ""), /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1" }, /* @__PURE__ */ React.createElement("span", { className: `mr-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${x.tipo === "ingreso" ? "bg-sky-100 text-sky-800" : "bg-rose-100 text-rose-800"}` }, x.tipo === "ingreso" ? "INGRESA" : "SALE"), /* @__PURE__ */ React.createElement("b", null, x.hora)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, pasado ? recLabel(x.slot) || "—" : /* @__PURE__ */ React.createElement("select", { value: x.slot || "", onChange: (e) => cambiarSlot(x.id, e.target.value), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Lo elijo al armar"), /* @__PURE__ */ React.createElement("option", { value: "reten" }, "Retén"), recOpc.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.key, value: r.key }, "Rec. ", r.rec, " · ", r.hora, antesDeIngreso(x.tipo, x.hora, r) ? " (antes de su ingreso)" : "")))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, x.nota), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => quitar(x.id), className: "rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600", title: "Quitar permiso" }, /* @__PURE__ */ React.createElement(Trash2, { size: 14 }))));
    };
    const tabla = (lista, pasado) => /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Día"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Persona"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Rol"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Horario"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Recorrido"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nota"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, lista.map((x) => fila(x, pasado)))));
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "mb-3 text-xs text-slate-600" }, 'Personas con permiso para retirarse antes o para ingresar más tarde un día. Siguen citadas ese día. Si ya elegís el recorrido, al armar viene puesto (lo podés cambiar); si no, te lo pregunto. Queda anotado en el detalle ("Sale temprano 12:00" o "Ingresa 10:00").'), /* @__PURE__ */ React.createElement("div", { className: "mb-4 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Cargar permiso"), /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex flex-wrap gap-1", role: "radiogroup", "aria-label": "Tipo de permiso" }, [["salida", "Salida temprana"], ["ingreso", "Ingreso tarde"]].map(([k, l]) => /* @__PURE__ */ React.createElement("button", { key: k, role: "radio", "aria-checked": f.tipo === k, onClick: () => setF({ ...f, tipo: k }), className: `rounded-full border px-3 py-1 text-xs font-semibold ${f.tipo === k ? k === "ingreso" ? "border-sky-700 bg-sky-700 text-white" : "border-rose-700 bg-rose-700 text-white" : "border-slate-300 bg-white text-slate-700"}` }, l))), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-2" }, /* @__PURE__ */ React.createElement("select", { value: f.personaId, onChange: (e) => setF({ ...f, personaId: e.target.value }), className: inputCls + " w-64" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Elegir persona…"), ROLES.map((r) => /* @__PURE__ */ React.createElement("optgroup", { key: r.key, label: r.label }, data.personal.filter((p) => p.rol === r.key).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: p.id }, p.nombre))))), /* @__PURE__ */ React.createElement("label", { className: "text-[11px] text-slate-600" }, "Día", /* @__PURE__ */ React.createElement("input", { id: "perm-fecha", type: "date", value: f.fecha, min: hoy, onChange: (e) => setF({ ...f, fecha: e.target.value }), className: inputCls + " mt-0.5 w-40" })), /* @__PURE__ */ React.createElement("label", { className: "text-[11px] text-slate-600" }, f.tipo === "ingreso" ? "Horario de ingreso" : "Horario de salida", /* @__PURE__ */ React.createElement("select", { id: "perm-hora", value: f.hora, onChange: (e) => setF({ ...f, hora: e.target.value }), className: inputCls + " mt-0.5 w-28" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Horario…"), HORAS_SALIDA.map((h) => /* @__PURE__ */ React.createElement("option", { key: h, value: h }, h)))), /* @__PURE__ */ React.createElement("label", { className: "text-[11px] text-slate-600" }, "Recorrido ese día (opcional)", /* @__PURE__ */ React.createElement("select", { id: "perm-slot", value: f.slot, onChange: (e) => setF({ ...f, slot: e.target.value }), className: inputCls + " mt-0.5 w-48" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Lo elijo al armar"), /* @__PURE__ */ React.createElement("option", { value: "reten" }, "Retén"), recOpc.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.key, value: r.key }, "Recorrido ", r.rec, " · ", r.hora, antesDeIngreso(f.tipo, f.hora, r) ? " (antes de su ingreso)" : "")))), /* @__PURE__ */ React.createElement("input", { value: f.nota, onChange: (e) => setF({ ...f, nota: e.target.value }), placeholder: "Motivo (opc.)", className: inputCls + " w-44" }), /* @__PURE__ */ React.createElement("button", { onClick: agregar, className: "flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900" }, /* @__PURE__ */ React.createElement(Plus, { size: 14 }), " Agregar")), msg && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-700" }, msg)), /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Próximos permisos ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(", proximos.length, ")")), proximos.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "mb-4 rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600" }, "No hay permisos cargados desde hoy en adelante.") : /* @__PURE__ */ React.createElement("div", { className: "mb-4" }, tabla(proximos, false)), pasados.length > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Anteriores ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(últimos ", pasados.length, ")")), tabla(pasados, true)));
  }

  // fuente/pantallas/PersonalTab.jsx
  var { useState: useState13 } = React;
  var sinAcentos = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  function PersonalTab({ data, persist, irAFuera }) {
    const [corrigiendo, setCorrigiendo] = useState13(false);
    const [rol, setRol] = useState13("chofer");
    const [nombre, setNombre] = useState13("");
    const [codigo, setCodigo] = useState13("");
    const [bloque, setBloque] = useState13("");
    const [bloqueAbierto, setBloqueAbierto] = useState13(false);
    const [filtro, setFiltro] = useState13("");
    const [msg, setMsg] = useState13("");
    const cambiar = (id, campos) => persist((prev) => ({ ...prev, personal: prev.personal.map((p) => p.id === id ? { ...p, ...campos } : p) }));
    const agregar = () => {
      if (!nombre.trim()) return;
      persist((prev) => ({
        ...prev,
        personal: [...prev.personal, { id: uid("per"), codigo: codigo.trim().toUpperCase(), nombre: nombre.trim(), rol, estado: "Presente", nota: "", prioridad: false, especial: "", franja: 0, legajo: "" }]
      }));
      setNombre("");
      setCodigo("");
    };
    const aplicarBloque = () => {
      const nuevos = [];
      bloque.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
        const m = l.match(/^((?:CH|PV|CU)\s*\d*)\s+(.+)$/i);
        if (m) {
          const cod = m[1].replace(/\s+/g, "").toUpperCase();
          nuevos.push({ id: uid("per"), codigo: cod, nombre: m[2].trim(), rol: rolDeCodigo(cod), estado: "Presente", nota: "", prioridad: false, especial: "", franja: 0, legajo: "" });
        } else if (l.includes(",")) {
          nuevos.push({ id: uid("per"), codigo: "", nombre: l, rol, estado: "Presente", nota: "", prioridad: false, especial: "", franja: 0, legajo: "" });
        }
      });
      if (!nuevos.length) return setMsg("No encontré líneas válidas. Formato: CH30 Apellido, Nombre");
      persist((prev) => ({ ...prev, personal: [...prev.personal, ...nuevos] }));
      setMsg(`${nuevos.length} persona(s) agregada(s).`);
      setBloque("");
    };
    const todosPresentes = () => persist((prev) => ({ ...prev, personal: prev.personal.map((p) => ({ ...p, estado: "Presente", nota: p.estado === "Presente" ? p.nota : "" })) }));
    const [confirmarId, setConfirmarId] = useState13(null);
    const quitar = (p) => {
      if (confirmarId !== p.id) return setConfirmarId(p.id);
      setConfirmarId(null);
      persist((prev) => ({ ...prev, personal: prev.personal.filter((x) => x.id !== p.id) }));
    };
    const f = normalizar(filtro);
    const lista = (r) => data.personal.filter((p) => p.rol === r).filter((p) => presenteEn(p, todayISO())).filter((p) => !f || normalizar(p.nombre + " " + p.codigo).includes(f)).sort((a, b) => (a.codigo || "~").localeCompare(b.codigo || "~", void 0, { numeric: true }) || a.nombre.localeCompare(b.nombre));
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(EstiloTitileo, null), /* @__PURE__ */ React.createElement("div", { className: "mb-3 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("input", { value: filtro, onChange: (e) => setFiltro(e.target.value), placeholder: "Buscar persona o código...", className: inputCls + " max-w-xs" }), data.personal.some((p) => !presenteEn(p, todayISO())) && /* @__PURE__ */ React.createElement("button", { onClick: irAFuera, className: "rounded-md border border-red-300 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100" }, data.personal.filter((p) => !presenteEn(p, todayISO())).length, ' no disponibles: ver en "Fuera de servicio" y "Vacaciones"'), /* @__PURE__ */ React.createElement("button", { onClick: todosPresentes, className: "rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold hover:bg-slate-50" }, "Todos presentes")), /* @__PURE__ */ React.createElement("div", { className: "mb-4 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Agregar persona"), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement("select", { value: rol, onChange: (e) => setRol(e.target.value), className: inputCls + " w-36" }, ROLES.map((r) => /* @__PURE__ */ React.createElement("option", { key: r.key, value: r.key }, r.uno))), /* @__PURE__ */ React.createElement("input", { value: codigo, onChange: (e) => setCodigo(e.target.value), placeholder: "Código (opc.)", className: inputCls + " w-28" }), /* @__PURE__ */ React.createElement("input", { value: nombre, onChange: (e) => setNombre(e.target.value), onKeyDown: (e) => e.key === "Enter" && agregar(), placeholder: "Apellido, Nombre", className: inputCls + " flex-1" }), /* @__PURE__ */ React.createElement("button", { onClick: agregar, className: "flex items-center gap-1 rounded-md bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800" }, /* @__PURE__ */ React.createElement(Plus, { size: 14 }), " Agregar")), /* @__PURE__ */ React.createElement("button", { onClick: () => setBloqueAbierto(!bloqueAbierto), className: "mt-2 text-xs text-blue-600 underline" }, bloqueAbierto ? "Cerrar carga en bloque" : "Cargar varias personas juntas"), /* @__PURE__ */ React.createElement("div", { className: "mt-2" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        onClick: () => {
          const { aChofer, agregar: alta } = AJUSTE_HABILITADOS;
          const notas = [];
          persist((prev) => {
            let personal = prev.personal.map((p) => {
              let q = { ...p, especial: p.especial || (ESPECIAL_PERSONAL.includes(p.codigo) ? "E+A" : "") };
              if (aChofer && new RegExp(aChofer.nombre, "i").test(p.nombre.trim())) q = { ...q, rol: "chofer", codigo: p.codigo === aChofer.codigoViejo ? "" : p.codigo, especial: p.especial || "E+A" };
              return q;
            });
            const claveAlta = alta ? normalizar(alta.nombre).replace(/,/g, "") : "";
            if (alta && !personal.some((p) => normalizar(p.nombre).replace(/,/g, "").startsWith(claveAlta))) {
              personal = [...personal, { id: uid("per"), codigo: "", nombre: alta.nombre, rol: alta.rol || "custodio", estado: "Presente", nota: "", prioridad: false, especial: "E+A", franja: 0, legajo: "" }];
            }
            return { ...prev, personal };
          });
          if (aChofer) notas.push("el cambio a chofer de la lista");
          if (alta) notas.push(`${alta.nombre} como ${alta.rol || "custodio"} (sin código, se lo podés poner a mano si tiene)`);
          setMsg("Listo: habilitados marcados" + (notas.length ? ". También se aplicó " + notas.join(" y ") + "." : "."));
        },
        className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
      },
      "Cargar habilitados Ezeiza / Aeroparque (lista)"
    ), msg && /* @__PURE__ */ React.createElement("span", { className: "ml-2 text-xs text-slate-700" }, msg)), bloqueAbierto && /* @__PURE__ */ React.createElement("div", { className: "mt-2" }, /* @__PURE__ */ React.createElement("p", { className: "text-[11px] text-slate-600" }, "Una por línea, así: ", /* @__PURE__ */ React.createElement("b", null, "CH30 Apellido, Nombre"), " (el prefijo CH, PV o CU define el rol)."), /* @__PURE__ */ React.createElement("textarea", { value: bloque, onChange: (e) => setBloque(e.target.value), rows: 4, className: "w-full rounded border border-slate-300 p-1 text-xs" }), /* @__PURE__ */ React.createElement("button", { onClick: aplicarBloque, className: "mt-1 rounded bg-slate-800 px-3 py-1 text-xs font-semibold text-white" }, "Agregar"))), /* @__PURE__ */ React.createElement("div", { className: "mb-4 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: () => setCorrigiendo(!corrigiendo), className: "rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-semibold hover:bg-slate-100" }, corrigiendo ? "Cerrar corrección de nombres" : "Corregir nombres"), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-slate-600" }, "Editá el nombre de cualquier persona. Si el listado de personal del 23/10 lo escribe distinto, te lo muestra al lado para que lo uses o lo ignores.")), corrigiendo && /* @__PURE__ */ React.createElement("div", { className: "mt-2 max-h-[28rem] overflow-auto rounded border border-slate-200" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", { className: "sticky top-0 bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Cód."), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Legajo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nombre (Apellido, Nombre)"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Según el listado"))), /* @__PURE__ */ React.createElement("tbody", null, [...data.personal].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((p) => {
      const ref = LISTADO_NOMBRES[String(p.legajo)];
      const exacto = NOMBRES_EXACTOS[String(p.legajo)] !== void 0;
      const dif = ref && (exacto ? ref !== p.nombre : sinAcentos(ref) !== sinAcentos(p.nombre));
      return /* @__PURE__ */ React.createElement("tr", { key: p.id, className: "border-t border-slate-100 " + (dif ? "bg-amber-50" : "") }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-mono text-xs text-slate-500" }, p.codigo), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-mono text-xs text-slate-500" }, p.legajo || "—"), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: p.nombre, onChange: (e) => cambiar(p.id, { nombre: e.target.value }), className: "w-full min-w-[16rem] rounded border border-slate-300 bg-white px-1.5 py-0.5 text-sm" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, dif ? /* @__PURE__ */ React.createElement("span", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("span", { style: { whiteSpace: "pre" } }, exacto ? "“" + ref + "”" : ref.replace(/\s+,/, ",").replace(/\s+/g, " ")), /* @__PURE__ */ React.createElement("button", { onClick: () => cambiar(p.id, { nombre: exacto ? ref : ref.replace(/\s+,/, ",").replace(/\s+/g, " ").trim() }), className: "rounded border border-amber-400 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100" }, "Usar")) : /* @__PURE__ */ React.createElement("span", { className: "text-slate-400" }, ref ? "igual" : "—")));
    }))))), ROLES.map((r) => /* @__PURE__ */ React.createElement("div", { key: r.key, className: "mb-5" }, /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, r.label, " ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(", data.personal.filter((p) => p.rol === r.key && p.estado === "Presente").length, " disponibles de ", data.personal.filter((p) => p.rol === r.key).length, ")")), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Cód."), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Legajo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nombre"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Estado de hoy"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nota"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Los marcados Team A se intenta que salgan juntos; si no se puede cumplir la rotación, rotan como cualquiera" }, "Team A"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Franja de esta semana; rota sola cada lunes (1 pasa a 2, 2 a 3, 3 a 1)" }, "Franja"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Si lo tildás, esa persona queda siempre en la franja elegida (no rota cada lunes)" }, "Fija"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Horario en el que tiene que estar citado siempre" }, "Citar entre"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Si elegís un horario, esa persona queda siempre de retén a esa hora (hasta que lo saques)" }, "Retén fijo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5", title: "Habilitado para Ezeiza / Aeroparque" }, "Esp."), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, lista(r.key).map((p) => /* @__PURE__ */ React.createElement("tr", { key: p.id, className: "border-b border-slate-100 last:border-0" }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-mono text-xs text-slate-500" }, p.codigo), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: p.legajo || "", onChange: (e) => cambiar(p.id, { legajo: e.target.value }), className: "w-16 rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-xs hover:border-slate-300", placeholder: "—" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: p.nombre, onChange: (e) => cambiar(p.id, { nombre: e.target.value }), className: "w-full min-w-[12rem] rounded border border-slate-200 bg-transparent px-1 py-0.5 text-sm hover:border-slate-400" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("select", { value: p.estado, onChange: (e) => cambiar(p.id, { estado: e.target.value }), className: `rounded border px-1 py-0.5 text-xs font-semibold ${colorEstado(p.estado)}` }, ESTADOS_PERSONA.map((e) => /* @__PURE__ */ React.createElement("option", { key: e, value: e }, e))), p.estado !== "Presente" && /* @__PURE__ */ React.createElement("p", { className: "text-[10px] font-semibold text-amber-700" }, "Programada", p.desde ? " desde el " + fmtFecha(p.desde) : "", p.hasta ? " hasta el " + fmtFecha(p.hasta) : "")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: p.nota, onChange: (e) => cambiar(p.id, { nota: e.target.value }), placeholder: "Ej: hasta el 20/10", className: "w-full min-w-[8rem] rounded border border-slate-200 px-1 py-0.5 text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement("input", { type: "checkbox", checked: p.prioridad, onChange: (e) => cambiar(p.id, { prioridad: e.target.checked }) })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        value: franjaEfectiva(p, data, todayISO()) || "",
        onChange: (e) => cambiar(p.id, { franja: e.target.value ? p.franjaFija ? Number(e.target.value) : franjaBaseDesdeEfectiva(Number(e.target.value), data, todayISO()) : 0 }),
        className: `rounded border px-1 py-0.5 text-xs font-semibold ${p.franja ? "border-slate-300 bg-white" : "border-amber-400 bg-amber-50 text-amber-800"}`
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "—"),
      /* @__PURE__ */ React.createElement("option", { value: "1" }, "F1"),
      /* @__PURE__ */ React.createElement("option", { value: "2" }, "F2"),
      /* @__PURE__ */ React.createElement("option", { value: "3" }, "F3")
    )), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement("input", { type: "checkbox", checked: !!p.franjaFija, disabled: !p.franja, onChange: (e) => {
      const hoyF = franjaEfectiva(p, data, todayISO());
      cambiar(p.id, e.target.checked ? { franjaFija: true, franja: hoyF } : { franjaFija: false, franja: hoyF ? franjaBaseDesdeEfectiva(hoyF, data, todayISO()) : 0 });
    } })), /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement("select", { value: p.ventana ? p.ventana.desde : "", onChange: (e) => cambiar(p.id, { ventana: e.target.value ? { desde: e.target.value, hasta: p.ventana && p.ventana.hasta >= e.target.value ? p.ventana.hasta : e.target.value } : null }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "—"), HORAS_OPCIONES.map((h) => /* @__PURE__ */ React.createElement("option", { key: h, value: h }, h))), p.ventana && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "px-0.5 text-xs text-slate-500" }, "a"), /* @__PURE__ */ React.createElement("select", { value: p.ventana.hasta, onChange: (e) => cambiar(p.id, { ventana: { desde: p.ventana.desde, hasta: e.target.value } }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }, HORAS_OPCIONES.filter((h) => h >= p.ventana.desde).map((h) => /* @__PURE__ */ React.createElement("option", { key: h, value: h }, h))))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, /* @__PURE__ */ React.createElement("select", { value: p.retenFijo || "", onChange: (e) => cambiar(p.id, { retenFijo: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "—"), HORAS_OPCIONES.map((h) => /* @__PURE__ */ React.createElement("option", { key: h, value: h }, h)))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-center" }, p.hab ? /* @__PURE__ */ React.createElement("span", { className: "inline-block rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700", title: "Se calcula con las fechas de la solapa Habilitaciones" }, especialDe(p, sumarDias(todayISO(), 1)) || "—") : /* @__PURE__ */ React.createElement("select", { value: p.especial || "", onChange: (e) => cambiar(p.id, { especial: e.target.value }), className: "rounded border border-slate-300 bg-white px-1 py-0.5 text-xs font-semibold" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "—"), DESTINOS_ESP.map((x) => /* @__PURE__ */ React.createElement("option", { key: x, value: x }, x)))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => quitar(p), className: confirmarId === p.id ? "rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white" : "rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600", title: "Eliminar" }, confirmarId === p.id ? "¿Seguro?" : /* @__PURE__ */ React.createElement(Trash2, { size: 14 })))))))))));
  }

  // fuente/pantallas/SabadosTab.jsx
  var { useState: useState14, useEffect: useEffect6 } = React;
  function SabadosTab({ data, persist }) {
    const sab = data.sabados || normSabados(null);
    const [fecha, setFecha] = useState14(proximoSabado(sumarDias(todayISO(), -1)));
    const [nRec, setNRec] = useState14(1);
    const [horas, setHoras] = useState14(["07:00"]);
    const [res, setRes] = useState14(null);
    const [filas, setFilas] = useState14([]);
    const [msg, setMsg] = useState14("");
    const [msgAnot, setMsgAnot] = useState14("");
    const [texto, setTexto] = useState14("");
    const [agregar, setAgregar] = useState14("");
    const [confirmada, setConfirmada] = useState14(false);
    const [msgExport, setMsgExport] = useState14("");
    const [textoExport, setTextoExport] = useState14("");
    const porId = Object.fromEntries(data.personal.map((p) => [p.id, p]));
    const porLeg = {};
    data.personal.forEach((p) => {
      const l = legajoDe(p);
      if (l) porLeg[l] = p;
    });
    const anotados = sab.anot[fecha] || [];
    const esSabado = (/* @__PURE__ */ new Date(fecha + "T00:00:00")).getDay() === 6;
    const [marcaFeriado, setMarcaFeriado] = useState14({});
    const esFeriado = !esSabado && (marcaFeriado[fecha] !== void 0 ? marcaFeriado[fecha] : !!FERIADOS[fecha] || sab.hist[fecha] && sab.hist[fecha].tipo === "feriado");
    const valido = esSabado || esFeriado;
    const dia = esSabado ? "sábado" : "feriado";
    const guardada = sab.cits[fecha];
    useEffect6(() => {
      setRes(null);
      setConfirmada(false);
      setMsg("");
      setMsgExport("");
      setTextoExport("");
      setFilas(guardada ? guardada.filas : []);
      if (guardada) {
        setNRec(guardada.filas.length || 1);
        setHoras(guardada.filas.map((f) => f.hora));
      }
    }, [fecha]);
    const setAnotados = (lista) => persist((prev) => {
      const s = prev.sabados || normSabados(null);
      return { ...prev, sabados: { ...s, anot: { ...s.anot, [fecha]: lista } } };
    });
    const sumar = (legs, origen, noRec) => {
      const nuevos = legs.filter((l) => !anotados.includes(l));
      setAnotados([...anotados, ...nuevos]);
      const fuera = legs.filter((l) => !porLeg[l]);
      setMsgAnot(`${origen}: ${legs.length} anotado(s), ${nuevos.length} nuevo(s).` + (fuera.length ? ` No están en Personal: ${fuera.join(", ")}.` : "") + (noRec && noRec.length ? ` No reconocí: ${noRec.slice(0, 6).join(" · ")}${noRec.length > 6 ? "…" : ""}.` : ""));
    };
    const desdeArchivo = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const { hoja, matriz } = await leerHojaXlsx(file, /anotad/i);
        const { legs, noReconocidos } = legajosDeFilas(matriz, data.personal);
        if (!legs.length) return setMsgAnot(`No encontré legajos en la hoja "${hoja}".`);
        sumar(legs, `"${file.name}" (hoja ${hoja})`, noReconocidos);
      } catch (err) {
        setMsgAnot(err.message || "No pude leer el archivo.");
      }
    };
    const desdeTexto = () => {
      const { legs, noReconocidos } = legajosDeFilas(texto.split(/\r?\n/).map((l) => l.split("	")), data.personal);
      sumar(legs, "Texto pegado", noReconocidos);
      if (legs.length) setTexto("");
    };
    const cambiarN = (n) => {
      const k = Math.max(1, Math.min(10, Number(n) || 1));
      setNRec(k);
      setHoras((h) => Array.from({ length: k }, (_, i) => h[i] || h[h.length - 1] || "07:00"));
    };
    const horasOk = horas.length === nRec && horas.every((h) => aMin(h) !== null);
    const armar = () => {
      const r = armarSabado(data, fecha, anotados, horas.map((h) => /^\d:/.test(h) ? "0" + h : h));
      setRes(r);
      setFilas(r.filas);
      setConfirmada(false);
      setMsg("");
      setMsgExport("");
      setTextoExport("");
    };
    const cambiarFila = (i, campos) => {
      setFilas(filas.map((f, k) => k === i ? { ...f, ...campos } : f));
      setConfirmada(false);
    };
    const probs = [];
    {
      const vistos = {};
      filas.forEach((f, i) => {
        [["chofer", f.chofer], ["portavalor", f.portavalor], ["custodio 1", f.cu1], ["custodio 2", f.cu2]].forEach(([c, id]) => {
          if (!id) return void probs.push(`Recorrido ${i + 1}: falta ${c}.`);
          vistos[id] = (vistos[id] || 0) + 1;
          const p = porId[id];
          if (p && !presenteEn(p, fecha)) probs.push(`${p.nombre.trim()} (recorrido ${i + 1}) no está presente ese día.`);
          if (p && !anotados.includes(legajoDe(p))) probs.push(`${p.nombre.trim()} (recorrido ${i + 1}) no se anotó para este ${dia}.`);
        });
        if (aMin(f.hora) === null) probs.push(`Recorrido ${i + 1}: falta el horario.`);
        if (f.movil) vistos["u" + f.movil] = (vistos["u" + f.movil] || 0) + 1;
      });
      Object.entries(vistos).forEach(([id, k]) => {
        if (k > 1) probs.push(id.startsWith("u") ? `El móvil ${id.slice(1)} está repetido.` : `${porId[id] ? porId[id].nombre.trim() : id} está repetido.`);
      });
    }
    const confirmar = () => {
      const citados = [...new Set(filas.flatMap((f) => [f.chofer, f.portavalor, f.cu1, f.cu2]).filter(Boolean).map((id) => porId[id] ? legajoDe(porId[id]) : "").filter(Boolean))];
      const noSalen = anotados.filter((l) => !citados.includes(l));
      persist((prev) => {
        const s = prev.sabados || normSabados(null);
        return { ...prev, sabados: { ...s, hist: { ...s.hist, [fecha]: { t: citados, a: noSalen, na: citados.filter((l) => !anotados.includes(l)), ...esFeriado ? { tipo: "feriado" } : {} } }, cits: { ...s.cits, [fecha]: { filas } } } };
      });
      setConfirmada(true);
      setMsg(`Citación del ${dia} ${fmtFecha(fecha)} guardada. El historial quedó actualizado: ${citados.length} salen y ${noSalen.length} anotados no salen.`);
    };
    const exportar = (cual) => {
      const { weis, sige, wsp } = matricesExportacion(data, filas, [], fecha);
      const m = cual === "weis" ? weis : cual === "wsp" ? wsp : sige;
      const [aa, mm, dd] = fecha.split("-");
      const nombre = (cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion WhatsApp" : "citacion Sigestion") + ` ${dd}-${mm}-${aa}`;
      setMsgExport(`Preparando "${nombre}.xlsx"...`);
      Promise.resolve(descargarXlsx(nombre, cual === "weis" ? "Citacion Weis" : cual === "wsp" ? "Planilla de citacion" : "Citacion Sigestion", m)).then((r) => setMsgExport(r === "declinado" ? `No se guardó "${nombre}.xlsx".` : r === "error" ? "No se pudo descargar: usá el texto de abajo para pegar en Excel." : `Se generó "${nombre}.xlsx".`)).catch(() => setMsgExport("No se pudo descargar: usá el texto de abajo para pegar en Excel."));
      setTextoExport(m.map((f) => f.join("	")).join("\n"));
    };
    const opciones = (rol) => data.personal.filter((p) => p.rol === rol).sort((a, b) => a.nombre.localeCompare(b.nombre));
    const celda = (i, campo, rol) => {
      const v = filas[i][campo];
      const p = porId[v];
      const malo = p && !presenteEn(p, fecha);
      const noAnot = p && !anotados.includes(legajoDe(p));
      return /* @__PURE__ */ React.createElement(
        "select",
        {
          value: v,
          onChange: (e) => cambiarFila(i, { [campo]: e.target.value }),
          title: p && p.prioridad ? "Team A" : void 0,
          className: `w-full min-w-[9.5rem] rounded border px-1 py-0.5 text-xs ${malo ? "border-red-400 bg-red-50 text-red-700" : noAnot ? "border-amber-500 bg-amber-50 text-amber-900" : p && p.prioridad ? "border-violet-400 bg-violet-100 font-semibold text-violet-900" : "border-slate-300 bg-white"}`
        },
        /* @__PURE__ */ React.createElement("option", { value: "" }, "—"),
        opciones(rol).map((o) => /* @__PURE__ */ React.createElement("option", { key: o.id, value: o.id }, o.nombre, anotados.includes(legajoDe(o)) ? " ✓" : "", !presenteEn(o, fecha) ? ` (${o.estado})` : ""))
      );
    };
    const listaAnot = anotados.map((l) => ({ l, p: porLeg[l] })).sort((a, b) => (a.p ? ROLES.findIndex((r) => r.key === a.p.rol) : 9) - (b.p ? ROLES.findIndex((r) => r.key === b.p.rol) : 9) || (a.p ? a.p.nombre : a.l).localeCompare(b.p ? b.p.nombre : b.l));
    const cuentaRol = (rol) => listaAnot.filter((x) => x.p && x.p.rol === rol).length;
    const ultimos = Object.keys(sab.hist).sort().reverse().slice(0, 8);
    const fmtSem = (s) => s === Infinity ? "nunca salió" : s === 1 ? "1 día" : `${s} días`;
    return /* @__PURE__ */ React.createElement("div", { className: "space-y-4" }, /* @__PURE__ */ React.createElement("div", { className: "rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-3" }, /* @__PURE__ */ React.createElement("label", { className: "text-[11px] font-semibold text-slate-700" }, "Sábado o feriado", /* @__PURE__ */ React.createElement("input", { id: "sab-fecha", type: "date", value: fecha, onChange: (e) => e.target.value && setFecha(e.target.value), className: inputCls + " mt-0.5 block w-40" })), esSabado && /* @__PURE__ */ React.createElement("span", { className: "rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700" }, "Sábado"), !esSabado && /* @__PURE__ */ React.createElement("label", { className: "flex items-center gap-1 text-xs font-semibold text-slate-700" }, /* @__PURE__ */ React.createElement("input", { id: "sab-esferiado", type: "checkbox", checked: esFeriado, onChange: (e) => setMarcaFeriado({ ...marcaFeriado, [fecha]: e.target.checked }) }), "Es feriado", FERIADOS[fecha] ? ` (${FERIADOS[fecha]})` : ""), !valido && /* @__PURE__ */ React.createElement("span", { className: "text-xs font-semibold text-red-700" }, "Esa fecha no es sábado: si es feriado, tildalo."), guardada && /* @__PURE__ */ React.createElement("span", { className: "rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800" }, "Ya tiene una citación guardada")), /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-[11px] text-slate-600" }, "Criterio (sábados y feriados cuentan juntos): sale primero el que hace más tiempo que no sale un sábado o feriado. Si empatan, el Team A. Si siguen empatados, el que se anotó más veces. No hay retenes ni reglas de la semana (franja, 2 hs, rotación).")), /* @__PURE__ */ React.createElement("div", { className: "rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "1. Anotados para el ", dia, " ", fmtFecha(fecha), " ", /* @__PURE__ */ React.createElement("span", { className: "font-normal normal-case text-slate-500" }, "(", anotados.length, ": ", cuentaRol("chofer"), " CH · ", cuentaRol("portavalor"), " PV · ", cuentaRol("custodio"), " CU)")), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-start gap-3 text-xs" }, /* @__PURE__ */ React.createElement("label", { className: "cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-semibold hover:bg-slate-100" }, "Subir Excel de anotados", /* @__PURE__ */ React.createElement("input", { type: "file", accept: ".xlsx", className: "hidden", onChange: desdeArchivo })), /* @__PURE__ */ React.createElement("div", { className: "flex min-w-0 flex-1 flex-col gap-1" }, /* @__PURE__ */ React.createElement("textarea", { id: "sab-texto", value: texto, onChange: (e) => setTexto(e.target.value), rows: 2, placeholder: "O pegá legajos o nombres, uno por línea", className: inputCls + " w-full font-mono text-[11px]" }), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: desdeTexto, disabled: !texto.trim(), className: "rounded bg-slate-800 px-3 py-1 font-semibold text-white disabled:opacity-40" }, "Cargar texto"), /* @__PURE__ */ React.createElement("select", { id: "sab-agregar", value: agregar, onChange: (e) => {
      const l = e.target.value;
      if (l && !anotados.includes(l)) setAnotados([...anotados, l]);
      setAgregar("");
    }, className: inputCls + " w-60" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Agregar una persona…"), ROLES.map((r) => /* @__PURE__ */ React.createElement("optgroup", { key: r.key, label: r.label }, opciones(r.key).filter((p) => legajoDe(p) && !anotados.includes(legajoDe(p))).map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: legajoDe(p) }, p.nombre))))), anotados.length > 0 && /* @__PURE__ */ React.createElement("button", { onClick: () => setAnotados([]), className: "rounded border border-red-300 bg-red-50 px-2 py-1 font-semibold text-red-700" }, "Vaciar lista")))), msgAnot && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-700" }, msgAnot), listaAnot.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap gap-1" }, listaAnot.map(({ l, p }) => /* @__PURE__ */ React.createElement("span", { key: l, className: `flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${!p ? "border-red-300 bg-red-50 text-red-700" : p.prioridad ? "border-violet-400 bg-violet-100 text-violet-900" : "border-slate-300 bg-slate-50 text-slate-800"}` }, /* @__PURE__ */ React.createElement("b", null, p ? (ROLES.find((r) => r.key === p.rol) || {}).corto : "?"), " ", p ? p.nombre.trim() : `Legajo ${l}`, /* @__PURE__ */ React.createElement("button", { onClick: () => setAnotados(anotados.filter((x) => x !== l)), title: "Sacar de la lista", className: "text-slate-400 hover:text-red-600" }, /* @__PURE__ */ React.createElement(X, { size: 11 })))))), /* @__PURE__ */ React.createElement("div", { className: "rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "2. ¿Cuántos recorridos y a qué hora?"), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-3 text-xs" }, /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Recorridos", /* @__PURE__ */ React.createElement("input", { id: "sab-n", type: "number", min: 1, max: 10, value: nRec, onChange: (e) => cambiarN(e.target.value), className: inputCls + " mt-0.5 block w-20" })), horas.map((h, i) => /* @__PURE__ */ React.createElement("label", { key: i, className: "font-semibold text-slate-700" }, "Recorrido ", i + 1, /* @__PURE__ */ React.createElement("input", { id: "sab-hora-" + i, type: "time", value: h, onChange: (e) => setHoras(horas.map((x, k) => k === i ? e.target.value : x)), className: inputCls + " mt-0.5 block w-28" }))), /* @__PURE__ */ React.createElement("span", { className: "text-slate-600" }, "Necesito ", nRec, " chofer", nRec > 1 ? "es" : "", ", ", nRec, " portavalor", nRec > 1 ? "es" : "", " y ", 2 * nRec, " custodios.")), /* @__PURE__ */ React.createElement("button", { onClick: armar, disabled: !anotados.length || !horasOk || !valido, className: "mt-3 rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-40" }, guardada ? `Volver a armar la citación del ${dia}` : `Armar citación del ${dia}`), !anotados.length && /* @__PURE__ */ React.createElement("span", { className: "ml-2 text-xs text-slate-500" }, "Primero cargá los anotados.")), res && res.avisos.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" }, /* @__PURE__ */ React.createElement("p", { className: "mb-0.5 flex items-center gap-1 font-bold" }, /* @__PURE__ */ React.createElement(AlertTriangle, { size: 12 }), " Avisos"), res.avisos.map((a, i) => /* @__PURE__ */ React.createElement("p", { key: i }, "• ", a))), filas.length > 0 && /* @__PURE__ */ React.createElement("div", null, probs.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mb-2 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-800" }, /* @__PURE__ */ React.createElement("p", { className: "mb-0.5 flex items-center gap-1 font-bold" }, /* @__PURE__ */ React.createElement(AlertTriangle, { size: 12 }), " Revisar (", probs.length, ")"), probs.map((a, i) => /* @__PURE__ */ React.createElement("p", { key: i }, "• ", a))), /* @__PURE__ */ React.createElement("div", { className: "mb-1 flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("p", { className: "text-sm font-bold" }, "Citación del ", dia, " ", fmtFecha(fecha), " — ", filas.length, " recorrido", filas.length > 1 ? "s" : ""), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 text-[11px] text-slate-600" }, /* @__PURE__ */ React.createElement("span", { className: "rounded border border-violet-400 bg-violet-100 px-1.5 font-semibold text-violet-900" }, "Team A"), /* @__PURE__ */ React.createElement("span", { className: "rounded border border-amber-500 bg-amber-50 px-1.5 text-amber-900" }, "No se anotó"), /* @__PURE__ */ React.createElement("span", { className: "rounded border border-red-400 bg-red-50 px-1.5 text-red-700" }, "No está presente"))), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", { className: "border-b bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-700" }, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Ord"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Móvil"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Horario"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Chofer"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Portavalor"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Custodio 1"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Custodio 2"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Detalle"), /* @__PURE__ */ React.createElement("th", null))), /* @__PURE__ */ React.createElement("tbody", null, filas.map((f, i) => /* @__PURE__ */ React.createElement("tr", { key: i, className: "border-b border-slate-100 last:border-0" }, /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1 text-xs text-slate-500" }, "Ruta " + numerosRuta(filas)[i]), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("select", { value: f.movil, onChange: (e) => cambiarFila(i, { movil: e.target.value }), className: "w-20 rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "—"), [...data.flota].sort((a, b) => a.numero.localeCompare(b.numero, void 0, { numeric: true })).map((u) => /* @__PURE__ */ React.createElement("option", { key: u.id, value: u.numero }, u.numero, !operativaEn(u, fecha) ? ` (${u.estado})` : "")))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: f.hora, onChange: (e) => cambiarFila(i, { hora: e.target.value }), className: "w-16 rounded border border-slate-300 px-1 py-0.5 text-center text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celda(i, "chofer", "chofer")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celda(i, "portavalor", "portavalor")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celda(i, "cu1", "custodio")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, celda(i, "cu2", "custodio")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { value: f.detalle, onChange: (e) => cambiarFila(i, { detalle: e.target.value }), className: "w-24 rounded border border-slate-200 px-1 py-0.5 text-xs" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setFilas(filas.filter((_, k) => k !== i).map((x, k) => ({ ...x, rec: String(k + 1) })));
      setConfirmada(false);
    }, className: "rounded p-1 text-slate-400 hover:text-red-600", title: "Quitar recorrido" }, /* @__PURE__ */ React.createElement(X, { size: 13 })))))))), /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: confirmar, className: "flex items-center gap-1 rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800" }, /* @__PURE__ */ React.createElement(Save, { size: 14 }), " Confirmar y guardar en el historial"), confirmada && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { onClick: () => exportar("weis"), className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-slate-50" }, "Excel Citacion Weis"), /* @__PURE__ */ React.createElement("button", { onClick: () => exportar("sige"), className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-slate-50" }, "Excel citacion Sigestion"), /* @__PURE__ */ React.createElement("button", { onClick: () => exportar("wsp"), className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-slate-50" }, "Excel planilla WhatsApp"))), msg && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs font-semibold text-emerald-700" }, msg), msgExport && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-700" }, msgExport), textoExport && /* @__PURE__ */ React.createElement("textarea", { readOnly: true, value: textoExport, rows: 5, onFocus: (e) => e.target.select(), className: inputCls + " mt-1 w-full font-mono text-[11px]" })), res && res.ranking.length > 0 && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-sm font-bold text-slate-800" }, "Orden de los anotados según el criterio"), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Rol"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "#"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Persona"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Última vez"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Sáb./feriados sin salir"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Team A"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Veces anotado"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Resultado"))), /* @__PURE__ */ React.createElement("tbody", null, res.ranking.map((x) => /* @__PURE__ */ React.createElement("tr", { key: x.p.id, className: `border-t border-slate-100 ${x.sale ? "bg-emerald-50/60" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-semibold" }, (ROLES.find((r) => r.key === x.rol) || {}).corto), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums" }, x.orden), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, x.p.nombre.trim()), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums" }, x.ultimo ? fmtFecha(x.ultimo) : "—"), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums" }, fmtSem(x.semanas)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, x.p.prioridad ? /* @__PURE__ */ React.createElement("span", { className: "rounded bg-violet-100 px-1.5 font-semibold text-violet-900" }, "Sí") : ""), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 tabular-nums" }, x.anotado), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, !x.presente ? /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-red-700" }, "No está presente") : x.sale ? /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-emerald-700" }, "Sale") : /* @__PURE__ */ React.createElement("span", { className: "text-slate-500" }, "No sale")))))))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-sm font-bold text-slate-800" }, "Últimos sábados y feriados del historial"), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-xs" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Día"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Salieron"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Anotados que no salieron"))), /* @__PURE__ */ React.createElement("tbody", null, ultimos.map((f) => /* @__PURE__ */ React.createElement("tr", { key: f, className: "border-t border-slate-100 align-top" }, /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1 font-semibold" }, fmtFecha(f), sab.hist[f].tipo === "feriado" ? /* @__PURE__ */ React.createElement("span", { className: "ml-1 rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800" }, "FERIADO") : ""), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, sab.hist[f].t.map((l) => porLeg[l] ? porLeg[l].nombre.trim() : l).join(" · ") || "—"), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-slate-500" }, sab.hist[f].a.length))))))));
  }

  // fuente/pantallas/ServiciosTab.jsx
  var { useState: useState15 } = React;
  function ServiciosTab({ data, persist }) {
    const hoy = todayISO();
    const vacio = { fecha: sumarDias(hoy, 1), tipo: "EZE", comentario: "", equipos: 1 };
    const [f, setF] = useState15(vacio);
    const [editId, setEditId] = useState15("");
    const [msg, setMsg] = useState15("");
    const [ver, setVer] = useState15("proximos");
    const [seguro, setSeguro] = useState15("");
    const [marcar, setMarcar] = useState15(null);
    const rutasDe = (fecha) => {
      const c = data.citaciones.find((x) => x.fecha === fecha);
      if (!c) return [];
      const nums = numerosRuta(c.filas);
      const nom = (id) => {
        const p = data.personal.find((x) => x.id === id);
        return p ? p.nombre.trim() : "";
      };
      return c.filas.map((fl, i) => ({ k: String(i), etiqueta: `Ruta ${nums[i]} · ${fl.hora}${fl.movil ? " · móvil " + fl.movil : ""}`, a: { hora: fl.hora, movil: fl.movil, chofer: nom(fl.chofer), rec: nums[i] } }));
    };
    const confirmarMarca = () => {
      const s0 = (data.servicios || []).find((x) => x.id === marcar.id);
      const r = s0 ? rutasDe(s0.fecha).find((x) => x.k === marcar.sel) : null;
      persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((s) => s.id === marcar.id ? { ...s, estado: "citacion", asignado: r ? [r.a] : null } : s) }));
      setMsg('Servicio marcado como "En citación".');
      setMarcar(null);
    };
    const lista = [...data.servicios || []].sort((a, b) => (a.fecha + (a.hora || "")).localeCompare(b.fecha + (b.hora || "")));
    const filtrada = lista.filter((s) => ver === "proximos" ? s.fecha >= hoy && s.estado !== "cancelado" : ver === "pasados" ? s.fecha < hoy || s.estado === "cancelado" : true);
    if (ver === "pasados") filtrada.reverse();
    const guardar = () => {
      if (!f.fecha) return setMsg("Completá el día del servicio.");
      const eq = Math.max(1, Math.min(6, Number(f.equipos) || 1));
      const datos = { fecha: f.fecha, tipo: f.tipo, comentario: f.comentario.trim(), equipos: eq };
      if (editId) {
        persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((s) => s.id === editId ? { ...s, ...datos } : s) }));
        setMsg("Servicio actualizado.");
      } else {
        persist((prev) => ({ ...prev, servicios: [...prev.servicios || [], { id: uid("srv"), ...datos, estado: "pendiente", asignado: null, creado: hoy }] }));
        const dias = diasHasta(datos.fecha, hoy);
        setMsg(`Servicio cargado como pendiente para el ${fmtFecha(datos.fecha)}.` + (dias > AVISO_SERV_DIAS ? ` Te aviso desde el ${fmtFecha(sumarDias(datos.fecha, -AVISO_SERV_DIAS))}.` : " Ya aparece en el aviso de arriba."));
      }
      setF({ ...vacio, fecha: f.fecha });
      setEditId("");
    };
    const editar = (s) => {
      setEditId(s.id);
      setF({ fecha: s.fecha, tipo: s.tipo, comentario: s.comentario || "", equipos: s.equipos || 1 });
      setMsg("");
    };
    const cambiarEstado = (id, estado) => persist((prev) => ({ ...prev, servicios: (prev.servicios || []).map((s) => s.id === id ? { ...s, estado, ...estado === "pendiente" ? { asignado: null } : {} } : s) }));
    const eliminar = (id) => persist((prev) => ({ ...prev, servicios: (prev.servicios || []).filter((s) => s.id !== id) }));
    const chip = (s) => {
      const vencido = s.estado === "pendiente" && s.fecha < hoy;
      if (s.estado === "citacion") return /* @__PURE__ */ React.createElement("span", { className: "rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800" }, "En citación");
      if (s.estado === "cancelado") return /* @__PURE__ */ React.createElement("span", { className: "rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-600" }, "Cancelado");
      if (vencido) return /* @__PURE__ */ React.createElement("span", { className: "rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700" }, "No se cargó");
      return /* @__PURE__ */ React.createElement("span", { className: `rounded-full px-2 py-0.5 text-[11px] font-bold ${diasHasta(s.fecha, hoy) <= AVISO_SERV_DIAS ? "bg-amber-200 text-amber-900" : "bg-amber-100 text-amber-800"}` }, "Pendiente");
    };
    const cuandoTxt = (fe) => {
      const d = diasHasta(fe, hoy);
      return d === 0 ? "hoy" : d === 1 ? "mañana" : d === 2 ? "pasado mañana" : d > 0 ? `en ${d} días` : `hace ${-d} días`;
    };
    return /* @__PURE__ */ React.createElement("div", { className: "space-y-4" }, /* @__PURE__ */ React.createElement("p", { className: "text-xs text-slate-600" }, "Cargá los servicios especiales que ya sabés que vienen. Quedan como pendientes, te aviso arriba de todo desde 48 hs antes y, cuando armes la citación de ese día, te pregunto si los agrego."), /* @__PURE__ */ React.createElement("div", { className: "rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, editId ? "Editar servicio especial" : "Cargar servicio especial"), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-end gap-3 text-xs" }, /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Día", /* @__PURE__ */ React.createElement("input", { id: "srv-fecha", type: "date", value: f.fecha, min: editId ? void 0 : hoy, onChange: (e) => setF({ ...f, fecha: e.target.value }), className: inputCls + " mt-0.5 block w-40" })), /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Tipo", /* @__PURE__ */ React.createElement("select", { id: "srv-tipo", value: f.tipo, onChange: (e) => setF({ ...f, tipo: e.target.value }), className: inputCls + " mt-0.5 block w-40" }, TIPOS_SERVICIO.map((t) => /* @__PURE__ */ React.createElement("option", { key: t, value: t }, TIPO_SERV_TXT(t))))), /* @__PURE__ */ React.createElement("label", { className: "font-semibold text-slate-700" }, "Equipos", /* @__PURE__ */ React.createElement("input", { id: "srv-eq", type: "number", min: 1, max: 6, value: f.equipos, onChange: (e) => setF({ ...f, equipos: e.target.value }), className: inputCls + " mt-0.5 block w-20" })), /* @__PURE__ */ React.createElement("label", { className: "min-w-0 flex-1 font-semibold text-slate-700" }, "Comentario", /* @__PURE__ */ React.createElement("input", { id: "srv-com", value: f.comentario, onChange: (e) => setF({ ...f, comentario: e.target.value }), placeholder: "Ej.: Vuelo AR1748 – importación / Cliente X – retiro en planta", className: inputCls + " mt-0.5 block w-full min-w-[14rem]" })), /* @__PURE__ */ React.createElement("button", { onClick: guardar, className: "flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900" }, editId ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Save, { size: 14 }), " Guardar cambios") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Plus, { size: 14 }), " Agregar")), editId && /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setEditId("");
      setF(vacio);
    }, className: "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm" }, "Cancelar")), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-[11px] text-slate-500" }, 'El horario de citación lo elegís el día que armás la citación. EZE, AEP y E+A salen con unidad y personal habilitado para ese destino. "Cliente especial" no pide habilitación.'), msg && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-emerald-700" }, msg)), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-1 text-xs", role: "radiogroup", "aria-label": "Qué servicios ver" }, [["proximos", "Próximos"], ["pasados", "Pasados y cancelados"], ["todos", "Todos"]].map(([k, l]) => /* @__PURE__ */ React.createElement("button", { key: k, role: "radio", "aria-checked": ver === k, onClick: () => setVer(k), className: `rounded-full border px-3 py-1 font-semibold ${ver === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}` }, l))), !filtrada.length ? /* @__PURE__ */ React.createElement("p", { className: "rounded-md border border-dashed border-slate-300 bg-white/60 p-4 text-center text-xs text-slate-600" }, ver === "proximos" ? "No hay servicios especiales próximos. Cargalos arriba cuando te los confirmen." : "No hay servicios para mostrar.") : /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Día"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Tipo"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Equipos"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Comentario"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Estado"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, filtrada.map((s) => /* @__PURE__ */ React.createElement("tr", { key: s.id, className: `border-t border-slate-100 ${s.estado === "cancelado" ? "text-slate-400 line-through decoration-slate-300" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1.5 font-semibold" }, fmtFecha(s.fecha), " ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(", cuandoTxt(s.fecha), ")")), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1.5" }, /* @__PURE__ */ React.createElement("span", { className: "rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-bold text-indigo-900" }, TIPO_SERV_TXT(s.tipo))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1.5 tabular-nums" }, s.equipos || 1), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1.5 text-xs" }, s.comentario || /* @__PURE__ */ React.createElement("span", { className: "text-slate-400" }, "—"), s.estado === "citacion" && s.asignado && /* @__PURE__ */ React.createElement("p", { className: "mt-0.5 text-[11px] text-emerald-800" }, "Salió ", s.asignado.map((a) => `${a.hora}${a.movil ? " · móvil " + a.movil : ""}${a.chofer ? " · " + a.chofer : ""}`).join(" / "))), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1.5" }, chip(s)), /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1.5 text-right text-xs" }, marcar && marcar.id === s.id ? /* @__PURE__ */ React.createElement("span", { className: "flex flex-wrap items-center gap-1" }, /* @__PURE__ */ React.createElement("span", { className: "font-semibold text-emerald-800" }, "¿En qué recorrido salió?"), /* @__PURE__ */ React.createElement("select", { value: marcar.sel, onChange: (e) => setMarcar({ ...marcar, sel: e.target.value }), className: "rounded border border-slate-300 px-1 py-0.5 text-xs", "aria-label": "Recorrido en el que salió" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Sin especificar"), rutasDe(s.fecha).map((r) => /* @__PURE__ */ React.createElement("option", { key: r.k, value: r.k }, r.etiqueta))), /* @__PURE__ */ React.createElement("button", { onClick: confirmarMarca, className: "rounded border border-slate-800 bg-slate-800 px-2 py-0.5 font-semibold text-white" }, "Confirmar"), /* @__PURE__ */ React.createElement("button", { onClick: () => setMarcar(null), className: "rounded border border-slate-300 bg-white px-2 py-0.5" }, "Cancelar")) : seguro === s.id ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "mr-1 font-semibold text-red-700" }, "¿Eliminar?"), /* @__PURE__ */ React.createElement("button", { onClick: () => {
      eliminar(s.id);
      setSeguro("");
    }, className: "mr-1 rounded border border-red-600 bg-red-600 px-2 py-0.5 font-semibold text-white" }, "Sí"), /* @__PURE__ */ React.createElement("button", { onClick: () => setSeguro(""), className: "rounded border border-slate-300 bg-white px-2 py-0.5" }, "No")) : /* @__PURE__ */ React.createElement(React.Fragment, null, s.estado !== "cancelado" && /* @__PURE__ */ React.createElement("button", { onClick: () => editar(s), className: "mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50" }, "Editar"), s.estado === "pendiente" && /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setMarcar({ id: s.id, sel: "" });
      setSeguro("");
    }, className: "mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold text-emerald-800 hover:bg-slate-50" }, "Marcar en citación"), s.estado === "pendiente" && /* @__PURE__ */ React.createElement("button", { onClick: () => cambiarEstado(s.id, "cancelado"), className: "mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50" }, "Cancelar"), s.estado !== "pendiente" && /* @__PURE__ */ React.createElement("button", { onClick: () => cambiarEstado(s.id, "pendiente"), className: "mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 hover:bg-slate-50" }, "Volver a pendiente"), /* @__PURE__ */ React.createElement("button", { onClick: () => setSeguro(s.id), className: "rounded border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-700" }, "Eliminar")))))))));
  }

  // fuente/pantallas/VacacionesTab.jsx
  var { useState: useState16 } = React;
  function VacacionesTab({ data, persist }) {
    const hoy = todayISO();
    const rolDe = (r) => (ROLES.find((x) => x.key === r) || { uno: r }).uno;
    const regresoDe = (hasta) => {
      let d = sumarDias(hasta, 1);
      while (!esHabil(d)) d = sumarDias(d, 1);
      return d;
    };
    const [textoVac, setTextoVac] = useState16("");
    const [msgVac, setMsgVac] = useState16("");
    const importarVacaciones = () => {
      const hoyISO = todayISO();
      const porLeg = {};
      data.personal.forEach((p) => {
        if (p.legajo) porLeg[String(p.legajo)] = p;
      });
      const lineas = textoVac.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const nuevos = {};
      const ajustes = {};
      let ok = 0, vencidas = 0, dup = 0, aj = 0;
      const noEnc = [], malas = [];
      lineas.forEach((l) => {
        const c = l.split(/[;\t,]/).map((x) => x.trim());
        const [leg, d, h, modo] = c;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d || "") || !/^\d{4}-\d{2}-\d{2}$/.test(h || "") || h < d) {
          malas.push(l);
          return;
        }
        const p = porLeg[String(leg)];
        if (!p) {
          noEnc.push(l);
          return;
        }
        if (/^ajust/i.test(modo || "")) {
          ajustes[p.id] = { desde: d, hasta: h };
          aj++;
          return;
        }
        if (h < hoyISO) {
          vencidas++;
          return;
        }
        const ya = [...p.vacs || [], ...nuevos[p.id] || []].some((v) => v.desde === d && v.hasta === h) || p.estado === "Vacaciones" && p.desde === d && p.hasta === h;
        if (ya) {
          dup++;
          return;
        }
        (nuevos[p.id] = nuevos[p.id] || []).push({ desde: d, hasta: h });
        ok++;
      });
      if (ok || aj) persist((prev) => aplicarVencimientos({ ...prev, personal: prev.personal.map((p) => {
        let q = nuevos[p.id] ? { ...p, vacs: [...p.vacs || [], ...nuevos[p.id]] } : p;
        if (ajustes[p.id]) q = { ...q, estado: "Vacaciones", desde: ajustes[p.id].desde, hasta: ajustes[p.id].hasta, nota: "Vacaciones programadas" };
        return q;
      }) }, hoyISO));
      setMsgVac(`Importadas ${ok} vacaciones.` + (aj ? ` Ajustadas ${aj} ausencias actuales.` : "") + (dup ? ` ${dup} ya estaban.` : "") + (vencidas ? ` ${vencidas} ya terminaron (no se cargan).` : "") + (noEnc.length ? ` No encontré el legajo en: ${noEnc.join(" | ")}.` : "") + (malas.length ? ` Líneas con formato incorrecto: ${malas.join(" | ")}.` : ""));
      if (ok || aj) setTextoVac("");
    };
    const conVacs = data.personal.filter((p) => (p.vacs || []).length);
    const [edit, setEdit] = useState16(null);
    const [seguro, setSeguro] = useState16("");
    const [alta, setAlta] = useState16({ id: "", desde: "", hasta: "" });
    const [msgAlta, setMsgAlta] = useState16("");
    const clave = (x) => x.p.id + "|" + (x.actual ? "A" : "Q") + "|" + (x.desde || "") + "|" + (x.hasta || "");
    const guardarEdicion = (x) => {
      if (!edit.desde || !edit.hasta) return setMsgAlta("Completá Desde y Hasta.");
      if (edit.hasta < edit.desde) return setMsgAlta("Hasta no puede ser anterior a Desde.");
      persist((prev) => aplicarVencimientos({ ...prev, personal: prev.personal.map((q) => {
        if (q.id !== x.p.id) return q;
        if (x.actual) return { ...q, desde: edit.desde, hasta: edit.hasta };
        return { ...q, vacs: (q.vacs || []).map((v) => v.desde === x.desde && v.hasta === x.hasta ? { desde: edit.desde, hasta: edit.hasta } : v) };
      }) }, hoy));
      setEdit(null);
      setMsgAlta("");
    };
    const eliminar = (x) => {
      persist((prev) => ({ ...prev, personal: prev.personal.map((q) => {
        if (q.id !== x.p.id) return q;
        if (x.actual) return { ...q, estado: "Presente", nota: "", desde: "", hasta: "" };
        return { ...q, vacs: (q.vacs || []).filter((v) => !(v.desde === x.desde && v.hasta === x.hasta)) };
      }) }));
    };
    const agregar = () => {
      if (!alta.id || !alta.desde || !alta.hasta) return setMsgAlta("Elegí la persona y completá Desde y Hasta.");
      if (alta.hasta < alta.desde) return setMsgAlta("Hasta no puede ser anterior a Desde.");
      persist((prev) => aplicarVencimientos({ ...prev, personal: prev.personal.map((q) => q.id === alta.id ? { ...q, vacs: [...q.vacs || [], { desde: alta.desde, hasta: alta.hasta }] } : q) }, hoy));
      setMsgAlta("Vacaciones agregadas.");
      setAlta({ id: "", desde: "", hasta: "" });
    };
    const filas = [];
    data.personal.forEach((p) => {
      if (p.estado === "Vacaciones") filas.push({ p, desde: p.desde, hasta: p.hasta, actual: true });
      (p.vacs || []).forEach((v) => filas.push({ p, desde: v.desde, hasta: v.hasta, actual: false }));
    });
    const ord = (a, b) => (a.desde || "").localeCompare(b.desde || "") || a.p.nombre.localeCompare(b.p.nombre);
    const [busca, setBusca] = useState16("");
    const coincide = (x) => {
      const q = normalizar(busca.trim());
      if (!q) return true;
      return q.split(/\s+/).every((t) => normalizar(x.p.nombre).includes(t) || String(x.p.legajo || "").includes(t) || normalizar(x.p.codigo || "").includes(t));
    };
    const ahoraTodos = filas.filter((x) => x.actual && (!x.desde || x.desde <= hoy)).sort(ord);
    const proximasTodos = filas.filter((x) => !(x.actual && (!x.desde || x.desde <= hoy))).sort(ord);
    const ahora = ahoraTodos.filter(coincide);
    const proximas = proximasTodos.filter(coincide);
    const cuentaTxt = (l, t) => busca.trim() ? `${l.length} de ${t.length}` : `${t.length}`;
    const tabla = (lista, vacio) => lista.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "mb-5 rounded-md border border-dashed border-slate-300 bg-white/60 p-3 text-center text-xs text-slate-600" }, vacio) : /* @__PURE__ */ React.createElement("div", { className: "mb-5 overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("thead", { className: "bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-600" }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Código"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Nombre"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Rol"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Desde"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Hasta (último día)"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }, "Regresa"), /* @__PURE__ */ React.createElement("th", { className: "px-2 py-1.5" }))), /* @__PURE__ */ React.createElement("tbody", null, lista.map((x, i) => /* @__PURE__ */ React.createElement("tr", { key: x.p.id + (x.desde || "") + i, className: "border-t border-slate-100" }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 font-mono text-xs" }, x.p.codigo), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, x.p.nombre), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, rolDe(x.p.rol)), edit && edit.k === clave(x) ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { type: "date", value: edit.desde, onChange: (e) => setEdit({ ...edit, desde: e.target.value }), className: inputCls + " w-36" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, /* @__PURE__ */ React.createElement("input", { type: "date", value: edit.hasta, min: edit.desde, onChange: (e) => setEdit({ ...edit, hasta: e.target.value }), className: inputCls + " w-36" })), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs font-semibold" }, edit.hasta ? fmtFecha(regresoDe(edit.hasta)) : "—")) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, x.desde ? fmtFecha(x.desde) : "—"), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, x.hasta ? fmtFecha(x.hasta) : "sin fecha"), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs font-semibold" }, x.hasta ? fmtFecha(regresoDe(x.hasta)) : "—")), /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1 text-right" }, edit && edit.k === clave(x) ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { onClick: () => guardarEdicion(x), className: "mr-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100" }, "Guardar"), /* @__PURE__ */ React.createElement("button", { onClick: () => setEdit(null), className: "rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-50" }, "Cancelar")) : seguro === clave(x) ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "mr-1 text-xs font-semibold text-red-700" }, "¿Eliminar?"), /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setSeguro("");
      eliminar(x);
    }, className: "mr-1 rounded border border-red-600 bg-red-600 px-2 py-0.5 text-xs font-semibold text-white" }, "Sí"), /* @__PURE__ */ React.createElement("button", { onClick: () => setSeguro(""), className: "rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700" }, "No")) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { onClick: () => setEdit({ k: clave(x), desde: x.desde || "", hasta: x.hasta || "" }), className: "mr-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-50" }, "Editar"), /* @__PURE__ */ React.createElement("button", { onClick: () => setSeguro(clave(x)), className: "rounded border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 hover:bg-red-100" }, "Eliminar"))))))));
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "mb-3 text-xs text-slate-600" }, "Las vacaciones van por separado de las ausencias. Cada período se activa solo en su fecha Desde y la persona vuelve sola a presente al terminar."), /* @__PURE__ */ React.createElement("div", { className: "mb-4 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Importar vacaciones programadas"), /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-[11px] text-slate-600" }, "Pegá una línea por período: ", /* @__PURE__ */ React.createElement("b", null, "legajo;desde;hasta"), ' (fechas AAAA-MM-DD; "hasta" es el último día de vacaciones). Agregando ', /* @__PURE__ */ React.createElement("b", null, ";ajustar"), " al final de la línea, corrige la vacación actual de esa persona. Se busca a la persona por legajo. Cada período se activa solo y, al terminar, la persona vuelve a presente. Si una persona tiene varios períodos, se van activando de a uno."), /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("label", { className: "cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-semibold hover:bg-slate-100" }, "Subir Excel de vacaciones desde mi PC", /* @__PURE__ */ React.createElement("input", { type: "file", accept: ".xlsx", className: "hidden", onChange: async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const filas2 = await leerExcelVacaciones(f);
        const buenas = filas2.filter((x) => x.desde && x.hasta);
        const malas = filas2.filter((x) => !x.desde || !x.hasta);
        setTextoVac(buenas.map((x) => `${x.legajo};${x.desde};${x.hasta}`).join("\n"));
        setMsgVac(`Leí ${filas2.length} filas de "${f.name}". Revisá la lista de abajo y apretá "Importar vacaciones".` + (malas.length ? ` Sin fechas en fila(s): ${malas.map((x) => x.fila).join(", ")}.` : ""));
      } catch (err) {
        setMsgVac("No pude leer el Excel: " + (err && err.message ? err.message : "formato no reconocido") + ". Tiene que ser .xlsx.");
      }
    } })), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-slate-600" }, "Columnas: Legajo, Fecha Inicio, Fecha Fin. Las que ya terminaron no se cargan.")), /* @__PURE__ */ React.createElement("textarea", { value: textoVac, onChange: (e) => setTextoVac(e.target.value), rows: 4, placeholder: "1234;2026-10-12;2026-11-01", className: inputCls + " w-full font-mono text-xs" }), /* @__PURE__ */ React.createElement("div", { className: "mt-1 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: importarVacaciones, className: "rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900" }, "Importar vacaciones"), /* @__PURE__ */ React.createElement("span", { className: "text-[11px] text-slate-600" }, conVacs.length ? `${conVacs.length} persona(s) con períodos de vacaciones futuros ya en cola.` : "")), msgVac && /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-700" }, msgVac)), /* @__PURE__ */ React.createElement("div", { className: "mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3" }, /* @__PURE__ */ React.createElement("div", { className: "w-full text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Agregar vacaciones a mano"), /* @__PURE__ */ React.createElement("select", { value: alta.id, onChange: (e) => setAlta({ ...alta, id: e.target.value }), className: inputCls + " w-60" }, /* @__PURE__ */ React.createElement("option", { value: "" }, "Elegir persona…"), [...data.personal].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: p.id }, p.nombre))), /* @__PURE__ */ React.createElement("label", { className: "text-[11px] text-slate-600" }, "Desde", /* @__PURE__ */ React.createElement("input", { type: "date", value: alta.desde, onChange: (e) => setAlta({ ...alta, desde: e.target.value, hasta: alta.hasta && alta.hasta < e.target.value ? e.target.value : alta.hasta }), className: inputCls + " mt-0.5 w-36" })), /* @__PURE__ */ React.createElement("label", { className: "text-[11px] text-slate-600" }, "Hasta (último día)", /* @__PURE__ */ React.createElement("input", { type: "date", value: alta.hasta, min: alta.desde, onChange: (e) => setAlta({ ...alta, hasta: e.target.value }), className: inputCls + " mt-0.5 w-36" })), /* @__PURE__ */ React.createElement("button", { onClick: agregar, className: "rounded-md bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900" }, "Agregar"), msgAlta && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-slate-700" }, msgAlta)), /* @__PURE__ */ React.createElement("div", { className: "mb-3 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("label", { htmlFor: "vac-buscar", className: "text-[11px] font-bold uppercase tracking-wider text-slate-700" }, "Buscar empleado"), /* @__PURE__ */ React.createElement("input", { id: "vac-buscar", value: busca, onChange: (e) => setBusca(e.target.value), placeholder: "Apellido, nombre, legajo o código", className: inputCls + " w-72" }), busca && /* @__PURE__ */ React.createElement("button", { onClick: () => setBusca(""), className: "rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50" }, "Limpiar")), /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "De vacaciones ahora ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(", cuentaTxt(ahora, ahoraTodos), ")")), tabla(ahora, busca.trim() ? "Nadie de vacaciones ahora con ese nombre o legajo." : "Hoy no hay nadie de vacaciones."), /* @__PURE__ */ React.createElement("h3", { className: "mb-1 text-sm font-bold text-slate-800" }, "Próximas vacaciones ", /* @__PURE__ */ React.createElement("span", { className: "font-normal text-slate-500" }, "(", cuentaTxt(proximas, proximasTodos), ")")), tabla(proximas, busca.trim() ? "No hay vacaciones programadas para ese nombre o legajo." : "No hay vacaciones programadas."));
  }

  // fuente/pantallas/ConfiguracionTab.jsx
  var { useState: useState17, useMemo: useMemo2 } = React;
  var DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  var diaDe = (iso) => DIAS[(/* @__PURE__ */ new Date(iso + "T00:00:00")).getDay()];
  var titulo = "mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-700";
  var caja = "mb-4 rounded-lg border border-slate-200 bg-white p-3";
  var boton = "flex items-center gap-1 rounded-md bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800";
  var botonSec = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50";
  var NOMBRE_UMBRAL = {
    maxRepetidos: "Personas que se pueden repetir de un equipo de ayer",
    maxDifMin: "Variación máxima de horario respecto de ayer (minutos)",
    habAvisoDias: "Aviso de habilitaciones por vencer (días antes)",
    avisoServDias: "Aviso de servicios especiales (días antes)",
    umbralFaltas: "Faltas para marcar a una persona en Indicadores",
    dotacionRef: "Dotación de referencia (personas)",
    flotaRef: "Flota de referencia (unidades)"
  };
  function ConfiguracionTab({ data, persist }) {
    const actual = useMemo2(() => normConfig(data.config), [data.config]);
    const [borrador, setBorrador] = useState17(actual);
    const [nuevoF, setNuevoF] = useState17({ fecha: "", nombre: "" });
    const [msg, setMsg] = useState17("");
    const hoy = todayISO();
    const cambiado = JSON.stringify(normConfig(borrador)) !== JSON.stringify(actual);
    const set = (campos) => {
      setBorrador((b) => ({ ...b, ...campos }));
      setMsg("");
    };
    const feriados = Object.entries(borrador.feriados).sort(([a], [b]) => a.localeCompare(b));
    const proximos = feriados.filter(([f]) => f >= hoy);
    const pasados = feriados.filter(([f]) => f < hoy);
    const ultimoAnio = feriados.length ? feriados[feriados.length - 1][0].slice(0, 4) : "";
    const faltaAnio = !feriados.some(([f]) => f.startsWith(String(Number(hoy.slice(0, 4)) + 1)));
    const franjaMal = borrador.franjas.fin1 >= borrador.franjas.fin2;
    const agregarFeriado = () => {
      const nombre = nuevoF.nombre.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(nuevoF.fecha) || !nombre) return setMsg("Elegí la fecha y escribí el nombre del feriado.");
      set({ feriados: { ...borrador.feriados, [nuevoF.fecha]: nombre.slice(0, 80) } });
      setNuevoF({ fecha: "", nombre: "" });
    };
    const quitarFeriado = (f) => {
      const c = { ...borrador.feriados };
      delete c[f];
      set({ feriados: c });
    };
    const guardar = () => {
      if (franjaMal) return setMsg("La franja 1 tiene que terminar antes que la franja 2.");
      const c = normConfig(borrador);
      persist((prev) => ({ ...prev, config: c }));
      setBorrador(c);
      setMsg("Listo: la configuración quedó guardada y ya rige para todos.");
    };
    const filaFeriado = ([f, n], pasado) => /* @__PURE__ */ React.createElement("tr", { key: f, className: `border-b border-slate-100 last:border-0 ${pasado ? "text-slate-500" : ""}` }, /* @__PURE__ */ React.createElement("td", { className: "whitespace-nowrap px-2 py-1 font-semibold" }, fmtFecha(f)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-xs" }, diaDe(f)), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1" }, n), /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1 text-right" }, /* @__PURE__ */ React.createElement("button", { onClick: () => quitarFeriado(f), className: "rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600", title: "Quitar feriado" }, /* @__PURE__ */ React.createElement(Trash2, { size: 14 }))));
    return /* @__PURE__ */ React.createElement("div", { className: "p-4" }, /* @__PURE__ */ React.createElement("p", { className: "mb-4 text-xs text-slate-600" }, "Estos valores usa el armado de la citación, los avisos y los indicadores. Los cambios rigen para todos apenas se guardan y quedan en el Historial."), /* @__PURE__ */ React.createElement("div", { className: caja }, /* @__PURE__ */ React.createElement("p", { className: titulo }, "Feriados y días no laborables"), faltaAnio && /* @__PURE__ */ React.createElement("p", { className: "mb-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" }, "Todavía no hay feriados cargados para ", Number(hoy.slice(0, 4)) + 1, ultimoAnio ? ` (el último es de ${ultimoAnio})` : "", ". Cargalos cuando salga el calendario oficial."), /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement("input", { type: "date", value: nuevoF.fecha, onChange: (e) => setNuevoF({ ...nuevoF, fecha: e.target.value }), className: inputCls + " w-36" }), /* @__PURE__ */ React.createElement("input", { value: nuevoF.nombre, onChange: (e) => setNuevoF({ ...nuevoF, nombre: e.target.value }), onKeyDown: (e) => e.key === "Enter" && agregarFeriado(), placeholder: "Nombre (ej. Navidad)", className: inputCls + " flex-1" }), /* @__PURE__ */ React.createElement("button", { onClick: agregarFeriado, className: boton }, /* @__PURE__ */ React.createElement(Plus, { size: 14 }), " Agregar")), /* @__PURE__ */ React.createElement("div", { className: "overflow-x-auto rounded-lg border border-slate-200 bg-white" }, /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("tbody", null, proximos.map((x) => filaFeriado(x, false)), !proximos.length && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-2 text-xs text-slate-600" }, "No hay feriados próximos cargados."))))), pasados.length > 0 && /* @__PURE__ */ React.createElement("details", { className: "mt-2 text-xs" }, /* @__PURE__ */ React.createElement("summary", { className: "cursor-pointer text-slate-600" }, "Feriados pasados (", pasados.length, "): los usan el historial y los sábados"), /* @__PURE__ */ React.createElement("table", { className: "mt-1 w-full text-sm" }, /* @__PURE__ */ React.createElement("tbody", null, pasados.map((x) => filaFeriado(x, true))))), /* @__PURE__ */ React.createElement("button", { onClick: () => {
      if (confirm("¿Reemplazar la lista por los feriados que trae el panel? Se pierden los que hayas agregado.")) set({ feriados: { ...FERIADOS_DEFECTO } });
    }, className: botonSec + " mt-2" }, "Volver a los feriados de fábrica")), /* @__PURE__ */ React.createElement("div", { className: caja }, /* @__PURE__ */ React.createElement("p", { className: titulo }, "Ventanas de franja"), /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-xs text-slate-600" }, "La franja de cada recorrido sale de su horario: hasta la primera hora es franja 1, hasta la segunda es franja 2 y después, franja 3."), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2 text-sm" }, /* @__PURE__ */ React.createElement("span", null, "Franja 1 hasta"), /* @__PURE__ */ React.createElement("select", { value: borrador.franjas.fin1, onChange: (e) => set({ franjas: { ...borrador.franjas, fin1: e.target.value } }), className: inputCls + " w-28" }, [.../* @__PURE__ */ new Set([...HORAS_OPCIONES, borrador.franjas.fin1])].sort().map((h) => /* @__PURE__ */ React.createElement("option", { key: h, value: h }, h))), /* @__PURE__ */ React.createElement("span", null, "· Franja 2 hasta"), /* @__PURE__ */ React.createElement("select", { value: borrador.franjas.fin2, onChange: (e) => set({ franjas: { ...borrador.franjas, fin2: e.target.value } }), className: inputCls + " w-28" }, [.../* @__PURE__ */ new Set([...HORAS_OPCIONES, borrador.franjas.fin2])].sort().map((h) => /* @__PURE__ */ React.createElement("option", { key: h, value: h }, h))), /* @__PURE__ */ React.createElement("span", { className: "text-xs text-slate-600" }, "(de fábrica: ", FRANJAS_DEFECTO.fin1, " y ", FRANJAS_DEFECTO.fin2, ")")), franjaMal && /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-xs font-semibold text-red-700" }, "La franja 1 tiene que terminar antes que la franja 2.")), /* @__PURE__ */ React.createElement("div", { className: caja }, /* @__PURE__ */ React.createElement("p", { className: titulo }, "Umbrales"), /* @__PURE__ */ React.createElement("table", { className: "w-full text-sm" }, /* @__PURE__ */ React.createElement("tbody", null, Object.entries(UMBRALES).map(([k, u]) => /* @__PURE__ */ React.createElement("tr", { key: k, className: "border-b border-slate-100 last:border-0" }, /* @__PURE__ */ React.createElement("td", { className: "px-2 py-1.5" }, /* @__PURE__ */ React.createElement("div", { className: "font-medium" }, NOMBRE_UMBRAL[k]), /* @__PURE__ */ React.createElement("div", { className: "text-xs text-slate-600" }, u.texto, " De fábrica: ", u.defecto, ".")), /* @__PURE__ */ React.createElement("td", { className: "w-28 px-2 py-1.5" }, /* @__PURE__ */ React.createElement("input", { type: "number", min: u.min, max: u.max, value: borrador.umbrales[k], onChange: (e) => set({ umbrales: { ...borrador.umbrales, [k]: e.target.value === "" ? "" : Number(e.target.value) } }), className: inputCls + " w-full" })))))), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-xs text-slate-600" }, "Un valor fuera de rango vuelve al de fábrica al guardar.")), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("button", { onClick: guardar, disabled: !cambiado || franjaMal, className: boton + (!cambiado || franjaMal ? " opacity-50" : "") }, /* @__PURE__ */ React.createElement(Check, { size: 14 }), " Guardar configuración"), cambiado && /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setBorrador(actual);
      setMsg("");
    }, className: botonSec }, "Descartar cambios"), msg && /* @__PURE__ */ React.createElement("span", { className: "text-xs text-slate-700" }, msg)));
  }

  // fuente/pantallas/PanelCitacion.jsx
  var { useState: useState18, useEffect: useEffect7, useRef: useRef4, useMemo: useMemo3, useCallback: useCallback4 } = React;
  var puedeConfigurar = () => !window.PANEL_SESION || !!(window.PANEL_SESION.permisos && window.PANEL_SESION.permisos.configurar);
  function PanelCitacion() {
    const [data, setData] = useState18(null);
    const [cargando, setCargando] = useState18(true);
    const [bloqueo, setBloqueo] = useState18("");
    const [estadoGuardado, setEstadoGuardado] = useState18("");
    const [horaGuardado, setHoraGuardado] = useState18("");
    const horaAhora = () => {
      const d = /* @__PURE__ */ new Date();
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    };
    const [tab, setTab] = useState18("citacion");
    const [respaldoAbierto, setRespaldoAbierto] = useState18(false);
    const dataRef = useRef4(null);
    const bloqueoRef = useRef4("");
    const ultimoBk = useRef4(0);
    const [detalleConflicto, setDetalleConflicto] = useState18([]);
    const [avisoOtro, setAvisoOtro] = useState18("");
    const [codigoError, setCodigoError] = useState18("");
    const guardar = useCallback4(async (nuevo) => {
      if (bloqueoRef.current) return;
      if (window.PANEL_SOLO_LECTURA) {
        setEstadoGuardado("solo-lectura");
        return;
      }
      try {
        setEstadoGuardado("guardando");
        await window.storage.set(STORAGE_KEY, JSON.stringify(nuevo), true);
        if (Date.now() - ultimoBk.current > 6 * 3600 * 1e3) {
          ultimoBk.current = Date.now();
          try {
            await window.storage.set(BK_KEY, JSON.stringify({ ts: Date.now(), d: nuevo }), true);
          } catch (e) {
          }
        }
        setEstadoGuardado("ok");
        setHoraGuardado(horaAhora());
        setCodigoError("");
      } catch (e) {
        setCodigoError(e && e.codigo ? `${e.codigo}${e.ref ? " #" + e.ref : ""}` : "");
        if (e && e.code === "conflicto") {
          if (!bloqueoRef.current) {
            bloqueoRef.current = "conflicto";
            setBloqueo("conflicto");
            setDetalleConflicto(Array.isArray(e.conflictos) ? e.conflictos : []);
            try {
              await window.storage.set(CONFLICTO_KEY, JSON.stringify({ ts: Date.now(), d: dataRef.current || nuevo }), true);
            } catch (e2) {
            }
          }
          setEstadoGuardado("");
          return;
        }
        if (e && (e.code === "sesion" || e.code === "solo-lectura" || e.code === "debe-cambiar")) {
          setEstadoGuardado(e.code === "solo-lectura" ? "solo-lectura" : "sin-sesion");
          return;
        }
        setEstadoGuardado("error");
      }
    }, []);
    const tomarVersion = useCallback4((texto, etag) => {
      if (bloqueoRef.current || window.storage.ocupado()) return false;
      let d;
      try {
        d = normalizarDatos(JSON.parse(texto));
      } catch (e) {
        return false;
      }
      if (!window.storage.adoptar(STORAGE_KEY, etag)) return false;
      dataRef.current = d;
      setData(d);
      return true;
    }, []);
    useEffect7(() => {
      if (!window.storage.adoptar) return;
      let ultimo = null;
      let t = null;
      const intentar = () => {
        t = null;
        if (!ultimo) return;
        if (tomarVersion(ultimo.texto, ultimo.etag)) {
          ultimo = null;
          setAvisoOtro(horaAhora());
          setEstadoGuardado("ok");
          setHoraGuardado(horaAhora());
        } else if (!bloqueoRef.current) t = setTimeout(intentar, 300);
      };
      const alCombinar = (ev) => {
        if (!ev.detail || ev.detail.clave !== STORAGE_KEY) return;
        ultimo = ev.detail;
        if (!t) t = setTimeout(intentar, 0);
      };
      window.addEventListener("panel:fusion", alCombinar);
      return () => {
        window.removeEventListener("panel:fusion", alCombinar);
        clearTimeout(t);
      };
    }, [tomarVersion]);
    useEffect7(() => {
      if (!avisoOtro) return;
      const t = setTimeout(() => setAvisoOtro(""), 2e4);
      return () => clearTimeout(t);
    }, [avisoOtro]);
    const persist = useCallback4((fn) => {
      const prev = dataRef.current;
      if (!prev) return;
      const nuevo = fn(prev);
      dataRef.current = nuevo;
      setData(nuevo);
      guardar(nuevo);
    }, [guardar]);
    const cargar = useCallback4(async () => {
      setCargando(true);
      let leido = null;
      let fallo = false;
      try {
        const r = await window.storage.get(STORAGE_KEY, true);
        if (r && r.value) leido = JSON.parse(r.value);
      } catch (e) {
        const msg = String(e && e.message || e || "").toLowerCase();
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
          try {
            await window.storage.set("citacion-panel:pre-v3", JSON.stringify(leido), true);
          } catch (e) {
          }
          guardar(d);
        }
      }
      setCargando(false);
    }, [guardar]);
    useEffect7(() => {
      cargar();
    }, [cargar]);
    useEffect7(() => {
      const id = setInterval(() => {
        if (bloqueoRef.current || !dataRef.current || document.hidden) return;
        const nuevo = aplicarVencimientos(dataRef.current, todayISO());
        if (nuevo !== dataRef.current) {
          dataRef.current = nuevo;
          setData(nuevo);
          guardar(nuevo);
        }
      }, 5 * 60 * 1e3);
      return () => clearInterval(id);
    }, [guardar]);
    useEffect7(() => {
      if (!window.storage.cambio) return;
      let vivo = true;
      const revisar = async () => {
        if (!vivo || document.hidden || bloqueoRef.current || !dataRef.current || window.storage.ocupado()) return;
        try {
          if (!await window.storage.cambio(STORAGE_KEY) || !vivo || bloqueoRef.current) return;
          if (window.storage.leerVersion) {
            const v = await window.storage.leerVersion(STORAGE_KEY);
            if (vivo && v && tomarVersion(v.texto, v.etag)) setAvisoOtro(horaAhora());
            return;
          }
          bloqueoRef.current = "desactualizado";
          setBloqueo("desactualizado");
        } catch (e) {
        }
      };
      const id = setInterval(revisar, 30 * 1e3);
      document.addEventListener("visibilitychange", revisar);
      window.addEventListener("focus", revisar);
      return () => {
        vivo = false;
        clearInterval(id);
        document.removeEventListener("visibilitychange", revisar);
        window.removeEventListener("focus", revisar);
      };
    }, [tomarVersion]);
    if (data) aplicarConfig(data.config);
    const porVencer = useMemo3(() => data ? habPorVencer(data.personal, todayISO()) : [], [data]);
    const servProx = useMemo3(() => data ? serviciosProximos(data, todayISO()) : [], [data]);
    if (cargando || !data) {
      return /* @__PURE__ */ React.createElement("div", { className: "flex min-h-[300px] items-center justify-center text-slate-600" }, /* @__PURE__ */ React.createElement(Loader2, { className: "mr-2 animate-spin", size: 18 }), " Cargando...");
    }
    const grupos = [
      { titulo: "Operación diaria", tabs: [
        { key: "citacion", label: "Citación", icon: ClipboardList },
        { key: "sabados", label: "Sábados y feriados", icon: CalendarDays },
        { key: "servicios", label: "Servicios especiales", icon: Truck },
        { key: "permisos", label: "Permisos", icon: DoorOpen },
        { key: "historial", label: "Historial", icon: History }
      ] },
      { titulo: "Personal y flota", tabs: [
        { key: "personal", label: "Personal", icon: Users },
        { key: "ausencias", label: "Ausencias del día", icon: ClipboardList },
        { key: "flota", label: "Unidades", icon: Truck },
        { key: "fuera", label: "Fuera de servicio", icon: AlertTriangle },
        { key: "vacaciones", label: "Vacaciones", icon: Sun },
        { key: "habilitaciones", label: "Habilitaciones", icon: ShieldCheck }
      ] },
      { titulo: "Análisis", tabs: [
        { key: "indicadores", label: "Indicadores", icon: BarChart3 },
        ...puedeConfigurar() ? [{ key: "configuracion", label: "Configuración", icon: Sliders }] : []
      ] }
    ];
    const tabs = grupos.flatMap((g) => g.tabs);
    const deVacaciones = data.personal.filter((p) => !presenteEn(p, todayISO()) && p.estado === "Vacaciones").length;
    const ausentes = data.personal.filter((p) => !presenteEn(p, todayISO())).length - deVacaciones;
    const noOperativas = data.flota.filter((u) => !operativaEn(u, todayISO())).length;
    return /* @__PURE__ */ React.createElement("div", { className: "min-h-[600px] w-full bg-slate-100 font-sans text-slate-900" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-3" }, /* @__PURE__ */ React.createElement("img", { src: LOGO_EMPRESA, alt: "Logo", width: "103", height: "63", className: "h-12 w-auto shrink-0 rounded-sm" }), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h1", { className: "text-base font-bold" }, "Panel de Citación"), /* @__PURE__ */ React.createElement("p", { className: "text-xs text-slate-600" }, data.personal.length, " personas · ", ausentes, " ausentes · ", deVacaciones, " de vacaciones · ", data.flota.length, " unidades · ", noOperativas, " fuera de servicio"))), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2 text-xs" }, estadoGuardado === "solo-lectura" || window.PANEL_SOLO_LECTURA && !bloqueo ? /* @__PURE__ */ React.createElement("span", { role: "status", className: "flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700", title: "Tu usuario es de consulta: podés mirar y exportar, pero los cambios no se guardan" }, "Solo lectura") : estadoGuardado === "sin-sesion" ? /* @__PURE__ */ React.createElement("span", { role: "status", className: "flex items-center gap-1 rounded-full border border-red-300 bg-red-50 px-2.5 py-1 font-semibold text-red-700" }, /* @__PURE__ */ React.createElement(AlertTriangle, { size: 13 }), " Sesión vencida: falta guardar") : estadoGuardado === "error" || bloqueo ? /* @__PURE__ */ React.createElement("span", { role: "status", className: "flex items-center gap-1 rounded-full border border-red-300 bg-red-50 px-2.5 py-1 font-semibold text-red-700", title: codigoError ? `Código para buscar en Dev → Errores: ${codigoError}` : void 0 }, /* @__PURE__ */ React.createElement(AlertTriangle, { size: 13 }), " ", bloqueo === "error" ? "Sin conexión con el guardado" : bloqueo === "conflicto" ? "No se guardó: otro cambió lo mismo" : bloqueo === "desactualizado" ? "Hay cambios nuevos" : "Error al guardar", codigoError && bloqueo !== "desactualizado" ? /* @__PURE__ */ React.createElement("span", { className: "font-mono font-normal" }, " · ", codigoError) : null) : estadoGuardado === "guardando" ? /* @__PURE__ */ React.createElement("span", { role: "status", className: "flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800" }, /* @__PURE__ */ React.createElement(RefreshCw, { size: 13, className: "animate-spin" }), " Guardando…") : /* @__PURE__ */ React.createElement("span", { role: "status", className: "flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800", title: horaGuardado ? "Último guardado en este rato" : "Todo lo que ves está guardado en tu cuenta" }, /* @__PURE__ */ React.createElement(Check, { size: 13 }), " ", horaGuardado ? `Guardado ${horaGuardado}` : "Todo guardado"), avisoOtro && !bloqueo && /* @__PURE__ */ React.createElement("span", { role: "status", className: "flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-2.5 py-1 font-semibold text-sky-800", title: "Otra persona guardó cambios y esta pantalla ya los muestra" }, "Se sumaron cambios de otra persona (", avisoOtro, ")"), /* @__PURE__ */ React.createElement("button", { onClick: cargar, className: "flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-50" }, /* @__PURE__ */ React.createElement(RefreshCw, { size: 13 }), " Actualizar"), /* @__PURE__ */ React.createElement("button", { onClick: () => setRespaldoAbierto(true), className: "flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 font-semibold text-white hover:bg-emerald-700" }, /* @__PURE__ */ React.createElement(Archive, { size: 13 }), " Respaldo"))), bloqueo === "error" && /* @__PURE__ */ React.createElement("div", { className: "m-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800" }, /* @__PURE__ */ React.createElement("b", null, "Guardado bloqueado."), " No se pudo leer lo que había guardado y, para no pisarlo, este panel no guarda nada. No cargues datos. Apretá Actualizar; si sigue igual, pegá tu último Respaldo desde el botón verde."), (bloqueo === "conflicto" || bloqueo === "desactualizado") && /* @__PURE__ */ React.createElement("div", { role: "alert", className: `m-3 flex flex-wrap items-center gap-3 rounded-md border-2 p-3 text-sm ${bloqueo === "conflicto" ? "border-red-500 bg-red-50 text-red-900" : "border-amber-500 bg-amber-50 text-amber-900"}` }, /* @__PURE__ */ React.createElement("div", { className: "min-w-0 flex-1" }, bloqueo === "conflicto" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("b", null, "Tu último cambio no se guardó."), " Otra persona (u otra pestaña) cambió lo mismo que vos mientras trabajabas y, para no pisarlo, esta pantalla dejó de guardar. Apretá Actualizar para traer la versión actual y volvé a cargar lo último que hiciste. Lo que no se pudo guardar quedó apartado en el servidor.", detalleConflicto.length > 0 && /* @__PURE__ */ React.createElement("span", { className: "mt-1 block" }, "Lo que chocó: ", detalleConflicto.join("; "), ".")) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("b", null, "Hay cambios nuevos."), " Otra persona (u otra pestaña) guardó cambios en el panel. Apretá Actualizar antes de seguir: mientras tanto, lo que cargues acá no se guarda.")), /* @__PURE__ */ React.createElement("button", { onClick: cargar, className: "flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 font-semibold text-white hover:bg-slate-900" }, /* @__PURE__ */ React.createElement(RefreshCw, { size: 13 }), " Actualizar")), servProx.length > 0 && /* @__PURE__ */ React.createElement("button", { onClick: () => setTab("servicios"), className: "mx-3 mt-3 block w-[calc(100%-1.5rem)] rounded-md border-2 border-indigo-500 bg-indigo-50 p-3 text-left text-sm text-indigo-950" }, /* @__PURE__ */ React.createElement("b", null, "⚠ Servicios especiales pendientes (", servProx.length, "):"), " ", servProx.map((x) => {
      const d = diasHasta(x.fecha, todayISO());
      return `${d === 0 ? "HOY" : d === 1 ? "Mañana" : "Pasado mañana"} ${fmtFecha(x.fecha).slice(0, 5)} · ${TIPO_SERV_TXT(x.tipo)}${x.hora ? " " + x.hora : ""}${(x.equipos || 1) > 1 ? ` (${x.equipos} equipos)` : ""}${x.comentario ? " – " + x.comentario : ""}`;
    }).join(" · "), /* @__PURE__ */ React.createElement("span", { className: "ml-2 underline" }, "Ver servicios")), porVencer.length > 0 && /* @__PURE__ */ React.createElement(
      "button",
      {
        onClick: () => setTab("habilitaciones"),
        className: `m-3 block w-[calc(100%-1.5rem)] animate-pulse rounded-md border-2 p-3 text-left text-sm ${porVencer[0].dias <= 5 ? "border-red-500 bg-red-100 text-red-900" : "border-amber-400 bg-amber-100 text-amber-900"}`
      },
      /* @__PURE__ */ React.createElement("b", null, "⚠ Habilitaciones por vencer (", porVencer.length, "):"),
      " ",
      porVencer.slice(0, 6).map((x) => `${x.p.nombre.trim()} — ${x.etiqueta} ${fmtFecha(x.fecha)} (${x.dias === 0 ? "vence hoy" : x.dias === 1 ? "mañana" : "en " + x.dias + " días"})`).join(" · "),
      porVencer.length > 6 ? ` · y ${porVencer.length - 6} más` : "",
      /* @__PURE__ */ React.createElement("span", { className: "ml-2 underline" }, "Ver solapa Habilitaciones")
    ), /* @__PURE__ */ React.createElement("nav", { "aria-label": "Secciones del panel", className: "flex flex-wrap items-stretch gap-y-2 border-b border-slate-200 bg-slate-50 px-3 pt-2" }, grupos.map((g, gi) => /* @__PURE__ */ React.createElement("div", { key: g.titulo, className: `flex min-w-0 flex-col ${gi > 0 ? "sm:ml-4 sm:border-l-2 sm:border-slate-400 sm:pl-4" : ""} ${gi < grupos.length - 1 ? "sm:pr-0" : ""}` }, /* @__PURE__ */ React.createElement("span", { className: "px-2 pb-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-700" }, g.titulo), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-0.5" }, g.tabs.map((t) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: t.key,
        onClick: () => setTab(t.key),
        "aria-current": tab === t.key ? "page" : void 0,
        className: `relative -mb-px flex items-center gap-1.5 rounded-t-md border-b-[3px] px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-700 ${tab === t.key ? "border-sky-800 bg-white text-slate-900 shadow-sm" : "border-transparent text-slate-600 hover:bg-white/70 hover:text-slate-900"}`
      },
      /* @__PURE__ */ React.createElement("span", { className: tab === t.key ? "text-sky-800" : "text-slate-500" }, /* @__PURE__ */ React.createElement(t.icon, { size: 15 })),
      " ",
      t.label,
      t.key === "vacaciones" && deVacaciones > 0 && /* @__PURE__ */ React.createElement("span", { className: "rounded-full bg-sky-600 px-1.5 text-[10px] font-bold leading-4 text-white" }, deVacaciones),
      t.key === "servicios" && servProx.length > 0 && /* @__PURE__ */ React.createElement("span", { className: "rounded-full bg-indigo-600 px-1.5 text-[10px] font-bold leading-4 text-white" }, servProx.length),
      t.key === "habilitaciones" && porVencer.length > 0 && /* @__PURE__ */ React.createElement("span", { className: "rounded-full bg-amber-500 px-1.5 text-[10px] font-bold leading-4 text-white" }, porVencer.length),
      t.key === "fuera" && ausentes + noOperativas > 0 && /* @__PURE__ */ React.createElement("span", { className: "rounded-full bg-red-600 px-1.5 text-[10px] font-bold leading-4 text-white" }, ausentes + noOperativas)
    )))))), /* @__PURE__ */ React.createElement("div", { className: "p-4" }, tab === "habilitaciones" && /* @__PURE__ */ React.createElement(HabilitacionesTab, { data, persist }), tab === "personal" && /* @__PURE__ */ React.createElement(PersonalTab, { data, persist, irAFuera: () => setTab("fuera") }), tab === "flota" && /* @__PURE__ */ React.createElement(FlotaTab, { data, persist, irAFuera: () => setTab("fuera") }), tab === "fuera" && /* @__PURE__ */ React.createElement(FueraTab, { data, persist }), tab === "vacaciones" && /* @__PURE__ */ React.createElement(VacacionesTab, { data, persist }), tab === "sabados" && /* @__PURE__ */ React.createElement(SabadosTab, { data, persist }), tab === "servicios" && /* @__PURE__ */ React.createElement(ServiciosTab, { data, persist }), tab === "ausencias" && /* @__PURE__ */ React.createElement(AusenciasTab, { data, persist }), tab === "indicadores" && /* @__PURE__ */ React.createElement(IndicadoresTab, { data, persist }), tab === "citacion" && /* @__PURE__ */ React.createElement(CitacionTab, { data, persist }), tab === "permisos" && /* @__PURE__ */ React.createElement(PermisosTab, { data, persist }), tab === "historial" && /* @__PURE__ */ React.createElement(HistorialTab, { data, persist }), tab === "configuracion" && puedeConfigurar() && /* @__PURE__ */ React.createElement(ConfiguracionTab, { data, persist })), respaldoAbierto && /* @__PURE__ */ React.createElement(
      PanelRespaldo,
      {
        data,
        onClose: () => setRespaldoAbierto(false),
        onRestaurar: (raw) => {
          const d = normalizarDatos(raw);
          bloqueoRef.current = "";
          setBloqueo("");
          dataRef.current = d;
          setData(d);
          guardar(d);
        }
      }
    ));
  }
  function PanelRespaldo({ data, onClose, onRestaurar }) {
    const [pegado, setPegado] = useState18("");
    const [msg, setMsg] = useState18("");
    const texto = useMemo3(() => JSON.stringify(data), [data]);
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
    return /* @__PURE__ */ React.createElement("div", { className: "fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" }, /* @__PURE__ */ React.createElement("div", { className: "max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg bg-white p-4 shadow-xl" }, /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex items-center justify-between" }, /* @__PURE__ */ React.createElement("h2", { className: "font-bold" }, "Respaldo"), /* @__PURE__ */ React.createElement("button", { onClick: onClose }, /* @__PURE__ */ React.createElement(X, { size: 18 }))), /* @__PURE__ */ React.createElement("p", { className: "mb-1 text-xs text-slate-700" }, "1) Copiá todo este texto (hacé clic adentro y Ctrl+A, Ctrl+C) y guardalo en el Bloc de notas:"), /* @__PURE__ */ React.createElement("textarea", { readOnly: true, value: texto, onFocus: (e) => e.target.select(), className: "h-32 w-full rounded border border-slate-300 p-1 text-[10px]" }), /* @__PURE__ */ React.createElement("p", { className: "mb-1 mt-3 text-xs text-slate-700" }, "2) Para restaurar, pegá un respaldo acá:"), /* @__PURE__ */ React.createElement("textarea", { value: pegado, onChange: (e) => setPegado(e.target.value), className: "h-24 w-full rounded border border-slate-300 p-1 text-[10px]" }), /* @__PURE__ */ React.createElement("button", { onClick: restaurar, disabled: !pegado.trim(), className: "mt-1 rounded bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40" }, "Restaurar este respaldo"), msg && /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-xs text-slate-700" }, msg)));
  }

  // fuente/marco/AppPanel.jsx
  var { useState: useState19, useEffect: useEffect8 } = React;
  function AppPanel() {
    const [sesion, setSesion] = useState19(null);
    const [error, setError] = useState19("");
    const [vista, setVista] = useState19("panel");
    const [reingreso, setReingreso] = useState19(false);
    const [cambiarClave, setCambiarClave] = useState19(false);
    useEffect8(() => {
      apiPanel("api/sesion").then(async (s) => {
        window.PANEL_SESION = s;
        window.PANEL_SOLO_LECTURA = !s.permisos.escribir;
        if (!s.debeCambiar) {
          try {
            cargarSemilla(await apiPanel("api/semilla"));
          } catch (e) {
            console.warn("Sin datos de referencia:", e && e.message);
          }
        }
        setSesion(s);
      }).catch((e) => {
        if (e.status === 401) location.replace("login");
        else setError(e.message);
      });
    }, []);
    useEffect8(() => {
      const vencio = () => setReingreso(true);
      window.addEventListener("panel:sesion", vencio);
      return () => window.removeEventListener("panel:sesion", vencio);
    }, []);
    const tras = async () => {
      try {
        const s = await apiPanel("api/sesion");
        if (!sesion || s.usuario !== sesion.usuario || s.rol !== sesion.rol || s.debeCambiar) {
          location.reload();
          return;
        }
        setReingreso(false);
        if (window.storage.reintentar) window.storage.reintentar();
      } catch (e) {
        location.reload();
      }
    };
    if (error) return /* @__PURE__ */ React.createElement("div", { className: "pc-centro" }, /* @__PURE__ */ React.createElement("div", { className: "pc-msg pc-msg-mal" }, "No se pudo iniciar el panel: ", error, ". Probá recargar la página."));
    if (!sesion) return /* @__PURE__ */ React.createElement("div", { className: "cargando-inicial" }, "Cargando el panel…");
    if (sesion.debeCambiar) return /* @__PURE__ */ React.createElement(CambiarClave, { sesion, forzada: true, onListo: () => location.reload() });
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(BarraSesion, { sesion, vista, setVista, onClave: () => setCambiarClave(true) }), !sesion.permisos.escribir && vista === "panel" && /* @__PURE__ */ React.createElement("div", { className: "pc-aviso" }, "Tu usuario es de ", /* @__PURE__ */ React.createElement("b", null, "consulta"), ": podés mirar y exportar, pero lo que cambies en pantalla no se guarda."), /* @__PURE__ */ React.createElement("div", { style: { display: vista === "panel" ? "block" : "none" } }, /* @__PURE__ */ React.createElement(PanelCitacion, null)), vista === "historial" && /* @__PURE__ */ React.createElement(PantallaHistorial, null), vista === "usuarios" && /* @__PURE__ */ React.createElement(PantallaUsuarios, { sesion }), vista === "dev" && /* @__PURE__ */ React.createElement(PantallaDev, { sesion }), cambiarClave && /* @__PURE__ */ React.createElement(CambiarClave, { sesion, onCancelar: () => setCambiarClave(false), onListo: () => {
      setCambiarClave(false);
      alert("Listo: tu contraseña cambió. Se cerraron tus otras sesiones.");
    } }), reingreso && /* @__PURE__ */ React.createElement(Reingreso, { usuario: sesion.usuario, onListo: tras }));
  }

  // fuente/app.jsx
  window.addEventListener("error", (ev) => {
    const e = ev.error;
    reportarError("NAV-01", e && e.message || ev.message || "Error", (e && e.stack || `${ev.filename}:${ev.lineno}:${ev.colno}`) + "\n" + navigator.userAgent);
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const e = ev.reason;
    reportarError("NAV-02", e && e.message || String(e), (e && e.stack || "") + "\n" + navigator.userAgent);
  });
  var ErrorPanel = class extends React.Component {
    constructor(p) {
      super(p);
      this.state = { error: null };
    }
    static getDerivedStateFromError(error) {
      return { error };
    }
    componentDidCatch(error, info) {
      try {
        console.error("Panel de Citación:", error, info && info.componentStack);
      } catch (e) {
      }
      reportarError("NAV-01", "Pantalla: " + (error && error.message || String(error)), (error && error.stack || "") + "\n" + (info && info.componentStack || ""));
    }
    render() {
      if (!this.state.error) return this.props.children;
      return React.createElement(
        "div",
        { style: { padding: 24, fontFamily: "system-ui, sans-serif", color: "#0f172a" } },
        React.createElement("h2", { style: { fontSize: 18, fontWeight: 700, marginBottom: 8 } }, "El panel tuvo un problema al mostrarse"),
        React.createElement("p", { style: { fontSize: 14, marginBottom: 12 } }, "Tus datos están guardados. Probá recargar; si vuelve a pasar, mandale una captura de este mensaje a quien administra el panel."),
        React.createElement("pre", { style: { fontSize: 12, background: "#f1f5f9", padding: 12, borderRadius: 6, whiteSpace: "pre-wrap", maxWidth: 900 } }, String(this.state.error && (this.state.error.stack || this.state.error.message) || this.state.error).slice(0, 1500)),
        React.createElement("button", { onClick: () => {
          try {
            location.reload();
          } catch (e) {
            this.setState({ error: null });
          }
        }, style: { marginTop: 12, padding: "8px 14px", background: "#1e293b", color: "#fff", borderRadius: 6, border: 0, fontWeight: 600 } }, "Recargar")
      );
    }
  };
  ReactDOM.createRoot(document.getElementById("app")).render(/* @__PURE__ */ React.createElement(ErrorPanel, null, EN_CLAUDE ? /* @__PURE__ */ React.createElement(PanelCitacion, null) : /* @__PURE__ */ React.createElement(AppPanel, null)));
})();
