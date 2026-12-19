-- Limpieza física de la D1 de telemetría (#6): filas forjadas o de
-- pruebas anteriores a la lista blanca de amelies-eventos.
-- DOCUMENTADO, SIN EJECUTAR. Lo corre el líder, a mano y en orden:
--
--   1. Respaldo:  wrangler d1 export amelies-eventos --remote -o respaldo-eventos.sql
--   2. Conteos:   wrangler d1 execute amelies-eventos --remote --command "<SELECT de abajo>"
--   3. Revisar los conteos; solo si cuadran, correr los DELETE.
--   4. Conteos otra vez y comprobar /ranking y /resumen en vivo.
--
-- Qué se borra sin dudar: lo que la lista blanca actual ya rechaza
-- al guardar (tipo —incluido NULL—, botón o valor de scroll
-- inventados). La categoría NO se borra por lista: el Worker acepta
-- categoria_slug dinámicas de productos del panel (categoría nueva
-- 'otra'), así que una categoría fuera de la base puede ser legítima;
-- se listan para revisarlas, como las piezas.
-- Qué NO se borra a ciegas: piezas que no están en datos.json,
-- porque también son válidas las del panel (productos y eventos de
-- Supabase). Esas se listan para revisarlas una a una y el DELETE
-- queda comentado al final. Lista de piezas generada de datos.json
-- (96 piezas, slug y título) el 2026-12-19; si el
-- catálogo cambia, regenerarla antes de usar este archivo.

-- 2) Conteos previos (solo lectura)
SELECT COUNT(*) AS total FROM eventos;
SELECT COUNT(*) AS tipo_inventado FROM eventos
 WHERE tipo IS NULL OR tipo NOT IN ('wa','visor','vista','filtro','buscar','scroll',
   'grupo','corazon','comentarios','comentario','cuenta','compartir',
   'instagram','entrada');
SELECT COUNT(*) AS boton_inventado FROM eventos
 WHERE boton IS NOT NULL AND boton NOT IN ('tarjeta','visor',
   'cabecera','hero','cierre','flotante','grupo','grupo-cierre',
   'evento','nativo','copiado','video','google','nuevo','respuesta',
   'instagram-cierre','novedades');
-- Categorías fuera de la base: pueden ser del panel (legítimas).
-- Revisar contra las categorías de productos antes de tocar nada.
SELECT categoria, COUNT(*) AS n FROM eventos
 WHERE categoria IS NOT NULL AND categoria NOT IN ('todos',
   'amigurumis','ramos','aretes','llaveros','gorros','bolsos',
   'patucos','accesorios')
 GROUP BY categoria ORDER BY n DESC;
SELECT COUNT(*) AS scroll_inventado FROM eventos
 WHERE tipo = 'scroll' AND (valor IS NULL OR
   valor NOT IN ('25','50','75','100'));
SELECT pieza, COUNT(*) AS n FROM eventos
 WHERE pieza IS NOT NULL AND pieza NOT IN (
  'ronaldo',
  'Cristiano Ronaldo',
  'pochita',
  'Pochita',
  'jiji',
  'Jiji, el gatito de Kiki',
  'my-melody',
  'My Melody',
  'pareja-pinguinos',
  'Pareja de pingüinos',
  'gatitos',
  'Gatitos',
  'junimo',
  'Junimo · Stardew Valley',
  'kodama',
  'Kodama',
  'zanahoria',
  'Zanahoria',
  'snorlax',
  'Snorlax · Pokémon',
  'totoro-figurilla',
  'Totoro · Studio Ghibli',
  'appa',
  'Appa · Avatar',
  'pollito-mando',
  'Pollito con mando',
  'ramo-amarillo',
  'Ramo amarillo',
  'ramo-tres-rosas',
  'Ramo de tres rosas',
  'ramo-tulipanes-rosas',
  'Ramo de tulipanes rosas',
  'ramo-tulipanes-morados',
  'Ramo de tulipanes morados',
  'ramo-rosa-sola',
  'Ramo de una rosa',
  'maceta-tulipanes',
  'Maceta con tulipanes',
  'girasol',
  'Girasol',
  'ramo-hello-kitty',
  'Ramo Hello Kitty',
  'aretes-amarillo',
  'Aretes · girasol',
  'aretes-azul',
  'Aretes · azul mar',
  'aretes-margarita',
  'Aretes · margarita',
  'aretes-marron',
  'Aretes · canela',
  'aretes-morado-oscuro',
  'Aretes · ciruela',
  'aretes-morado',
  'Aretes · lavanda',
  'aretes-rojo',
  'Aretes · carmesí',
  'aretes-variados',
  'Aretes · variados',
  'aretes-rosa',
  'Aretes · fucsia',
  'aretes-rosa-claro',
  'Aretes · rosa pastel',
  'aretes-verde',
  'Aretes · bosque',
  'aretes-lila',
  'Aretes · lila',
  'llavero-bouquet',
  'Llaveros · mini ramos',
  'llavero-haunter',
  'Llavero Haunter',
  'llavero-cruasan',
  'Cruasán & campanilla',
  'llavero-campanillas',
  'Mini ramo de campanillas',
  'llavero-tata',
  'Llavero Tata · BT21',
  'llavero-chimuelo-furia',
  'Chimuelo & Furia Luminosa',
  'llavero-abeja',
  'Llavero abejita',
  'llavero-caballero',
  'Llavero Caballero · Hollow Knight',
  'llavero-calcifer',
  'Llavero Calcifer',
  'llavero-carro',
  'Llavero de auto',
  'llavero-demogorgon',
  'Llavero Demogorgon',
  'llavero-diente',
  'Llavero dientecito',
  'llavero-diglett',
  'Llavero Diglett · Pokémon',
  'llavero-dona',
  'Llavero rosquilla',
  'llavero-gato',
  'Llavero gatito dormilón',
  'llavero-mora',
  'Llavero mora azul',
  'llavero-pareja-pollitos',
  'Pareja de pollitos',
  'llavero-perro',
  'Llavero perrito',
  'llavero-pez',
  'Llavero pececito',
  'llavero-pinguino',
  'Llavero pingüinito',
  'llavero-rosa',
  'Llavero rosa roja',
  'llavero-snitch',
  'Llavero Snitch dorada',
  'llavero-spiderman',
  'Llavero Spider-Man',
  'llavero-tortuga',
  'Llavero tortuguita',
  'llavero-totoro',
  'Llavero Totoro',
  'llavero-pulpos-azules',
  'Llaveros · pulpos azules',
  'llavero-pulpos',
  'Llaveros · pulpos',
  'llavero-pareja-capibaras',
  'Pareja de capibaras',
  'llavero-capibaras',
  'Capibaras',
  'llavero-capibaras-disfraz-rana',
  'Capibara con disfraz',
  'llavero-pareja-dinosaurios',
  'Llaveros · pareja de dinosaurios',
  'llavero-pollitos',
  'Pollito con disfraz',
  'llavero-ballenas-fresas',
  'Llaveros · ballenas fresa',
  'llavero-cerezas',
  'Llaveros · cerezas',
  'llavero-cerezas-moradas',
  'Llaveros · cerezas rojas y moradas',
  'llavero-cerezas-naranja',
  'Llaveros · cerezas y naranja',
  'llavero-donas',
  'Llaveros · rosquillas',
  'llavero-campanitas-colores',
  'Llaveros · campanitas de colores',
  'llavero-flores-colores',
  'Llaveros · flores de colores',
  'llavero-galleticas',
  'Llaveros · galletas',
  'llavero-galleticas-sandwich',
  'Llaveros · galletas sándwich',
  'llavero-hongos-mario',
  'Llaveros · hongos de Mario',
  'llavero-ranas',
  'Llaveros · ranitas',
  'llavero-bt21',
  'Llaveros BT21',
  'llavero-zanahoria-naranja',
  'Llaveros · zanahoria y naranja',
  'llavero-flor-corazon',
  'Llavero flor y corazón',
  'llavero-corazon-fresa',
  'Llaveros · corazón y fresa',
  'mini-cake-rolls',
  'Mini rollos dulces',
  'llaveros-honguitos-conejo-uva',
  'Honguito con disfraz',
  'llavero-ositos-corazon',
  'Pareja de ositos con corazón',
  'gorro-fresa',
  'Gorro de fresa',
  'gorro-gato-calabaza',
  'Gorro calabaza · gato',
  'gorro-perro',
  'Gorro pescador · perro',
  'bolsa-naranja',
  'Bolso naranja',
  'pokebolsa',
  'Pokebolsa',
  'bolsita-manzana',
  'Bolsita manzana',
  'bolsita-uva',
  'Bolsita uva',
  'bolsita-fresa',
  'Bolsita fresa · Hello Kitty',
  'patucos-crema',
  'Patucos · crema',
  'banda-menta',
  'Bandana · menta',
  'scrunchies',
  'Coleteros · scrunchies',
  'ojos-turcos',
  'Ojos turcos',
  'porta-labiales',
  'Porta-labiales'
 ) GROUP BY pieza ORDER BY n DESC;

-- 3) Borrado seguro: solo lo que la lista blanca ya rechaza hoy
DELETE FROM eventos
 WHERE tipo IS NULL OR tipo NOT IN ('wa','visor','vista','filtro','buscar','scroll',
   'grupo','corazon','comentarios','comentario','cuenta','compartir',
   'instagram','entrada');
DELETE FROM eventos
 WHERE boton IS NOT NULL AND boton NOT IN ('tarjeta','visor',
   'cabecera','hero','cierre','flotante','grupo','grupo-cierre',
   'evento','nativo','copiado','video','google','nuevo','respuesta',
   'instagram-cierre','novedades');
-- Categoría fuera de la base: NO borrar a ciegas (puede ser una
-- categoría nueva del panel). Solo tras revisar la lista de arriba
-- y confirmar las forjadas, descomentar ajustando los nombres:
-- DELETE FROM eventos WHERE categoria IN ('categoria-forjada-confirmada');
DELETE FROM eventos
 WHERE tipo = 'scroll' AND (valor IS NULL OR
   valor NOT IN ('25','50','75','100'));
-- Valor literal en tipos que no lo llevan (la búsqueda ya no guarda
-- el término; filas viejas con valor pueden traerlo en claro, #69)
UPDATE eventos SET valor = NULL
 WHERE (tipo IS NULL OR tipo <> 'scroll') AND valor IS NOT NULL;

-- 3b) SOLO tras revisar la lista de piezas de arriba contra el
-- panel (productos/eventos de Supabase) y confirmar que ninguna es
-- real: descomentar y ajustar la lista a las confirmadas forjadas.
-- DELETE FROM eventos WHERE pieza IN ('pieza-forjada-confirmada');

-- 4) Conteo final
SELECT COUNT(*) AS total_despues FROM eventos;
