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
    var msg = "Hola Amélie, me interesa *" + foto.titulo + "* (" + foto.categoriaNombre + "). ¿Me dices el precio?";
    return "https://wa.me/" + WA_NUMERO + "?text=" + encodeURIComponent(msg);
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
    sig.forEach(function (f) { var im = new Image(); im.src = f.archivo; });
    function pintar() {
      cont.innerHTML = "";
      grupo.forEach(function (f, i) {
        var img = el("img");
        img.src = f.archivo;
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
    document.querySelectorAll(".filtro").forEach(function (b) { b.classList.remove("activo"); });
    if (boton) boton.classList.add("activo");
    renderCatalogo();
  }
  function fotoVisible(foto) {
    if (filtroActual !== "todos" && foto.categoriaSlug !== filtroActual) return false;
    if (!textoBusqueda) return true;
    var hay = (foto.titulo + " " + foto.categoriaNombre + " " + foto.descripcion).toLowerCase();
    return textoBusqueda.split(/\s+/).every(function (pal) { return hay.indexOf(pal) !== -1; });
  }

  /* ---------- catálogo ---------- */
  function renderCatalogo() {
    var rejilla = $("#rejilla");
    rejilla.innerHTML = "";
    var visibles = PLANO.filter(fotoVisible);
    visibles.forEach(function (foto) {
      var tarjeta = el("figure", "tarjeta");
      var img = el("img");
      img.src = foto.archivo;
      img.alt = textoSeguro(foto.titulo);
      img.loading = "lazy";
      img.decoding = "async";
      tarjeta.appendChild(img);
      var cap = el("figcaption");
      cap.appendChild(el("p", "nombre", textoSeguro(foto.titulo)));
      cap.appendChild(el("span", "chip2", textoSeguro(foto.categoriaNombre)));
      cap.appendChild(el("span", "chip-unica", "Pieza única"));
      var pedir = el("a", "pedir", "Preguntar por WhatsApp");
      pedir.href = enlaceWa(foto);
      pedir.target = "_blank";
      pedir.rel = "noopener";
      pedir.addEventListener("click", function (ev) { ev.stopPropagation(); });
      cap.appendChild(pedir);
      tarjeta.appendChild(cap);
      tarjeta.addEventListener("click", function () { abrirVisor(foto.indice); });
      rejilla.appendChild(tarjeta);
    });
    $("#catalogo-cuenta").textContent =
      visibles.length === PLANO.length
        ? PLANO.length + " piezas en el catálogo"
        : visibles.length + " de " + PLANO.length + " piezas";
    $("#catalogo-vacio").hidden = visibles.length !== 0;
  }

  /* ---------- visor ---------- */
  function abrirVisor(idx) {
    if (idx < 0 || idx >= PLANO.length) return;
    visorIdx = idx;
    var f = PLANO[idx];
    $("#visor-img").src = f.archivo;
    $("#visor-img").alt = textoSeguro(f.titulo);
    $("#visor-titulo").textContent = textoSeguro(f.titulo);
    $("#visor-chip").textContent = textoSeguro(f.categoriaNombre);
    $("#visor-desc").textContent = textoSeguro(f.descripcion);
    $("#visor-wa").href = enlaceWa(f);
    $("#visor-contador").textContent = (idx + 1) + " / " + PLANO.length;
    $("#visor").hidden = false;
    document.body.style.overflow = "hidden";
  }
  function cerrarVisor() {
    $("#visor").hidden = true;
    $("#visor-img").src = "";
    document.body.style.overflow = "";
  }
  function moverVisor(delta) {
    abrirVisor((visorIdx + delta + PLANO.length) % PLANO.length);
  }
  function atarVisor() {
    $("#visor-cerrar").addEventListener("click", cerrarVisor);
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
      construirFiltros();
      renderCatalogo();
      atarVisor();
      $("#buscador").addEventListener("input", function (ev) {
        textoBusqueda = ev.target.value.trim().toLowerCase();
        renderCatalogo();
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
