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
    /* las piezas del panel no tienen página propia generada: su enlace
       abre el catálogo con la pieza ya abierta */
    var enlace = foto.delPanel
      ? "https://amelies-handicrafts.pages.dev/?pieza=" + foto.slug
      : "https://amelies-handicrafts.pages.dev/pieza/" + foto.slug;
    var msg = "Hola Amélie, me interesa *" + foto.titulo + "* (" + foto.categoriaNombre + "). ¿Me dices el precio?" +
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
  /* la rejilla pide la foto a 400 px al Worker; si falla, el original */
  function ponerMini(img, foto) {
    img.src = urlFoto(foto.archivo, 400);
    img.addEventListener("error", function () {
      img.src = BASE_FOTOS + foto.archivo;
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
    var total = PLANO.length;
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
    sig.forEach(function (f) { var im = new Image(); im.src = urlFoto(f.archivo, 400); });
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
    var lista = novedadesPanel.concat((DATOS.novedades || []).map(buscarFoto).filter(Boolean));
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
  var TANDA = 10000;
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

  function compartirPieza(foto, boton) {
    var enlace = foto.delPanel
      ? "https://amelies-handicrafts.pages.dev/?pieza=" + foto.slug + "&utm_source=compartido"
      : "https://amelies-handicrafts.pages.dev/pieza/" + foto.slug + "?utm_source=compartido";
    var texto = foto.titulo + " · Amélie's Handicrafts, tejidos a mano en Holguín";
    if (navigator.share) {
      navigator.share({ title: texto, url: enlace }).then(function () {
        track("compartir", { pieza: foto.titulo, categoria: foto.categoriaSlug, boton: "nativo" });
      }).catch(function () { /* canceló el menú de compartir */ });
      return;
    }
    function copiado() {
      track("compartir", { pieza: foto.titulo, categoria: foto.categoriaSlug, boton: "copiado" });
      var antes = boton.innerHTML;
      boton.textContent = "✓";
      setTimeout(function () { boton.innerHTML = antes; }, 1800);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(enlace).then(copiado).catch(function () {});
    }
  }
  /* tarjetas con galería: la foto va corriendo sola para que se vean
     todos los modelos sin abrir la pieza */
  var rotacionIniciada = false;
  function iniciarRotacionGalerias() {
    if (rotacionIniciada) return;
    rotacionIniciada = true;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setInterval(function () {
      if (document.hidden) return;
      document.querySelectorAll("img.foto-rotando").forEach(function (img) {
        var caja = img.getBoundingClientRect();
        if (caja.bottom < 0 || caja.top > window.innerHeight) return;
        var todas = JSON.parse(img.dataset.galeria || "[]");
        if (todas.length < 2) return;
        var i = (+img.dataset.galeriaIdx + 1) % todas.length;
        img.dataset.galeriaIdx = String(i);
        img.style.opacity = "0.35";
        setTimeout(function () {
          img.src = urlFoto(todas[i], 400);
          img.style.opacity = "1";
        }, 220);
      });
    }, 3200);
  }
  function tarjetaDe(foto, botonWa) {
    var tarjeta = el("figure", "tarjeta");
    var img = el("img");
    ponerMini(img, foto);
    img.alt = textoSeguro(foto.titulo);
    img.loading = "lazy";
    img.decoding = "async";
    var fotoCaja = el("div", "foto-caja");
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
    if (masPedidos[foto.titulo]) cap.appendChild(el("span", "chip-pedido", "Más pedido"));
    var social = el("div", "social-fila");
    social.appendChild(botonCorazon(foto.slug));
    var btnComentar = el("button", "btn-comentar");
    btnComentar.type = "button";
    btnComentar.setAttribute("aria-label", "Comentar esta pieza");
    btnComentar.innerHTML = '💬 <span class="conteo-comentarios"></span>';
    btnComentar.querySelector(".conteo-comentarios").dataset.conteoComentarios = foto.slug;
    social.appendChild(btnComentar);
    var btnCompartir = el("button", "btn-compartir");
    btnCompartir.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.8 L15.2 6.7 M8.3 13.2 L15.2 17.3"/></svg>';
    btnCompartir.type = "button";
    btnCompartir.setAttribute("aria-label", "Compartir esta pieza con amigos");
    btnCompartir.addEventListener("click", function (ev) {
      ev.stopPropagation();
      compartirPieza(foto, btnCompartir);
    });
    social.appendChild(btnCompartir);
    cap.appendChild(social);
    var preview = el("p", "preview-comentario");
    preview.dataset.previewComentario = foto.slug;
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
  var pilaCapas = [];
  function abrirCapa(cerrarReal) {
    pilaCapas.push(cerrarReal);
    try { history.pushState({ capa: pilaCapas.length }, ""); } catch (e) {}
  }
  function cerrarCapa() {
    if (pilaCapas.length) history.back();
  }
  window.addEventListener("popstate", function () {
    var cerrarReal = pilaCapas.pop();
    if (cerrarReal) cerrarReal();
  });
  function abrirVisor(idx) {
    if (idx < 0 || idx >= PLANO.length) return;
    visorIdx = idx;
    var f = PLANO[idx];
    track("visor", { pieza: f.titulo, categoria: f.categoriaSlug });
    sincronizarUrlPieza(f);
    pintarFotoVisor(f, 0);
    /* precargar vecinas para que las flechas cambien al instante */
    [idx - 1, idx + 1].forEach(function (j) {
      var vecina = PLANO[(j + PLANO.length) % PLANO.length];
      if (vecina) { var pre = new Image(); pre.src = urlFoto(vecina.archivo, 1000); }
    });
    (f.galeria || []).forEach(function (ruta) {
      var pre = new Image(); pre.src = urlFoto(ruta, 1000);
    });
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
      vid.hidden = !f.video;
      if (f.video) {
        vid.href = f.video;
        vid.textContent = f.video_texto || "▶ Ver cómo se hizo en Instagram";
        vid.onclick = function () { track("instagram", { pieza: f.titulo, categoria: f.categoriaSlug, boton: "video" }); };
      }
    }
    $("#visor-wa").href = enlaceWa(f);
    var vs = $("#visor-social");
    if (vs) {
      vs.innerHTML = "";
      vs.appendChild(botonCorazon(f.slug));
      var vc = el("span", "conteo-comentarios");
      vc.dataset.conteoComentarios = f.slug;
      vs.appendChild(vc);
      pintarConteos();
    }
    var vcom = $("#visor-comentarios");
    if (vcom) montarComentarios(vcom, { pieza: f.slug, abierto: true });
    $("#visor-contador").textContent = (idx + 1) + " / " + PLANO.length;
    if ($("#visor").hidden) abrirCapa(cerrarVisorReal);
    $("#visor").hidden = false;
    document.body.style.overflow = "hidden";
  }
  var fotoVisorIdx = 0;
  function pintarFotoVisor(f, i) {
    var todas = [f.archivo].concat(f.galeria || []);
    fotoVisorIdx = ((i % todas.length) + todas.length) % todas.length;
    $("#visor-img").src = urlFoto(todas[fotoVisorIdx], 1000);
    var puntos = $("#visor-puntos");
    if (puntos) {
      puntos.innerHTML = "";
      puntos.hidden = todas.length < 2;
      todas.forEach(function (_, j) {
        var p = el("button", "visor-punto" + (j === fotoVisorIdx ? " activo" : ""));
        p.type = "button";
        p.setAttribute("aria-label", "Foto " + (j + 1) + " de " + todas.length);
        p.addEventListener("click", function () { pintarFotoVisor(f, j); });
        puntos.appendChild(p);
      });
    }
  }
  function cerrarVisorReal() {
    $("#visor").hidden = true;
    $("#visor-img").src = "";
    document.body.style.overflow = "";
    sincronizarUrlPieza(null);
  }
  function cerrarVisor() {
    if (pilaCapas.length) cerrarCapa();
    else cerrarVisorReal();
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
    var toqueX = null;
    $("#visor-img").addEventListener("touchstart", function (ev) { toqueX = ev.touches[0].clientX; }, { passive: true });
    $("#visor-img").addEventListener("touchend", function (ev) {
      if (toqueX === null) return;
      var dx = ev.changedTouches[0].clientX - toqueX;
      toqueX = null;
      var f = PLANO[visorIdx];
      if (Math.abs(dx) > 40 && f && f.galeria && f.galeria.length) {
        pintarFotoVisor(f, fotoVisorIdx + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });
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
    return fetch(SUPA + ruta, {
      method: opciones.method || "GET",
      headers: cab,
      body: opciones.body ? JSON.stringify(opciones.body) : undefined
    }).then(function (r) {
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
      id: datos.user.id,
      correo: ((datos.user && datos.user.email) || (sesion && sesion.correo) || "").toLowerCase(),
      usuario: usuario || (sesion && sesion.usuario) || ""
    };
    guardarSesion();
    pintarCuenta();
  }
  function cerrarSesion() {
    if (sesion) supaFetch("/auth/v1/logout", { method: "POST" }).catch(function () {});
    sesion = null;
    misLikes = {};
    guardarSesion();
    pintarCuenta();
    refrescarCorazones();
    remontarComentarios();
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
    if (sesion && sesion.expira - Date.now() < 5 * 60 * 1000) {
      supaFetch("/auth/v1/token?grant_type=refresh_token", {
        method: "POST", body: { refresh_token: sesion.refresh }
      }).then(function (d) { aplicarSesion(d); cargarMisLikes(); })
        .catch(function () { sesion = null; guardarSesion(); pintarCuenta(); });
    }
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
    var btnGoogle = $("#cuenta-google");
    var formUsuario = $("#form-usuario");
    if (btnGoogle) btnGoogle.hidden = !!sesion;
    if (formUsuario) formUsuario.hidden = !(sesion && !sesion.usuario);
  }
  function abrirCuenta() {
    pintarCuenta();
    if ($("#cuenta-fondo").hidden) abrirCapa(function () { $("#cuenta-fondo").hidden = true; });
    $("#cuenta-fondo").hidden = false;
  }
  function entrarConGoogle() {
    track("cuenta", { boton: "google" });
    var destino = location.origin + location.pathname;
    location.href = SUPA + "/auth/v1/authorize?provider=google&redirect_to=" +
      encodeURIComponent(destino);
  }
  function recogerSesionDeGoogle() {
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
    supaFetch("/auth/v1/user").then(function (u) {
      sesion.id = u.id;
      sesion.correo = (u.email || "").toLowerCase();
      guardarSesion();
      return supaFetch("/rest/v1/perfiles?id=eq." + sesion.id + "&select=usuario");
    }).then(function (filas) {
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
    }).catch(function () {
      sesion = null;
      guardarSesion();
      pintarCuenta();
    });
    return true;
  }
  function iniciarCuenta() {
    var deGoogle = recogerSesionDeGoogle();
    if (!deGoogle) cargarSesionGuardada();
    var fondo = $("#cuenta-fondo");
    if (!fondo) return;
    $("#cuenta-btn").addEventListener("click", abrirCuenta);
    $("#cuenta-cerrar").addEventListener("click", function () {
      if (pilaCapas.length) cerrarCapa();
      else fondo.hidden = true;
    });
    fondo.addEventListener("click", function (ev) { if (ev.target === fondo) fondo.hidden = true; });
    $("#cuenta-salir").addEventListener("click", function () { cerrarSesion(); fondo.hidden = true; });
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
          fondo.hidden = true;
          cargarMisLikes();
          remontarComentarios();
        }).catch(function (err) {
          error.textContent = err && err.message === "usado"
            ? "Ese nombre de usuario ya está usado. Prueba con otro."
            : "Algo falló. Revisa tu conexión y prueba de nuevo.";
          error.hidden = false;
        });
    });
  }

  /* ----- me gusta ----- */
  function botonCorazon(clave) {
    var b = el("button", "btn-corazon");
    b.type = "button";
    b.dataset.corazon = clave;
    b.setAttribute("aria-label", "Me gusta");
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
  function alternarLike(clave) {
    if (!sesion) { abrirCuenta(); return; }
    track("corazon", { pieza: clave });
    var mio = !!misLikes[clave];
    /* cambio optimista: se ve al momento y se revierte si falla */
    if (mio) { delete misLikes[clave]; conteosLikes[clave] = Math.max(0, (conteosLikes[clave] || 1) - 1); }
    else { misLikes[clave] = true; conteosLikes[clave] = (conteosLikes[clave] || 0) + 1; }
    refrescarCorazones();
    var peticion = mio
      ? supaFetch("/rest/v1/me_gusta?pieza=eq." + encodeURIComponent(clave) + "&usuario_id=eq." + sesion.id, { method: "DELETE" })
      : supaFetch("/rest/v1/me_gusta", { method: "POST", body: { pieza: clave, usuario_id: sesion.id } });
    peticion.catch(function () {
      if (mio) { misLikes[clave] = true; conteosLikes[clave] = (conteosLikes[clave] || 0) + 1; }
      else { delete misLikes[clave]; conteosLikes[clave] = Math.max(0, (conteosLikes[clave] || 1) - 1); }
      refrescarCorazones();
    });
  }
  function cargarMisLikes() {
    if (!sesion) return;
    supaFetch("/rest/v1/me_gusta?select=pieza").then(function (filas) {
      misLikes = {};
      (filas || []).forEach(function (f) { misLikes[f.pieza] = true; });
      refrescarCorazones();
    }).catch(function () { /* sin conexión, corazones sin marcar */ });
  }
  function cargarSocial() {
    supaFetch("/rest/v1/conteos_me_gusta?select=pieza,n").then(function (filas) {
      conteosLikes = {};
      (filas || []).forEach(function (f) { conteosLikes[f.pieza] = f.n; });
      refrescarCorazones();
    }).catch(function () {});
    supaFetch("/rest/v1/conteos_comentarios?select=pieza,evento_id,n").then(function (filas) {
      conteosComentarios = {};
      (filas || []).forEach(function (f) {
        if (f.pieza) conteosComentarios[f.pieza] = f.n;
        if (f.evento_id) conteosComentarios["evento-" + f.evento_id] = f.n;
      });
      pintarConteos();
    }).catch(function () {});
    supaFetch("/rest/v1/comentarios?pieza=not.is.null&order=creado_en.desc&limit=300" +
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
  function pintarComentario(c, destino, lista) {
    var caja = el("div", "comentario" + (c.respuesta_a ? " respuesta" : ""));
    caja.dataset.comentarioId = c.id;
    var cab = el("div");
    cab.appendChild(el("span", "quien", "@" + ((c.perfiles && c.perfiles.usuario) || "alguien")));
    if (c.perfiles && c.perfiles.es_taller) cab.appendChild(insigniaTaller());
    cab.appendChild(el("span", "cuando", " · " + fechaCorta(c.creado_en)));
    if (sesion && c.autor_id === sesion.id) {
      var borrar = el("button", "cuando", " · Borrar");
      borrar.type = "button";
      borrar.style.cssText = "border:none;background:none;cursor:pointer;font-family:inherit;padding:0";
      borrar.addEventListener("click", function () {
        supaFetch("/rest/v1/comentarios?id=eq." + c.id, { method: "DELETE" })
          .then(function () { caja.remove(); })
          .catch(function () {});
      });
      cab.appendChild(borrar);
    }
    caja.appendChild(cab);
    caja.appendChild(el("p", null, c.texto));
    if (sesion && destino && destino.abierto) {
      var responder = el("button", "btn-responder", "Responder");
      responder.type = "button";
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
    var enviar = el("button", null, padre ? "Responder" : "Comentar");
    enviar.type = "submit";
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        form.requestSubmit();
      }
    });
    form.appendChild(input);
    form.appendChild(enviar);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var texto = input.value.trim();
      if (texto.length < 2) return;
      enviar.disabled = true;
      var cuerpo = { autor_id: sesion.id, texto: texto };
      if (destino.pieza) cuerpo.pieza = destino.pieza;
      else cuerpo.evento_id = destino.evento_id;
      if (padre) cuerpo.respuesta_a = padre.respuesta_a || padre.id;
      supaFetch("/rest/v1/comentarios", {
        method: "POST", body: cuerpo, prefer: "return=representation"
      }).then(function (filas) {
        var c = filas[0];
        c.perfiles = { usuario: sesion.usuario };
        track("comentario", { pieza: destino.pieza || "", boton: padre ? "respuesta" : "nuevo" });
        if (destino.pieza) {
          conteosComentarios[destino.pieza] = (conteosComentarios[destino.pieza] || 0) + 1;
          ultimosComentarios[destino.pieza] = { usuario: sesion.usuario, texto: c.texto };
          pintarConteos();
        }
        if (padre) {
          var raiz = lista.querySelector('[data-comentario-id="' + (padre.respuesta_a || padre.id) + '"]');
          if (raiz) raiz.after(pintarComentario(c, destino, lista));
          else lista.appendChild(pintarComentario(c, destino, lista));
          form.remove();
        } else {
          lista.appendChild(pintarComentario(c, destino, lista));
          input.value = "";
          enviar.disabled = false;
        }
      }).catch(function () {
        enviar.disabled = false;
        input.placeholder = "No se pudo publicar. Prueba de nuevo.";
      });
    });
    return form;
  }
  function montarComentarios(cont, destino) {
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
      "&order=creado_en.asc&select=id,texto,creado_en,autor_id,respuesta_a,perfiles(usuario,es_taller)")
      .then(function (filas) {
        lista.innerHTML = "";
        if (!filas || !filas.length) {
          if (!destino.abierto) {
            lista.appendChild(el("p", "sin-comentarios", "Nadie comentó en este evento."));
          }
        } else {
          var raices = filas.filter(function (c) { return !c.respuesta_a; });
          raices.forEach(function (c) {
            lista.appendChild(pintarComentario(c, destino, lista));
            filas.filter(function (r) { return r.respuesta_a === c.id; })
              .forEach(function (r) { lista.appendChild(pintarComentario(r, destino, lista)); });
          });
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
        if (ev.key === "Escape" && hojaComentarios && !hojaComentarios.hidden) cerrarHojaComentarios();
      });
    }
    var mini = hojaComentarios.querySelector(".hoja-mini");
    mini.src = urlFoto(foto.archivo, 200);
    hojaComentarios.querySelector(".hoja-titulo").textContent = textoSeguro(foto.titulo);
    var cuerpo = hojaComentarios.querySelector(".hoja-cuerpo");
    montarComentarios(cuerpo, { pieza: foto.slug, abierto: true });
    var h3 = cuerpo.querySelector("h3");
    if (h3) h3.remove();
    if (hojaComentarios.hidden) abrirCapa(cerrarHojaReal);
    hojaComentarios.hidden = false;
    document.body.style.overflow = "hidden";
    var inp = cuerpo.querySelector("textarea");
    if (inp) setTimeout(function () { inp.focus(); }, 250);
  }
  function cerrarHojaReal() {
    if (!hojaComentarios) return;
    hojaComentarios.hidden = true;
    document.body.style.overflow = "";
  }
  function cerrarHojaComentarios() {
    if (pilaCapas.length) cerrarCapa();
    else cerrarHojaReal();
  }

  /* ----- eventos del taller ----- */
  function tarjetaEvento(ev) {
    var caja = el("article", "evento");
    if (ev.imagen) {
      var img = el("img", "evento-img");
      img.src = ev.imagen;
      img.alt = ev.titulo;
      img.loading = "lazy";
      caja.appendChild(img);
    }
    caja.appendChild(el("h3", null, ev.titulo));
    var estado = el("span", "evento-estado " + ev.estado,
      ev.estado === "abierto" ? "Evento abierto" : "Evento cerrado");
    caja.appendChild(estado);
    if (ev.descripcion) caja.appendChild(el("p", "evento-desc", ev.descripcion));
    var social = el("div", "social-fila");
    social.appendChild(botonCorazon("evento:" + ev.slug));
    var conteo = el("span", "conteo-comentarios");
    conteo.dataset.conteoComentarios = "evento-" + ev.id;
    social.appendChild(conteo);
    caja.appendChild(social);
    if (ev.estado === "abierto") {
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
      montarComentarios(comentarios, { evento_id: ev.id, abierto: true });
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
          montarComentarios(comentariosCerrado, { evento_id: ev.id, abierto: false });
        }
      });
      caja.appendChild(ver);
      caja.appendChild(comentariosCerrado);
    }
    return caja;
  }
  function cargarEventos() {
    supaFetch("/rest/v1/eventos?order=creado_en.desc&select=*").then(function (eventos) {
      if (!eventos || !eventos.length) return;
      $("#eventos").hidden = false;
      var nav = $("#nav-eventos");
      if (nav) nav.hidden = false;
      var abiertos = eventos.filter(function (e) { return e.estado === "abierto"; });
      var cerrados = eventos.filter(function (e) { return e.estado !== "abierto"; });
      var lista = $("#eventos-lista");
      abiertos.forEach(function (ev) { lista.appendChild(tarjetaEvento(ev)); });
      if (cerrados.length) {
        var anteriores = $("#eventos-anteriores");
        anteriores.appendChild(el("h3", "eventos-anteriores-titulo", "Eventos anteriores"));
        cerrados.forEach(function (ev) { anteriores.appendChild(tarjetaEvento(ev)); });
      }
      refrescarCorazones();
      pintarConteos();
    }).catch(function () { /* sin eventos, la sección queda oculta */ });
  }

  /* ----- productos añadidos desde el panel ----- */
  function cargarProductosPanel() {
    return supaFetch("/rest/v1/productos?activo=eq.true&order=creado_en.desc&select=*")
      .then(function (productos) {
        (productos || []).forEach(function (p) {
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
          novedadesPanel.push(foto);
        });
      })
      .catch(function () { /* sin productos del panel, catálogo normal */ });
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

  fetch("datos.json")
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (datos) {
      DATOS = datos;
      return cargarProductosPanel();
    })
    .then(function () {
      aplanar();
      construirHero();
      construirNovedades();
      construirFiltros();
      renderCatalogo();
      atarVisor();
      cargarRanking();
      cargarSocial();
      cargarEventos();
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
      var lupa = $("#btn-lupa");
    if (lupa) lupa.addEventListener("click", function () {
      var buscador = $("#buscador");
      buscador.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(function () { buscador.focus(); }, 450);
    });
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
