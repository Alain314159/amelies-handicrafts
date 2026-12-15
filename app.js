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
  try {
    /* Si el enlace trae ?utm_source=facebook (o similar), ese es el
       origen: la app de Facebook muchas veces no manda referrer.
       Con ?utm_campaign=grupo-x se distingue además de qué grupo vino. */
    var paramsUrl = new URLSearchParams(window.location.search);
    var utm = paramsUrl.get("utm_source");
    var campana = paramsUrl.get("utm_campaign");
    if (utm) {
      origenVisita = utm.toLowerCase().slice(0, 30);
      if (campana) {
        origenVisita += "/" + campana.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 29);
      }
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
      fetch(EVENTOS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        keepalive: true
      }).catch(function () { /* sin internet, no pasa nada */ });
    } catch (e) { /* nunca romper el sitio por las estadísticas */ }
  }
  var observadorVistas = null;
  function obtenerObservador() {
    if (observadorVistas) return observadorVistas;
    if (!("IntersectionObserver" in window)) return null;
    observadorVistas = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (en) {
        if (!en.isIntersecting) return;
        observadorVistas.unobserve(en.target);
        var f = PLANO[+en.target.dataset.indice];
        if (f && !vistos[f.indice]) {
          vistos[f.indice] = true;
          track("vista", { pieza: f.titulo, categoria: f.categoriaSlug });
        }
      });
    }, { threshold: 0.5 });
    return observadorVistas;
  }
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
  function enlaceWa(foto) {
    var msg = "Hola Amélie, me interesa *" + foto.titulo + "* (" + foto.categoriaNombre + "). ¿Me dices el precio?" +
      "\nhttps://amelies-handicrafts.pages.dev/pieza/" + foto.slug;
    return "https://wa.me/" + WA_NUMERO + "?text=" + encodeURIComponent(msg);
  }
  /* la rejilla usa la miniatura ligera; si falta, cae a la foto completa */
  function ponerMini(img, foto) {
    img.src = foto.mini || foto.archivo;
    img.addEventListener("error", function () {
      if (img.src.indexOf(foto.archivo) === -1) img.src = foto.archivo;
    }, { once: true });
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
  function construirHero() {
    var cont = $("#hero-miniaturas");
    var primeros = (DATOS.destacados || []).slice(0, 3).map(buscarFoto).filter(Boolean);
    var resto = PLANO.filter(function (f) { return primeros.indexOf(f) === -1; });
    for (var i = resto.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = resto[i]; resto[i] = resto[j]; resto[j] = t;
    }
    heroPool = primeros.concat(resto);
    heroGrupo = 0;
    pintarHeroGrupo(cont);
    var total = DATOS.total || PLANO.length;
    var heroTotal = $("#hero-total");
    if (heroTotal) heroTotal.textContent = total + " piezas";
    if (heroPool.length > 3 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      arrancarHero(cont);
      cont.addEventListener("mouseenter", function () { if (heroTimer) { clearInterval(heroTimer); heroTimer = null; } });
      cont.addEventListener("mouseleave", function () { if (!heroTimer) arrancarHero(cont); });
    }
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
    sig.forEach(function (f) { var im = new Image(); im.src = f.mini || f.archivo; });
    function pintar() {
      cont.innerHTML = "";
      grupo.forEach(function (f, i) {
        var img = el("img");
        ponerMini(img, f);
        img.alt = textoSeguro(f.titulo);
        img.loading = "eager";
        if (heroGrupo === 0 && i === 0) img.fetchPriority = "high";
        img.addEventListener("click", function () { abrirVisor(f.indice); });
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
  function construirNovedades() {
    var carrusel = $("#novedades-carrusel");
    if (!carrusel) return;
    var lista = (DATOS.novedades || []).map(buscarFoto).filter(Boolean);
    if (!lista.length) { $("#novedades").hidden = true; return; }
    lista.forEach(function (f) {
      var tarjeta = tarjetaDe(f, "novedades");
      carrusel.appendChild(tarjeta);
    });
    function paso() {
      var t = carrusel.querySelector(".tarjeta");
      return t ? t.offsetWidth + 14 : 260;
    }
    function avanzar() {
      if (carrusel.scrollLeft + carrusel.clientWidth >= carrusel.scrollWidth - 10) {
        carrusel.scrollTo({ left: 0, behavior: "smooth" });
      } else {
        carrusel.scrollBy({ left: paso(), behavior: "smooth" });
      }
    }
    function arrancar() {
      if (novTimer || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      novTimer = setInterval(avanzar, 3500);
    }
    function parar() { if (novTimer) { clearInterval(novTimer); novTimer = null; } }
    $("#novedades-ant").addEventListener("click", function () { parar(); carrusel.scrollBy({ left: -paso(), behavior: "smooth" }); });
    $("#novedades-sig").addEventListener("click", function () { parar(); avanzar(); });
    carrusel.addEventListener("mouseenter", parar);
    carrusel.addEventListener("mouseleave", function () { if (novVisible) arrancar(); });
    carrusel.addEventListener("touchstart", parar, { passive: true });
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

  /* ---------- filtros + buscador ---------- */
  function construirFiltros() {
    var cont = $("#filtros");
    var todos = el("button", "filtro activo", "Todos (" + PLANO.length + ")");
    todos.type = "button";
    todos.addEventListener("click", function () { fijarFiltro("todos", todos); });
    cont.appendChild(todos);
    DATOS.categorias.forEach(function (cat) {
      var b = el("button", "filtro", cat.nombre + " (" + cat.fotos.length + ")");
      b.type = "button";
      b.addEventListener("click", function () { fijarFiltro(cat.slug, b); });
      cont.appendChild(b);
    });
  }
  function fijarFiltro(slug, boton) {
    filtroActual = slug;
    track("filtro", { categoria: slug });
    document.querySelectorAll(".filtro").forEach(function (b) { b.classList.remove("activo"); });
    if (boton) boton.classList.add("activo");
    renderCatalogo();
  }
  /* buscador que entiende sinónimos y no exige acentos:
     «pendientes» encuentra los aretes, «peluche» los amigurumis… */
  var SINONIMOS = {
    flor: ["ramo"], flores: ["ramo"], tulipan: ["tulipanes"], tulipanes: ["tulipanes"],
    pendiente: ["aretes"], pendientes: ["aretes"], zarcillo: ["aretes"], zarcillos: ["aretes"],
    peluche: ["amigurumis"], muneco: ["amigurumis"], muneca: ["amigurumis"],
    gorra: ["gorro"], sombrero: ["gorro", "pescador"],
    mochila: ["bolso", "bolsita"], cartera: ["bolso", "bolsita"], bolsa: ["bolsita", "bolso"],
    bebe: ["patucos"], zapato: ["patucos"], zapatos: ["patucos"], escarpin: ["patucos"],
    gato: ["gatitos", "jiji", "chimuelo"], gatito: ["gatitos"],
    champinon: ["honguitos"], seta: ["honguitos"], hongo: ["honguitos"], honguito: ["honguitos"],
    pollo: ["pollitos"], pollito: ["pollitos"],
    diadema: ["bandana"], liga: ["scrunchies", "coleteros"], ligas: ["scrunchies", "coleteros"],
    labial: ["labiales"], futbol: ["ronaldo"], cr7: ["ronaldo"], bicho: ["ronaldo"]
  };
  function sinAcentos(t) {
    return String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  function fotoVisible(foto) {
    if (filtroActual !== "todos" && foto.categoriaSlug !== filtroActual) return false;
    if (!textoBusqueda) return true;
    var hay = sinAcentos((foto.titulo + " " + foto.categoriaNombre + " " + foto.descripcion).toLowerCase());
    return textoBusqueda.split(/\s+/).every(function (pal) {
      if (hay.indexOf(pal) !== -1) return true;
      if (pal.length > 3 && pal.endsWith("s") && hay.indexOf(pal.slice(0, -1)) !== -1) return true;
      var sin = SINONIMOS[pal] || [];
      return sin.some(function (s) { return hay.indexOf(s) !== -1; });
    });
  }

  /* ---------- catálogo: por tandas, con orden «más pedidos» ---------- */
  var TANDA = 16;
  var mostradas = TANDA;
  var visiblesCache = [];
  var ordenActual = "catalogo";
  var ranking = null;    /* titulo -> {wa, abiertas, vistas} de las estadísticas */
  var masPedidos = {};   /* titulo -> true, para la etiqueta «Más pedido» */
  function cargarRanking() {
    fetch("https://amelies-eventos.tienda-ul5r2q.workers.dev/resumen")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        ranking = {};
        (d.piezas || []).forEach(function (p) { ranking[p.pieza] = p; });
        /* etiqueta solo con señal real: 2+ preguntas y entre las 6 primeras */
        (d.piezas || []).filter(function (p) { return p.wa >= 2; }).slice(0, 6)
          .forEach(function (p) { masPedidos[p.pieza] = true; });
        pintarRejilla();
      })
      .catch(function () { ranking = {}; });
  }
  function compararPedidos(a, b) {
    var ra = (ranking && ranking[a.titulo]) || { wa: 0, abiertas: 0, vistas: 0 };
    var rb = (ranking && ranking[b.titulo]) || { wa: 0, abiertas: 0, vistas: 0 };
    return (rb.wa - ra.wa) || (rb.abiertas - ra.abiertas) || (rb.vistas - ra.vistas) || (a.indice - b.indice);
  }
  function tarjetaDe(foto, botonWa) {
    var tarjeta = el("figure", "tarjeta");
    var img = el("img");
    ponerMini(img, foto);
    img.alt = textoSeguro(foto.titulo);
    img.loading = "lazy";
    img.decoding = "async";
    tarjeta.appendChild(img);
    var cap = el("figcaption");
    cap.appendChild(el("p", "nombre", textoSeguro(foto.titulo)));
    cap.appendChild(el("span", "chip2", textoSeguro(foto.categoriaNombre)));
    if (masPedidos[foto.titulo]) cap.appendChild(el("span", "chip-pedido", "Más pedido"));
    else cap.appendChild(el("span", "chip-unica", "Pieza única"));
    var pedir = el("a", "pedir", "Preguntar por WhatsApp");
    pedir.href = enlaceWa(foto);
    pedir.target = "_blank";
    pedir.rel = "noopener";
    pedir.addEventListener("click", function (ev) {
      ev.stopPropagation();
      track("wa", { pieza: foto.titulo, categoria: foto.categoriaSlug, boton: botonWa });
    });
    cap.appendChild(pedir);
    tarjeta.appendChild(cap);
    tarjeta.addEventListener("click", function () { abrirVisor(foto.indice); });
    var obs = obtenerObservador();
    if (obs) { tarjeta.dataset.indice = foto.indice; obs.observe(tarjeta); }
    return tarjeta;
  }
  function renderCatalogo() {
    visiblesCache = PLANO.filter(fotoVisible);
    if (ordenActual === "pedidos") visiblesCache.sort(compararPedidos);
    mostradas = TANDA;
    pintarRejilla();
  }
  function pintarRejilla() {
    var rejilla = $("#rejilla");
    if (!rejilla) return;
    rejilla.innerHTML = "";
    visiblesCache.slice(0, mostradas).forEach(function (foto) {
      rejilla.appendChild(tarjetaDe(foto, "tarjeta"));
    });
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
  function abrirVisor(idx) {
    if (idx < 0 || idx >= PLANO.length) return;
    visorIdx = idx;
    var f = PLANO[idx];
    track("visor", { pieza: f.titulo, categoria: f.categoriaSlug });
    sincronizarUrlPieza(f);
    $("#visor-img").src = f.archivo;
    $("#visor-img").alt = textoSeguro(f.titulo);
    $("#visor-titulo").textContent = textoSeguro(f.titulo);
    $("#visor-chip").textContent = textoSeguro(f.categoriaNombre);
    $("#visor-desc").textContent = textoSeguro(f.descripcion);
    var tam = $("#visor-tamano");
    if (tam) {
      tam.hidden = !f.tamano;
      tam.textContent = f.tamano ? "Tamaño: " + f.tamano : "";
    }
    $("#visor-wa").href = enlaceWa(f);
    $("#visor-contador").textContent = (idx + 1) + " / " + PLANO.length;
    $("#visor").hidden = false;
    document.body.style.overflow = "hidden";
  }
  function cerrarVisor() {
    $("#visor").hidden = true;
    $("#visor-img").src = "";
    document.body.style.overflow = "";
    sincronizarUrlPieza(null);
  }
  function moverVisor(delta) {
    abrirVisor((visorIdx + delta + PLANO.length) % PLANO.length);
  }
  function atarVisor() {
    $("#visor-cerrar").addEventListener("click", cerrarVisor);
    $("#visor-wa").addEventListener("click", function () {
      var f = PLANO[visorIdx];
      if (f) track("wa", { pieza: f.titulo, categoria: f.categoriaSlug, boton: "visor" });
    });
    $("#visor-ant").addEventListener("click", function () { moverVisor(-1); });
    $("#visor-sig").addEventListener("click", function () { moverVisor(1); });
    $("#visor").addEventListener("click", function (ev) {
      if (ev.target === $("#visor")) cerrarVisor();
    });
    document.addEventListener("keydown", function (ev) {
      if ($("#visor").hidden) return;
      if (ev.key === "Escape") cerrarVisor();
      if (ev.key === "ArrowLeft") moverVisor(-1);
      if (ev.key === "ArrowRight") moverVisor(1);
    });
  }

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

  fetch("datos.json")
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (datos) {
      DATOS = datos;
      aplanar();
      construirHero();
      construirNovedades();
      construirFiltros();
      renderCatalogo();
      atarVisor();
      cargarRanking();
      /* enlace directo a una pieza (?pieza=llavero-totoro): abrirla */
      try {
        var piezaParam = new URLSearchParams(window.location.search).get("pieza");
        if (piezaParam) {
          var destino = PLANO.filter(function (f) { return f.slug === piezaParam; })[0];
          if (destino) abrirVisor(destino.indice);
        }
      } catch (e) { /* sin pieza en la dirección, catálogo normal */ }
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
      /* botón flotante: aparece cuando el botón principal ya no se ve */
      var flotante = $(".wa-flotante");
      var heroCta = $(".hero-cta");
      if (flotante && heroCta && "IntersectionObserver" in window) {
        new IntersectionObserver(function (entradas) {
          flotante.classList.toggle("visible", !entradas[0].isIntersecting);
        }, { threshold: 0 }).observe(heroCta);
      } else if (flotante) {
        flotante.classList.add("visible");
      }
      $("#buscador").addEventListener("input", function (ev) {
        textoBusqueda = sinAcentos(ev.target.value.trim().toLowerCase());
        renderCatalogo();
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
