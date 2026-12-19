/* ══════════ AMÉLIE'S HANDICRAFTS · CÓDIGO COMÚN ══════════
   Lo que comparten el catálogo (app.js, también en privacidad.html)
   y el panel (panel.html): constantes de Supabase y URLs, supaFetch
   y el manejo de la sesión (guardar, renovar, caducar).
   Se carga ANTES que app.js y antes del script del panel, y deja
   esos nombres como globales; cada página llama a configurarComun()
   con lo que es suyo y no se unifica:
   - timeout de supaFetch: 8 s en la tienda, 12 s en el panel;
   - el conteo exacto (conteo: true) solo lo usa el panel;
   - la caducidad de 4 h del panel sigue en panel.html;
   - qué repintar al adoptar, renovar o caducar la sesión.
   La clave de Supabase es pública a propósito: lo que cada quien
   puede hacer lo deciden las reglas de la base de datos (RLS). */

(function () {
  "use strict";

  var SUPA = "https://cjquipvwiccvimfyujxw.supabase.co";
  var SUPA_CLAVE = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqcXVpcHZ3aWNjdmltZnl1anh3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczODkzNjksImV4cCI6MjExMjk2NTM2OX0.zvp9BnezBd6FFV5GtmLtta0OmFzuSy4XIEmNkpb8B3k";
  var SITIO_URL = "https://amelies-handicrafts.pages.dev";
  var EVENTOS_BASE = "https://amelies-eventos.tienda-ul5r2q.workers.dev";
  var EVENTOS_URL = EVENTOS_BASE + "/e";
  var URL_RANKING = EVENTOS_BASE + "/ranking";
  var URL_RESUMEN = EVENTOS_BASE + "/resumen";
  /* Fotos en Supabase Storage servidas a medida por el Worker
     amelies-fotos (AVIF/WebP según el teléfono). */
  var BASE_FOTOS = SUPA + "/storage/v1/object/public/catalogo/";
  var WORKER_FOTOS = "https://amelies-fotos.tienda-ul5r2q.workers.dev/foto";

  var sesion = null; /* {token, refresh, expira, id, usuario, correo} */
  var renovacionTimer = null;
  var renovando = null;
  var config = {
    timeoutSupa: 8000,
    esPanel: false,
    alPintarCuenta: function () {},
    alCargarLikes: function () {},
    alCaducar: function () {}
  };
  function configurarComun(opciones) {
    opciones = opciones || {};
    Object.keys(opciones).forEach(function (k) { config[k] = opciones[k]; });
  }

  function el(tag, clase, texto) {
    var e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }

  function fetchConTimeout(url, opciones, ms) {
    opciones = opciones || {};
    var corte = ("AbortController" in window) ? new AbortController() : null;
    var reloj = corte ? setTimeout(function () { corte.abort(); }, ms || 12000) : null;
    if (corte) opciones.signal = corte.signal;
    return fetch(url, opciones).then(function (r) { if (reloj) clearTimeout(reloj); return r; },
      function (e) { if (reloj) clearTimeout(reloj); throw e; });
  }

  function supaFetch(ruta, opciones) {
    opciones = opciones || {};
    var cab = {
      "apikey": SUPA_CLAVE,
      "Authorization": "Bearer " + (sesion ? sesion.token : SUPA_CLAVE),
      "Content-Type": "application/json"
    };
    var prefer = [];
    if (opciones.prefer) prefer.push(opciones.prefer);
    if (opciones.conteo) prefer.push("count=exact");
    if (prefer.length) cab["Prefer"] = prefer.join(",");
    /* con timeout: si Supabase se cuelga, la petición muere a los
       8 s en la tienda y a los 12 s en el panel (config.timeoutSupa)
       en vez de quedarse esperando */
    var corte = ("AbortController" in window) ? new AbortController() : null;
    var reloj = corte ? setTimeout(function () { corte.abort(); }, config.timeoutSupa) : null;
    return fetch(SUPA + ruta, {
      method: opciones.method || "GET",
      headers: cab,
      body: opciones.body ? JSON.stringify(opciones.body) : undefined,
      signal: corte ? corte.signal : undefined
    }).then(function (r) { if (reloj) clearTimeout(reloj); return r; },
            function (e) { if (reloj) clearTimeout(reloj); throw e; }).then(function (r) {
      return r.text().then(function (t) {
        var datos = null;
        try { datos = t ? JSON.parse(t) : null; } catch (e) { /* sin json */ }
        if (!r.ok) {
          var err = new Error("supabase " + r.status);
          err.estado = r.status;
          err.datos = datos;
          throw err;
        }
        if (opciones.conteo) {
          var rango = r.headers.get("content-range") || "";
          var total = parseInt(rango.split("/")[1], 10);
          return { filas: datos || [], total: isFinite(total) ? total : (datos || []).length };
        }
        return datos;
      });
    }).catch(function (err) {
      /* token caducado con la página abierta: renovar una vez y reintentar */
      if (err && err.estado === 401 && sesion && sesion.refresh &&
          !opciones._reintento && !opciones._sinRenovar) {
        return refrescarSesion().then(function (ok) {
          if (!ok) throw err;
          var otra = {};
          Object.keys(opciones).forEach(function (k) { otra[k] = opciones[k]; });
          otra._reintento = true;
          return supaFetch(ruta, otra);
        });
      }
      throw err;
    });
  }

  /* ----- sesión ----- */
  function guardarSesion() {
    try {
      if (sesion) localStorage.setItem("amelies-sesion", JSON.stringify(sesion));
      else localStorage.removeItem("amelies-sesion");
    } catch (e) { /* sin guardado, la sesión vive en memoria */ }
  }
  function aplicarSesion(datos, usuario) {
    sesion = {
      token: datos.access_token,
      refresh: datos.refresh_token,
      expira: Date.now() + (datos.expires_in || 3600) * 1000,
      id: (datos.user && datos.user.id) || (sesion && sesion.id) || "",
      correo: ((datos.user && datos.user.email) || (sesion && sesion.correo) || "").toLowerCase(),
      usuario: usuario || (sesion && sesion.usuario) || ""
    };
    guardarSesion();
    config.alPintarCuenta();
    programarRenovacion();
  }
  function detenerRenovacion() {
    if (renovacionTimer) { clearTimeout(renovacionTimer); renovacionTimer = null; }
  }
  /* renovar antes de que caduque, también con la página abierta */
  function programarRenovacion() {
    detenerRenovacion();
    if (!sesion || !sesion.refresh) return;
    var espera = Math.max(5000, sesion.expira - Date.now() - 5 * 60 * 1000);
    renovacionTimer = setTimeout(function () { refrescarSesion(); }, espera);
  }
  function sesionInvalida(err) {
    if (!err) return false;
    if (err.estado === 401) return true;
    var d = err.datos || {};
    return err.estado === 400 &&
      (d.error === "invalid_grant" || d.error_code === "refresh_token_not_found" ||
       /invalid_grant|refresh token/i.test(d.msg || d.error_description || ""));
  }
  function sesionGuardada() {
    try { return JSON.parse(localStorage.getItem("amelies-sesion") || "null"); }
    catch (e) { return null; }
  }
  function caducarSesion(refreshUsado) {
    /* nunca borrar una sesión más nueva guardada por otra pestaña:
       si la guardada ya no es la que caducó, se adopta (#21). En el
       panel la referencia es la sesión en memoria, como antes. */
    var guardada = sesionGuardada();
    var referencia = config.esPanel ? (sesion && sesion.refresh) : refreshUsado;
    if (guardada && guardada.refresh && referencia && guardada.refresh !== referencia) {
      sesion = guardada;
      config.alPintarCuenta();
      programarRenovacion();
      config.alCargarLikes();
      return;
    }
    sesion = null;
    detenerRenovacion();
    guardarSesion();
    config.alCaducar();
  }
  /* Una sola renovación a la vez y coordinada entre pestañas: el
     refresh token rota al usarse, así que antes de gastar el nuestro
     se mira si otra pestaña ya guardó una sesión más nueva. */
  function refrescarSesion() {
    if (!sesion || !sesion.refresh) return Promise.resolve(false);
    if (renovando) return renovando;
    function hacer(reintento) {
      /* Otra pestaña pudo renovar mientras esta dormía: su refresh es
         el bueno aunque su access también haya caducado ya. Adoptarla
         sin mirar expira; si está caducada se renueva con SU refresh,
         nunca con el nuestro ya rotado, cuyo invalid_grant caducaría
         la sesión nueva guardada (#19/#20/#21/#24). */
      var guardada = sesionGuardada();
      if (guardada && guardada.refresh && guardada.refresh !== sesion.refresh) {
        sesion = guardada;
        config.alPintarCuenta();
        if (guardada.expira > Date.now()) {
          programarRenovacion();
          config.alCargarLikes();
          return Promise.resolve(true);
        }
      }
      var refreshUsado = sesion.refresh;
      var crudaAlEmpezar = null;
      if (config.esPanel) {
        try { crudaAlEmpezar = localStorage.getItem("amelies-sesion"); } catch (e) { /* solo memoria */ }
      }
      return supaFetch("/auth/v1/token?grant_type=refresh_token", {
        method: "POST", body: { refresh_token: refreshUsado }, _sinRenovar: true
      }).then(function (d) {
        if (config.esPanel) {
          /* otra pestaña pudo entrar/rotar/cerrar durante la petición:
             su sesión guardada manda y este éxito no la pisa (#19-#24) */
          if (!sesion || sesion.refresh !== refreshUsado) {
            if (sesion) programarRenovacion();
            return !!sesion;
          }
          try {
            var crudaAhora = localStorage.getItem("amelies-sesion");
            if (crudaAhora !== crudaAlEmpezar) {
              var guardadaAhora = crudaAhora ? JSON.parse(crudaAhora) : null;
              if (guardadaAhora && guardadaAhora.refresh &&
                  guardadaAhora.refresh !== refreshUsado) {
                sesion = guardadaAhora;
                programarRenovacion();
                return true;
              }
              if (!crudaAhora && crudaAlEmpezar) {
                /* cierre en otra pestaña: no resucitar la sesión */
                caducarSesion();
                return false;
              }
              /* mismo refresh, otros campos más nuevos: partir de ellos */
              if (guardadaAhora && guardadaAhora.refresh === refreshUsado)
                sesion = guardadaAhora;
            }
          } catch (e) { /* sin lectura, se guarda la de memoria */ }
          sesion.token = d.access_token || sesion.token;
          sesion.refresh = d.refresh_token || sesion.refresh;
          sesion.expira = Date.now() + (d.expires_in || 3600) * 1000;
          if (d.user) {
            if (!sesion.id) sesion.id = d.user.id;
            if (d.user.email) sesion.correo = d.user.email.toLowerCase();
          }
          guardarSesion();
          programarRenovacion();
          return true;
        }
        /* sin Web Locks otra pestaña pudo guardar una sesión distinta
           en vuelo: no pisarla con la nuestra */
        var otra = sesionGuardada();
        if (otra && otra.refresh && otra.refresh !== refreshUsado &&
            otra.expira > Date.now()) {
          sesion = otra;
          config.alPintarCuenta();
          programarRenovacion();
          config.alCargarLikes();
          return true;
        }
        aplicarSesion(d);
        config.alCargarLikes();
        return true;
      }).catch(function (err) {
        if (sesionInvalida(err)) {
          /* el refresh usado ya rotó: si hay una sesión guardada
             distinta, se adopta y se renueva con ella una vez. En la
             tienda, si su access sigue vigente, no hace falta renovar;
             el panel renovaba igual y se conserva así. */
          var nueva = sesionGuardada();
          if (!reintento && nueva && nueva.refresh && nueva.refresh !== refreshUsado) {
            sesion = nueva;
            config.alPintarCuenta();
            if (!config.esPanel && nueva.expira > Date.now()) {
              programarRenovacion();
              config.alCargarLikes();
              return true;
            }
            return hacer(true);
          }
          caducarSesion(refreshUsado);
          return false;
        }
        /* fallo de red o 5xx: la sesión se conserva y se reintenta */
        detenerRenovacion();
        renovacionTimer = setTimeout(function () { refrescarSesion(); }, 60000);
        return false;
      });
    }
    var promesa = (navigator.locks && navigator.locks.request)
      ? navigator.locks.request("amelies-renovar-sesion", function () { return hacer(false); })
      : hacer(false);
    renovando = promesa.then(function (ok) { renovando = null; return ok; },
      function () { renovando = null; return false; });
    return renovando;
  }

  /* Globales que usan app.js y panel.html tal cual, sin prefijo.
     sesion va con getter/setter: las páginas la reasignan entera
     (entrada, cierre, otra pestaña) y aquí se ve el cambio. */
  window.SUPA = SUPA;
  window.SUPA_CLAVE = SUPA_CLAVE;
  window.SITIO_URL = SITIO_URL;
  window.EVENTOS_URL = EVENTOS_URL;
  window.URL_RANKING = URL_RANKING;
  window.URL_RESUMEN = URL_RESUMEN;
  window.BASE_FOTOS = BASE_FOTOS;
  window.WORKER_FOTOS = WORKER_FOTOS;
  window.configurarComun = configurarComun;
  window.el = el;
  window.fetchConTimeout = fetchConTimeout;
  window.supaFetch = supaFetch;
  window.guardarSesion = guardarSesion;
  window.detenerRenovacion = detenerRenovacion;
  window.programarRenovacion = programarRenovacion;
  window.sesionInvalida = sesionInvalida;
  window.sesionGuardada = sesionGuardada;
  window.refrescarSesion = refrescarSesion;
  Object.defineProperty(window, "sesion", {
    configurable: true,
    enumerable: true,
    get: function () { return sesion; },
    set: function (nueva) { sesion = nueva; }
  });
})();
