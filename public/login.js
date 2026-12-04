// Pantalla de ingreso (sin dependencias). El servidor deja la cookie de sesión (HttpOnly) y se vuelve al panel.
(function () {
  var f = document.getElementById("f");
  var u = document.getElementById("usuario");
  var c = document.getElementById("clave");
  var b = document.getElementById("b");
  var e = document.getElementById("e");
  var mostrar = function (t) { e.textContent = t; e.hidden = !t; };
  u.focus();
  f.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (!u.value.trim() || !c.value) { mostrar("Completá usuario y contraseña."); return; }
    b.disabled = true;
    mostrar("");
    fetch("api/sesion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ usuario: u.value.trim(), clave: c.value }),
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (r.ok) { location.replace("./"); return; }
          c.value = "";
          c.focus();
          mostrar(d.error || ("No se pudo ingresar (error " + r.status + ")."));
        });
      })
      .catch(function () { mostrar("No hay conexión con el servidor del panel."); })
      .then(function () { b.disabled = false; });
  });
})();
