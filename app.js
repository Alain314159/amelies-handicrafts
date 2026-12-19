/* ══════════ AMÉLIE'S HANDICRAFTS · MOTOR DEL SITIO NUEVO ══════════
   Lee datos.json (generado desde fotos/ + contenido.json) y monta:
   hero, filtros + buscador, catálogo, y visor con botón de WhatsApp
   por pieza. Para añadir fotos nuevas NO se toca este archivo:
   solo se dejan los .jpg en fotos/<categoría>/ y se sube el cambio. */

(function () {
  "use strict";

  var WA_NUMERO = "5356819009";
  var DATOS = null;
  var PLANO = []; // lista plana de todas las fotos (para el visor)
  var visorIdx = 0;
  var filtroActual = "todos";
  var subfiltroLlaveros = "";
  var textoBusqueda = "";

  /* ---------- estadísticas propias: qué se toca en el sitio ----------
     Cada toque (WhatsApp, pieza vista o abierta, filtro, búsqueda y
     hasta dónde se llega) se manda al Worker de Cloudflare, que lo
     guarda en D1. Si falla o no hay internet, el sitio sigue igual:
     nunca se rompe nada por las estadísticas. */
  var EVENTOS_URL = "https://amelies-eventos.tienda-ul5r2q.workers.dev/e";
  var vistos = {};
  var terminosBuscados = {};
  var profMax = 0;
  var profEnviada = false;
  /* Código anónimo de este navegador: sirve solo para contar
     dispositivos distintos. No es una cuenta ni identifica a nadie;
     si se borran los datos del navegador, se genera uno nuevo. */
  var visitanteId = null;
  try {
    visitanteId = localStorage.getItem("amelies-vid");
    if (!visitanteId) {
      visitanteId = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : "v-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
      localStorage.setItem("amelies-vid", visitanteId);
    }
  } catch (e) { visitanteId = null; }
  var origenVisita = "directo";
  var campanaVisita = "";
  try {
    /* Si el enlace trae ?utm_source=facebook (o similar), ese es el
       origen: la app de Facebook muchas veces no manda referrer.
       Con ?utm_campaign=grupo-x se distingue además de qué grupo vino.
       El primer origen con utm se guarda: las visitas siguientes sin
       utm se siguen atribuyendo a ese grupo (primer origen). */
    var paramsUrl = new URLSearchParams(window.location.search);
    var utm = paramsUrl.get("utm_source");
    var campana = paramsUrl.get("utm_campaign");
    var primerOrigen = null;
    try { primerOrigen = JSON.parse(localStorage.getItem("amelies-origen-primero") || "null"); } catch (e) {}
    if (utm) {
      origenVisita = utm.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 30);
      if (campana) {
        campanaVisita = campana.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 29);
        origenVisita += "/" + campanaVisita;
      }
      if (!primerOrigen || !primerOrigen.ref) {
        primerOrigen = { ref: origenVisita, campana: campanaVisita };
        try { localStorage.setItem("amelies-origen-primero", JSON.stringify(primerOrigen)); } catch (e) {}
      }
    } else if (primerOrigen && primerOrigen.ref) {
      origenVisita = String(primerOrigen.ref).slice(0, 60);
      campanaVisita = String(primerOrigen.campana || "").slice(0, 29);
    } else if (document.referrer) {
      var a = document.createElement("a");
      a.href = document.referrer;
      var host = a.hostname || "";
      if (/facebook\.|fb\.com|fb\.me/.test(host)) origenVisita = "facebook";
      else if (/instagram\./.test(host)) origenVisita = "instagram";
      else if (/whatsapp\.|wa\.me/.test(host)) origenVisita = "whatsapp";
      else origenVisita = host || "directo";
    }
  } catch (e) { /* sin origen, no pasa nada */ }
  /* Los eventos se juntan unos segundos y salen en lote
     {"eventos":[...]} (el Worker ya lo acepta entero) en text/plain
     (sin preflight CORS, el Worker lee el cuerpo igual). Con la
     página visible salen con fetch para poder leer la respuesta:
     si el lote falla en parte, el Worker responde 500/503/429 con
     {fallidos:[índices]} y se reenvían SOLO esos, uno a uno; los
     ya guardados no se duplican (#6/#77/#85). sendBeacon, que no
     confirma nada, solo se usa al ocultar o cerrar la página,
     cuando ya no se puede esperar la respuesta. */
  var colaEventos = [];
  var colaTimer = null;
  function enviarEventoSuelto(body, alOcultar) {
    var texto = JSON.stringify(body);
    if (alOcultar) {
      try {
        if (navigator.sendBeacon &&
            navigator.sendBeacon(EVENTOS_URL, new Blob([texto], { type: "text/plain;charset=UTF-8" }))) {
          return;
        }
      } catch (e) { /* se intenta con fetch */ }
    }
    fetch(EVENTOS_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: texto,
      keepalive: true
    }).catch(function () { /* sin internet, no pasa nada */ });
  }
  function vaciarColaEventos(alOcultar) {
    if (colaTimer) { clearTimeout(colaTimer); colaTimer = null; }
    if (!colaEventos.length) return;
    var lote = colaEventos;
    colaEventos = [];
    if (lote.length === 1) { enviarEventoSuelto(lote[0], alOcultar); return; }
    var texto = JSON.stringify({ eventos: lote });
    if (alOcultar) {
      try {
        if (navigator.sendBeacon &&
            navigator.sendBeacon(EVENTOS_URL, new Blob([texto], { type: "text/plain;charset=UTF-8" }))) {
          return;
        }
      } catch (e) { /* se intenta con fetch */ }
      fetch(EVENTOS_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: texto,
        keepalive: true
      }).catch(function () { /* la página se va: sin confirmación */ });
      return;
    }
    fetch(EVENTOS_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: texto,
      keepalive: true
    }).then(function (r) {
      if (r.ok) return null;
      return r.json().catch(function () { return null; }).then(function (datos) {
        /* solo los índices fallidos; sin esa lista no se reenvía el
           lote entero, porque duplicaría los ya guardados */
        if (!datos || !Array.isArray(datos.fallidos)) return;
        var vistosIdx = {};
        datos.fallidos.forEach(function (i) {
          if (typeof i === "number" && i % 1 === 0 && i >= 0 && i < lote.length &&
              !vistosIdx[i]) {
            vistosIdx[i] = true;
            enviarEventoSuelto(lote[i]);
          }
        });
      });
    }).catch(function () {
      /* sin respuesta no se sabe si llegó: reenviar duplicaría */
    });
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") vaciarColaEventos(true);
  });
  window.addEventListener("pagehide", function () { vaciarColaEventos(true); });
  function track(tipo, datos) {
    try {
      var body = { t: tipo };
      if (datos) {
        if (datos.pieza) body.p = datos.pieza;
        if (datos.categoria) body.c = datos.categoria;
        if (datos.boton) body.b = datos.boton;
        if (datos.valor) body.v = datos.valor;
      }
      if (visitanteId) body.vid = visitanteId;
      try { body.pan = window.screen.width + "x" + window.screen.height; } catch (e) {}
      try { body.idi = (navigator.language || "").slice(0, 10); } catch (e) {}
      body.ref = origenVisita;
      colaEventos.push(body);
      if (colaEventos.length >= 20) vaciarColaEventos();
      else if (!colaTimer) colaTimer = setTimeout(vaciarColaEventos, 2000);
    } catch (e) { /* nunca romper el sitio por las estadísticas */ }
  }
  /* Una vista por pieza, dispositivo y día: recargar ya no infla
     «Vieron piezas» (#73). */
  function vistaYaContadaHoy(slug) {
    try {
      var clave = "amelies-vistas-" + new Date().toISOString().slice(0, 10);
      var lista = JSON.parse(localStorage.getItem(clave) || "[]");
      if (lista.indexOf(slug) !== -1) return true;
      lista.push(slug);
      localStorage.setItem(clave, JSON.stringify(lista));
      /* fuera los días viejos para no acumular claves */
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && k.indexOf("amelies-vistas-") === 0 && k !== clave) localStorage.removeItem(k);
      }
      return false;
    } catch (e) { return false; }
  }
  var observadorVistas = null;
  function obtenerObservador() {
    if (observadorVistas) return observadorVistas;
    if (!("IntersectionObserver" in window)) return null;
    observadorVistas = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (en) {
        if (!en.isIntersecting) return;
        observadorVistas.unobserve(en.target);
        var f = PLANO.filter(function (x) { return x.slug === en.target.dataset.slug; })[0];
        if (f && !vistos[f.slug] && !vistaYaContadaHoy(f.slug)) {
          vistos[f.slug] = true;
          track("vista", { pieza: f.titulo, categoria: f.categoriaSlug });
        }
      });
    }, { threshold: 0.5 });
    return observadorVistas;
  }
  /* Entrada de la visita, una por sesión: quien rebota en el hero
     también existe en el embudo (#73). */
  try {
    if (!sessionStorage.getItem("amelies-entrada")) {
      sessionStorage.setItem("amelies-entrada", "1");
      track("entrada", {});
    }
  } catch (e) { /* sin sessionStorage, sin evento de entrada */ }
  function medirProfundidad() {
    var total = document.documentElement.scrollHeight - window.innerHeight;
    if (total <= 0) return;
    var prof = Math.round(((window.scrollY || 0) / total) * 100);
    var cubo = prof >= 100 ? 100 : prof >= 75 ? 75 : prof >= 50 ? 50 : prof >= 25 ? 25 : 0;
    if (cubo > profMax) profMax = cubo;
  }
  function enviarProfundidad() {
    if (profEnviada || profMax === 0) return;
    profEnviada = true;
    track("scroll", { valor: String(profMax) });
    /* solo se llama al ocultar/cerrar: sale ya, sin esperar el lote */
    vaciarColaEventos(true);
  }

  /* ---------- utilidades ---------- */
  function $(sel) { return document.querySelector(sel); }
  function el(tag, clase, texto) {
    var e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  function textoSeguro(t) { return (t === undefined || t === null) ? "" : String(t); }
  function enlaceWa(foto, extras) {
    /* las piezas del panel no tienen página propia generada: su enlace
       abre el catálogo con la pieza ya abierta */
    var enlace = foto.delPanel
      ? "https://amelies-handicrafts.pages.dev/?pieza=" + foto.slug
      : "https://amelies-handicrafts.pages.dev/pieza/" + foto.slug;
    if (campanaVisita) {
      enlace += (enlace.indexOf("?") === -1 ? "?" : "&") +
        "utm_source=whatsapp&utm_campaign=" + campanaVisita;
    }
    var msg = "Hola Amélie, me interesa *" + foto.titulo + "* (" + foto.categoriaNombre + "). " +
      "¿Me dices el precio y si está lista o cuánto tarda? Quiero acordar la recogida." +
      (extras && extras.length ? " " + extras.join(" ") : "") +
      "\n" + enlace;
    return "https://wa.me/" + WA_NUMERO + "?text=" + encodeURIComponent(msg);
  }

  /* Fotos en Supabase Storage servidas a medida por el Worker
     amelies-fotos (AVIF/WebP según el teléfono). Rama futuro. */
  var BASE_FOTOS = "https://cjquipvwiccvimfyujxw.supabase.co/storage/v1/object/public/catalogo/";
  var WORKER_FOTOS = "https://amelies-fotos.tienda-ul5r2q.workers.dev/foto";
  function urlFoto(ruta, ancho) {
    if (!ruta) return ruta;
    var origen = ruta.indexOf("http") === 0 ? ruta : BASE_FOTOS + ruta;
    return WORKER_FOTOS + "?w=" + ancho + "&src=" + encodeURIComponent(origen);
  }
  /* La foto se pide a medida al Worker; si falla, el original de
     Supabase, y si Supabase tampoco responde (pausa del proyecto),
     la copia local que ya viaja en Pages (fotos/...). Las del panel
     (URL completa) solo tienen el primer paso. */
  function ponerFoto(img, ruta, ancho) {
    if (!ruta) return;
    img.dataset.rutaFoto = ruta;
    img.dataset.pasoFoto = "0";
    if (!img.dataset.fallbackFoto) {
      img.dataset.fallbackFoto = "1";
      img.addEventListener("error", function () {
        var r = img.dataset.rutaFoto || "";
        if (!r) return;
        /* sin srcset el src de respaldo manda de verdad */
        img.removeAttribute("srcset");
        img.removeAttribute("sizes");
        var paso = +img.dataset.pasoFoto;
        if (r.indexOf("http") === 0) {
          /* pieza del panel: si el Worker falla, el original directo */
          if (paso === 0) { img.dataset.pasoFoto = "1"; img.src = r; }
          return;
        }
        if (paso === 0) {
          img.dataset.pasoFoto = "1";
          img.src = BASE_FOTOS + r;
        } else if (paso === 1) {
          img.dataset.pasoFoto = "2";
          img.src = r;
        }
      });
    }
    /* srcset con los anchos cerrados del Worker: el teléfono pide
       200 en la rejilla y no 1000 en el visor si no hace falta (#83) */
    img.srcset = [200, 400, 1000].map(function (w) {
      return urlFoto(ruta, w) + " " + w + "w";
    }).join(", ");
    img.sizes = ancho <= 220 ? "220px"
      : ancho <= 400 ? "(max-width: 600px) 50vw, 400px"
      : "(max-width: 600px) 100vw, 1000px";
    img.src = urlFoto(ruta, ancho);
  }
  function ponerMini(img, foto, ancho) {
    ponerFoto(img, foto.archivo, ancho || 400);
  }

  /* ---------- hero: miniaturas destacadas ---------- */
  function buscarFoto(nombreArchivo) {
    for (var i = 0; i < PLANO.length; i++) {
      if (PLANO[i].archivo.indexOf("/" + nombreArchivo) !== -1) return PLANO[i];
    }
    return PLANO[0];
  }
  /* ---------- hero: 3 miniaturas que van rotando ---------- */
  var heroPool = [];
  var heroGrupo = 0;
  var heroTimer = null;
  var heroVisible = true;
  var heroPausado = false;
  var heroPausaManual = false;
  function movimientoReducido() {
    return !!(window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  /* Botón visible de pausa para los carruseles automáticos (#99) */
  function botonPausaCarrusel(estaPausado, alAlternar) {
    var b = el("button", "btn-pausa-carrusel", "⏸ Pausar");
    b.type = "button";
    b.style.cssText = "min-height:32px;padding:4px 12px;border-radius:999px;" +
      "border:1px solid currentColor;background:none;font:inherit;cursor:pointer";
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", function () {
      alAlternar();
      var pausado = estaPausado();
      b.textContent = pausado ? "▶ Reanudar" : "⏸ Pausar";
      b.setAttribute("aria-pressed", pausado ? "true" : "false");
    });
    return b;
  }
  function ahorrarDatos() {
    return !!(navigator.connection && navigator.connection.saveData);
  }
  function construirHero() {
    var cont = $("#hero-miniaturas");
    /* pool corto: destacadas + novedades (máx. 12), no las 96 piezas */
    var candidatas = (DATOS.destacados || []).concat(DATOS.novedades || [])
      .map(buscarFoto).filter(Boolean);
    heroPool = [];
    candidatas.forEach(function (f) {
      if (heroPool.indexOf(f) === -1 && heroPool.length < 12) heroPool.push(f);
    });
    if (heroPool.length < 3) {
      PLANO.forEach(function (f) {
        if (heroPool.indexOf(f) === -1 && heroPool.length < 3) heroPool.push(f);
      });
    }
    heroGrupo = 0;
    cont.innerHTML = "";
    pintarHeroGrupo(cont);
    var total = PLANO.length;
    var heroTotal = $("#hero-total");
    if (heroTotal) heroTotal.textContent = total + " piezas";
    if (cont.dataset.heroAtado) { sincronizarHero(cont); return; }
    cont.dataset.heroAtado = "1";
    function pausar() { heroPausado = true; sincronizarHero(cont); }
    function seguir() { heroPausado = false; sincronizarHero(cont); }
    cont.addEventListener("mouseenter", pausar);
    cont.addEventListener("mouseleave", seguir);
    cont.addEventListener("touchstart", pausar, { passive: true });
    cont.addEventListener("focusin", pausar);
    cont.addEventListener("focusout", seguir);
    if (!document.getElementById("hero-pausa")) {
      var bp = botonPausaCarrusel(
        function () { return heroPausaManual; },
        function () { heroPausaManual = !heroPausaManual; sincronizarHero(cont); });
      bp.id = "hero-pausa";
      bp.setAttribute("aria-label", "Pausar o reanudar las fotos destacadas");
      cont.parentNode.insertBefore(bp, cont.nextSibling);
    }
    if (window.matchMedia) {
      var mqHero = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (mqHero.addEventListener) mqHero.addEventListener("change", function () { sincronizarHero(cont); });
    }
    document.addEventListener("visibilitychange", function () { sincronizarHero(cont); });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entradas) {
        heroVisible = entradas[0].isIntersecting;
        sincronizarHero(cont);
      }, { threshold: 0.1 }).observe(cont);
    }
    sincronizarHero(cont);
  }
  function sincronizarHero(cont) {
    var debe = heroPool.length > 3 && heroVisible && !heroPausado && !heroPausaManual &&
      !document.hidden && !ahorrarDatos() && !movimientoReducido();
    if (debe && !heroTimer) arrancarHero(cont);
    if (!debe && heroTimer) { clearInterval(heroTimer); heroTimer = null; }
  }
  function arrancarHero(cont) {
    heroTimer = setInterval(function () {
      heroGrupo = (heroGrupo + 1) % Math.ceil(heroPool.length / 3);
      pintarHeroGrupo(cont);
    }, 5000);
  }
  function pintarHeroGrupo(cont) {
    var grupo = [];
    for (var k = 0; k < 3; k++) grupo.push(heroPool[(heroGrupo * 3 + k) % heroPool.length]);
    var sig = [];
    for (var s = 0; s < 3; s++) sig.push(heroPool[((heroGrupo + 1) * 3 + s) % heroPool.length]);
    if (!ahorrarDatos()) {
      sig.forEach(function (f) { var im = new Image(); im.src = urlFoto(f.archivo, 220); });
    }
    function pintar() {
      cont.innerHTML = "";
      grupo.forEach(function (f, i) {
        var img = el("img");
        ponerMini(img, f, 220);
        img.alt = textoSeguro(f.titulo);
        img.loading = "eager";
        if (heroGrupo === 0 && i === 0) img.fetchPriority = "high";
        img.tabIndex = 0;
        img.setAttribute("role", "button");
        img.setAttribute("aria-label", "Ver " + textoSeguro(f.titulo) + " en grande");
        img.addEventListener("click", function () { abrirVisor(f.indice); });
        img.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); abrirVisor(f.indice); }
        });
        cont.appendChild(img);
      });
      cont.classList.remove("cambiando");
    }
    if (!cont.hasChildNodes()) { pintar(); return; }
    cont.classList.add("cambiando");
    setTimeout(pintar, 300);
  }

  /* ---------- novedades: carrusel horizontal que se mueve solo ---------- */
  var novTimer = null;
  var novVisible = false;
  var novPausaManual = false;
  var novReanudarTimer = null;
  function construirNovedades() {
    var carrusel = $("#novedades-carrusel");
    if (!carrusel) return;
    var lista = novedadesPanel.concat((DATOS.novedades || []).map(buscarFoto).filter(Boolean));
    if (!lista.length) { $("#novedades").hidden = true; return; }
    $("#novedades").hidden = false;
    carrusel.innerHTML = "";
    lista.forEach(function (f) {
      var tarjeta = tarjetaDe(f, "novedades");
      carrusel.appendChild(tarjeta);
    });
    function paso() {
      var t = carrusel.querySelector(".tarjeta");
      return t ? t.offsetWidth + 14 : 260;
    }
    function comportamiento() { return movimientoReducido() ? "auto" : "smooth"; }
    function avanzar() {
      if (carrusel.scrollLeft + carrusel.clientWidth >= carrusel.scrollWidth - 10) {
        carrusel.scrollTo({ left: 0, behavior: comportamiento() });
      } else {
        carrusel.scrollBy({ left: paso(), behavior: comportamiento() });
      }
    }
    function arrancar() {
      if (novTimer || novPausaManual || movimientoReducido() || document.hidden) return;
      novTimer = setInterval(avanzar, 3500);
    }
    function parar() { if (novTimer) { clearInterval(novTimer); novTimer = null; } }
    /* pausa temporal (tacto, flechas): se reanuda tras inactividad */
    function pausarUnRato() {
      parar();
      if (novReanudarTimer) clearTimeout(novReanudarTimer);
      novReanudarTimer = setTimeout(function () { if (novVisible) arrancar(); }, 6000);
    }
    if (!carrusel.dataset.novAtado) {
      carrusel.dataset.novAtado = "1";
      $("#novedades-ant").addEventListener("click", function () { pausarUnRato(); carrusel.scrollBy({ left: -paso(), behavior: comportamiento() }); });
      $("#novedades-sig").addEventListener("click", function () { pausarUnRato(); avanzar(); });
      carrusel.addEventListener("mouseenter", parar);
      carrusel.addEventListener("mouseleave", function () { if (novVisible) arrancar(); });
      carrusel.addEventListener("focusin", parar);
      carrusel.addEventListener("focusout", function () { if (novVisible) arrancar(); });
      carrusel.addEventListener("touchstart", pausarUnRato, { passive: true });
      if (!document.getElementById("novedades-pausa")) {
        var bpNov = botonPausaCarrusel(
          function () { return novPausaManual; },
          function () {
            novPausaManual = !novPausaManual;
            if (novPausaManual) parar(); else if (novVisible) arrancar();
          });
        bpNov.id = "novedades-pausa";
        bpNov.setAttribute("aria-label", "Pausar o reanudar el carrusel de novedades");
        carrusel.parentNode.insertBefore(bpNov, carrusel.nextSibling);
      }
      if (window.matchMedia) {
        var mqNov = window.matchMedia("(prefers-reduced-motion: reduce)");
        if (mqNov.addEventListener) mqNov.addEventListener("change", function () {
          if (movimientoReducido()) parar(); else if (novVisible) arrancar();
        });
      }
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(function (entradas) {
          novVisible = entradas[0].isIntersecting;
          if (novVisible) arrancar(); else parar();
        }, { threshold: 0.2 }).observe($("#novedades"));
      } else { arrancar(); }
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "hidden") parar();
        else if (novVisible) arrancar();
      });
    }
  }

  /* ---------- filtros + buscador ---------- */
  function construirFiltros() {
    construirColecciones();
    var cont = $("#filtros");
    cont.innerHTML = "";
    var todos = el("button", "filtro activo", "Todos (" + PLANO.length + ")");
    todos.type = "button";
    todos.setAttribute("aria-pressed", filtroActual === "todos" ? "true" : "false");
    todos.addEventListener("click", function () { fijarFiltro("todos", todos); });
    cont.appendChild(todos);
    DATOS.categorias.forEach(function (cat) {
      var b = el("button", "filtro" + (filtroActual === cat.slug ? " activo" : ""),
        cat.nombre + " (" + cat.fotos.length + ")");
      b.type = "button";
      b.setAttribute("aria-pressed", filtroActual === cat.slug ? "true" : "false");
      b.addEventListener("click", function () { fijarFiltro(cat.slug, b); });
      cont.appendChild(b);
    });
  }

  /* Subgrupos de llaveros (#59): 50 piezas en una sola fila esconden
     la cola; chips por tema usando el titulo real de cada pieza. */
  var GRUPOS_LLAVEROS = [
    ["🐾 Animales", /abej|gat|perr|pez|ping|tortug|pulpo|capibara|dinosaurio|pollito|ballena|rana|osito|honguito/i],
    ["🍓 Comida", /cruasan|rosquilla|mora|cereza|galleta|zanahoria|naranja|fresa|rollo|dona/i],
    ["🌸 Flores", /ramo|campanilla|rosa|campanita|flor/i],
    ["🎮 Personajes", /haunter|tata|chimuelo|caballero|calcifer|demogorgon|diglett|snitch|spider|totoro|bt21|mario/i]
  ];
  function construirSubfiltros() {
    var filtros = $("#filtros");
    if (!filtros) return;
    var cont = document.getElementById("subfiltros");
    if (!cont) {
      cont = el("div", "filtros colecciones");
      cont.id = "subfiltros";
      cont.setAttribute("role", "group");
      cont.setAttribute("aria-label", "Tipos de llavero");
      filtros.parentNode.insertBefore(cont, filtros.nextSibling);
    }
    cont.innerHTML = "";
    cont.hidden = filtroActual !== "llaveros";
    if (cont.hidden) return;
    GRUPOS_LLAVEROS.forEach(function (g) {
      var b = el("button", "filtro coleccion" + (subfiltroLlaveros === g[0] ? " activo" : ""), g[0]);
      b.type = "button";
      b.setAttribute("aria-pressed", subfiltroLlaveros === g[0] ? "true" : "false");
      b.addEventListener("click", function () {
        subfiltroLlaveros = subfiltroLlaveros === g[0] ? "" : g[0];
        construirSubfiltros();
        renderCatalogo();
      });
      cont.appendChild(b);
    });
  }
  function fijarFiltro(slug, boton) {
    filtroActual = slug;
    if (slug !== "llaveros") subfiltroLlaveros = "";
    construirSubfiltros();
    track("filtro", { categoria: slug });
    document.querySelectorAll("#filtros .filtro").forEach(function (b) {
      b.classList.remove("activo");
      b.setAttribute("aria-pressed", "false");
    });
    if (boton) {
      boton.classList.add("activo");
      boton.setAttribute("aria-pressed", "true");
      /* el filtro activo no queda fuera de la fila en móvil (#58) */
      try { boton.scrollIntoView({ inline: "center", block: "nearest", behavior: movimientoReducido() ? "auto" : "smooth" }); } catch (e) {}
    }
    renderCatalogo();
  }
  /* Colecciones por ocasión tocables (#111): usan el buscador, que ya
     entiende las palabras de ocasión de las descripciones. */
  var COLECCIONES = [
    ["🎁 Para regalar", "regalo"],
    ["🎂 Cumpleaños", "cumpleanos"],
    ["💕 Para tu pareja", "pareja"],
    ["❤️ San Valentín", "san valentin"],
    ["🌸 Día de las madres", "madres"]
  ];
  function construirColecciones() {
    if (document.getElementById("colecciones")) return;
    var filtros = $("#filtros");
    if (!filtros) return;
    var cont = el("div", "filtros colecciones");
    cont.id = "colecciones";
    cont.setAttribute("role", "group");
    cont.setAttribute("aria-label", "Colecciones por ocasión");
    COLECCIONES.forEach(function (col) {
      var b = el("button", "filtro coleccion", col[0]);
      b.type = "button";
      b.dataset.termino = col[1];
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () {
        var buscador = $("#buscador");
        var quitar = textoBusqueda === col[1];
        textoBusqueda = quitar ? "" : col[1];
        if (buscador) buscador.value = quitar ? "" : col[0].replace(/^\S+\s/, "");
        sincronizarColecciones();
        renderCatalogo();
        var rejilla = $("#rejilla");
        if (rejilla && !quitar) rejilla.scrollIntoView({ block: "start", behavior: movimientoReducido() ? "auto" : "smooth" });
      });
      cont.appendChild(b);
    });
    filtros.parentNode.insertBefore(cont, filtros);
  }
  function sincronizarColecciones() {
    document.querySelectorAll("#colecciones .coleccion").forEach(function (b) {
      var activa = b.dataset.termino === textoBusqueda;
      b.classList.toggle("activo", activa);
      b.setAttribute("aria-pressed", activa ? "true" : "false");
    });
  }
  /* Buscador que entiende sinónimos, plurales y diminutivos y no exige
     acentos: «champiñones», «muñecos», «carteras», «abeja», «falda»…
     Cada palabra se reduce a su raíz antes de buscar sinónimos, y el
     resultado se puntúa: título y galería mandan sobre la descripción,
     y una raíz corta solo casa al principio de palabra («rana» no
     encuentra la telaraña de Spider-Man ni «seta» la camiseta). */
  var SINONIMOS = {
    flor: ["ram", "flor"], tulipan: ["tulipan"],
    pendient: ["aret"], zarcillo: ["aret"],
    peluch: ["amigurumi"], munec: ["amigurumi"],
    gorra: ["gorr"], sombrer: ["gorr", "pesc"],
    mochil: ["bols"], carter: ["bols"], bols: ["bols"],
    bebe: ["patuc", "zapat"], zapat: ["patuc", "zapat"], escarpin: ["patuc"],
    gat: ["gat"], michi: ["gat"],
    champinon: ["hong"], set: ["hong"], hong: ["hong"],
    poll: ["poll"], abej: ["abej"], tortug: ["tortug"],
    pez: ["pec"], pesc: ["pec"], conej: ["conej"], ran: ["ran"],
    diadem: ["bandan"], lig: ["coleter", "scrunchi"],
    labial: ["labial"], futbol: ["ronaldo"], cr7: ["ronaldo"], bich: ["ronaldo"],
    regal: ["regal"], cumplean: ["cumplean"], novi: ["novi", "parej"],
    parej: ["parej"], valentin: ["valentin", "amor", "parej"],
    madr: ["madr"], aniversari: ["aniversari", "parej"],
    enamorad: ["amor", "parej", "valentin"],
  };
  function sinAcentos(t) {
    return String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  /* raíz aproximada: fuera plural, diminutivo y vocal final */
  function raiz(pal) {
    var w = sinAcentos(String(pal).toLowerCase()).replace(/[^a-z0-9]/g, "");
    if (w.length > 4 && /es$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 3 && /s$/.test(w)) w = w.slice(0, -1);
    w = w.replace(/(ecitos|ecitas|ecito|ecita|citos|citas|cito|cita|itos|itas|ito|ita|illos|illas|illo|illa)$/, "");
    if (w.length > 3 && /[oae]$/.test(w)) w = w.slice(0, -1);
    if (w.length > 4 && /u$/.test(w)) w = w.slice(0, -1);
    return w;
  }
  function raicesDe(texto) {
    return sinAcentos(String(texto || "").toLowerCase())
      .split(/[^a-z0-9]+/).filter(Boolean).map(raiz);
  }
  /* cuánto casa una raíz buscada con las palabras de un campo */
  function casaRaiz(buscada, raices) {
    var mejor = 0;
    for (var i = 0; i < raices.length; i++) {
      var r = raices[i];
      if (r === buscada) return 3;
      if (buscada.length >= 3 && r.indexOf(buscada) === 0) mejor = Math.max(mejor, 2);
      else if (buscada.length >= 5 && r.indexOf(buscada) !== -1) mejor = Math.max(mejor, 1);
    }
    return mejor;
  }
  function camposBuscables(foto) {
    if (foto._buscable) return foto._buscable;
    var galeria = (foto.galeria || []).join(" ");
    foto._buscable = {
      titulo: raicesDe(foto.titulo),
      categoria: raicesDe(foto.categoriaNombre),
      /* slug, archivo y nombres de galería: «falda» y «conejo» viven ahí */
      clave: raicesDe((foto.slug || "") + " " + (foto.archivo || "") + " " + galeria),
      descripcion: raicesDe(foto.descripcion)
    };
    return foto._buscable;
  }
  /* 0 = no casa; más alto = más relevante. Todas las palabras deben casar. */
  function puntuarFoto(foto) {
    if (filtroActual !== "todos" && foto.categoriaSlug !== filtroActual) return 0;
    if (typeof subfiltroLlaveros !== "undefined" && subfiltroLlaveros && foto.categoriaSlug === "llaveros") {
      var grupo = GRUPOS_LLAVEROS.filter(function (g) { return g[0] === subfiltroLlaveros; })[0];
      if (grupo && !grupo[1].test(foto.titulo || "")) return 0;
    }
    if (!textoBusqueda) return 1;
    var campos = camposBuscables(foto);
    var total = 0;
    var palabras = textoBusqueda.split(/\s+/).filter(Boolean);
    for (var i = 0; i < palabras.length; i++) {
      var r = raiz(palabras[i]);
      var destinos = [r].concat(SINONIMOS[r] || []);
      var mejorPalabra = 0;
      destinos.forEach(function (d) {
        mejorPalabra = Math.max(mejorPalabra,
          casaRaiz(d, campos.titulo) * 10,
          casaRaiz(d, campos.clave) * 8,
          casaRaiz(d, campos.categoria) * 6,
          casaRaiz(d, campos.descripcion) * 3);
      });
      if (!mejorPalabra) return 0;
      total += mejorPalabra;
    }
    return total;
  }
  function fotoVisible(foto) { return puntuarFoto(foto) > 0; }

  /* ---------- catálogo: por tandas, con orden «más pedidos» ---------- */
  var TANDA = 10000;
  var mostradas = TANDA;
  var visiblesCache = [];
  var ordenActual = "catalogo";
  var ranking = null;    /* slug -> {wa, abiertas, vistas} de las estadísticas */
  var masPedidos = {};   /* slug -> true, para la etiqueta «Más pedido» */
  function aplicarRanking(d) {
    /* El resumen clavea por título: se traduce a slug y se descarta
       todo lo que no sea una pieza real del catálogo (filas de
       prueba o títulos renombrados no pueden mover el orden). */
    var porTitulo = {};
    PLANO.forEach(function (f) { porTitulo[f.titulo] = f.slug; });
    ranking = {};
    masPedidos = {};
    /* subceldas suprimidas llegan como null (<5, #69): sin normalizar,
       null resta NaN y el orden sale mal (#56) */
    function num(v) { v = Number(v); return isFinite(v) && v > 0 ? v : 0; }
    var reales = (d.piezas || []).filter(function (p) { return porTitulo[p.pieza]; })
      .map(function (p) {
        return { pieza: p.pieza, wa: num(p.wa), abiertas: num(p.abiertas), vistas: num(p.vistas) };
      });
    reales.forEach(function (p) { ranking[porTitulo[p.pieza]] = p; });
    /* etiqueta solo con señal real: 2+ preguntas y entre las 6 primeras */
    reales.filter(function (p) { return p.wa >= 2; }).slice(0, 6)
      .forEach(function (p) { masPedidos[porTitulo[p.pieza]] = true; });
    /* sin preguntas suficientes el orden es de vistas: que lo diga */
    var opcion = document.querySelector('#orden option[value="pedidos"]');
    if (opcion) {
      opcion.textContent = reales.some(function (p) { return p.wa >= 2; })
        ? "Más pedidos" : "Más vistos";
    }
    if (ordenActual === "pedidos" && !textoBusqueda) { renderCatalogo(); return; }
    /* orden catálogo: solo se añade la etiqueta a las tarjetas ya
       pintadas, sin reconstruir las 96 (#36) */
    document.querySelectorAll(".tarjeta[data-slug]").forEach(function (tarjeta) {
      if (!masPedidos[tarjeta.dataset.slug]) return;
      var cap = tarjeta.querySelector("figcaption");
      if (cap && !cap.querySelector(".chip-pedido")) {
        var chip = el("span", "chip-pedido", "Más pedido");
        var social = cap.querySelector(".social-fila");
        if (social) cap.insertBefore(chip, social); else cap.appendChild(chip);
      }
    });
  }
  function cargarRanking() {
    /* En la misma sesión no se vuelve a descargar el resumen entero
       en cada carga solo para «Más pedido» (#76). */
    try {
      var guardado = JSON.parse(sessionStorage.getItem("amelies-ranking") || "null");
      if (guardado && Date.now() - guardado.cuando < 10 * 60 * 1000 && guardado.datos) {
        aplicarRanking(guardado.datos);
        return;
      }
    } catch (e) { /* sin caché, se pide */ }
    function guardarYaplicar(d) {
      try {
        sessionStorage.setItem("amelies-ranking",
          JSON.stringify({ cuando: Date.now(), datos: { piezas: d.piezas || [] } }));
      } catch (e) { /* sin guardado */ }
      aplicarRanking(d);
    }
    /* primero el endpoint ligero /ranking; si el Worker aún no lo
       tiene, el /resumen de siempre */
    fetch("https://amelies-eventos.tienda-ul5r2q.workers.dev/ranking")
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(guardarYaplicar)
      .catch(function () {
        fetch("https://amelies-eventos.tienda-ul5r2q.workers.dev/resumen")
          .then(function (r) { return r.json(); })
          .then(guardarYaplicar)
          .catch(function () { ranking = {}; });
      });
  }
  function compararPedidos(a, b) {
    var ra = (ranking && ranking[a.slug]) || { wa: 0, abiertas: 0, vistas: 0 };
    var rb = (ranking && ranking[b.slug]) || { wa: 0, abiertas: 0, vistas: 0 };
    function num(v) { v = Number(v); return isFinite(v) && v > 0 ? v : 0; }
    return (num(rb.wa) - num(ra.wa)) || (num(rb.abiertas) - num(ra.abiertas)) ||
      (num(rb.vistas) - num(ra.vistas)) || (a.indice - b.indice);
  }

  /* Compartir sin fallos silenciosos (#40): cancelar el menú no es
     error; cualquier otro fallo cae a copiar, y si tampoco se puede
     copiar se muestra el enlace para copiarlo a mano. */
  function compartirEnlace(enlace, texto, boton, alCompartir) {
    function copiado() {
      alCompartir("copiado");
      if (!boton) return;
      var antes = boton.innerHTML;
      boton.textContent = "✓ Enlace copiado";
      setTimeout(function () { boton.innerHTML = antes; }, 1800);
    }
    function copiar() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(enlace).then(copiado).catch(function () {
          window.prompt("Copia este enlace para compartirlo:", enlace);
        });
      } else {
        window.prompt("Copia este enlace para compartirlo:", enlace);
      }
    }
    if (navigator.share) {
      navigator.share({ title: texto, url: enlace }).then(function () {
        alCompartir("nativo");
      }).catch(function (err) {
        if (err && err.name === "AbortError") return; /* canceló */
        copiar();
      });
      return;
    }
    copiar();
  }
  function compartirPieza(foto, boton) {
    var enlace = foto.delPanel
      ? "https://amelies-handicrafts.pages.dev/?pieza=" + foto.slug + "&utm_source=compartido"
      : "https://amelies-handicrafts.pages.dev/pieza/" + foto.slug + "?utm_source=compartido";
    if (campanaVisita) enlace += "&utm_campaign=" + campanaVisita;
    var texto = foto.titulo + " · Amélie's Handicrafts, tejidos a mano en Holguín";
    compartirEnlace(enlace, texto, boton, function (como) {
      track("compartir", { pieza: foto.titulo, categoria: foto.categoriaSlug, boton: como });
    });
  }
  /* tarjetas con galería: la foto va corriendo sola para que se vean
     todos los modelos sin abrir la pieza */
  var rotacionIniciada = false;
  function iniciarRotacionGalerias() {
    if (rotacionIniciada) return;
    rotacionIniciada = true;
    setInterval(function () {
      if (document.hidden || movimientoReducido() || ahorrarDatos()) return;
      document.querySelectorAll("img.foto-rotando").forEach(function (img) {
        var caja = img.getBoundingClientRect();
        if (caja.bottom < 0 || caja.top > window.innerHeight) return;
        /* no cambiar la foto bajo el dedo ni con el foco en la tarjeta */
        var tarjeta = img.closest ? img.closest(".tarjeta") : null;
        if (tarjeta && tarjeta.contains(document.activeElement)) return;
        var todas = JSON.parse(img.dataset.galeria || "[]");
        if (todas.length < 2 || img.dataset.rotando) return;
        var i = (+img.dataset.galeriaIdx + 1) % todas.length;
        /* precargar la siguiente y cambiar solo cuando cargó, con el
           respaldo de ponerFoto para esa foto concreta (#51) */
        img.dataset.rotando = "1";
        var pre = new Image();
        pre.onload = function () {
          delete img.dataset.rotando;
          if (!document.body.contains(img)) return;
          img.dataset.galeriaIdx = String(i);
          img.style.opacity = "0.35";
          setTimeout(function () {
            ponerFoto(img, todas[i], 400);
            img.style.opacity = "1";
          }, 220);
        };
        pre.onerror = function () { delete img.dataset.rotando; };
        pre.src = urlFoto(todas[i], 400);
      });
    }, 3200);
  }
  function esNovedad(foto) {
    if (foto.delPanel) return true;
    return (DATOS.novedades || []).some(function (n) {
      return foto.archivo && foto.archivo.indexOf("/" + n) !== -1;
    });
  }
  function tarjetaDe(foto, botonWa) {
    var tarjeta = el("figure", "tarjeta");
    tarjeta.dataset.slug = foto.slug;
    var img = el("img");
    ponerMini(img, foto);
    img.alt = textoSeguro(foto.titulo);
    img.loading = "lazy";
    img.decoding = "async";
    var fotoCaja = el("div", "foto-caja");
    fotoCaja.tabIndex = 0;
    fotoCaja.setAttribute("role", "button");
    fotoCaja.setAttribute("aria-label", "Ver " + textoSeguro(foto.titulo) + " en grande");
    fotoCaja.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        abrirVisor(foto.indice, +(img.dataset.galeriaIdx || 0));
      }
    });
    fotoCaja.appendChild(img);
    fotoCaja.appendChild(el("span", "pista-grande", "⤢ Ver en grande"));
    if (foto.galeria && foto.galeria.length) {
      fotoCaja.appendChild(el("span", "pista-fotos", "▦ " + (foto.galeria.length + 1) + " fotos"));
      img.dataset.galeria = JSON.stringify([foto.archivo].concat(foto.galeria));
      img.dataset.galeriaIdx = "0";
      img.classList.add("foto-rotando");
    }
    tarjeta.appendChild(fotoCaja);
    var cap = el("figcaption");
    cap.appendChild(el("p", "nombre", textoSeguro(foto.titulo)));
    cap.appendChild(el("span", "chip2", textoSeguro(foto.categoriaNombre)));
    if (masPedidos[foto.slug]) cap.appendChild(el("span", "chip-pedido", "Más pedido"));
    if (esNovedad(foto)) cap.appendChild(el("span", "chip2 chip-nuevo", "Nuevo"));
    /* #68: distintivo visible si la pieza tiene video en Instagram */
    if (foto.video && /^https:\/\//.test(foto.video)) {
      var chipIg = el("span", "chip2 chip-instagram", "▶ Instagram");
      chipIg.title = "Esta pieza tiene video en Instagram: ábrela para verlo";
      cap.appendChild(chipIg);
    }
    var social = el("div", "social-fila");
    social.appendChild(botonCorazon(foto.slug, foto.titulo));
    var btnComentar = el("button", "btn-comentar");
    btnComentar.type = "button";
    btnComentar.setAttribute("aria-label", "Comentar " + textoSeguro(foto.titulo));
    btnComentar.innerHTML = '💬 <span class="conteo-comentarios"></span>';
    btnComentar.querySelector(".conteo-comentarios").dataset.conteoComentarios = foto.slug;
    social.appendChild(btnComentar);
    var btnCompartir = el("button", "btn-compartir");
    btnCompartir.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.8 L15.2 6.7 M8.3 13.2 L15.2 17.3"/></svg>';
    btnCompartir.type = "button";
    btnCompartir.setAttribute("aria-label", "Compartir " + textoSeguro(foto.titulo) + " con amigos");
    btnCompartir.addEventListener("click", function (ev) {
      ev.stopPropagation();
      compartirPieza(foto, btnCompartir);
    });
    social.appendChild(btnCompartir);
    cap.appendChild(social);
    var preview = el("button", "preview-comentario");
    preview.type = "button";
    /* sin estilos en línea: pisaban el CSS (13px, padding, 36px) (#101) */
    preview.dataset.previewComentario = foto.slug;
    preview.setAttribute("aria-label", "Ver comentarios de " + textoSeguro(foto.titulo));
    preview.textContent = " ";
    preview.style.visibility = "hidden";
    preview.addEventListener("click", function (ev) {
      ev.stopPropagation();
      abrirHojaComentarios(foto);
    });
    cap.appendChild(preview);
    btnComentar.addEventListener("click", function (ev) {
      ev.stopPropagation();
      track("comentarios", { pieza: foto.titulo, categoria: foto.categoriaSlug });
      abrirHojaComentarios(foto);
    });
    var pedir = el("a", "pedir", "Preguntar por WhatsApp");
    pedir.setAttribute("aria-label", "Preguntar por WhatsApp por " + textoSeguro(foto.titulo));
    pedir.href = enlaceWa(foto);
    pedir.target = "_blank";
    pedir.rel = "noopener";
    pedir.addEventListener("click", function (ev) {
      ev.stopPropagation();
      track("wa", { pieza: foto.titulo, categoria: foto.categoriaSlug, boton: botonWa });
    });
    cap.appendChild(pedir);
    tarjeta.appendChild(cap);
    tarjeta.addEventListener("click", function () {
      /* abrir en la foto de la galería que se está viendo (#51) */
      abrirVisor(foto.indice, +(img.dataset.galeriaIdx || 0));
    });
    var obs = obtenerObservador();
    if (obs) obs.observe(tarjeta);
    return tarjeta;
  }
  function renderCatalogo() {
    if (!DATOS) return;
    var puntos = {};
    visiblesCache = PLANO.filter(function (f) {
      puntos[f.slug] = puntuarFoto(f);
      return puntos[f.slug] > 0;
    });
    if (textoBusqueda) {
      visiblesCache.sort(function (a, b) {
        return (puntos[b.slug] - puntos[a.slug]) || (a.indice - b.indice);
      });
    } else if (ordenActual === "pedidos") visiblesCache.sort(compararPedidos);
    mostradas = TANDA;
    pintarRejilla();
  }
  function pintarInfoCategoria() {
    /* subtitulo/dato/nota de la categoría filtrada (#108): existían en
       datos.json y no se enseñaban nunca */
    var rejilla = $("#rejilla");
    if (!rejilla || !DATOS) return;
    var info = document.getElementById("info-categoria");
    if (!info) {
      info = el("div", "catalogo-sub");
      info.id = "info-categoria";
      rejilla.parentNode.insertBefore(info, rejilla);
    }
    var cat = DATOS.categorias.filter(function (c) { return c.slug === filtroActual; })[0];
    var textos = cat ? [cat.subtitulo, cat.nota, cat.dato].filter(Boolean) : [];
    info.hidden = !textos.length;
    info.innerHTML = "";
    textos.forEach(function (t) { info.appendChild(el("p", null, textoSeguro(t))); });
  }
  function pintarRejilla() {
    var rejilla = $("#rejilla");
    if (!rejilla) return;
    pintarInfoCategoria();
    var obs = obtenerObservador();
    if (obs) rejilla.querySelectorAll(".tarjeta").forEach(function (t) { obs.unobserve(t); });
    rejilla.innerHTML = "";
    var frag = document.createDocumentFragment();
    visiblesCache.slice(0, mostradas).forEach(function (foto) {
      frag.appendChild(tarjetaDe(foto, "tarjeta"));
    });
    rejilla.appendChild(frag);
    $("#catalogo-cuenta").textContent =
      visiblesCache.length === PLANO.length
        ? PLANO.length + " piezas en el catálogo"
        : visiblesCache.length + " de " + PLANO.length + " piezas";
    $("#catalogo-vacio").hidden = visiblesCache.length !== 0;
    var verMas = $("#ver-mas");
    if (verMas) {
      var quedan = visiblesCache.length - mostradas;
      verMas.hidden = quedan <= 0;
      if (quedan > 0) verMas.textContent = "Ver más piezas (quedan " + quedan + ")";
    }
    /* al repintar la rejilla (buscar, ordenar, ranking) las tarjetas
       nacen sin conteos: hay que volver a pintar corazones y comentarios */
    refrescarCorazones();
    pintarConteos();
    iniciarRotacionGalerias();
  }

  /* ---------- visor ---------- */
  function sincronizarUrlPieza(foto) {
    /* la dirección lleva la pieza abierta (?pieza=llavero-totoro) para
       poder compartirla; se conservan los utm de origen */
    try {
      var params = new URLSearchParams(window.location.search);
      if (foto) params.set("pieza", foto.slug); else params.delete("pieza");
      var qs = params.toString();
      history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : "") + window.location.hash);
    } catch (e) { /* sin URL bonita, el visor sigue igual */ }
  }

  /* Botón atrás: cierra la capa abierta (visor, hoja, cuenta) sin salir de la web */
  var pilaCapas = []; /* {id, cerrar, muerta} */
  function abrirCapa(id, cerrarReal) {
    pilaCapas.push({ id: id, cerrar: cerrarReal, muerta: false });
    try { history.pushState({ capa: id }, ""); } catch (e) {}
  }
  function capaEnPila(id) {
    return pilaCapas.some(function (c) { return c.id === id && !c.muerta; });
  }
  /* Cerrar una capa que no es la de arriba (cuenta sobre el visor,
     guardar usuario, salir) la marca muerta y la cierra ya; su
     entrada de historial se salta sola al pulsar atrás, sin
     consumir el primer atrás del visor (#48). */
  function cerrarCapa(id) {
    for (var i = pilaCapas.length - 1; i >= 0; i--) {
      if (pilaCapas[i].id !== id || pilaCapas[i].muerta) continue;
      if (i === pilaCapas.length - 1) { history.back(); }
      else { pilaCapas[i].muerta = true; pilaCapas[i].cerrar(); }
      return true;
    }
    return false;
  }
  window.addEventListener("popstate", function () {
    var capa = pilaCapas.pop();
    if (!capa) return;
    if (capa.muerta) {
      if (pilaCapas.length) history.back();
      return;
    }
    capa.cerrar();
  });
  /* Foco de los diálogos: se guarda quién abrió, al abrir el foco va
     dentro, Tab no se sale y al cerrar vuelve a quien abrió. */
  var disparadoresFoco = {};
  function enfocablesDe(cont) {
    return Array.prototype.slice.call(cont.querySelectorAll(
      'button:not([disabled]), a[href], input, textarea, select, [tabindex]:not([tabindex="-1"])'
    )).filter(function (e) { return !e.hidden && e.offsetParent !== null; });
  }
  function abrirDialogo(clave, cont) {
    if (!disparadoresFoco[clave]) disparadoresFoco[clave] = document.activeElement;
    var lista = enfocablesDe(cont);
    if (lista.length) lista[0].focus();
  }
  function cerrarDialogo(clave) {
    var destino = disparadoresFoco[clave];
    disparadoresFoco[clave] = null;
    if (destino && document.body.contains(destino)) destino.focus();
  }
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Tab") return;
    var cont = null;
    if (typeof hojaComentarios !== "undefined" && hojaComentarios && !hojaComentarios.hidden) cont = hojaComentarios;
    else if ($("#cuenta-fondo") && !$("#cuenta-fondo").hidden) cont = $("#cuenta-fondo");
    else if ($("#visor") && !$("#visor").hidden) cont = $("#visor");
    if (!cont) return;
    var lista = enfocablesDe(cont);
    if (!lista.length) return;
    var primero = lista[0], ultimo = lista[lista.length - 1];
    if (ev.shiftKey && document.activeElement === primero) { ev.preventDefault(); ultimo.focus(); }
    else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primero.focus(); }
    else if (!cont.contains(document.activeElement)) { ev.preventDefault(); primero.focus(); }
  });
  var visorSlug = null; /* pieza abierta, para resincronizar tras fusionar el panel */
  var visorApertura = 0;
  function abrirVisor(idx, fotoIdx) {
    if (idx < 0 || idx >= PLANO.length) return;
    visorIdx = idx;
    var f = PLANO[idx];
    visorSlug = f.slug;
    var apertura = ++visorApertura;
    track("visor", { pieza: f.titulo, categoria: f.categoriaSlug });
    sincronizarUrlPieza(f);
    pintarFotoVisor(f, fotoIdx || 0);
    /* precargar solo la siguiente, tras la foto actual y en reposo:
       nada de 3 fotos a 1000 px de golpe en cada apertura (#50) */
    if (!ahorrarDatos() && !(navigator.connection && /2g/.test(navigator.connection.effectiveType || ""))) {
      var precargar = function () {
        if (apertura !== visorApertura) return;
        var vecina = PLANO[(idx + 1) % PLANO.length];
        if (vecina) {
          var pre = new Image();
          pre.fetchPriority = "low";
          pre.src = urlFoto(vecina.archivo, 400);
        }
        var rutas = [f.archivo].concat(f.galeria || []);
        if (rutas.length > 1) {
          var preG = new Image();
          preG.fetchPriority = "low";
          preG.src = urlFoto(rutas[(fotoVisorIdx + 1) % rutas.length], 400);
        }
      };
      if (window.requestIdleCallback) requestIdleCallback(precargar, { timeout: 2000 });
      else setTimeout(precargar, 900);
    }
    $("#visor-img").alt = textoSeguro(f.titulo);
    $("#visor-titulo").textContent = textoSeguro(f.titulo);
    $("#visor-chip").textContent = textoSeguro(f.categoriaNombre);
    $("#visor-desc").textContent = textoSeguro(f.descripcion);
    var tam = $("#visor-tamano");
    if (tam) {
      tam.hidden = !f.tamano;
      tam.textContent = f.tamano ? "Tamaño: " + f.tamano : "";
    }
    var vid = $("#visor-video");
    if (vid) {
      /* solo https de verdad: nada de javascript: ni data: (#3) */
      var videoOk = false;
      try {
        var urlVideo = new URL(String(f.video || "").trim());
        videoOk = urlVideo.protocol === "https:" && !urlVideo.username && !urlVideo.password;
        if (videoOk) vid.href = urlVideo.href;
      } catch (e) { videoOk = false; }
      vid.hidden = !videoOk;
      if (!videoOk) vid.removeAttribute("href");
      if (videoOk) {
        vid.textContent = f.video_texto || "▶ Ver cómo se hizo en Instagram";
        vid.onclick = function () { track("instagram", { pieza: f.titulo, categoria: f.categoriaSlug, boton: "video" }); };
      }
    }
    /* chips opcionales que se suman al mensaje de WhatsApp (#105) */
    var extrasWa = [];
    var chipsWa = $("#visor-chips-wa");
    if (!chipsWa) {
      chipsWa = el("div", "social-fila");
      chipsWa.id = "visor-chips-wa";
      chipsWa.setAttribute("role", "group");
      chipsWa.setAttribute("aria-label", "Añadir al mensaje de WhatsApp");
      var waEl = $("#visor-wa");
      waEl.parentNode.insertBefore(chipsWa, waEl);
    }
    chipsWa.innerHTML = "";
    [["Es para una fecha", "Es para una fecha concreta."],
     ["Quiero personalizarla", "Quiero personalizarla."]].forEach(function (chip) {
      var b = el("button", "filtro", chip[0]);
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () {
        var i = extrasWa.indexOf(chip[1]);
        if (i === -1) extrasWa.push(chip[1]); else extrasWa.splice(i, 1);
        b.classList.toggle("activo", i === -1);
        b.setAttribute("aria-pressed", i === -1 ? "true" : "false");
        $("#visor-wa").href = enlaceWa(f, extrasWa);
      });
      chipsWa.appendChild(b);
    });
    $("#visor-wa").href = enlaceWa(f);
    var vs = $("#visor-social");
    if (vs) {
      vs.innerHTML = "";
      vs.appendChild(botonCorazon(f.slug, f.titulo));
      var vc = el("span", "conteo-comentarios");
      vc.dataset.conteoComentarios = f.slug;
      vs.appendChild(vc);
      /* compartir desde el visor, con enlace limpio (#39) */
      var btnCompartirVisor = el("button", "btn-compartir", "Compartir");
      btnCompartirVisor.type = "button";
      btnCompartirVisor.setAttribute("aria-label", "Compartir " + textoSeguro(f.titulo) + " con amigos");
      btnCompartirVisor.addEventListener("click", function () {
        compartirPieza(f, btnCompartirVisor);
      });
      vs.appendChild(btnCompartirVisor);
      pintarConteos();
    }
    var vcom = $("#visor-comentarios");
    if (vcom) montarComentarios(vcom, { pieza: f.slug, abierto: true });
    $("#visor-contador").textContent = (idx + 1) + " / " + PLANO.length;
    var recienAbierto = $("#visor").hidden;
    if (recienAbierto) abrirCapa("visor", cerrarVisorReal);
    $("#visor").hidden = false;
    $("#visor").scrollTop = 0; /* no heredar el scroll de la pieza anterior (#46) */
    document.body.style.overflow = "hidden";
    if (recienAbierto) abrirDialogo("visor", $("#visor"));
  }
  var fotoVisorIdx = 0;
  function pintarFotoVisor(f, i) {
    var todas = [f.archivo].concat(f.galeria || []);
    fotoVisorIdx = ((i % todas.length) + todas.length) % todas.length;
    var anchoVisor = (window.innerWidth * (window.devicePixelRatio || 1) <= 700) ? 400 : 1000;
    ponerFoto($("#visor-img"), todas[fotoVisorIdx], anchoVisor);
    var puntos = $("#visor-puntos");
    if (puntos) {
      puntos.innerHTML = "";
      puntos.hidden = todas.length < 2;
      todas.forEach(function (_, j) {
        var p = el("button", "visor-punto" + (j === fotoVisorIdx ? " activo" : ""));
        p.type = "button";
        p.style.minWidth = "24px";
        p.style.minHeight = "24px";
        p.setAttribute("aria-label", "Foto " + (j + 1) + " de " + todas.length);
        if (j === fotoVisorIdx) p.setAttribute("aria-current", "true");
        p.addEventListener("click", function () { pintarFotoVisor(f, j); });
        puntos.appendChild(p);
      });
    }
  }
  function cerrarVisorReal() {
    visorSlug = null;
    visorApertura++;
    $("#visor").hidden = true;
    cerrarDialogo("visor");
    $("#visor-img").src = "";
    document.body.style.overflow = "";
    sincronizarUrlPieza(null);
  }
  function cerrarVisor() {
    if (!cerrarCapa("visor")) cerrarVisorReal();
  }
  function moverVisor(delta) {
    /* resincronizar por slug: el índice pudo moverse al fusionar
       los productos del panel (P1) */
    var actual = PLANO.filter(function (x) { return x.slug === visorSlug; })[0];
    var desde = actual ? actual.indice : visorIdx;
    abrirVisor((desde + delta + PLANO.length) % PLANO.length);
  }
  function atarVisor() {
    $("#visor-cerrar").addEventListener("click", cerrarVisor);
    $("#visor-wa").addEventListener("click", function () {
      var f = PLANO[visorIdx];
      if (f) track("wa", { pieza: f.titulo, categoria: f.categoriaSlug, boton: "visor" });
    });
    var toqueX = null, toqueY = null;
    $("#visor-img").addEventListener("touchstart", function (ev) {
      toqueX = ev.touches[0].clientX;
      toqueY = ev.touches[0].clientY;
    }, { passive: true });
    $("#visor-img").addEventListener("touchend", function (ev) {
      if (toqueX === null) return;
      var dx = ev.changedTouches[0].clientX - toqueX;
      var dy = ev.changedTouches[0].clientY - toqueY;
      toqueX = null; toqueY = null;
      if (Math.abs(dx) <= 40 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
      var f = PLANO.filter(function (x) { return x.slug === visorSlug; })[0] || PLANO[visorIdx];
      if (!f) return;
      var total = 1 + (f.galeria ? f.galeria.length : 0);
      if (dx < 0 && fotoVisorIdx < total - 1) pintarFotoVisor(f, fotoVisorIdx + 1);
      else if (dx > 0 && fotoVisorIdx > 0) pintarFotoVisor(f, fotoVisorIdx - 1);
      else moverVisor(dx < 0 ? 1 : -1);
    }, { passive: true });
    $("#visor-ant").addEventListener("click", function () { moverVisor(-1); });
    $("#visor-sig").addEventListener("click", function () { moverVisor(1); });
    $("#visor").addEventListener("click", function (ev) {
      if (ev.target === $("#visor")) cerrarVisor();
    });
    document.addEventListener("keydown", function (ev) {
      if ($("#visor").hidden) return;
      /* escribiendo un comentario, las flechas mueven el cursor,
         no de pieza, y Escape no cierra perdiendo el texto (#49) */
      var t = ev.target;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" ||
          t.tagName === "SELECT" || t.isContentEditable)) return;
      if (ev.key === "Escape") cerrarVisor();
      if (ev.key === "ArrowLeft") moverVisor(-1);
      if (ev.key === "ArrowRight") moverVisor(1);
    });
  }

  /* ---------- cuentas, me gusta, comentarios y eventos (Supabase) ----------
     La clave de abajo es pública a propósito: lo que cada quien puede
     hacer lo deciden las reglas de la base de datos (RLS), no la clave.
     Si Supabase no responde, el catálogo sigue funcionando sin esto. */
  var SUPA = "https://cjquipvwiccvimfyujxw.supabase.co";
  var SUPA_CLAVE = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqcXVpcHZ3aWNjdmltZnl1anh3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczODkzNjksImV4cCI6MjExMjk2NTM2OX0.zvp9BnezBd6FFV5GtmLtta0OmFzuSy4XIEmNkpb8B3k";
  var sesion = null; /* {token, refresh, expira, id, usuario} */
  var conteosLikes = {};
  var misLikes = {};
  var conteosComentarios = {};
  var novedadesPanel = [];
  var registroComentarios = [];

  function supaFetch(ruta, opciones) {
    opciones = opciones || {};
    var cab = {
      "apikey": SUPA_CLAVE,
      "Authorization": "Bearer " + (sesion ? sesion.token : SUPA_CLAVE),
      "Content-Type": "application/json"
    };
    if (opciones.prefer) cab["Prefer"] = opciones.prefer;
    /* con timeout: si Supabase se cuelga, la petición muere a los 8 s
       y el catálogo sigue vivo en vez de quedarse esperando */
    var control = ("AbortController" in window) ? new AbortController() : null;
    var corte = control ? setTimeout(function () { control.abort(); }, 8000) : null;
    return fetch(SUPA + ruta, {
      method: opciones.method || "GET",
      headers: cab,
      body: opciones.body ? JSON.stringify(opciones.body) : undefined,
      signal: control ? control.signal : undefined
    }).then(function (r) {
      if (corte) clearTimeout(corte);
      return r.text().then(function (t) {
        var datos = null;
        try { datos = t ? JSON.parse(t) : null; } catch (e) { /* sin json */ }
        if (!r.ok) {
          var err = new Error("supabase " + r.status);
          err.estado = r.status;
          err.datos = datos;
          throw err;
        }
        return datos;
      });
    }).catch(function (err) {
      if (corte) clearTimeout(corte);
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
  var renovacionTimer = null;
  var renovando = null;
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
    pintarCuenta();
    programarRenovacion();
  }
  /* renovar antes de que caduque, también con la página abierta */
  function programarRenovacion() {
    if (renovacionTimer) { clearTimeout(renovacionTimer); renovacionTimer = null; }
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
       si la guardada ya no es la que caducó, se adopta (#21) */
    var guardada = sesionGuardada();
    if (guardada && guardada.refresh && refreshUsado && guardada.refresh !== refreshUsado) {
      sesion = guardada;
      pintarCuenta();
      programarRenovacion();
      cargarMisLikes();
      return;
    }
    sesion = null;
    misLikes = {};
    if (renovacionTimer) { clearTimeout(renovacionTimer); renovacionTimer = null; }
    guardarSesion();
    pintarCuenta();
    refrescarCorazones();
    remontarComentarios();
    var saludo = $("#cuenta-saludo");
    if (saludo) saludo.textContent = "Tu sesión caducó. Entra de nuevo con Google cuando quieras comentar o dar me gusta.";
    /* no abrir el login solo: caducar en segundo plano no debe
       interrumpir a quien está mirando el catálogo (P2) */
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
        pintarCuenta();
        if (guardada.expira > Date.now()) {
          programarRenovacion();
          cargarMisLikes();
          return Promise.resolve(true);
        }
      }
      var refreshUsado = sesion.refresh;
      return supaFetch("/auth/v1/token?grant_type=refresh_token", {
        method: "POST", body: { refresh_token: refreshUsado }, _sinRenovar: true
      }).then(function (d) {
        /* sin Web Locks otra pestaña pudo guardar una sesión distinta
           en vuelo: no pisarla con la nuestra */
        var otra = sesionGuardada();
        if (otra && otra.refresh && otra.refresh !== refreshUsado &&
            otra.expira > Date.now()) {
          sesion = otra;
          pintarCuenta();
          programarRenovacion();
          cargarMisLikes();
          return true;
        }
        aplicarSesion(d);
        cargarMisLikes();
        return true;
      }).catch(function (err) {
        if (sesionInvalida(err)) {
          /* el refresh usado ya rotó: si hay una sesión guardada
             distinta, se adopta y se renueva con ella una vez */
          var nueva = sesionGuardada();
          if (!reintento && nueva && nueva.refresh && nueva.refresh !== refreshUsado) {
            sesion = nueva;
            pintarCuenta();
            if (nueva.expira > Date.now()) {
              programarRenovacion();
              cargarMisLikes();
              return true;
            }
            return hacer(true);
          }
          caducarSesion(refreshUsado);
          return false;
        }
        /* fallo de red o 5xx: la sesión se conserva y se reintenta */
        if (renovacionTimer) clearTimeout(renovacionTimer);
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
  function cerrarSesion() {
    if (sesion) supaFetch("/auth/v1/logout", { method: "POST", _sinRenovar: true }).catch(function () {});
    sesion = null;
    misLikes = {};
    if (renovacionTimer) { clearTimeout(renovacionTimer); renovacionTimer = null; }
    guardarSesion();
    pintarCuenta();
    refrescarCorazones();
    remontarComentarios();
  }
  /* Borrar mi cuenta (#71): lo hace la RPC borrar_mi_cuenta() con la
     sesión de Google de la propia persona, sin pedirlo por WhatsApp
     ni tener que comprobar a mano de quién es la cuenta. */
  var borrandoCuenta = false;
  /* Dos vías, mismo borrado (#71): el botón del diálogo de cuenta en
     el catálogo (#cuenta-borrar) y el de privacidad.html
     (#borrar-cuenta, con su estado #borrar-cuenta-estado). */
  function botonesBorrarCuenta() {
    return [$("#cuenta-borrar"), $("#borrar-cuenta")].filter(Boolean);
  }
  function avisosBorrarCuenta() {
    return [$("#cuenta-borrar-aviso"), $("#borrar-cuenta-estado")].filter(Boolean);
  }
  function avisarBorrarCuenta(texto) {
    avisosBorrarCuenta().forEach(function (aviso) {
      aviso.textContent = texto;
      aviso.hidden = !texto;
    });
  }
  function borrarMiCuenta() {
    if (borrandoCuenta) return;
    if (!sesion) {
      avisarBorrarCuenta("Primero entra con tu cuenta de Google en el catálogo; " +
        "después vuelve aquí y toca «Borrar mi cuenta».");
      return;
    }
    if (!window.confirm("¿Seguro que quieres borrar tu cuenta? " +
        "Esta acción no se puede deshacer.")) return;
    borrandoCuenta = true;
    var idBorrado = sesion.id;
    botonesBorrarCuenta().forEach(function (btn) {
      btn.disabled = true; btn.textContent = "Borrando tu cuenta…";
    });
    avisarBorrarCuenta("");
    function terminar() {
      borrandoCuenta = false;
      botonesBorrarCuenta().forEach(function (btn) {
        btn.disabled = false; btn.textContent = "Borrar mi cuenta";
      });
    }
    supaFetch("/rest/v1/rpc/borrar_mi_cuenta", { method: "POST", body: {} })
      .then(function () {
        terminar();
        /* cerrar la sesión local solo si sigue siendo la borrada */
        if (sesion && sesion.id === idBorrado) cerrarSesion();
        avisarBorrarCuenta("Tu cuenta fue borrada.");
      })
      .catch(function (err) {
        terminar();
        var detalle = err && err.datos && (err.datos.message || err.datos.msg);
        avisarBorrarCuenta(detalle && /único admin/.test(detalle)
          ? "Eres el único admin: da acceso a otra cuenta antes de borrar la tuya."
          : "No se pudo borrar tu cuenta. Revisa tu conexión y prueba de nuevo.");
      });
  }
  function cargarSesionGuardada() {
    try {
      var cruda = localStorage.getItem("amelies-sesion");
      if (!cruda) return;
      sesion = JSON.parse(cruda);
    } catch (e) { sesion = null; return; }
    pintarCuenta();
    if (sesion && !sesion.correo) {
      supaFetch("/auth/v1/user").then(function (u) {
        sesion.correo = (u.email || "").toLowerCase();
        guardarSesion();
        pintarCuenta();
      }).catch(function () {});
    }
    if (sesion && sesion.expira - Date.now() < 5 * 60 * 1000) refrescarSesion();
    else programarRenovacion();
  }
  function pintarCuenta() {
    var b = $("#cuenta-btn");
    if (b) b.textContent = sesion && sesion.usuario ? "@" + sesion.usuario : "Entrar";
    var enlacePanel = $("#enlace-panel");
    var waCabecera = $("#wa-cabecera");
    if (enlacePanel && waCabecera) {
      enlacePanel.hidden = true;
      waCabecera.hidden = false;
      if (sesion && sesion.correo) {
        supaFetch("/rest/v1/admins?select=email&email=eq." + encodeURIComponent(sesion.correo))
          .then(function (filas) {
            if (filas && filas.length) {
              enlacePanel.hidden = false;
              waCabecera.hidden = true;
            }
          }).catch(function () {});
      }
    }
    var saludo = $("#cuenta-saludo");
    if (saludo && sesion) saludo.textContent = "Hola, @" + sesion.usuario;
    var bloqueSesion = $("#cuenta-sesion");
    var bloqueForm = $("#cuenta-formularios");
    var listo = !!(sesion && sesion.usuario);
    if (bloqueSesion) bloqueSesion.hidden = !listo;
    if (bloqueForm) bloqueForm.hidden = listo;
    /* borrar la cuenta vale con cualquier sesión de Google, también
       antes de elegir nombre de usuario (#71) */
    var btnBorrar = $("#cuenta-borrar");
    if (btnBorrar) btnBorrar.hidden = !sesion;
    var avisoBorrar = $("#cuenta-borrar-aviso");
    if (avisoBorrar && sesion) { avisoBorrar.hidden = true; avisoBorrar.textContent = ""; }
    var btnGoogle = $("#cuenta-google");
    var formUsuario = $("#form-usuario");
    if (btnGoogle) {
      btnGoogle.hidden = !!sesion && !sesionSinComprobar;
      if (sesionSinComprobar) btnGoogle.textContent = "Reintentar la entrada con Google";
    }
    if (formUsuario) formUsuario.hidden = !(sesion && !sesion.usuario && !sesionSinComprobar);
  }
  function cerrarCuentaReal() {
    $("#cuenta-fondo").hidden = true;
    cerrarDialogo("cuenta");
  }
  function abrirCuenta() {
    if (!$("#cuenta-fondo")) return; /* privacidad: sin diálogo de cuenta */
    pintarCuenta();
    var recien = $("#cuenta-fondo").hidden;
    if (recien) abrirCapa("cuenta", cerrarCuentaReal);
    $("#cuenta-fondo").hidden = false;
    if (recien) abrirDialogo("cuenta", $("#cuenta-fondo"));
  }
  function base64Url(bytes) {
    var bin = "";
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  /* Entrada con código + PKCE (#72): ya no vuelven access_token y
     refresh_token en el fragmento de la URL. */
  function entrarConGoogle() {
    vaciarColaEventos();
    var destino = location.origin + location.pathname;
    function ir(extra) {
      location.href = SUPA + "/auth/v1/authorize?provider=google&redirect_to=" +
        encodeURIComponent(destino) + extra;
    }
    if (!(window.crypto && crypto.subtle && crypto.getRandomValues)) { ir(""); return; }
    var verificador = base64Url(Array.prototype.slice.call(crypto.getRandomValues(new Uint8Array(32))));
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificador))
      .then(function (hash) {
        try { sessionStorage.setItem("amelies-pkce", verificador); } catch (e) {}
        ir("&code_challenge=" + base64Url(Array.prototype.slice.call(new Uint8Array(hash))) +
          "&code_challenge_method=s256");
      })
      .catch(function () { ir(""); });
  }
  var sesionSinComprobar = false;
  /* Tras volver de Google (código PKCE o fragmento antiguo): cargar
     perfil y, solo con la sesión ya creada, contar la entrada. */
  function completarEntrada() {
    supaFetch("/auth/v1/user").then(function (u) {
      sesion.id = u.id;
      sesion.correo = (u.email || "").toLowerCase();
      sesionSinComprobar = false;
      guardarSesion();
      return supaFetch("/rest/v1/perfiles?id=eq." + sesion.id + "&select=usuario");
    }).then(function (filas) {
      track("cuenta", { boton: "google" });
      if (filas && filas[0]) {
        sesion.usuario = filas[0].usuario;
        guardarSesion();
        pintarCuenta();
        cargarMisLikes();
        remontarComentarios();
      } else {
        pintarCuenta();
        abrirCuenta();
      }
    }).catch(function (err) {
      if (sesionInvalida(err)) {
        sesion = null;
        sesionSinComprobar = false;
        guardarSesion();
        pintarCuenta();
        var saludo = $("#cuenta-saludo");
        if (saludo) saludo.textContent = "No se pudo completar la entrada. Prueba de nuevo con Google.";
        abrirCuenta();
      } else {
        /* red caída al volver de Google: no es cuenta equivocada,
           se conserva la sesión y se ofrece reintentar (#16) */
        sesionSinComprobar = true;
        guardarSesion();
        programarRenovacion();
        pintarCuenta();
        var saludo2 = $("#cuenta-saludo");
        if (saludo2) saludo2.textContent = "Entraste con Google, pero la conexión falló al comprobar tu cuenta. Revisa tu conexión y reintenta.";
        abrirCuenta();
      }
    });
    programarRenovacion();
  }
  function recogerSesionDeGoogle() {
    /* vuelta con código PKCE: ?code=... se canjea con el verificador */
    var params = new URLSearchParams(location.search);
    var codigo = params.get("code");
    var verificador = null;
    try { verificador = sessionStorage.getItem("amelies-pkce"); } catch (e) {}
    if (codigo && verificador) {
      params.delete("code");
      var qs = params.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
      try { sessionStorage.removeItem("amelies-pkce"); } catch (e) {}
      supaFetch("/auth/v1/token?grant_type=pkce", {
        method: "POST",
        body: { auth_code: codigo, code_verifier: verificador },
        _sinRenovar: true
      }).then(function (d) {
        sesion = {
          token: d.access_token,
          refresh: d.refresh_token || "",
          expira: Date.now() + (d.expires_in || 3600) * 1000,
          id: (d.user && d.user.id) || "",
          usuario: "",
          correo: ((d.user && d.user.email) || "").toLowerCase()
        };
        guardarSesion();
        completarEntrada();
      }).catch(function (err) {
        sesionSinComprobar = !sesionInvalida(err);
        pintarCuenta();
        var saludo = $("#cuenta-saludo");
        if (saludo) saludo.textContent = sesionInvalida(err)
          ? "La entrada con Google caducó. Prueba de nuevo."
          : "La conexión falló al completar la entrada con Google. Revisa tu conexión y reintenta.";
        abrirCuenta();
      });
      return true;
    }
    if (codigo && !verificador) {
      params.delete("code");
      var qs2 = params.toString();
      history.replaceState(null, "", location.pathname + (qs2 ? "?" + qs2 : "") + location.hash);
      pintarCuenta();
      var saludo3 = $("#cuenta-saludo");
      if (saludo3) saludo3.textContent = "La entrada con Google caducó. Prueba de nuevo.";
      abrirCuenta();
      return true;
    }
    /* fragmento antiguo, por si quedaba una entrada a medias */
    if (!location.hash || location.hash.indexOf("access_token=") < 0) return false;
    var p = new URLSearchParams(location.hash.slice(1));
    var token = p.get("access_token");
    if (!token) return false;
    sesion = {
      token: token,
      refresh: p.get("refresh_token") || "",
      expira: Date.now() + (parseInt(p.get("expires_in"), 10) || 3600) * 1000,
      id: "", usuario: "", correo: ""
    };
    history.replaceState(null, "", location.pathname + location.search);
    completarEntrada();
    return true;
  }
  function iniciarCuenta() {
    var deGoogle = recogerSesionDeGoogle();
    if (!deGoogle) cargarSesionGuardada();
    /* privacidad.html (#71): botón propio, sin diálogo ni catálogo;
       la sesión guardada ya se cargó arriba y borrarMiCuenta avisa
       si no hay sesión de Google */
    var btnPrivacidad = $("#borrar-cuenta");
    if (btnPrivacidad) btnPrivacidad.addEventListener("click", borrarMiCuenta);
    var fondo = $("#cuenta-fondo");
    if (fondo) {
    $("#cuenta-btn").addEventListener("click", abrirCuenta);
    function cerrarCuenta() {
      if (!cerrarCapa("cuenta")) cerrarCuentaReal();
    }
    $("#cuenta-cerrar").addEventListener("click", cerrarCuenta);
    fondo.addEventListener("click", function (ev) { if (ev.target === fondo) cerrarCuenta(); });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !fondo.hidden) cerrarCuenta();
    });
    $("#cuenta-salir").addEventListener("click", function () { cerrarSesion(); cerrarCuenta(); });
    /* botón de borrar la cuenta, creado aquí porque esta zona solo
       toca app.js; pintarCuenta lo muestra solo con sesión (#71) */
    if (!$("#cuenta-borrar")) {
      var cajaCuenta = fondo.querySelector(".cuenta-caja") || fondo;
      var btnBorrar = el("button", "btn btn-sec", "Borrar mi cuenta");
      btnBorrar.type = "button";
      btnBorrar.id = "cuenta-borrar";
      btnBorrar.hidden = !sesion;
      btnBorrar.style.cssText = "margin-top:14px;min-height:44px";
      btnBorrar.addEventListener("click", borrarMiCuenta);
      var avisoBorrar = el("p", "cuenta-nota");
      avisoBorrar.id = "cuenta-borrar-aviso";
      avisoBorrar.setAttribute("role", "status");
      avisoBorrar.hidden = true;
      cajaCuenta.appendChild(btnBorrar);
      cajaCuenta.appendChild(avisoBorrar);
    }
    } /* fin diálogo de cuenta: lo de abajo vale también en privacidad */
    /* otra pestaña renueva o cierra sesión: esta se entera al momento */
    window.addEventListener("storage", function (ev) {
      if (ev.key !== "amelies-sesion") return;
      var nueva = null;
      try { nueva = ev.newValue ? JSON.parse(ev.newValue) : null; } catch (e) {}
      if (!nueva) {
        if (sesion) {
          sesion = null;
          misLikes = {};
          if (renovacionTimer) { clearTimeout(renovacionTimer); renovacionTimer = null; }
          pintarCuenta();
          refrescarCorazones();
          remontarComentarios();
        }
        return;
      }
      if (!sesion || nueva.refresh !== sesion.refresh) {
        sesion = nueva;
        pintarCuenta();
        if (sesion.expira - Date.now() < 5 * 60 * 1000) refrescarSesion();
        else programarRenovacion();
        cargarMisLikes();
        refrescarCorazones();
        remontarComentarios();
      }
    });
    window.addEventListener("online", function () {
      if (sesion && sesion.expira - Date.now() < 5 * 60 * 1000) refrescarSesion();
    });
    /* pestaña dormida: el temporizador no corrió; al despertar se
       renueva (adoptando antes la sesión de otra pestaña) (#21) */
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && sesion &&
          sesion.expira - Date.now() < 5 * 60 * 1000) refrescarSesion();
    });
    window.addEventListener("focus", function () {
      if (sesion && sesion.expira - Date.now() < 5 * 60 * 1000) refrescarSesion();
    });
    if (!fondo) return;
    $("#cuenta-google").addEventListener("click", entrarConGoogle);
    $("#form-usuario").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var error = $("#crear-error");
      error.hidden = true;
      var usuario = $("#crear-usuario").value.trim().toLowerCase();
      supaFetch("/rest/v1/perfiles?usuario=eq." + encodeURIComponent(usuario) + "&select=id")
        .then(function (filas) {
          if (filas && filas.length) throw new Error("usado");
          return supaFetch("/rest/v1/perfiles", {
            method: "POST",
            body: { id: sesion.id, usuario: usuario, email: sesion.correo || "" }
          });
        }).then(function () {
          sesion.usuario = usuario;
          guardarSesion();
          pintarCuenta();
          cerrarCuenta();
          cargarMisLikes();
          remontarComentarios();
        }).catch(function (err) {
          error.textContent = (err && (err.message === "usado" || err.estado === 409))
            ? "Ese nombre de usuario ya está usado. Prueba con otro."
            : (err && err.estado)
              ? "No se pudo crear el usuario (error " + err.estado + "). Prueba de nuevo en un rato."
              : "Sin conexión: no se pudo comprobar el nombre. Revisa tu conexión y prueba de nuevo.";
          error.hidden = false;
        });
    });
  }

  /* ----- me gusta ----- */
  function botonCorazon(clave, titulo) {
    var b = el("button", "btn-corazon");
    b.type = "button";
    b.dataset.corazon = clave;
    b.dataset.tituloCorazon = titulo || clave;
    b.setAttribute("aria-label", "Me gusta: " + (titulo || clave));
    b.setAttribute("aria-pressed", "false");
    b.innerHTML = '<span class="corazon">♡</span><span class="num"></span>';
    b.addEventListener("click", function (ev) {
      ev.stopPropagation();
      alternarLike(clave);
    });
    pintarCorazon(b);
    return b;
  }
  function pintarCorazon(b) {
    var clave = b.dataset.corazon;
    var n = conteosLikes[clave] || 0;
    var mio = !!misLikes[clave];
    b.classList.toggle("mio", mio);
    b.setAttribute("aria-pressed", mio ? "true" : "false");
    b.setAttribute("aria-label", (mio ? "Quitar me gusta: " : "Me gusta: ") +
      (b.dataset.tituloCorazon || clave) + (n > 0 ? " (" + n + ")" : ""));
    b.querySelector(".corazon").textContent = mio ? "♥" : "♡";
    b.querySelector(".num").textContent = n > 0 ? n : "";
  }
  function refrescarCorazones() {
    document.querySelectorAll("[data-corazon]").forEach(pintarCorazon);
  }
  var ultimosComentarios = {};
  function pintarConteos() {
    document.querySelectorAll("[data-conteo-comentarios]").forEach(function (s) {
      var n = conteosComentarios[s.dataset.conteoComentarios] || 0;
      s.textContent = n;
    });
    document.querySelectorAll("[data-preview-comentario]").forEach(function (p) {
      var u = ultimosComentarios[p.dataset.previewComentario];
      if (u) {
        p.innerHTML = "";
        p.appendChild(document.createTextNode("@" + u.usuario));
        if (u.taller) p.appendChild(insigniaTaller());
        p.appendChild(document.createTextNode(" " + u.texto));
        p.style.visibility = "visible";
      } else {
        p.textContent = " ";
        p.style.visibility = "hidden";
      }
    });
  }
  var likesEnVuelo = {};   /* clave -> true mientras su petición viaja */
  var likesTocados = {};   /* clave -> cuándo, para que la carga inicial no pise el toque */
  function avisarSocialAOtrasPestanas() {
    try { localStorage.setItem("amelies-social", String(Date.now())); } catch (e) {}
  }
  function alternarLike(clave) {
    if (!sesion) { abrirCuenta(); return; }
    /* serializado por clave: el doble toque no manda POST y DELETE
       cruzados que dejen el corazón al revés de la BD (#31) */
    if (likesEnVuelo[clave]) return;
    likesEnVuelo[clave] = true;
    likesTocados[clave] = Date.now();
    track("corazon", { pieza: clave });
    var mio = !!misLikes[clave];
    var sesionId = sesion.id;
    /* cambio optimista: se ve al momento y se revierte si falla */
    if (mio) { delete misLikes[clave]; conteosLikes[clave] = Math.max(0, (conteosLikes[clave] || 1) - 1); }
    else { misLikes[clave] = true; conteosLikes[clave] = (conteosLikes[clave] || 0) + 1; }
    refrescarCorazones();
    var peticion = mio
      ? supaFetch("/rest/v1/me_gusta?pieza=eq." + encodeURIComponent(clave) + "&usuario_id=eq." + sesionId, { method: "DELETE" })
      : supaFetch("/rest/v1/me_gusta", { method: "POST", body: { pieza: clave, usuario_id: sesionId } });
    peticion.then(function () {
      delete likesEnVuelo[clave];
      avisarSocialAOtrasPestanas();
    }).catch(function (err) {
      delete likesEnVuelo[clave];
      /* duplicado al marcar = ya estaba marcado en la BD: se
         sincroniza en vez de revertir y dejarlo imposible (#31/#32) */
      if (!mio && err && err.estado === 409) {
        if (!sesion || sesion.id !== sesionId) return;
        /* ya estaba en la BD: el conteo ya lo incluía (o aún no cargó),
           así que el +1 optimista inflaba el número (#31) */
        misLikes[clave] = true;
        conteosLikes[clave] = Math.max(0, (conteosLikes[clave] || 1) - 1);
        refrescarCorazones();
        avisarSocialAOtrasPestanas();
        cargarSocial(true); /* conteo autoritativo */
        return;
      }
      if (!sesion || sesion.id !== sesionId) return;
      if (mio) { misLikes[clave] = true; conteosLikes[clave] = (conteosLikes[clave] || 0) + 1; }
      else { delete misLikes[clave]; conteosLikes[clave] = Math.max(0, (conteosLikes[clave] || 1) - 1); }
      refrescarCorazones();
    });
  }
  function cargarMisLikes() {
    if (!sesion || !sesion.id) return;
    var sesionId = sesion.id;
    supaFetch("/rest/v1/me_gusta?select=pieza&usuario_id=eq." + sesionId).then(function (filas) {
      if (!sesion || sesion.id !== sesionId) return; /* sesión cambiada en vuelo */
      var nuevos = {};
      (filas || []).forEach(function (f) { nuevos[f.pieza] = true; });
      /* no pisar claves tocadas hace poco o con petición en vuelo (#32) */
      Object.keys(likesTocados).forEach(function (clave) {
        if (likesEnVuelo[clave] || Date.now() - likesTocados[clave] < 10000) {
          if (misLikes[clave]) nuevos[clave] = true; else delete nuevos[clave];
        }
      });
      misLikes = nuevos;
      refrescarCorazones();
    }).catch(function () { /* sin conexión, corazones sin marcar */ });
  }
  var socialCargadoEn = 0;
  function cargarSocial(forzar) {
    if (!$("#rejilla")) return; /* privacidad: sin corazones ni conteos */
    var ahora = Date.now();
    if (!forzar && ahora - socialCargadoEn < 30000) return;
    socialCargadoEn = ahora;
    supaFetch("/rest/v1/conteos_me_gusta?select=pieza,n").then(function (filas) {
      var nuevos = {};
      (filas || []).forEach(function (f) { nuevos[f.pieza] = f.n; });
      Object.keys(likesEnVuelo).forEach(function (clave) {
        if (conteosLikes[clave] !== undefined) nuevos[clave] = conteosLikes[clave];
      });
      conteosLikes = nuevos;
      refrescarCorazones();
    }).catch(function () { socialCargadoEn = 0; });
    supaFetch("/rest/v1/conteos_comentarios?select=pieza,evento_id,n").then(function (filas) {
      conteosComentarios = {};
      (filas || []).forEach(function (f) {
        if (f.pieza) conteosComentarios[f.pieza] = f.n;
        if (f.evento_id) conteosComentarios["evento-" + f.evento_id] = f.n;
      });
      pintarConteos();
    }).catch(function () {});
    supaFetch("/rest/v1/comentarios?pieza=not.is.null&estado=eq.publico&order=creado_en.desc&limit=300" +
      "&select=pieza,texto,perfiles(usuario,es_taller)").then(function (filas) {
      ultimosComentarios = {};
      (filas || []).forEach(function (f) {
        if (!ultimosComentarios[f.pieza]) {
          ultimosComentarios[f.pieza] = {
            usuario: (f.perfiles && f.perfiles.usuario) || "alguien",
            taller: !!(f.perfiles && f.perfiles.es_taller),
            texto: f.texto
          };
        }
      });
      pintarConteos();
    }).catch(function () {});
    cargarMisLikes();
  }
  /* Al volver a la pestaña (o si otra pestaña tocó algo social) se
     reconsultan conteos y mis me gusta (#33). */
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") cargarSocial();
  });
  window.addEventListener("focus", function () { cargarSocial(); });
  window.addEventListener("storage", function (ev) {
    if (ev.key === "amelies-social") cargarSocial(true);
  });

  /* ----- comentarios ----- */
  function fechaCorta(iso) {
    try {
      return new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short" });
    } catch (e) { return ""; }
  }

  function insigniaTaller() {
    var s = el("span", "insignia-taller");
    s.title = "Del taller";
    s.setAttribute("aria-label", "Del taller");
    s.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="10.5" fill="#c24e74"/>' +
      '<circle cx="12" cy="12" r="10.5" fill="none" stroke="#f6c9d4" stroke-width="1.4" stroke-dasharray="2.2 2"/>' +
      '<text x="10.5" y="16.5" text-anchor="middle" font-family="Georgia,serif" font-style="italic" ' +
      'font-weight="bold" font-size="12" fill="#fff">A</text>' +
      '<path d="M16.5 5.5 L19 3 a1.6 1.6 0 1 1 2 2 L15 13" fill="none" stroke="#fdeef3" ' +
      'stroke-width="1.7" stroke-linecap="round"/></svg>';
    return s;
  }
  var borradoresComentario = {};
  function claveBorrador(destino, padre) {
    return (destino.pieza ? "pieza:" + destino.pieza : "evento:" + destino.evento_id) +
      (padre ? ":resp:" + (padre.respuesta_a || padre.id) : "");
  }
  /* Antes de reconstruir un bloque se rescata lo que se estaba
     escribiendo (y si tenía el foco, para devolverlo después). */
  function capturarBorradores(raiz) {
    var foco = null;
    if (!raiz) return foco;
    raiz.querySelectorAll("textarea[data-borrador]").forEach(function (t) {
      if (t.value) borradoresComentario[t.dataset.borrador] = t.value;
      else delete borradoresComentario[t.dataset.borrador];
      if (document.activeElement === t) {
        foco = { clave: t.dataset.borrador, ini: t.selectionStart, fin: t.selectionEnd };
      }
    });
    return foco;
  }
  function restaurarFocoBorrador(raiz, foco) {
    if (!raiz || !foco) return;
    var t = raiz.querySelector('textarea[data-borrador="' + foco.clave + '"]');
    if (!t) return;
    t.focus();
    try { t.setSelectionRange(foco.ini, foco.fin); } catch (e) {}
  }
  function pintarComentario(c, destino, lista) {
    var caja = el("div", "comentario" + (c.respuesta_a ? " respuesta" : ""));
    caja.dataset.comentarioId = c.id;
    var cab = el("div");
    cab.appendChild(el("span", "quien", "@" + ((c.perfiles && c.perfiles.usuario) || "alguien")));
    if (c.perfiles && c.perfiles.es_taller) cab.appendChild(insigniaTaller());
    cab.appendChild(el("span", "cuando", " · " + fechaCorta(c.creado_en)));
    /* el autor ve su comentario retenido: que sepa que nadie más lo
       ve todavía (#28) */
    if (c.estado === "revision") {
      cab.appendChild(el("span", "cuando", " · en revisión: solo lo ves tú"));
    } else if (c.estado === "oculto") {
      cab.appendChild(el("span", "cuando", " · oculto: solo lo ves tú"));
    }
    if (sesion && c.autor_id === sesion.id) {
      var borrar = el("button", "cuando", " · Borrar");
      borrar.type = "button";
      borrar.style.cssText = "border:none;background:none;cursor:pointer;font-family:inherit;padding:4px 0;min-height:24px";
      borrar.addEventListener("click", function () {
        borrar.disabled = true;
        supaFetch("/rest/v1/comentarios?id=eq." + c.id, { method: "DELETE" })
          .then(function () {
            var claveConteo = destino && destino.pieza ? destino.pieza
              : destino && destino.evento_id ? "evento-" + destino.evento_id : null;
            if (claveConteo && (!c.estado || c.estado === "publico")) {
              conteosComentarios[claveConteo] = Math.max(0, (conteosComentarios[claveConteo] || 1) - 1);
            }
            if (destino && destino.pieza && ultimosComentarios[destino.pieza] &&
                ultimosComentarios[destino.pieza].texto === c.texto) {
              delete ultimosComentarios[destino.pieza];
            }
            pintarConteos();
            avisarSocialAOtrasPestanas();
            /* si era raíz con respuestas, quedan bajo un aviso (#25) */
            var sig = caja.nextElementSibling;
            if (!c.respuesta_a && sig && sig.classList.contains("respuesta")) {
              var aviso = el("div", "comentario");
              aviso.appendChild(el("p", "sin-comentarios", "Comentario no disponible."));
              caja.replaceWith(aviso);
            } else {
              caja.remove();
            }
          })
          .catch(function () { borrar.disabled = false; });
      });
      cab.appendChild(borrar);
    }
    caja.appendChild(cab);
    caja.appendChild(el("p", null, c.texto));
    if (sesion && destino && destino.abierto) {
      var responder = el("button", "btn-responder", "Responder");
      responder.type = "button";
      responder.style.minHeight = "24px";
      responder.addEventListener("click", function () {
        var abierto = caja.querySelector(".form-respuesta");
        if (abierto) { abierto.remove(); return; }
        var form = formularioComentario(destino, lista, c);
        form.classList.add("form-respuesta");
        caja.appendChild(form);
        var inp = form.querySelector("textarea");
        if (inp) inp.focus();
      });
      caja.appendChild(responder);
    }
    return caja;
  }
  function formularioComentario(destino, lista, padre) {
    var form = el("form", "form-comentario");
    var input = el("textarea");
    input.rows = padre ? 2 : 3;
    input.maxLength = 500;
    input.placeholder = padre
      ? "Responder a @" + ((padre.perfiles && padre.perfiles.usuario) || "alguien") + "…"
      : (destino.pieza ? "Escribe tu comentario…" : "Cuéntanos qué te salió…");
    input.setAttribute("aria-label", padre ? "Tu respuesta" : "Tu comentario");
    var claveB = claveBorrador(destino, padre);
    input.dataset.borrador = claveB;
    if (borradoresComentario[claveB]) input.value = borradoresComentario[claveB];
    input.addEventListener("input", function () {
      if (input.value) borradoresComentario[claveB] = input.value;
      else delete borradoresComentario[claveB];
    });
    var enviar = el("button", null, padre ? "Responder" : "Comentar");
    enviar.type = "submit";
    var enviando = false;
    var ultimoEnvio = 0;
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        if (!enviando) form.requestSubmit();
      }
    });
    form.appendChild(input);
    form.appendChild(enviar);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      /* guard en vuelo: Enter repetido no duplica el comentario (#26) */
      if (enviando) return;
      var texto = input.value.trim();
      if (texto.length < 2) return;
      if (Date.now() - ultimoEnvio < 3000) {
        var textoBoton = enviar.textContent;
        enviar.textContent = "Espera unos segundos…";
        setTimeout(function () { enviar.textContent = textoBoton; }, 1600);
        return;
      }
      enviando = true;
      enviar.disabled = true;
      input.disabled = true;
      function liberar() {
        enviando = false;
        enviar.disabled = false;
        input.disabled = false;
      }
      if (destino.evento_id) {
        supaFetch("/rest/v1/eventos?id=eq." + destino.evento_id + "&select=*")
          .then(function (filas) {
            /* borrador, cerrado, pasado cierra_en o cupo lleno (#63) */
            if (filas && filas[0] && !eventoAbierto(filas[0])) {
              liberar();
              input.placeholder = "Este evento ya cerró: ya no se puede comentar.";
              cargarEventos(true);
              return;
            }
            publicarComentario();
          })
          .catch(function () { publicarComentario(); });
        return;
      }
      publicarComentario();
      function publicarComentario() {
      var cuerpo = { autor_id: sesion.id, texto: texto };
      if (destino.pieza) cuerpo.pieza = destino.pieza;
      else cuerpo.evento_id = destino.evento_id;
      if (padre) cuerpo.respuesta_a = padre.respuesta_a || padre.id;
      supaFetch("/rest/v1/comentarios", {
        method: "POST", body: cuerpo, prefer: "return=representation"
      }).then(function (filas) {
        var c = filas[0];
        c.perfiles = { usuario: sesion.usuario };
        ultimoEnvio = Date.now();
        delete borradoresComentario[claveB];
        track("comentario", {
          pieza: destino.pieza || (destino.evento_slug ? "evento:" + destino.evento_slug : ""),
          boton: padre ? "respuesta" : "nuevo"
        });
        /* en revisión no cuenta como público ni sale en la preview (#28) */
        if ((!c.estado || c.estado === "publico") && destino.pieza) {
          conteosComentarios[destino.pieza] = (conteosComentarios[destino.pieza] || 0) + 1;
          ultimosComentarios[destino.pieza] = { usuario: sesion.usuario, texto: c.texto };
          pintarConteos();
        } else if ((!c.estado || c.estado === "publico") && destino.evento_id) {
          var claveEv = "evento-" + destino.evento_id;
          conteosComentarios[claveEv] = (conteosComentarios[claveEv] || 0) + 1;
          pintarConteos();
        }
        avisarSocialAOtrasPestanas();
        if (padre) {
          var raiz = lista.querySelector('[data-comentario-id="' + (padre.respuesta_a || padre.id) + '"]');
          if (raiz) raiz.after(pintarComentario(c, destino, lista));
          else lista.appendChild(pintarComentario(c, destino, lista));
          form.remove();
        } else {
          lista.appendChild(pintarComentario(c, destino, lista));
          input.value = "";
          liberar();
        }
      }).catch(function () {
        liberar();
        input.placeholder = "No se pudo publicar. Prueba de nuevo.";
      });
      }
    });
    return form;
  }
  function montarComentarios(cont, destino) {
    capturarBorradores(cont);
    registroComentarios = registroComentarios.filter(function (r) { return r.cont !== cont; });
    registroComentarios.push({ cont: cont, destino: destino });
    cont.innerHTML = "";
    cont.appendChild(el("h3", null, "Comentarios"));
    var lista = el("div");
    lista.appendChild(el("p", "sin-comentarios", "Cargando…"));
    cont.appendChild(lista);
    var filtro = destino.pieza
      ? "pieza=eq." + encodeURIComponent(destino.pieza)
      : "evento_id=eq." + destino.evento_id;
    supaFetch("/rest/v1/comentarios?" + filtro +
      "&order=creado_en.asc&select=id,texto,creado_en,autor_id,respuesta_a,estado,perfiles(usuario,es_taller)")
      .then(function (filas) {
        lista.innerHTML = "";
        if (!filas || !filas.length) {
          if (!destino.abierto) {
            lista.appendChild(el("p", "sin-comentarios", "Nadie comentó en este evento."));
          }
        } else {
          var raices = filas.filter(function (c) { return !c.respuesta_a; });
          var idsRaiz = {};
          raices.forEach(function (c) { idsRaiz[c.id] = true; });
          raices.forEach(function (c) {
            lista.appendChild(pintarComentario(c, destino, lista));
            filas.filter(function (r) { return r.respuesta_a === c.id; })
              .forEach(function (r) { lista.appendChild(pintarComentario(r, destino, lista)); });
          });
          /* respuestas cuya raíz está oculta o borrada: visibles bajo
             un aviso, no invisibles (#25) */
          var huerfanas = filas.filter(function (r) { return r.respuesta_a && !idsRaiz[r.respuesta_a]; });
          if (huerfanas.length) {
            var aviso = el("div", "comentario");
            aviso.appendChild(el("p", "sin-comentarios", "Comentario no disponible."));
            lista.appendChild(aviso);
            huerfanas.forEach(function (r) { lista.appendChild(pintarComentario(r, destino, lista)); });
          }
        }
      })
      .catch(function () {
        lista.innerHTML = "";
        lista.appendChild(el("p", "sin-comentarios", "No se pudieron cargar los comentarios."));
      });
    if (!destino.abierto) {
      cont.appendChild(el("p", "sin-comentarios", "Evento cerrado: ya no se puede comentar, pero los comentarios quedan aquí."));
      return;
    }
    if (!sesion) {
      var entrar = el("button", "comentar-entrar", "Entra con tu cuenta para comentar");
      entrar.type = "button";
      entrar.addEventListener("click", abrirCuenta);
      cont.appendChild(entrar);
      return;
    }
    cont.appendChild(formularioComentario(destino, lista, null));
  }
  function remontarComentarios() {
    registroComentarios.slice().forEach(function (r) {
      if (document.body.contains(r.cont)) montarComentarios(r.cont, r.destino);
    });
  }


  /* ----- hoja de comentarios: se abre encima, la tarjeta no se deforma ----- */
  var hojaComentarios = null;
  function abrirHojaComentarios(foto) {
    if (!hojaComentarios) {
      hojaComentarios = el("div", "hoja-fondo");
      hojaComentarios.hidden = true;
      hojaComentarios.innerHTML =
        '<div class="hoja" role="dialog" aria-modal="true">' +
        '<div class="hoja-cab"><img class="hoja-mini" alt="">' +
        '<div><p class="hoja-titulo"></p><p class="hoja-sub">Comentarios</p></div>' +
        '<button type="button" class="hoja-cerrar" aria-label="Cerrar">✕</button></div>' +
        '<div class="hoja-cuerpo"></div></div>';
      document.body.appendChild(hojaComentarios);
      hojaComentarios.addEventListener("click", function (ev) {
        if (ev.target === hojaComentarios) cerrarHojaComentarios();
      });
      hojaComentarios.querySelector(".hoja-cerrar").addEventListener("click", cerrarHojaComentarios);
      document.addEventListener("keydown", function (ev) {
        var t = ev.target;
        if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT")) return;
        if (ev.key === "Escape" && hojaComentarios && !hojaComentarios.hidden) cerrarHojaComentarios();
      });
    }
    var mini = hojaComentarios.querySelector(".hoja-mini");
    ponerFoto(mini, foto.archivo, 200);
    hojaComentarios.querySelector(".hoja-titulo").textContent = textoSeguro(foto.titulo);
    var cuerpo = hojaComentarios.querySelector(".hoja-cuerpo");
    montarComentarios(cuerpo, { pieza: foto.slug, abierto: true });
    var h3 = cuerpo.querySelector("h3");
    if (h3) h3.remove();
    var hojaRecien = hojaComentarios.hidden;
    if (hojaRecien) abrirCapa("hoja", cerrarHojaReal);
    hojaComentarios.hidden = false;
    document.body.style.overflow = "hidden";
    if (hojaRecien) abrirDialogo("hoja", hojaComentarios);
    var inp = cuerpo.querySelector("textarea");
    if (inp) setTimeout(function () { inp.focus(); }, 250);
  }
  function cerrarHojaReal() {
    if (!hojaComentarios) return;
    hojaComentarios.hidden = true;
    cerrarDialogo("hoja");
    document.body.style.overflow = "";
  }
  function cerrarHojaComentarios() {
    if (!cerrarCapa("hoja")) cerrarHojaReal();
  }

  /* ----- eventos del taller ----- */
  function enlaceEvento(ev) {
    var enlace = "https://amelies-handicrafts.pages.dev/?evento=" +
      encodeURIComponent(ev.slug) + "&utm_source=compartido";
    if (campanaVisita) enlace += "&utm_campaign=" + campanaVisita;
    return enlace;
  }
  /* Un evento en borrador no se muestra en la web (#63). Si vienen
     cierra_en o cupo, se respetan: pasado el cierre o con el cupo
     lleno el evento se trata como cerrado aunque estado diga
     abierto. Sin esas columnas, todo sigue como antes. */
  function eventoVisible(ev) {
    return !!ev && ev.estado !== "borrador";
  }
  function cupoEvento(ev) {
    if (!ev || ev.cupo === null || ev.cupo === undefined || ev.cupo === "") return null;
    var cupo = Number(ev.cupo);
    return isFinite(cupo) && cupo >= 0 ? cupo : null;
  }
  function ocupadosEvento(ev) {
    var crudo = ev.ocupados !== null && ev.ocupados !== undefined ? ev.ocupados
      : ev.inscritos !== null && ev.inscritos !== undefined ? ev.inscritos
      : ev.apuntados !== null && ev.apuntados !== undefined ? ev.apuntados
      : ev.participantes;
    if (crudo === null || crudo === undefined || crudo === "") return null;
    var n = Number(crudo);
    return isFinite(n) && n >= 0 ? n : null;
  }
  function eventoCompleto(ev) {
    var cupo = cupoEvento(ev);
    if (cupo === null) return false;
    var ocupados = ocupadosEvento(ev);
    return ocupados !== null && ocupados >= cupo;
  }
  function eventoAbierto(ev) {
    if (!eventoVisible(ev) || ev.estado !== "abierto") return false;
    if (ev.cierra_en) {
      var cierre = Date.parse(ev.cierra_en);
      if (!isNaN(cierre) && cierre <= Date.now()) return false;
    }
    return !eventoCompleto(ev);
  }
  function tarjetaEvento(ev) {
    var abierto = eventoAbierto(ev);
    var caja = el("article", "evento");
    caja.id = "evento-" + ev.slug;
    caja.tabIndex = -1;
    if (ev.imagen) {
      var img = el("img", "evento-img");
      ponerFoto(img, ev.imagen, 400);
      img.alt = ev.titulo;
      img.loading = "lazy";
      caja.appendChild(img);
    }
    caja.appendChild(el("h3", null, ev.titulo));
    var estado = el("span", "evento-estado " + (abierto ? "abierto" : "cerrado"),
      abierto ? "Evento abierto"
        : eventoCompleto(ev) ? "Cupo completo" : "Evento cerrado");
    caja.appendChild(estado);
    if (ev.descripcion) caja.appendChild(el("p", "evento-desc", ev.descripcion));
    if (abierto && ev.cierra_en) {
      var cierreMs = Date.parse(ev.cierra_en);
      if (!isNaN(cierreMs)) {
        caja.appendChild(el("p", "evento-desc", "Cierra el " +
          new Date(cierreMs).toLocaleString("es", {
            day: "numeric", month: "long", hour: "2-digit", minute: "2-digit"
          }) + "."));
      }
    }
    var cupo = cupoEvento(ev);
    if (cupo !== null) {
      var ocupados = ocupadosEvento(ev);
      caja.appendChild(el("p", "evento-desc", ocupados !== null && abierto
        ? "Quedan " + Math.max(0, cupo - ocupados) + " de " + cupo + "."
        : "Cupo: " + cupo + "."));
    }
    var social = el("div", "social-fila");
    social.appendChild(botonCorazon("evento:" + ev.slug, ev.titulo));
    var conteo = el("span", "conteo-comentarios");
    conteo.dataset.conteoComentarios = "evento-" + ev.id;
    social.appendChild(conteo);
    var btnCompartirEv = el("button", "btn-compartir", "Compartir");
    btnCompartirEv.type = "button";
    btnCompartirEv.setAttribute("aria-label", "Compartir este evento");
    btnCompartirEv.addEventListener("click", function () {
      compartirEnlace(enlaceEvento(ev),
        ev.titulo + " · Amélie's Handicrafts", btnCompartirEv, function () {
          track("compartir", { pieza: ev.titulo, boton: "evento" });
        });
    });
    social.appendChild(btnCompartirEv);
    caja.appendChild(social);
    if (abierto) {
      var msg = ev.cta_mensaje || ("Hola Amélie, quiero participar en *" + ev.titulo + "*.");
      var cta = el("a", "btn btn-wa evento-cta", ev.cta_texto || "Pedir por WhatsApp");
      cta.href = "https://wa.me/" + WA_NUMERO + "?text=" + encodeURIComponent(msg);
      cta.target = "_blank";
      cta.rel = "noopener";
      cta.addEventListener("click", function () {
        track("wa", { pieza: ev.titulo, boton: "evento" });
      });
      caja.appendChild(cta);
      var comentarios = el("div", "comentarios");
      caja.appendChild(comentarios);
      montarComentarios(comentarios, { evento_id: ev.id, evento_slug: ev.slug, abierto: true });
    } else {
      var ver = el("button", "comentar-entrar", "Ver los comentarios de este evento");
      ver.type = "button";
      ver.style.marginTop = "14px";
      var comentariosCerrado = el("div", "comentarios");
      comentariosCerrado.hidden = true;
      var montado = false;
      ver.addEventListener("click", function () {
        comentariosCerrado.hidden = !comentariosCerrado.hidden;
        ver.textContent = comentariosCerrado.hidden
          ? "Ver los comentarios de este evento" : "Ocultar comentarios";
        if (!montado) {
          montado = true;
          montarComentarios(comentariosCerrado, { evento_id: ev.id, evento_slug: ev.slug, abierto: false });
        }
      });
      caja.appendChild(ver);
      caja.appendChild(comentariosCerrado);
    }
    return caja;
  }
  var eventosCargadosEn = 0;
  var eventoEnfocado = false;
  function cargarEventos(forzar) {
    if (!$("#eventos")) return; /* privacidad: sin sección de eventos */
    var ahora = Date.now();
    if (!forzar && ahora - eventosCargadosEn < 30000) return;
    supaFetch("/rest/v1/eventos?order=creado_en.desc&select=*").then(function (eventos) {
      eventosCargadosEn = Date.now();
      /* los borradores no salen en la web (#63) */
      eventos = (eventos || []).filter(eventoVisible);
      if (!eventos.length) {
        $("#eventos").hidden = true;
        var navVacio = $("#nav-eventos");
        if (navVacio) navVacio.hidden = true;
        return;
      }
      /* reconsultar al volver no borra el borrador ni el foco (P2) */
      var focoBorrador = capturarBorradores($("#eventos"));
      $("#eventos").hidden = false;
      var nav = $("#nav-eventos");
      if (nav) nav.hidden = false;
      var abiertos = eventos.filter(eventoAbierto);
      var cerrados = eventos.filter(function (e) { return !eventoAbierto(e); });
      var lista = $("#eventos-lista");
      lista.innerHTML = "";
      var anterioresPrev = $("#eventos-anteriores");
      if (anterioresPrev) anterioresPrev.innerHTML = "";
      abiertos.forEach(function (ev) { lista.appendChild(tarjetaEvento(ev)); });
      if (cerrados.length) {
        var anteriores = $("#eventos-anteriores");
        anteriores.appendChild(el("h3", "eventos-anteriores-titulo", "Eventos anteriores"));
        cerrados.forEach(function (ev) { anteriores.appendChild(tarjetaEvento(ev)); });
      }
      refrescarCorazones();
      pintarConteos();
      restaurarFocoBorrador($("#eventos"), focoBorrador);
      /* enlace directo ?evento=slug: bajar hasta él y resaltarlo */
      if (!eventoEnfocado) {
        try {
          var slugEv = new URLSearchParams(window.location.search).get("evento");
          var destinoEv = slugEv && document.getElementById("evento-" + slugEv);
          if (destinoEv) {
            eventoEnfocado = true;
            destinoEv.scrollIntoView({ behavior: "smooth", block: "center" });
            destinoEv.style.outline = "3px solid #d96a8b";
            setTimeout(function () { destinoEv.style.outline = ""; }, 3000);
          }
        } catch (e) { /* sin evento en la dirección */ }
      }
    }).catch(function () { /* sin eventos, la sección queda oculta */ });
  }
  /* al volver a la pestaña, el estado del evento se reconsulta:
     si cerró o se agotó, el CTA y el formulario desaparecen */
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") cargarEventos();
  });

  /* ----- productos añadidos desde el panel ----- */
  function cargarProductosPanel() {
    return supaFetch("/rest/v1/productos?activo=eq.true&order=creado_en.desc&select=*")
      .then(function (productos) {
        var nuevas = [];
        (productos || []).forEach(function (p) {
          var yaEsta = PLANO.some(function (f) { return f.slug === p.slug; }) ||
            nuevas.some(function (f) { return f.slug === p.slug; });
          if (yaEsta) return;
          var cat = DATOS.categorias.filter(function (c) { return c.slug === p.categoria_slug; })[0];
          if (!cat) {
            cat = { slug: p.categoria_slug, nombre: p.categoria_nombre, fotos: [] };
            DATOS.categorias.push(cat);
          }
          var foto = {
            titulo: p.titulo,
            descripcion: p.descripcion || "",
            tamano: p.tamano || "",
            video: p.video || "",
            video_texto: p.video_texto || "",
            archivo: p.foto_url,
            slug: p.slug,
            delPanel: true
          };
          cat.fotos.unshift(foto);
          nuevas.push(foto);
        });
        novedadesPanel = nuevas;
        return nuevas.length;
      })
      .catch(function () { return -1; /* -1 = no se pudo comprobar (red), no «no hay» */ });
  }
  iniciarCuenta();

  /* ---------- arranque ---------- */
  function aplanar() {
    DATOS.categorias.forEach(function (cat) {
      cat.fotos.forEach(function (foto) {
        foto.indice = PLANO.length;
        foto.categoriaNombre = cat.nombre;
        foto.categoriaSlug = cat.slug;
        PLANO.push(foto);
      });
    });
  }
  function mostrarError() {
    $("#catalogo-cuenta").textContent =
      "No se pudo cargar el catálogo (datos.json). Si estás abriendo el archivo localmente, súbelo a GitHub Pages o sírvelo con un servidor local para verlo completo.";
  }

  /* Controles atados desde el primer momento: lupa, buscador, orden y
     flotante responden aunque datos.json o Supabase tarden o fallen. */
  function atarControles() {
    var ordenSel = $("#orden");
    if (ordenSel) {
      ordenSel.addEventListener("change", function () {
        ordenActual = ordenSel.value;
        renderCatalogo();
      });
    }
    var verMas = $("#ver-mas");
    if (verMas) {
      verMas.addEventListener("click", function () {
        mostradas += TANDA;
        pintarRejilla();
      });
    }
    /* botón flotante: aparece cuando el botón principal ya no se ve;
       oculto no recibe Tab ni se anuncia (#97) */
    var flotante = $(".wa-flotante");
    var heroCta = $(".hero-cta");
    function pintarFlotante(visible) {
      flotante.classList.toggle("visible", visible);
      flotante.tabIndex = visible ? 0 : -1;
      flotante.setAttribute("aria-hidden", visible ? "false" : "true");
      flotante.style.visibility = visible ? "visible" : "hidden";
    }
    if (flotante && heroCta && "IntersectionObserver" in window) {
      pintarFlotante(false);
      new IntersectionObserver(function (entradas) {
        pintarFlotante(!entradas[0].isIntersecting);
      }, { threshold: 0 }).observe(heroCta);
    } else if (flotante) {
      pintarFlotante(true);
    }
    var lupa = $("#btn-lupa");
    if (lupa) lupa.addEventListener("click", function () {
      var buscador = $("#buscador");
      buscador.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(function () { buscador.focus(); }, 450);
    });
    /* repintado con debounce: teclear no reconstruye la rejilla por letra */
    var buscadorTimer = null;
    var buscadorEl = $("#buscador");
    if (buscadorEl) buscadorEl.addEventListener("input", function (ev) {
      textoBusqueda = sinAcentos(ev.target.value.trim().toLowerCase());
      sincronizarColecciones();
      if (buscadorTimer) clearTimeout(buscadorTimer);
      buscadorTimer = setTimeout(renderCatalogo, 180);
      var termino = textoBusqueda;
      if (termino.length >= 2 && !terminosBuscados[termino]) {
        terminosBuscados[termino] = true;
        setTimeout(function () {
          if (textoBusqueda === termino) track("buscar", { valor: termino });
        }, 900);
      }
    });
    // botones fijos de WhatsApp y del grupo (cabecera, hero, cierre, flotante)
    document.querySelectorAll("[data-boton]").forEach(function (b) {
      b.addEventListener("click", function () {
        track(b.dataset.tipo || "wa", { boton: b.dataset.boton });
      });
    });
    // hasta dónde llega cada visita (se manda una sola vez al salir)
    window.addEventListener("scroll", medirProfundidad, { passive: true });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") enviarProfundidad();
    });
    window.addEventListener("pagehide", enviarProfundidad);
  }
  /* privacidad.html carga app.js solo para borrar la cuenta (#71):
     sin #rejilla no hay catálogo que arrancar ni visor que atar */
  var hayCatalogo = !!$("#rejilla");
  if (hayCatalogo) {
    atarControles();
    atarVisor();
  }

  function pintarTodo() {
    PLANO = [];
    aplanar();
    construirHero();
    construirNovedades();
    construirFiltros();
    /* conservar el filtro elegido si la categoría sigue existiendo */
    if (filtroActual !== "todos" &&
        !DATOS.categorias.some(function (c) { return c.slug === filtroActual; })) {
      filtroActual = "todos";
      construirFiltros();
    }
    sincronizarColecciones();
    renderCatalogo();
    /* P1: si el visor está abierto y la fusión del panel movió los
       índices, visorIdx se resincroniza por slug y el contador se
       corrige; la pieza que se ve no cambia bajo los pies. */
    if (visorSlug && !$("#visor").hidden) {
      var actual = PLANO.filter(function (f) { return f.slug === visorSlug; })[0];
      if (actual) {
        visorIdx = actual.indice;
        $("#visor-contador").textContent = (visorIdx + 1) + " / " + PLANO.length;
      }
    }
  }
  /* Aviso visible si ?pieza= no existe tras cargar también el panel (#41) */
  function avisarPiezaDesconocida() {
    if (document.getElementById("aviso-pieza")) return;
    var aviso = el("div", null, "Esa pieza ya no está en el catálogo. Te muestro todo lo que hay.");
    aviso.id = "aviso-pieza";
    aviso.setAttribute("role", "status");
    aviso.style.cssText = "margin:12px auto;max-width:640px;padding:12px 16px;" +
      "border:1px solid currentColor;border-radius:12px;text-align:center";
    var cerrar = el("button", null, " Entendido");
    cerrar.type = "button";
    cerrar.style.cssText = "min-height:32px;margin-left:8px;font:inherit;cursor:pointer";
    cerrar.addEventListener("click", function () { aviso.remove(); });
    aviso.appendChild(cerrar);
    var rejilla = $("#rejilla");
    if (rejilla && rejilla.parentNode) rejilla.parentNode.insertBefore(aviso, rejilla);
  }
  function resolverPieza(piezaParam, esFinal) {
    /* si la dirección ya cambió (la persona abrió/cerró otra pieza
       mientras llegaba el panel), manda la dirección actual */
    try {
      var actualParam = new URLSearchParams(window.location.search).get("pieza");
      if (actualParam !== piezaParam) piezaParam = actualParam;
    } catch (e) { /* se usa el slug recibido */ }
    if (!piezaParam) return true;
    var destino = PLANO.filter(function (f) { return f.slug === piezaParam; })[0];
    if (destino) {
      if (visorSlug !== destino.slug) abrirVisor(destino.indice);
      return true;
    }
    /* puede ser una pieza del panel aún sin fusionar: no avisar todavía */
    if (!esFinal) return false;
    if (esFinal === "fallo") {
      /* fallo de red al cargar el panel: la pieza puede existir, así
         que ni «ya no está» ni borrar ?pieza=; aviso con reintento (#41) */
      if (!document.getElementById("aviso-pieza")) {
        var aviso = el("div", null,
          "No se pudo comprobar esa pieza por un fallo de conexión. El enlace sigue en la dirección: prueba de nuevo.");
        aviso.id = "aviso-pieza";
        aviso.setAttribute("role", "status");
        aviso.style.cssText = "margin:12px auto;max-width:640px;padding:12px 16px;" +
          "border:1px solid currentColor;border-radius:12px;text-align:center";
        var reintentar = el("button", null, " Reintentar");
        reintentar.type = "button";
        reintentar.style.cssText = "min-height:32px;margin-left:8px;font:inherit;cursor:pointer";
        reintentar.addEventListener("click", function () {
          reintentar.disabled = true;
          aviso.remove();
          cargarProductosPanel().then(function (n) {
            if (n > 0) { pintarTodo(); refrescarCorazones(); pintarConteos(); }
            resolverPieza(piezaParam, n >= 0 ? true : "fallo");
          });
        });
        aviso.appendChild(reintentar);
        var rejilla = $("#rejilla");
        if (rejilla && rejilla.parentNode) rejilla.parentNode.insertBefore(aviso, rejilla);
      }
      return false;
    }
    avisarPiezaDesconocida();
    sincronizarUrlPieza(null);
    return false;
  }

  /* Primero se pinta el catálogo local; los productos del panel se
     fusionan después si llegan. Supabase colgado ya no deja la
     página muerta (y supaFetch tiene timeout de 8 s). */
  if (hayCatalogo) fetch("datos.json")
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (datos) {
      DATOS = datos;
      pintarTodo();
      cargarRanking();
      cargarSocial(true);
      cargarEventos();
      /* enlace directo a una pieza (?pieza=...): abrirla ya si es del
         catálogo local; si es del panel, tras fusionarlo (P1) */
      var piezaParam = null;
      try { piezaParam = new URLSearchParams(window.location.search).get("pieza"); } catch (e) {}
      resolverPieza(piezaParam, false);
      return cargarProductosPanel().then(function (n) {
        if (n > 0) {
          pintarTodo();
          refrescarCorazones();
          pintarConteos();
        }
        /* re-resolver por slug tras fusionar el panel (P1); si el panel
           falló por red (n<0) no se anuncia pieza borrada (#41) */
        resolverPieza(piezaParam, n >= 0 ? true : "fallo");
      });
    })
    .catch(function () { mostrarError(); });

  /* ---------- service worker: que el sitio funcione sin conexión ---------- */
  if ("serviceWorker" in navigator) {
    // si ya había un service worker controlando la página y llega uno nuevo
    // (o sea, se publicó una versión nueva), recargar una vez para mostrarla
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.addEventListener("controllerchange", function () {
        window.location.reload();
      });
    }
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () { /* sin SW, el sitio sigue igual */ });
    });
  }
})();
