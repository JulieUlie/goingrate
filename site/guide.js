// Going Rate guide: language switch (en, nl, fr, es, it, de) and light/dark theme. English is the default text in the HTML.
(function () {
  'use strict';
  var LANGS = ['en', 'nl', 'fr', 'es', 'it', 'de'];
  var T = {
    nl: {
      skip: 'Naar de uitleg', nav_map: 'Kaart van Vlaanderen', nav_map_short: 'Kaart', more_apps: 'Meer apps', lang_label: 'Taal', theme_to_light: 'Naar lichte modus', theme_to_dark: 'Naar donkere modus',
      h1: 'Zie de marktprijs terwijl je woningen bekijkt',
      lead: 'Op Immoweb en andere Belgische vastgoedsites toont Going Rate bij elke woning wat vergelijkbare woningen in de buurt echt voor verkocht zijn, de risico’s die een lage prijs kan verbergen en de totale kosten van de aankoop. Op aanbiedingen in 18 andere eurolanden toont het de prijs per m², de officiële prijstrend en wat verhuren kan opbrengen, en kun je prijzen volgen op een volglijst.',
      download: 'Download de extensie', download_note: 'Gratis · Chrome, Edge of Brave · een zip van ongeveer 145 kB', how_install: 'Zo installeer je',
      disclaimer: '<b>Geen beleggingsadvies.</b> De marktprijs is een statistische schatting op basis van eerdere verkopen, geen schatting door een expert.',
      alt_panel: 'Het Going Rate-paneel bij een woning: 12% onder de marktprijs, met prijs per m², betrouwbaarheid, risico’s en de totale kosten.', cap_panel: 'Het paneel bij een woning (verzonnen voorbeeld).',
      h_install: 'Installeren in vier stappen',
      step1: '<b>Download</b> de zip hierboven en pak hem uit in een map die je bewaart. De browser laadt de extensie van daaruit.',
      step2: 'Open <code>chrome://extensions</code> (in Edge: <code>edge://extensions</code>) en zet <b>Ontwikkelaarsmodus</b> aan.',
      step3: 'Klik op <b>Uitgepakte extensie laden</b> en kies de uitgepakte map, die het bestand <code>manifest.json</code> bevat. Er opent een tabblad dat zegt wat Going Rate verstuurt: klik daar op <b>Akkoord en aanzetten</b>.',
      step4: 'Zet Going Rate vast op de werkbalk: klik op het puzzelstukje en dan op het speldje naast Going Rate.',
      update_note: '<b>Bijwerken:</b> download de nieuwe zip, pak hem uit over de oude map en klik op <b>Herladen</b> op de extensiepagina. <b>Verwijderen:</b> klik daar op <b>Verwijderen</b>.',
      h_listing: 'Open een woning', listing_intro: 'Open een huis, appartement of perceel te koop in België. Na even wachten verschijnt rechtsonder een paneel met:',
      listing_1: '<b>Het oordeel:</b> bijvoorbeeld “12% onder de marktprijs”, “Rond de marktprijs”, “8% boven” of “Niet vergelijkbaar”, met de reden.',
      listing_2: '<b>Vraagprijs en marktprijs</b>, in totaal en per m², met hoe betrouwbaar de schatting is en op hoeveel lokale verkopen ze rust.',
      listing_3: '<b>Risico’s</b>, de ernstigste eerst: zonering, overstromingskaarten, de EPC-renovatieverplichting, openbare verkopen en termijnen.',
      listing_4: '<b>De totale kosten van de aankoop:</b> registratierechten en notariskosten bovenop de prijs.',
      listing_note: 'Met de pijl (of Escape) klap je het paneel samen tot een klein scorelabel. Het volgt je lichte of donkere modus.',
      h_search: 'Zoekresultaten scannen', search_intro: 'Op de zoekresultaten van Immoweb krijgt elke kaart een klein label naast de prijs, dat wordt berekend terwijl je scrolt:',
      b_under: '−12% onder', b_under_t: 'vraagprijs onder de marktprijs', b_fair: '≈ marktprijs', b_fair_t: 'rond de marktprijs',
      b_over: '+8% boven', b_over_t: 'boven de marktprijs', b_nc: 'niet vergelijkbaar', b_nc_t: 'bijvoorbeeld het startbod van een veiling',
      b_none: 'geen score', b_none_t: 'prijs op aanvraag, nieuwbouwproject of buiten het dekkingsgebied',
      search_more: 'Klik op een label voor de marktprijs, de twee belangrijkste risico’s en een link naar die gemeente op de kaart. Een zoekkaart toont minder gegevens dan een woning, dus het label is een snelle indicatie: open de woning voor het volledige paneel.',
      alt_badges: 'Zoekresultaten met Going Rate-labels naast de prijzen.', cap_badges: 'Labels op zoekresultaten (verzonnen voorbeeld).',
      h_toolbar: 'De werkbalkknop', toolbar_intro: 'Klik op het Going Rate-icoon in de werkbalk voor twee schakelaars die meteen werken, zonder de pagina te herladen:',
      toolbar_1: '<b>Going Rate op vastgoedsites:</b> het paneel en de labels, overal.', toolbar_2: '<b>Labels op zoekresultaten:</b> alleen de labels op zoekpagina’s.',
      toolbar_more: 'Je ziet er ook of Going Rate actief is op de pagina die je open hebt, en je volglijst.',
      h_watchlist: 'Houd een volglijst bij', watchlist_1: 'Klik op de <b>☆</b> in het paneel of in de details van een label om een woning op je volglijst te zetten. Elke keer dat je de woning opnieuw opent, zie je of de prijs is gestegen of gedaald. Via de werkbalkknop open je de volledige volglijst om notities toe te voegen, woningen te verwijderen of ze als CSV te exporteren.',
      watchlist_2: 'Je volglijst wordt alleen in deze browser bewaard; je notities en links verlaten hem nooit. Alleen als je op ‘Marktprijzen vernieuwen’ klikt, gaan de gegevens van je bewaarde Belgische zoekertjes naar Going Rate, om ze opnieuw te scoren.',
      h_where: 'Waar het werkt', th_site: 'Website', th_area: 'Gebied', th_get: 'Wat je krijgt',
      where_immoweb_area: 'Heel België', where_be: 'Marktprijs, risico’s, totale kosten, volglijst', where_any: 'Elke andere Belgische vastgoedsite', where_click: 'Hetzelfde paneel, na een klik op ‘Scoor deze pagina’. Geen volglijst.',
      toolbar_ask: 'Op elke andere Belgische vastgoedsite open je één zoekertje en klik je daar op <b>Scoor deze pagina</b>. Going Rate leest alleen die pagina.', where_full: 'Marktprijs, risico’s, totale kosten, labels op zoekresultaten, volglijst',
      where_spain: 'Spanje', where_m2: 'Prijs per m², regionale prijstrend (INE), volglijst', where_zimmo_area: 'Spaanse aanbiedingen',
      where_italy: 'Italië', where_m2_it: 'Prijs per m², regionale prijstrend (ISTAT), volglijst', where_note: 'In Brussel en Wallonië rekent Going Rate met de registratierechten en de EPC-schaal van dat gewest. De correcties voor grootte, EPC-label en leeftijd zijn bepaald voor Vlaamse woningen, dus de betrouwbaarheid is daar hoogstens gemiddeld. Sommige sites, zoals 2dehands, tonen geen postcode bij een zoekertje; dan is er geen score. Spanje publiceert geen officiële prijs per m² die Going Rate mag laden, dus Spaanse aanbiedingen worden niet vergeleken met een marktprijs. Het paneel toont in de plaats de prijstrend van de regio uit de woningprijsindex van INE, live geladen en altijd het laatste kwartaal. Het werkt op elke taalversie van deze sites. Italië werkt op dezelfde manier, met de woningprijsindex van ISTAT per landsdeel (noordwest, noordoost, centrum, zuid en eilanden) en voor Rome, Milaan en Turijn.',
      h_privacy: 'Wat het leest en verstuurt',
      privacy_1: 'Het leest alleen de pagina die je zelf opent. Het opent, doorzoekt of laadt nooit andere pagina’s, en bewaart niets van een zoekertje tenzij je het op je volglijst zet.',
      privacy_2: 'Om een Belgisch zoekertje te scoren stuurt het alleen deze gegevens naar Going Rate, als de pagina ze toont: type, vraagprijs, postcode en gemeente, straat, huisnummer en ligging op de kaart, bewoonbare en perceeloppervlakte, gevels, bouwjaar, EPC-label en energieverbruik, verwarming, staat, kadastraal inkomen, verkoopvorm en overstromingsscores. Geen link, foto’s, beschrijving, zoekertjesnummer, verkopergegevens of iets over jou.',
      privacy_3: 'Op websites buiten België wordt niets over het zoekertje verstuurd: de prijs per m² wordt in je browser berekend, en de cijfers voor het land zijn gewone vragen die voor iedereen dezelfde zijn. Bij Franse zoekertjes staat ook het departement in de vraag.',
      where_hr: 'Kroatië', where_sk: 'Slowakije', where_fi: 'Finland', where_ee: 'Estland', where_lv: 'Letland', where_cy: 'Cyprus', where_mt: 'Malta', where_kyero_area: 'Spanje, Portugal, Frankrijk, Italië', where_kyero: 'Prijs per m², de officiële cijfers voor dat land, deel over verhuren, volglijst',
      where_fr: 'Frankrijk', where_pt: 'Portugal', where_nl: 'Nederland', where_lu: 'Luxemburg', where_ie: 'Ierland', where_de: 'Duitsland', where_at: 'Oostenrijk', where_gr: 'Griekenland', where_bg: 'Bulgarije',
      where_local: 'Officiële lokale mediaanprijs per m², verwachte huur en rendement, volglijst',
      where_trend: 'Prijs per m², nationale prijs- en huurtrend, deel over verhuren, volglijst',
      where_note_eu: 'In de andere eurolanden heeft het paneel ook een deel voor wie de woning wil verhuren: de huur die de maandkost dekt, hoe de huurprijzen evolueren en de belangrijkste verhuurregel. Frankrijk en Portugal publiceren officiële lokale prijzen en huren, dus daar zie je ook de mediaan van de gemeente, de verwachte huur en het brutorendement. Die medianen zijn niet aangepast voor grootte of staat. Elders zie je de nationale trend van Eurostat.',
      privacy_4: 'Het bewaart zijn twee schakelaars en je volglijst in je eigen browser. Als je je browser synchroniseert, gaan de schakelaars mee; de volglijst niet.',
      privacy_5: 'Klik je op je volglijst op ‘Marktprijzen vernieuwen’, dan stuurt het dezelfde gegevens opnieuw voor de Belgische zoekertjes die je bewaarde.',
      privacy_more: 'Lees het volledige privacybeleid',
      foot_privacy: 'Privacybeleid',
      h_method: 'Hoe de marktprijs wordt berekend', method_1: 'Het uitgangspunt zijn de mediane verkoopprijzen per gemeente van Statbel, uit notariële akten. Going Rate trekt die door naar de huidige prijstrend en past ze aan voor woonoppervlakte, EPC-label, leeftijd van het gebouw en perceelgrootte, en corrigeert voor het gebruikelijke verschil tussen vraag- en verkoopprijs. Waar een gemeente weinig verkopen heeft, steunt de schatting op naburige gemeenten of de provincie, en dat wordt gezegd.',
      h_map: 'Ook: de kaart met openbare verkopen', map_1: 'Woningen die de federale en Vlaamse overheid, steden en woonorganisaties in Vlaanderen verkopen, elke ochtend ververst en op dezelfde manier gescoord.', map_btn: 'Open de kaart',
      foot_1: '<b>Geen beleggingsadvies.</b> Controleer elk detail bij de verkoper, een notaris of een expert voordat je een bod uitbrengt.', foot_2: 'Gegevens: Statbel (CC BY 4.0), Digitaal Vlaanderen, Vlaamse Milieumaatschappij.'
    },
    fr: {
      skip: 'Aller au guide', nav_map: 'Carte de la Flandre', nav_map_short: 'Carte', more_apps: 'Plus d’applis', lang_label: 'Langue', theme_to_light: 'Passer au mode clair', theme_to_dark: 'Passer au mode sombre',
      h1: 'Voyez le prix du marché pendant que vous consultez les annonces',
      lead: 'Sur Immoweb et d’autres sites immobiliers belges, Going Rate affiche à côté de chaque bien ce que des biens comparables du voisinage ont réellement été vendus, les risques qu’un prix bas peut cacher et le coût total de l’achat. Sur les annonces de 18 autres pays de la zone euro, il affiche le prix au m², la tendance officielle des prix et ce que la location pourrait rapporter, et permet de suivre les prix dans une liste de suivi.',
      download: 'Télécharger l’extension', download_note: 'Gratuit · Chrome, Edge ou Brave · un zip d’environ 145 ko', how_install: 'Comment l’installer',
      disclaimer: '<b>Pas un conseil en investissement.</b> Le prix du marché est une estimation statistique basée sur des ventes passées, pas une expertise.',
      alt_panel: 'Le panneau Going Rate sur un bien : 12 % sous le prix du marché, avec prix au m², fiabilité, risques et coût total.', cap_panel: 'Le panneau sur un bien (exemple fictif).',
      h_install: 'Installation en quatre étapes',
      step1: '<b>Téléchargez</b> le zip ci-dessus et décompressez-le dans un dossier que vous gardez. Le navigateur charge l’extension depuis ce dossier.',
      step2: 'Ouvrez <code>chrome://extensions</code> (dans Edge : <code>edge://extensions</code>) et activez le <b>mode développeur</b>.',
      step3: 'Cliquez sur <b>Charger l’extension non empaquetée</b> et choisissez le dossier décompressé, celui qui contient <code>manifest.json</code>. Un onglet s’ouvre et dit ce que Going Rate envoie : cliquez-y sur <b>Accepter et activer</b>.',
      step4: 'Épinglez Going Rate à la barre d’outils : cliquez sur l’icône en forme de pièce de puzzle, puis sur la punaise à côté de Going Rate.',
      update_note: '<b>Mise à jour :</b> téléchargez le nouveau zip, décompressez-le par-dessus l’ancien dossier et cliquez sur <b>Recharger</b> sur la page des extensions. <b>Suppression :</b> cliquez sur <b>Supprimer</b> à cet endroit.',
      h_listing: 'Ouvrir une annonce', listing_intro: 'Ouvrez une maison, un appartement ou un terrain à vendre en Belgique. Après un instant, un panneau apparaît en bas à droite avec :',
      listing_1: '<b>Le verdict :</b> par exemple « 12 % sous le prix du marché », « Autour du prix du marché », « 8 % au-dessus » ou « Non comparable », avec la raison.',
      listing_2: '<b>Prix demandé et prix du marché</b>, au total et au m², avec la fiabilité de l’estimation et le nombre de ventes locales sur lequel elle repose.',
      listing_3: '<b>Les risques</b>, les plus graves en premier : zonage, cartes d’inondation, obligation de rénovation PEB, ventes publiques et échéances.',
      listing_4: '<b>Le coût total de l’achat :</b> droits d’enregistrement et frais de notaire en plus du prix.',
      listing_note: 'La flèche (ou Échap) réduit le panneau à un petit score. Il suit votre mode clair ou sombre.',
      h_search: 'Parcourir les résultats de recherche', search_intro: 'Sur les résultats de recherche d’Immoweb, chaque carte reçoit un petit badge à côté du prix, calculé au fil du défilement :',
      b_under: '−12 % sous', b_under_t: 'prix demandé sous le prix du marché', b_fair: '≈ prix du marché', b_fair_t: 'autour du prix du marché',
      b_over: '+8 % au-dessus', b_over_t: 'au-dessus du prix du marché', b_nc: 'non comparable', b_nc_t: 'par exemple la mise à prix d’une vente aux enchères',
      b_none: 'pas de score', b_none_t: 'prix sur demande, projet neuf ou hors zone couverte',
      search_more: 'Cliquez sur un badge pour le prix du marché, les deux risques les plus importants et un lien vers cette commune sur la carte. Une carte de recherche montre moins d’informations qu’une annonce : le badge est une indication rapide, ouvrez l’annonce pour le panneau complet.',
      alt_badges: 'Résultats de recherche avec les badges Going Rate à côté des prix.', cap_badges: 'Badges sur les résultats de recherche (exemple fictif).',
      h_toolbar: 'Le bouton de la barre d’outils', toolbar_intro: 'Cliquez sur l’icône Going Rate dans la barre d’outils pour deux interrupteurs qui agissent immédiatement, sans recharger la page :',
      toolbar_1: '<b>Going Rate sur les sites immobiliers :</b> le panneau et les badges, partout.', toolbar_2: '<b>Badges sur les résultats :</b> seulement les badges des pages de recherche.',
      toolbar_more: 'Il indique aussi si Going Rate est actif sur la page ouverte, et affiche votre liste de suivi.',
      h_watchlist: 'Suivre des annonces', watchlist_1: 'Cliquez sur la <b>☆</b> dans le panneau ou dans les détails d’un badge pour ajouter un bien à votre liste de suivi. À chaque nouvelle ouverture, vous voyez si le prix a monté ou baissé. Depuis le bouton de la barre d’outils, ouvrez la liste complète pour ajouter des notes, retirer des biens ou exporter un fichier CSV.',
      watchlist_2: 'Votre liste de suivi est enregistrée uniquement dans ce navigateur ; vos notes et vos liens n’en sortent jamais. Ce n’est que si vous cliquez sur « Actualiser les prix du marché » que les données de vos annonces belges enregistrées sont envoyées à Going Rate, pour un nouveau score.',
      h_where: 'Où ça fonctionne', th_site: 'Site', th_area: 'Zone', th_get: 'Ce que vous obtenez',
      where_immoweb_area: 'Toute la Belgique', where_be: 'Prix du marché, risques, coût total, liste de suivi', where_any: 'Tout autre site immobilier belge', where_click: 'Le même panneau, après un clic sur « Évaluer cette page ». Pas de liste de suivi.',
      toolbar_ask: 'Sur tout autre site immobilier belge, ouvrez une annonce et cliquez-y sur <b>Évaluer cette page</b>. Going Rate ne lit que cette page.', where_full: 'Prix du marché, risques, coût total, badges sur les résultats, liste de suivi',
      where_spain: 'Espagne', where_m2: 'Prix au m², tendance régionale des prix (INE), liste de suivi', where_zimmo_area: 'Annonces espagnoles',
      where_italy: 'Italie', where_m2_it: 'Prix au m², tendance régionale des prix (ISTAT), liste de suivi', where_note: 'À Bruxelles et en Wallonie, Going Rate utilise les droits d’enregistrement et l’échelle PEB de la région. Ses corrections pour la surface, le label PEB et l’âge ont été établies pour des logements flamands : la fiabilité y est donc au plus moyenne. Certains sites, comme 2ememain, n’affichent pas de code postal ; il n’y a alors pas de score. L’Espagne ne publie pas de prix officiel au m² que Going Rate peut charger : les annonces espagnoles ne sont donc pas comparées à un prix du marché. Le panneau affiche à la place la tendance des prix de la région, tirée de l’indice des prix des logements de l’INE, chargée en direct et toujours pour le dernier trimestre. Cela fonctionne sur chaque version linguistique de ces sites. L’Italie fonctionne de la même façon, avec l’indice des prix des logements de l’ISTAT par grande zone (nord-ouest, nord-est, centre, sud et îles) et pour Rome, Milan et Turin.',
      h_privacy: 'Ce qu’il lit et envoie',
      privacy_1: 'Il ne lit que la page que vous ouvrez vous-même. Il n’ouvre, n’explore ni ne précharge jamais d’autres pages, et ne garde rien d’une annonce sauf si vous l’ajoutez à votre liste de suivi.',
      privacy_2: 'Pour évaluer une annonce belge, il n’envoie à Going Rate que ces données, si la page les affiche : type, prix demandé, code postal et commune, rue, numéro et position sur la carte, surfaces habitable et du terrain, façades, année de construction, label PEB et consommation d’énergie, chauffage, état, revenu cadastral, type de vente et scores d’inondation. Ni lien, ni photos, ni description, ni numéro d’annonce, ni coordonnées du vendeur, ni rien sur vous.',
      privacy_3: 'Sur les sites hors de Belgique, rien sur l’annonce n’est envoyé : le prix au m² est calculé dans votre navigateur, et les chiffres du pays sont de simples requêtes, les mêmes pour tout le monde. Pour les annonces françaises, la requête indique aussi le département.',
      where_hr: 'Croatie', where_sk: 'Slovaquie', where_fi: 'Finlande', where_ee: 'Estonie', where_lv: 'Lettonie', where_cy: 'Chypre', where_mt: 'Malte', where_kyero_area: 'Espagne, Portugal, France, Italie', where_kyero: 'Prix au m², chiffres officiels de ce pays, partie sur la location, liste de suivi',
      where_fr: 'France', where_pt: 'Portugal', where_nl: 'Pays-Bas', where_lu: 'Luxembourg', where_ie: 'Irlande', where_de: 'Allemagne', where_at: 'Autriche', where_gr: 'Grèce', where_bg: 'Bulgarie',
      where_local: 'Prix médian local officiel au m², loyer attendu et rendement, liste de suivi',
      where_trend: 'Prix au m², tendance nationale des prix et des loyers, partie sur la location, liste de suivi',
      where_note_eu: 'Dans les autres pays de la zone euro, le panneau a aussi une partie pour ceux qui veulent louer le bien : le loyer qui couvre le coût mensuel, l’évolution des loyers et la principale règle de location. La France et le Portugal publient des prix et loyers locaux officiels : vous y voyez aussi la médiane de la commune, le loyer attendu et le rendement brut. Ces médianes ne sont pas corrigées pour la taille ou l’état. Ailleurs, vous voyez la tendance nationale d’Eurostat.',
      privacy_4: 'Il enregistre ses deux interrupteurs et votre liste de suivi dans votre propre navigateur. Si vous synchronisez votre navigateur, les interrupteurs suivent ; la liste de suivi, non.',
      privacy_5: 'Si vous cliquez sur « Actualiser les prix du marché » dans votre liste de suivi, il envoie à nouveau les mêmes données pour les annonces belges que vous avez enregistrées.',
      privacy_more: 'Lire la politique de confidentialité complète',
      foot_privacy: 'Politique de confidentialité',
      h_method: 'Comment le prix du marché est calculé', method_1: 'Le point de départ est le prix de vente médian par commune de Statbel, issu des actes notariés. Going Rate le met à jour avec la tendance des prix et l’ajuste selon la surface habitable, le label PEB, l’âge du bâtiment et la taille du terrain, puis corrige l’écart habituel entre prix demandé et prix de vente. Quand une commune compte peu de ventes, l’estimation s’appuie sur les communes voisines ou la province, et cela est indiqué.',
      h_map: 'Aussi : la carte des ventes publiques', map_1: 'Biens vendus par les autorités fédérales et flamandes, les villes et les organismes de logement en Flandre, mis à jour chaque matin et notés de la même manière.', map_btn: 'Ouvrir la carte',
      foot_1: '<b>Pas un conseil en investissement.</b> Vérifiez chaque détail auprès du vendeur, d’un notaire ou d’un expert avant de faire une offre.', foot_2: 'Données : Statbel (CC BY 4.0), Digitaal Vlaanderen, Vlaamse Milieumaatschappij.'
    },
    es: {
      skip: 'Ir a la guía', nav_map: 'Mapa de Flandes', nav_map_short: 'Mapa', more_apps: 'Más aplicaciones', lang_label: 'Idioma', theme_to_light: 'Cambiar a modo claro', theme_to_dark: 'Cambiar a modo oscuro',
      h1: 'Mira el precio de mercado mientras miras anuncios',
      lead: 'En Immoweb y otras webs inmobiliarias belgas, Going Rate muestra junto a cada vivienda lo que se han vendido realmente viviendas comparables del barrio, los riesgos que puede esconder un precio bajo y el coste total de la compra. En los anuncios de otros 18 países del euro muestra el precio por m², la tendencia oficial de precios y lo que podría aportar el alquiler, y permite seguir precios en una lista de seguimiento.',
      download: 'Descargar la extensión', download_note: 'Gratis · Chrome, Edge o Brave · un zip de unos 145 kB', how_install: 'Cómo instalarla',
      disclaimer: '<b>No es asesoramiento de inversión.</b> El precio de mercado es una estimación estadística basada en ventas pasadas, no una tasación.',
      alt_panel: 'El panel de Going Rate en una vivienda: 12 % por debajo del precio de mercado, con precio por m², fiabilidad, riesgos y coste total.', cap_panel: 'El panel en una vivienda (ejemplo ficticio).',
      h_install: 'Instalación en cuatro pasos',
      step1: '<b>Descarga</b> el zip de arriba y descomprímelo en una carpeta que guardes. El navegador carga la extensión desde allí.',
      step2: 'Abre <code>chrome://extensions</code> (en Edge: <code>edge://extensions</code>) y activa el <b>modo de desarrollador</b>.',
      step3: 'Haz clic en <b>Cargar descomprimida</b> y elige la carpeta descomprimida, la que contiene <code>manifest.json</code>. Se abre una pestaña que dice qué envía Going Rate: haz clic en <b>Aceptar y activar</b>.',
      step4: 'Fija Going Rate en la barra: haz clic en el icono de la pieza de puzle y luego en la chincheta junto a Going Rate.',
      update_note: '<b>Actualizar:</b> descarga el zip nuevo, descomprímelo sobre la carpeta antigua y haz clic en <b>Recargar</b> en la página de extensiones. <b>Eliminar:</b> haz clic en <b>Quitar</b> allí.',
      h_listing: 'Abrir una vivienda', listing_intro: 'Abre una casa, piso o parcela en venta en Bélgica. Tras un momento aparece un panel abajo a la derecha con:',
      listing_1: '<b>El veredicto:</b> por ejemplo «12 % por debajo del precio de mercado», «Cerca del precio de mercado», «8 % por encima» o «No comparable», con el motivo.',
      listing_2: '<b>Precio pedido y precio de mercado</b>, en total y por m², con la fiabilidad de la estimación y el número de ventas locales en que se basa.',
      listing_3: '<b>Riesgos</b>, los más graves primero: zonificación, mapas de inundación, obligación de renovación por certificado energético, subastas y plazos.',
      listing_4: '<b>El coste total de la compra:</b> impuestos y gastos de notaría sobre el precio.',
      listing_note: 'La flecha (o Escape) pliega el panel en una pequeña puntuación. Sigue tu modo claro u oscuro.',
      h_search: 'Revisar resultados de búsqueda', search_intro: 'En los resultados de búsqueda de Immoweb, cada tarjeta recibe una pequeña insignia junto al precio, calculada al desplazarte:',
      b_under: '−12 % bajo', b_under_t: 'precio pedido por debajo del precio de mercado', b_fair: '≈ precio de mercado', b_fair_t: 'cerca del precio de mercado',
      b_over: '+8 % sobre', b_over_t: 'por encima del precio de mercado', b_nc: 'no comparable', b_nc_t: 'por ejemplo la puja inicial de una subasta',
      b_none: 'sin puntuación', b_none_t: 'precio a consultar, obra nueva o fuera de la zona cubierta',
      search_more: 'Haz clic en una insignia para ver el precio de mercado, los dos riesgos más importantes y un enlace a ese municipio en el mapa. Una tarjeta de búsqueda muestra menos datos que una vivienda, así que la insignia es una indicación rápida: abre la vivienda para ver el panel completo.',
      alt_badges: 'Resultados de búsqueda con insignias de Going Rate junto a los precios.', cap_badges: 'Insignias en los resultados de búsqueda (ejemplo ficticio).',
      h_toolbar: 'El botón de la barra', toolbar_intro: 'Haz clic en el icono de Going Rate de la barra para dos interruptores que actúan al instante, sin recargar la página:',
      toolbar_1: '<b>Going Rate en webs inmobiliarias:</b> el panel y las insignias, en todas partes.', toolbar_2: '<b>Insignias en resultados:</b> solo las insignias de las páginas de búsqueda.',
      toolbar_more: 'También indica si Going Rate está activo en la página abierta y muestra tu lista de seguimiento.',
      h_watchlist: 'Sigue viviendas', watchlist_1: 'Haz clic en la <b>☆</b> del panel o en los detalles de una insignia para guardar una vivienda en tu lista de seguimiento. Cada vez que la vuelves a abrir, ves si el precio ha subido o bajado. Desde el botón de la barra abre la lista completa para añadir notas, quitar viviendas o exportarla en CSV.',
      watchlist_2: 'Tu lista de seguimiento se guarda solo en este navegador; tus notas y enlaces nunca salen de él. Solo si haces clic en «Actualizar precios de mercado» se envían a Going Rate los datos de tus anuncios belgas guardados, para puntuarlos de nuevo.',
      h_where: 'Dónde funciona', th_site: 'Web', th_area: 'Zona', th_get: 'Qué obtienes',
      where_immoweb_area: 'Toda Bélgica', where_be: 'Precio de mercado, riesgos, coste total, lista de seguimiento', where_any: 'Cualquier otra web inmobiliaria belga', where_click: 'El mismo panel, tras un clic en «Puntuar esta página». Sin lista de seguimiento.',
      toolbar_ask: 'En cualquier otra web inmobiliaria belga, abre un anuncio y haz clic allí en <b>Puntuar esta página</b>. Going Rate solo lee esa página.', where_full: 'Precio de mercado, riesgos, coste total, insignias en resultados, lista de seguimiento',
      where_spain: 'España', where_m2: 'Precio por m², tendencia regional de precios (INE), lista de seguimiento', where_zimmo_area: 'Anuncios españoles',
      where_italy: 'Italia', where_m2_it: 'Precio por m², tendencia regional de precios (ISTAT), lista de seguimiento', where_note: 'En Bruselas y Valonia, Going Rate usa el impuesto de compra y la escala energética de esa región. Sus correcciones por superficie, etiqueta y antigüedad se fijaron para viviendas flamencas, así que allí la fiabilidad es como mucho media. Algunas webs, como 2dehands, no muestran código postal; entonces no hay puntuación. España no publica un precio oficial por m² que Going Rate pueda cargar, así que los anuncios españoles no se comparan con un precio de mercado. En su lugar, el panel muestra la tendencia de precios de la región según el Índice de Precios de Vivienda del INE, cargada en directo y siempre del último trimestre. Funciona en todas las versiones de idioma de estos sitios. Italia funciona igual, con el índice de precios de vivienda del ISTAT por zona (noroeste, noreste, centro, sur e islas) y para Roma, Milán y Turín.',
      h_privacy: 'Qué lee y qué envía',
      privacy_1: 'Solo lee la página que tú abres. Nunca abre, rastrea ni precarga otras páginas, y no guarda nada de un anuncio salvo que lo añadas a tu lista de seguimiento.',
      privacy_2: 'Para puntuar un anuncio belga envía a Going Rate solo estos datos, si la página los muestra: tipo, precio pedido, código postal y municipio, calle, número y posición en el mapa, superficie habitable y de parcela, fachadas, año de construcción, certificado y consumo de energía, calefacción, estado, renta catastral, tipo de venta y puntuaciones de inundación. Ni enlace, ni fotos, ni descripción, ni número de anuncio, ni datos del vendedor, ni nada sobre ti.',
      privacy_3: 'En las webs de fuera de Bélgica no se envía nada del anuncio: el precio por m² se calcula en tu navegador y las cifras del país son simples peticiones, iguales para todos. En los anuncios franceses la petición indica también el departamento.',
      where_hr: 'Croacia', where_sk: 'Eslovaquia', where_fi: 'Finlandia', where_ee: 'Estonia', where_lv: 'Letonia', where_cy: 'Chipre', where_mt: 'Malta', where_kyero_area: 'España, Portugal, Francia, Italia', where_kyero: 'Precio por m², cifras oficiales de ese país, apartado sobre alquilar, lista de seguimiento',
      where_fr: 'Francia', where_pt: 'Portugal', where_nl: 'Países Bajos', where_lu: 'Luxemburgo', where_ie: 'Irlanda', where_de: 'Alemania', where_at: 'Austria', where_gr: 'Grecia', where_bg: 'Bulgaria',
      where_local: 'Precio mediano local oficial por m², alquiler esperado y rentabilidad, lista de seguimiento',
      where_trend: 'Precio por m², tendencia nacional de precios y alquileres, apartado sobre alquilar, lista de seguimiento',
      where_note_eu: 'En los demás países del euro, el panel también tiene un apartado para quien quiera alquilar la vivienda: el alquiler que cubre el coste mensual, cómo evolucionan los alquileres y la principal norma de alquiler. Francia y Portugal publican precios y alquileres locales oficiales, así que allí también ves la mediana del municipio, el alquiler esperado y la rentabilidad bruta. Esas medianas no están ajustadas por tamaño ni estado. En los demás países ves la tendencia nacional de Eurostat.',
      privacy_4: 'Guarda sus dos interruptores y tu lista de seguimiento en tu propio navegador. Si sincronizas el navegador, los interruptores se sincronizan; la lista de seguimiento, no.',
      privacy_5: 'Si haces clic en «Actualizar precios de mercado» en tu lista de seguimiento, envía de nuevo los mismos datos de los anuncios belgas que guardaste.',
      privacy_more: 'Leer la política de privacidad completa',
      foot_privacy: 'Política de privacidad',
      h_method: 'Cómo se calcula el precio de mercado', method_1: 'El punto de partida son los precios medianos de venta por municipio de Statbel, a partir de escrituras notariales. Going Rate los actualiza con la tendencia de precios y los ajusta por superficie habitable, certificado energético, antigüedad del edificio y tamaño de la parcela, y corrige la diferencia habitual entre precio pedido y precio de venta. Cuando un municipio tiene pocas ventas, la estimación se apoya en municipios vecinos o en la provincia, y se indica.',
      h_map: 'También: el mapa de ventas públicas', map_1: 'Viviendas que vende el gobierno federal y flamenco, ciudades y organismos de vivienda en Flandes, actualizadas cada mañana y puntuadas del mismo modo.', map_btn: 'Abrir el mapa',
      foot_1: '<b>No es asesoramiento de inversión.</b> Comprueba cada detalle con el vendedor, un notario o un técnico antes de hacer una oferta.', foot_2: 'Datos: Statbel (CC BY 4.0), Digitaal Vlaanderen, Vlaamse Milieumaatschappij.'
    },
    it: {
      skip: 'Vai alla guida',
      nav_map: 'Mappa delle Fiandre', nav_map_short: 'Mappa', more_apps: 'Altre app',
      lang_label: 'Lingua',
      theme_to_light: 'Passa alla modalità chiara',
      theme_to_dark: 'Passa alla modalità scura',
      h1: 'Vedi il prezzo di mercato mentre sfogli gli annunci immobiliari',
      lead: 'Su Immoweb e altri siti immobiliari belgi, Going Rate mostra accanto a ogni annuncio quanto sono state davvero vendute abitazioni simili nella zona, i rischi che un prezzo basso può nascondere e il costo totale dell’acquisto. Sugli annunci di altri 18 paesi dell’euro mostra il prezzo al m², l’andamento ufficiale dei prezzi e quanto potrebbe rendere l’affitto, e ti permette di seguire i prezzi in una lista di osservazione.',
      download: 'Scarica l’estensione',
      download_note: 'Gratis · Chrome, Edge o Brave · uno .zip di circa 145 kB',
      how_install: 'Come installarla',
      disclaimer: '<b>Non è una consulenza sugli investimenti.</b> Il prezzo di mercato è una stima statistica basata su vendite passate, non una perizia.',
      alt_panel: 'Il pannello Going Rate su un annuncio: 12% sotto il prezzo di mercato, con il prezzo al m², l’affidabilità, i segnali di rischio e il costo totale dell’acquisto.',
      cap_panel: 'Il pannello su un annuncio (esempio inventato).',
      h_install: 'Installala in quattro passi',
      step1: '<b>Scarica</b> lo zip qui sopra ed estrailo in una cartella che tieni. Il browser carica l’estensione da lì.',
      step2: 'Apri <code>chrome://extensions</code> (in Edge: <code>edge://extensions</code>) e attiva la <b>Modalità sviluppatore</b>.',
      step3: 'Clicca <b>Carica estensione non pacchettizzata</b> e scegli la cartella estratta, quella che contiene <code>manifest.json</code>. Si apre una scheda che dice cosa invia Going Rate: clicca lì su <b>Accetta e attiva</b>.',
      step4: 'Fissa Going Rate alla barra degli strumenti: clicca l’icona a forma di pezzo di puzzle, poi la puntina accanto a Going Rate.',
      update_note: '<b>Aggiornare:</b> scarica il nuovo zip, estrailo sopra la vecchia cartella e clicca <b>Ricarica</b> nella pagina delle estensioni. <b>Rimuovere:</b> clicca <b>Rimuovi</b> nella stessa pagina.',
      h_listing: 'Apri un annuncio',
      listing_intro: 'Apri una casa, un appartamento o un terreno in vendita in Belgio. Dopo un attimo compare in basso a destra un pannello con:',
      listing_1: '<b>Il verdetto:</b> per esempio “12% sotto il prezzo di mercato”, “Intorno al prezzo di mercato”, “8% sopra” o “Non confrontabile”, con il motivo.',
      listing_2: '<b>Prezzo richiesto e prezzo di mercato</b>, in totale e al m², con quanto è affidabile la stima e su quante vendite locali si basa.',
      listing_3: '<b>Segnali di rischio</b>, prima i più gravi: urbanistica, mappe delle alluvioni, l’obbligo di ristrutturazione EPC, aste e scadenze.',
      listing_4: '<b>Il costo totale dell’acquisto:</b> imposta di registro e spese notarili oltre al prezzo.',
      listing_note: 'Il pulsante con la freccia (o Esc) riduce il pannello a un piccolo riquadro con il punteggio. Segue la tua modalità chiara o scura.',
      h_search: 'Scorri i risultati di ricerca',
      search_intro: 'Nei risultati di ricerca di Immoweb ogni scheda riceve un piccolo badge accanto al prezzo, calcolato mentre scorri:',
      b_under: '−12% sotto',
      b_under_t: 'prezzo richiesto sotto il prezzo di mercato',
      b_fair: '≈ in linea',
      b_fair_t: 'intorno al prezzo di mercato',
      b_over: '+8% sopra',
      b_over_t: 'sopra il prezzo di mercato',
      b_nc: 'non confrontabile',
      b_nc_t: 'per esempio il prezzo base di un’asta',
      b_none: 'nessun punteggio',
      b_none_t: 'prezzo su richiesta, un progetto di nuova costruzione o fuori dalla zona coperta',
      search_more: 'Clicca un badge per il prezzo di mercato, i due segnali di rischio più importanti e un link a quel comune sulla mappa. Una scheda di ricerca mostra meno dati di un annuncio, quindi il badge è un’indicazione rapida: apri l’annuncio per il pannello completo.',
      alt_badges: 'Una scheda dei risultati di ricerca con il badge Going Rate: 12% sotto il prezzo di mercato, accanto al prezzo.',
      cap_badges: 'Un badge su un risultato di ricerca (esempio inventato).',
      h_toolbar: 'Il pulsante nella barra degli strumenti',
      toolbar_intro: 'Clicca l’icona di Going Rate nella barra degli strumenti per due interruttori che agiscono subito, senza ricaricare la pagina:',
      toolbar_1: '<b>Going Rate sui siti immobiliari:</b> il pannello e i badge, ovunque.',
      toolbar_2: '<b>Badge nei risultati di ricerca:</b> solo i badge della ricerca.',
      toolbar_more: 'Ti dice anche se Going Rate è attivo sulla pagina che hai aperto, e mostra la tua lista di osservazione.',
      h_watchlist: 'Tieni una lista di osservazione',
      watchlist_1: 'Clicca la <b>☆</b> nel pannello o nei dettagli di un badge per mettere un annuncio nella tua lista di osservazione. Ogni volta che lo riapri, Going Rate annota se il prezzo è salito o sceso. Apri la lista completa dal pulsante nella barra degli strumenti per aggiungere note, rimuovere annunci o esportarli in un file CSV.',
      watchlist_2: 'La tua lista di osservazione è salvata solo in questo browser; le tue note e i tuoi link non ne escono mai. Solo se clicchi su «Aggiorna i prezzi di mercato» i dati dei tuoi annunci belgi salvati vengono inviati a Going Rate, per un nuovo punteggio.',
      h_where: 'Dove funziona',
      th_site: 'Sito web',
      th_area: 'Zona',
      th_get: 'Cosa ottieni',
      where_immoweb_area: 'Tutto il Belgio', where_be: 'Prezzo di mercato, rischi, costo totale, lista di osservazione', where_any: 'Ogni altro sito immobiliare belga', where_click: 'Lo stesso pannello, dopo un clic su «Valuta questa pagina». Senza lista di osservazione.',
      toolbar_ask: 'Su ogni altro sito immobiliare belga, apri un annuncio e clicca lì su <b>Valuta questa pagina</b>. Going Rate legge solo quella pagina.',
      where_full: 'Prezzo di mercato, segnali di rischio, costo totale, badge nella ricerca, lista di osservazione',
      where_spain: 'Spagna',
      where_m2: 'Prezzo al m², andamento regionale dei prezzi (INE), lista di osservazione',
      where_zimmo_area: 'Annunci spagnoli',
      where_italy: 'Italia', where_m2_it: 'Prezzo al m², andamento regionale dei prezzi (ISTAT), lista di osservazione', where_note: 'A Bruxelles e in Vallonia Going Rate usa l’imposta d’acquisto e la scala energetica di quella regione. Le correzioni per superficie, classe energetica ed età sono state fissate per case fiamminghe, quindi lì l’affidabilità è al massimo media. Alcuni siti, come 2dehands, non mostrano il codice postale; in quel caso non c’è punteggio. La Spagna non pubblica un prezzo al m² ufficiale che Going Rate possa caricare, quindi gli annunci spagnoli non vengono confrontati con un prezzo di mercato. Il pannello mostra invece l’andamento dei prezzi nella regione dell’annuncio, dall’indice dei prezzi delle abitazioni dell’INE, caricato in tempo reale e sempre aggiornato all’ultimo trimestre. Funziona su ogni versione linguistica di questi siti. L’Italia funziona allo stesso modo, con l’indice dei prezzi delle abitazioni dell’ISTAT per ripartizione (nord-ovest, nord-est, centro, sud e isole) e per Roma, Milano e Torino.',
      h_privacy: 'Cosa legge e cosa invia',
      privacy_1: 'Legge solo la pagina che hai aperto tu. Non apre, esplora o precarica mai altre pagine, e non conserva nulla di un annuncio a meno che tu non lo aggiunga alla lista di osservazione.',
      privacy_2: 'Per valutare un annuncio belga invia a Going Rate solo questi dati, se la pagina li mostra: tipo, prezzo richiesto, codice postale e comune, via, numero civico e posizione sulla mappa, superficie abitabile e del terreno, facciate, anno di costruzione, classe EPC e consumo di energia, riscaldamento, stato, reddito catastale, tipo di vendita e punteggi di alluvione. Niente link, foto, descrizione, numero dell’annuncio, dati del venditore o informazioni su di te.',
      privacy_3: 'Sui siti fuori dal Belgio non viene inviato nulla sull’annuncio: il prezzo al m² viene calcolato nel tuo browser e le cifre del paese sono semplici richieste, uguali per tutti. Per gli annunci francesi la richiesta indica anche il dipartimento.',
      where_hr: 'Croazia', where_sk: 'Slovacchia', where_fi: 'Finlandia', where_ee: 'Estonia', where_lv: 'Lettonia', where_cy: 'Cipro', where_mt: 'Malta', where_kyero_area: 'Spagna, Portogallo, Francia, Italia', where_kyero: 'Prezzo al m², cifre ufficiali di quel paese, sezione sull’affitto, lista di osservazione',
      where_fr: 'Francia', where_pt: 'Portogallo', where_nl: 'Paesi Bassi', where_lu: 'Lussemburgo', where_ie: 'Irlanda', where_de: 'Germania', where_at: 'Austria', where_gr: 'Grecia', where_bg: 'Bulgaria',
      where_local: 'Prezzo mediano locale ufficiale al m², affitto atteso e rendimento, lista di osservazione',
      where_trend: 'Prezzo al m², andamento nazionale di prezzi e affitti, sezione sull’affitto, lista di osservazione',
      where_note_eu: 'Negli altri paesi dell’euro il pannello ha anche una sezione per chi vuole affittare la casa: l’affitto che copre il costo mensile, l’andamento degli affitti e la principale regola sull’affitto. Francia e Portogallo pubblicano prezzi e affitti locali ufficiali, quindi lì vedi anche la mediana del comune, l’affitto atteso e il rendimento lordo. Queste mediane non sono corrette per dimensione o stato. Altrove vedi l’andamento nazionale di Eurostat.',
      privacy_4: 'Salva i suoi due interruttori e la tua lista di osservazione nel tuo browser. Se sincronizzi il browser, gli interruttori vengono sincronizzati; la lista di osservazione no.',
      privacy_5: 'Se clicchi su «Aggiorna i prezzi di mercato» nella lista di osservazione, invia di nuovo gli stessi dati per gli annunci belgi che hai salvato.',
      privacy_more: 'Leggi l’informativa completa sulla privacy',
      foot_privacy: 'Informativa sulla privacy',
      h_method: 'Come viene calcolato il prezzo di mercato',
      method_1: 'Il punto di partenza sono i prezzi di vendita mediani per comune di Statbel, ricavati dagli atti notarili. Going Rate li porta a oggi con l’andamento dei prezzi e li corregge per superficie abitabile, classe EPC, età dell’edificio e dimensioni del terreno, poi tiene conto del consueto scarto tra prezzo richiesto e prezzo di vendita. Dove un comune ha poche vendite, si appoggia ai comuni vicini o alla provincia, e lo dice.',
      h_map: 'Inoltre: la mappa delle vendite pubbliche',
      map_1: 'Immobili venduti dal governo federale e fiammingo, dalle città e dagli enti per l’edilizia abitativa nelle Fiandre, aggiornati ogni mattina e valutati allo stesso modo.',
      map_btn: 'Apri la mappa',
      foot_1: '<b>Non è una consulenza sugli investimenti.</b> Verifica ogni dettaglio con il venditore, un notaio o un perito prima di fare un’offerta.',
      foot_2: 'Dati: Statbel (CC BY 4.0), Digitaal Vlaanderen, Vlaamse Milieumaatschappij.'
    },
    de: {
      skip: 'Zur Anleitung',
      nav_map: 'Karte von Flandern', nav_map_short: 'Karte', more_apps: 'Weitere Apps',
      lang_label: 'Sprache',
      theme_to_light: 'Zum hellen Modus wechseln',
      theme_to_dark: 'Zum dunklen Modus wechseln',
      h1: 'Sieh den Marktpreis, während du Immobilien ansiehst',
      lead: 'Auf Immoweb und anderen belgischen Immobilienseiten zeigt Going Rate bei jedem Inserat, wofür ähnliche Objekte in der Nähe wirklich verkauft wurden, welche Risiken ein niedriger Preis verbergen kann und was der Kauf insgesamt kostet. Bei Inseraten in 18 anderen Euroländern zeigt es den Preis pro m², den offiziellen Preistrend und was eine Vermietung bringen könnte, und du kannst Preise auf einer Merkliste verfolgen.',
      download: 'Erweiterung herunterladen',
      download_note: 'Kostenlos · Chrome, Edge oder Brave · eine .zip-Datei mit etwa 145 kB',
      how_install: 'So installierst du sie',
      disclaimer: '<b>Keine Anlageberatung.</b> Der Marktpreis ist eine statistische Schätzung aus früheren Verkäufen, kein Gutachten.',
      alt_panel: 'Das Going-Rate-Panel bei einem Inserat: 12 % unter dem Marktpreis, mit Preis pro m², Verlässlichkeit, Risikohinweisen und den Gesamtkosten.',
      cap_panel: 'Das Panel bei einem Inserat (erfundenes Beispiel).',
      h_install: 'In vier Schritten installieren',
      step1: '<b>Lade</b> die Zip-Datei oben herunter und entpacke sie in einen Ordner, den du behältst. Der Browser lädt die Erweiterung von dort.',
      step2: 'Öffne <code>chrome://extensions</code> (in Edge: <code>edge://extensions</code>) und schalte den <b>Entwicklermodus</b> ein.',
      step3: 'Klicke auf <b>Entpackte Erweiterung laden</b> und wähle den entpackten Ordner, in dem <code>manifest.json</code> liegt. Es öffnet sich ein Tab, der sagt, was Going Rate sendet: Klicke dort auf <b>Zustimmen und einschalten</b>.',
      step4: 'Hefte Going Rate an die Symbolleiste: Klicke auf das Puzzleteil und dann auf die Stecknadel neben Going Rate.',
      update_note: '<b>Aktualisieren:</b> Lade die neue Zip-Datei herunter, entpacke sie über den alten Ordner und klicke auf der Seite mit den Erweiterungen auf <b>Neu laden</b>. <b>Entfernen:</b> Klicke dort auf <b>Entfernen</b>.',
      h_listing: 'Ein Inserat öffnen',
      listing_intro: 'Öffne ein Haus, eine Wohnung oder ein Grundstück zum Verkauf in Belgien. Kurz darauf erscheint unten rechts ein Panel mit:',
      listing_1: '<b>Dem Urteil:</b> zum Beispiel „12 % unter dem Marktpreis“, „Rund um den Marktpreis“, „8 % darüber“ oder „Nicht vergleichbar“, mit dem Grund.',
      listing_2: '<b>Angebotspreis und Marktpreis</b>, insgesamt und pro m², dazu wie verlässlich die Schätzung ist und auf wie vielen Verkäufen vor Ort sie beruht.',
      listing_3: '<b>Risikohinweisen</b>, die ernstesten zuerst: Raumordnung, Überschwemmungskarten, die EPC-Sanierungspflicht, Auktionen und Fristen.',
      listing_4: '<b>Den Gesamtkosten des Kaufs:</b> Registrierungssteuer und Notarkosten zusätzlich zum Preis.',
      listing_note: 'Mit dem Pfeil (oder Escape) klappst du das Panel zu einem kleinen Label zusammen. Es folgt deinem hellen oder dunklen Modus.',
      h_search: 'Suchergebnisse überfliegen',
      search_intro: 'In den Suchergebnissen von Immoweb bekommt jede Karte ein kleines Label neben dem Preis, das beim Scrollen berechnet wird:',
      b_under: '−12 % darunter',
      b_under_t: 'Angebotspreis unter dem Marktpreis',
      b_fair: '≈ marktgerecht',
      b_fair_t: 'rund um den Marktpreis',
      b_over: '+8 % darüber',
      b_over_t: 'über dem Marktpreis',
      b_nc: 'nicht vergleichbar',
      b_nc_t: 'zum Beispiel das Startgebot einer Auktion',
      b_none: 'keine Bewertung',
      b_none_t: 'Preis auf Anfrage, ein Neubauprojekt oder außerhalb des abgedeckten Gebiets',
      search_more: 'Klicke auf ein Label für den Marktpreis, die zwei wichtigsten Risikohinweise und einen Link zu dieser Gemeinde auf der Karte. Eine Suchkarte zeigt weniger Angaben als ein Inserat, das Label ist also ein schneller Hinweis: Öffne das Inserat für das ganze Panel.',
      alt_badges: 'Ein Suchergebnis mit dem Going-Rate-Label neben dem Preis: 12 % unter dem Marktpreis.',
      cap_badges: 'Ein Label bei einem Suchergebnis (erfundenes Beispiel).',
      h_toolbar: 'Der Knopf in der Symbolleiste',
      toolbar_intro: 'Klicke auf das Going-Rate-Symbol in der Symbolleiste. Dort sind zwei Schalter, die sofort wirken, ohne die Seite neu zu laden:',
      toolbar_1: '<b>Going Rate auf Immobilienseiten:</b> das Panel und die Labels, überall.',
      toolbar_2: '<b>Labels in Suchergebnissen:</b> nur die Labels in der Suche.',
      toolbar_more: 'Du siehst dort auch, ob Going Rate auf der geöffneten Seite aktiv ist, und deine Merkliste.',
      h_watchlist: 'Eine Merkliste führen',
      watchlist_1: 'Klicke auf das <b>☆</b> im Panel oder in den Details eines Labels, um ein Inserat auf deine Merkliste zu setzen. Jedes Mal, wenn du es wieder öffnest, notiert Going Rate, ob der Preis gestiegen oder gesunken ist. Über den Knopf in der Symbolleiste öffnest du die ganze Merkliste, um Notizen hinzuzufügen, Inserate zu entfernen oder sie als CSV-Datei zu exportieren.',
      watchlist_2: 'Deine Merkliste wird nur in diesem Browser gespeichert; deine Notizen und Links verlassen ihn nie. Nur wenn du auf „Marktpreise aktualisieren“ klickst, werden die Angaben deiner gespeicherten belgischen Inserate an Going Rate gesendet, um sie neu zu bewerten.',
      h_where: 'Wo es funktioniert',
      th_site: 'Website',
      th_area: 'Gebiet',
      th_get: 'Was du bekommst',
      where_immoweb_area: 'Ganz Belgien', where_be: 'Marktpreis, Risiken, Gesamtkosten, Merkliste', where_any: 'Jede andere belgische Immobilienseite', where_click: 'Dasselbe Panel, nach einem Klick auf „Diese Seite bewerten“. Ohne Merkliste.',
      toolbar_ask: 'Auf jeder anderen belgischen Immobilienseite öffnest du ein Inserat und klickst dort auf <b>Diese Seite bewerten</b>. Going Rate liest nur diese Seite.',
      where_full: 'Marktpreis, Risikohinweise, Gesamtkosten, Labels in der Suche, Merkliste',
      where_spain: 'Spanien',
      where_m2: 'Preis pro m², regionaler Preistrend (INE), Merkliste',
      where_zimmo_area: 'Spanische Inserate',
      where_italy: 'Italien',
      where_m2_it: 'Preis pro m², regionaler Preistrend (ISTAT), Merkliste',
      where_note: 'In Brüssel und Wallonien rechnet Going Rate mit der Kaufsteuer und der Energieskala dieser Region. Die Korrekturen für Größe, Energielabel und Alter wurden für flämische Häuser bestimmt, daher ist die Verlässlichkeit dort höchstens mittel. Manche Seiten, etwa 2dehands, zeigen keine Postleitzahl; dann gibt es keine Bewertung. Spanien veröffentlicht keinen offiziellen Preis pro m², den Going Rate laden darf, daher werden spanische Inserate nicht mit einem Marktpreis verglichen. Das Panel zeigt stattdessen den Preistrend der Region aus dem Hauspreisindex des INE, live geladen und immer das neueste Quartal. Es funktioniert in jeder Sprachversion dieser Websites. Italien funktioniert genauso, mit dem Hauspreisindex des ISTAT pro Gebiet (Nordwesten, Nordosten, Mitte, Süden und Inseln) und für Rom, Mailand und Turin.',
      where_fr: 'Frankreich',
      where_pt: 'Portugal',
      where_nl: 'Niederlande',
      where_lu: 'Luxemburg',
      where_ie: 'Irland',
      where_de: 'Deutschland',
      where_at: 'Österreich',
      where_gr: 'Griechenland',
      where_bg: 'Bulgarien',
      where_local: 'Offizieller lokaler Medianpreis pro m², erwartete Miete und Rendite, Merkliste',
      where_trend: 'Preis pro m², landesweiter Preis- und Mietentrend, Abschnitt zum Vermieten, Merkliste',
      where_note_eu: 'In den anderen Euroländern hat das Panel auch einen Abschnitt für alle, die das Objekt vermieten wollen: die Miete, die die monatlichen Kosten deckt, wie sich die Mieten entwickeln und die wichtigste Mietregel. Frankreich und Portugal veröffentlichen offizielle lokale Preise und Mieten, daher siehst du dort auch den Median der Gemeinde, die erwartete Miete und die Bruttorendite. Diese Mediane sind nicht nach Größe oder Zustand angepasst. Anderswo siehst du den landesweiten Trend von Eurostat.',
      h_privacy: 'Was es liest und sendet',
      privacy_1: 'Es liest nur die Seite, die du selbst geöffnet hast. Es öffnet, durchsucht oder lädt nie andere Seiten und behält nichts von einem Inserat, außer du setzt es auf deine Merkliste.',
      privacy_2: 'Um ein belgisches Inserat zu bewerten, sendet es nur diese Angaben an Going Rate, wenn die Seite sie zeigt: Art, Angebotspreis, Postleitzahl und Gemeinde, Straße, Hausnummer und Kartenposition, Wohn- und Grundstücksfläche, Fassaden, Baujahr, EPC-Klasse und Energieverbrauch, Heizung, Zustand, Katastereinkommen, Verkaufsart und Überschwemmungswerte. Keinen Link, keine Fotos, keine Beschreibung, keine Inseratsnummer, keine Angaben zum Verkäufer und nichts über dich.',
      privacy_3: 'Auf Websites außerhalb Belgiens wird nichts über das Inserat gesendet: Der Preis pro m² wird in deinem Browser berechnet, und die Zahlen für das Land sind einfache Anfragen, die für alle gleich sind. Bei französischen Inseraten nennt die Anfrage auch das Département.',
      privacy_4: 'Es speichert seine zwei Schalter und deine Merkliste in deinem eigenen Browser. Wenn du deinen Browser synchronisierst, werden die Schalter mitgenommen; die Merkliste nicht.',
      privacy_5: 'Wenn du auf deiner Merkliste auf „Marktpreise aktualisieren“ klickst, sendet es dieselben Angaben erneut für die belgischen Inserate, die du gespeichert hast.',
      privacy_more: 'Die vollständige Datenschutzerklärung lesen',
      foot_privacy: 'Datenschutzerklärung',
      h_method: 'So wird der Marktpreis berechnet',
      method_1: 'Ausgangspunkt sind die medianen Verkaufspreise pro Gemeinde von Statbel, aus notariellen Urkunden. Going Rate schreibt sie mit dem Preistrend fort und passt sie nach Wohnfläche, EPC-Klasse, Alter und Grundstücksgröße an. Danach wird der übliche Abstand zwischen Angebots- und Verkaufspreis berücksichtigt. Wo eine Gemeinde wenige Verkäufe hat, stützt sich die Schätzung auf Nachbargemeinden oder die Provinz, und das steht dabei.',
      h_map: 'Außerdem: die Karte der öffentlichen Verkäufe',
      map_1: 'Immobilien, die föderale und flämische Behörden, Städte und Wohnungsgesellschaften in Flandern verkaufen, jeden Morgen aktualisiert und genauso bewertet.',
      map_btn: 'Karte öffnen',
      foot_1: '<b>Keine Anlageberatung.</b> Prüfe jedes Detail mit dem Verkäufer, einem Notar oder einem Gutachter, bevor du ein Angebot machst.',
      foot_2: 'Daten: Statbel (CC BY 4.0), Digitaal Vlaanderen, Vlaamse Milieumaatschappij.',
      where_hr: 'Kroatien',
      where_sk: 'Slowakei',
      where_fi: 'Finnland',
      where_ee: 'Estland',
      where_lv: 'Lettland',
      where_cy: 'Zypern',
      where_mt: 'Malta',
      where_kyero_area: 'Spanien, Portugal, Frankreich, Italien',
      where_kyero: 'Preis pro m², offizielle Zahlen für dieses Land, Abschnitt zum Vermieten, Merkliste'
    }
  };

  // A page may add its own texts before this script (site/privacy/privacy.js).
  Object.keys(window.GR_TEXT || {}).forEach(function (l) { Object.assign(T[l], window.GR_TEXT[l]); });

  var EN = {}; // filled from the HTML on first load, so English stays exactly as written.
  var root = document.documentElement;
  var langSelect = document.getElementById('lang-select'); // replaces the six buttons on narrow screens

  function remember(el, key) { if (!el.dataset.en) el.dataset.en = el[key]; return el.dataset.en; }
  // Keep the English originals before anything is translated.
  document.querySelectorAll('[data-i18n], [data-i18n-html]').forEach(function (el) {
    if (!el.dataset.en) el.dataset.en = el.innerHTML;
  });
  function apply(lang) {
    var dict = lang === 'en' ? null : T[lang];
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.innerHTML = dict && dict[el.dataset.i18n] !== undefined ? dict[el.dataset.i18n] : el.dataset.en;
    });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      el.innerHTML = dict && dict[el.dataset.i18nHtml] !== undefined ? dict[el.dataset.i18nHtml] : el.dataset.en;
    });
    document.querySelectorAll('[data-i18n-alt]').forEach(function (el) {
      var k = el.dataset.i18nAlt; if (!el.dataset.enAlt) el.dataset.enAlt = el.alt;
      el.alt = dict && dict[k] !== undefined ? dict[k] : el.dataset.enAlt;
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      var k = el.dataset.i18nAria; if (!el.dataset.enAria) el.dataset.enAria = el.getAttribute('aria-label') || '';
      el.setAttribute('aria-label', dict && dict[k] !== undefined ? dict[k] : el.dataset.enAria);
    });
    document.querySelectorAll('[data-lang]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.lang === lang)); });
    if (langSelect) langSelect.value = lang;
    // Links to our own pages (map, guide, privacy policy) keep the chosen language, also after a switch.
    document.querySelectorAll('a[data-keep-lang]').forEach(function (a) {
      var path = a.getAttribute('href').split('?')[0];
      a.setAttribute('href', lang === 'en' ? path : path + '?lang=' + lang);
    });
    if (!root.dataset.enTitle) root.dataset.enTitle = document.title;
    document.title = (dict && dict.doc_title) || root.dataset.enTitle;
    root.lang = lang;
    setTheme(root.dataset.theme || 'dark', lang);
  }

  function setTheme(mode, lang) {
    root.dataset.theme = mode;
    var bar = document.querySelector('meta[name=theme-color]');
    if (bar) bar.content = mode === 'dark' ? '#14171c' : '#f6f5f1';
    var b = document.getElementById('theme');
    if (b) {
      var k = mode === 'dark' ? 'theme_to_light' : 'theme_to_dark';
      var dict = T[lang || root.lang];
      b.setAttribute('aria-label', dict && dict[k] ? dict[k] : (mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'));
    }
  }

  function safe(fn) { try { return fn(); } catch (e) { return null; } }
  function pickLang() {
    var q = safe(function () { return new URLSearchParams(location.search).get('lang'); });
    if (LANGS.indexOf(q) >= 0) return q;
    var s = safe(function () { return localStorage.getItem('gr-lang'); });
    if (LANGS.indexOf(s) >= 0) return s;
    var nav = (navigator.languages || [navigator.language || 'en']);
    for (var i = 0; i < nav.length; i++) { var c = String(nav[i]).slice(0, 2).toLowerCase(); if (LANGS.indexOf(c) >= 0) return c; }
    return 'en';
  }

  function setLang(lang) {
    safe(function () { localStorage.setItem('gr-lang', lang); });
    var u = new URL(location.href);
    if (lang === 'en') u.searchParams.delete('lang'); else u.searchParams.set('lang', lang);
    history.replaceState(null, '', u.pathname + u.search + u.hash);
    apply(lang);
  }

  document.querySelectorAll('[data-lang]').forEach(function (b) {
    b.addEventListener('click', function () { setLang(b.dataset.lang); });
  });
  if (langSelect) langSelect.addEventListener('change', function () { setLang(langSelect.value); });
  var themeBtn = document.getElementById('theme');
  if (themeBtn) themeBtn.addEventListener('click', function () {
    var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    safe(function () { localStorage.setItem('gr-theme', next); });
    setTheme(next, root.lang);
  });
  apply(pickLang());
})();
