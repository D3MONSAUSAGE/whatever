import type { Locale } from "@/lib/i18n/locales";
import type { GuidePath } from "@/lib/seo";

export const GUIDE_PUBLISHED = "2026-12-28";
export const GUIDE_MODIFIED = "2026-12-28";

export type GuideImage = { src: string; alt: string; width: number; height: number; caption: string };

export type GuideStep = {
  number: string;
  title: string;
  body: string;
  bullets?: string[];
  image?: GuideImage;
  extraImages?: GuideImage[];
};

export type GuideUseCase = {
  badge: string;
  title: string;
  body: string;
};

export type GuideDeviceOption = {
  badge: string;
  title: string;
  when: string;
  how: string;
};

export type GuideCopy = {
  eyebrow: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  definition: string;
  heroCtaLabel: string;
  heroCtaHref: string;
  heroCtaNote: string;
  useCasesHeading?: string;
  useCasesIntro?: string;
  useCases?: GuideUseCase[];
  stepsHeading: string;
  stepsIntro: string;
  steps: GuideStep[];
  devicesHeading: string;
  devicesIntro: string;
  devices: GuideDeviceOption[];
  relatedHeading: string;
  relatedBody: string;
  relatedLinkLabel: string;
  relatedHref: GuidePath;
  finalTitle: string;
  finalBody: string;
  finalCtaLabel: string;
  finalCtaHref: string;
  heroImage: string;
};

export const GUIDES: Record<GuidePath, Record<Locale, GuideCopy>> = {
  "/guides/display-content-on-smart-tv": {
    en: {
      eyebrow: "Setup guide",
      metaTitle: "How to Display Content on a Smart TV for Your Business",
      metaDescription: "Learn how to display menus, promotions, schedules, and price lists on a Smart TV for your business using a TV browser, Google TV app, or Pekko Box.",
      h1: "How to Display Content on a Smart TV for Your Business",
      definition: "Pekko is digital signage software for businesses that turns a Smart TV or HDMI display into a live screen for promotions, schedules, price lists, menus, and announcements—updated in seconds from your phone or computer.",
      heroCtaLabel: "Start your 14-day free trial",
      heroCtaHref: "/signup",
      heroCtaNote: "14-day free trial · No credit card required · Up to 5 screens",
      useCasesHeading: "What businesses display on a Smart TV",
      useCasesIntro: "One simple setup works across storefronts, lobbies, waiting rooms, and counters. You can mix templates, photos, videos, PDFs, and PowerPoint slides in any playlist.",
      useCases: [
        {
          badge: "Retail",
          title: "In-store promotions & seasonal sales",
          body: "Highlight weekend discounts, new arrivals, and bundle deals near the register or front window, then swap slides in seconds when inventory changes.",
        },
        {
          badge: "Gyms & studios",
          title: "Class schedules & member announcements",
          body: "Show daily class times, coach notes, and membership reminders in the lobby, and schedule morning and evening playlists automatically.",
        },
        {
          badge: "Salons & barbershops",
          title: "Service menus & price lists",
          body: "Display haircut, color, and add-on pricing cleanly behind the front desk alongside before-and-after photos or product promos.",
        },
        {
          badge: "Restaurants & cafés",
          title: "Digital menu boards & daily specials",
          body: "Keep item prices and sold-out specials accurate across breakfast, lunch, and dinner without reprinting boards.",
        },
      ],
      stepsHeading: "How to get your business screen live in 3 steps",
      stepsIntro: "You never need to type or design anything with a TV remote. Build and publish from your phone or computer, and your TV stays in sync automatically.",
      steps: [
        {
          number: "01",
          title: "Create or upload your content",
          body: "Start from a built-in template or upload the files you already have. Pekko accepts photos, videos, PDFs, and PowerPoint (.pptx) presentations, converting each slide or page into ready-to-play screen content.",
          bullets: [
            "Upload JPG, PNG, MP4 videos, PDFs, or PowerPoint (.pptx) decks",
            "Combine slides into playlists and set how long each item stays on screen",
            "Schedule different playlists by time of day or day of the week",
          ],
          image: {
            src: "/marketing/guides-v2/gallery-en.webp",
            alt: "Pekko template gallery with business categories including restaurants, cafés, salons, retail stores, and gyms",
            width: 1200,
            height: 750,
            caption: "Choose a template for your business or upload your own content.",
          },
        },
        {
          number: "02",
          title: "Connect your Smart TV with a 6-digit code",
          body: "Open Pekko on your TV to display a large 6-digit pairing code. Then enter that code on your phone (Screens → Add screen) or on the web (My Screens → Add screen).",
          bullets: [
            "No password typing on the TV remote",
            "Works in a compatible Smart TV web browser, the native Google TV / Android TV app, or a Pekko Box",
            "Add one screen or pair multiple TVs across locations",
          ],
          image: {
            src: "/marketing/guides-v2/tv-pair-en.webp",
            alt: "Pekko TV app showing an example six-digit code for connecting the TV",
            width: 1200,
            height: 675,
            caption: "The TV app displays a six-digit pairing code.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/pair-web-en.webp",
            alt: "Add a screen panel in the Pekko web dashboard with fields for the TV code and screen name",
            width: 1200,
            height: 294,
            caption: "On the web, open My Screens and select Add screen.",
          }],
        },
        {
          number: "03",
          title: "Publish and update from anywhere",
          body: "Assign a board or playlist to your screen and click Publish. Your TV starts playing right away, and future edits from your phone or computer appear on screen in about 30 seconds.",
          bullets: [
            "See whether each screen is online and playing in real time",
            "Update one TV or push changes to a group of screens at once",
            "No USB sticks, ladders, or reprinting required",
          ],
          image: {
            src: "/marketing/guides-v2/phone-content-en.webp",
            alt: "Pekko phone app showing a content picker with images and playlists for a TV",
            width: 720,
            height: 679,
            caption: "Choose what to show from your phone.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/tv-play-en.webp",
            alt: "Pekko TV app playing a sample restaurant menu with dish names and prices",
            width: 1200,
            height: 675,
            caption: "After publishing, the TV plays your content automatically.",
          }],
        },
      ],
      devicesHeading: "Which TV setup works best for your screen?",
      devicesIntro: "Pekko supports three ways to connect a display, depending on the TV or monitor you already own.",
      devices: [
        {
          badge: "No extra hardware",
          title: "Compatible Smart TV web browser",
          when: "Best if you already have a Smart TV with a built-in web browser (tested on LG, Samsung, Vizio, and Insignia).",
          how: "Open the TV’s web browser and go to pekkotv.com/player. It displays a 6-digit pairing code right away.",
        },
        {
          badge: "Native TV app",
          title: "Google TV or Android TV (Google Play)",
          when: "Best if your TV or streaming stick runs Google TV or Android TV and you want a dedicated app on the home screen.",
          how: "Install Pekko from Google Play on the TV. On TVs, the app is player-only: it opens straight to the 6-digit code while you manage everything from your phone or computer.",
        },
        {
          badge: "Any HDMI screen",
          title: "Pekko Box for commercial monitors or older TVs",
          when: "Best if your display has an HDMI port but no compatible browser or Google TV built in.",
          how: "Plug a Pekko Box (an onn Google TV device running the Pekko TV app) into any HDMI port, connect to Wi-Fi, and pair with the same 6-digit code.",
        },
      ],
      relatedHeading: "Setting up a restaurant or café menu board?",
      relatedBody: "Read our step-by-step restaurant guide on choosing a menu template, editing items and prices, and replacing USB sticks.",
      relatedLinkLabel: "Read: How to Put a Menu on a Smart TV Without a USB Stick",
      relatedHref: "/guides/put-menu-on-smart-tv-without-usb",
      finalTitle: "Ready to put your business on screen?",
      finalBody: "Start your 14-day free trial with no credit card required and pair your first TV in minutes.",
      finalCtaLabel: "Start your 14-day free trial",
      finalCtaHref: "/signup",
      heroImage: "/marketing/guides-v2/gallery-en.webp",
    },
    es: {
      eyebrow: "Guía de configuración",
      metaTitle: "Cómo mostrar contenido en una Smart TV para tu negocio",
      metaDescription: "Aprende cómo mostrar menús, promociones, horarios y listas de precios en una Smart TV para tu negocio con navegador, app de Google TV o Pekko Box.",
      h1: "Cómo mostrar contenido en una Smart TV para tu negocio",
      definition: "Pekko es un software de señalización digital para negocios que convierte cualquier Smart TV o pantalla con HDMI en un tablero en vivo para promociones, horarios, listas de precios, menús y avisos, actualizado en segundos desde tu celular o computadora.",
      heroCtaLabel: "Empieza tu prueba gratis de 14 días",
      heroCtaHref: "/signup",
      heroCtaNote: "Prueba gratis de 14 días · Sin tarjeta de crédito · Hasta 5 pantallas",
      useCasesHeading: "Qué pueden mostrar distintos negocios en una Smart TV",
      useCasesIntro: "La misma configuración sirve para tiendas, recepciones, salas de espera y mostradores. Puedes combinar plantillas, fotos, videos, PDF y diapositivas de PowerPoint en una lista de reproducción.",
      useCases: [
        {
          badge: "Tiendas y comercio",
          title: "Promociones y descuentos de temporada",
          body: "Destaca ofertas de fin de semana, productos nuevos y paquetes cerca de la caja o en el escaparate, y cambia las pantallas en segundos cuando cambie tu inventario.",
        },
        {
          badge: "Gimnasios y estudios",
          title: "Horarios de clases y avisos para socios",
          body: "Muestra los horarios del día, avisos de entrenadores y recordatorios en recepción, con listas programadas para la mañana y la tarde.",
        },
        {
          badge: "Salones y barberías",
          title: "Listas de servicios y precios",
          body: "Presenta precios de cortes, color y tratamientos con claridad detrás del mostrador junto con fotos de trabajos o promociones de productos.",
        },
        {
          badge: "Restaurantes y cafés",
          title: "Menús digitales y especiales del día",
          body: "Mantén actualizados precios y platillos agotados en desayuno, comida y cena sin volver a imprimir carteles.",
        },
      ],
      stepsHeading: "Cómo poner tu pantalla en vivo en 3 pasos",
      stepsIntro: "Nunca tienes que escribir ni diseñar con el control remoto de la TV. Creas y publicas desde tu celular o computadora, y la pantalla se mantiene sincronizada sola.",
      steps: [
        {
          number: "01",
          title: "Crea o sube tu contenido",
          body: "Empieza con una plantilla o sube los archivos que ya tienes. Pekko acepta fotos, videos, PDF y presentaciones de PowerPoint (.pptx), convirtiendo cada página o diapositiva en contenido listo para tu pantalla.",
          bullets: [
            "Sube imágenes JPG/PNG, videos MP4, archivos PDF o presentaciones PowerPoint (.pptx)",
            "Organiza el contenido en listas de reproducción y define cuántos segundos dura cada pantalla",
            "Programa listas distintas según la hora del día o el día de la semana",
          ],
          image: {
            src: "/marketing/guides-v2/gallery-es.webp",
            alt: "Galería de plantillas de Pekko con categorías para restaurantes, cafeterías, salones, tiendas y gimnasios",
            width: 1200,
            height: 750,
            caption: "Elige una plantilla para tu negocio o sube tu propio contenido.",
          },
        },
        {
          number: "02",
          title: "Conecta tu Smart TV con un código de 6 dígitos",
          body: "Abre Pekko en tu TV para ver un código grande de 6 dígitos. Luego ingresa ese código en tu celular (Pantallas → Agregar pantalla) o en la web (Mis pantallas → Agregar pantalla).",
          bullets: [
            "Sin escribir contraseñas con el control remoto de la TV",
            "Funciona en el navegador de una Smart TV compatible, en la app nativa de Google TV / Android TV o con un Pekko Box",
            "Conecta una sola TV o varias pantallas en distintas sucursales",
          ],
          image: {
            src: "/marketing/guides-v2/tv-pair-es.webp",
            alt: "Aplicación de Pekko para TV mostrando un código de ejemplo de seis dígitos para conectar la TV",
            width: 1200,
            height: 675,
            caption: "La aplicación de la TV muestra un código de vinculación de seis dígitos.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/pair-web-es.webp",
            alt: "Panel Agregar una pantalla de Pekko en la web con campos para el código y el nombre de la TV",
            width: 1200,
            height: 293,
            caption: "En la web, abre Mis pantallas y selecciona Agregar pantalla.",
          }],
        },
        {
          number: "03",
          title: "Publica y actualiza desde cualquier lugar",
          body: "Asigna un diseño o lista de reproducción a tu pantalla y pulsa Publicar. Tu TV empieza a reproducirlo al instante, y cualquier cambio posterior desde tu celular o computadora aparece en unos 30 segundos.",
          bullets: [
            "Comprueba en tiempo real si cada pantalla está en línea y reproduciendo",
            "Actualiza una TV o envía cambios a un grupo de pantallas a la vez",
            "Sin memorias USB, escaleras ni gastos de reimpresión",
          ],
          image: {
            src: "/marketing/guides-v2/phone-content-es.webp",
            alt: "Aplicación móvil de Pekko mostrando imágenes y listas de reproducción para elegir el contenido de una TV",
            width: 720,
            height: 679,
            caption: "Elige qué mostrar desde tu celular.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/tv-play-es.webp",
            alt: "Aplicación de Pekko para TV reproduciendo un menú de ejemplo con platillos y precios",
            width: 1200,
            height: 675,
            caption: "Después de publicar, la TV reproduce tu contenido automáticamente.",
          }],
        },
      ],
      devicesHeading: "¿Qué opción de conexión te conviene según tu TV?",
      devicesIntro: "Pekko ofrece tres formas de conectar una pantalla según el televisor o monitor que ya tengas.",
      devices: [
        {
          badge: "Sin equipo extra",
          title: "Navegador web de una Smart TV compatible",
          when: "Ideal si ya tienes una Smart TV con navegador web integrado (probado en LG, Samsung, Vizio e Insignia).",
          how: "Abre el navegador de la TV y entra a pekkotv.com/player. Mostrará de inmediato tu código de 6 dígitos.",
        },
        {
          badge: "App nativa de TV",
          title: "Google TV o Android TV (Google Play)",
          when: "Ideal si tu TV o dispositivo usa Google TV o Android TV y prefieres abrir una app dedicada desde el inicio.",
          how: "Instala Pekko desde Google Play en tu TV. En TV la app es solo reproductor: abre directo en el código de 6 dígitos y tú administras todo desde tu celular o computadora.",
        },
        {
          badge: "Cualquier pantalla HDMI",
          title: "Pekko Box para monitores comerciales o TVs anteriores",
          when: "Ideal si tu pantalla tiene entrada HDMI pero no cuenta con un navegador compatible ni Google TV integrado.",
          how: "Conecta un Pekko Box (un dispositivo onn Google TV con la app de Pekko TV) al puerto HDMI, conéctalo al Wi-Fi y vincúlalo con el mismo código de 6 dígitos.",
        },
      ],
      relatedHeading: "¿Vas a configurar el menú de un restaurante o café?",
      relatedBody: "Lee nuestra guía paso a paso para elegir una plantilla de menú, editar platillos y precios, y dejar atrás las memorias USB.",
      relatedLinkLabel: "Leer: Cómo poner tu menú en una Smart TV sin usar USB",
      relatedHref: "/guides/put-menu-on-smart-tv-without-usb",
      finalTitle: "¿Listo para mostrar tu negocio en pantalla?",
      finalBody: "Empieza tu prueba gratis de 14 días sin tarjeta de crédito y conecta tu primera TV en minutos.",
      finalCtaLabel: "Empieza tu prueba gratis de 14 días",
      finalCtaHref: "/signup",
      heroImage: "/marketing/guides-v2/gallery-es.webp",
    },
  },

  "/guides/put-menu-on-smart-tv-without-usb": {
    en: {
      eyebrow: "Restaurant menu guide",
      metaTitle: "How to Put a Menu on a Smart TV Without a USB Stick",
      metaDescription: "Put a digital menu on your Smart TV without a USB stick. Pick a template, edit items and prices, pair your TV with a 6-digit code, and publish live.",
      h1: "How to Put a Menu on a Smart TV Without a USB Stick",
      definition: "A USB-free digital menu board is a live menu managed from your phone or computer and sent over Wi-Fi to your Smart TV—so restaurant and café owners can change prices, swap specials, or mark items sold out in about 30 seconds without touching a flash drive.",
      heroCtaLabel: "Create my free menu",
      heroCtaHref: "/create",
      heroCtaNote: "Try the real menu editor first · No account needed to start",
      stepsHeading: "4 steps to put your restaurant menu on a Smart TV",
      stepsIntro: "Skip exporting images onto a USB stick and climbing behind the counter every time a price changes. Here is the exact workflow in Pekko.",
      steps: [
        {
          number: "01",
          title: "Choose a menu template",
          body: "Open the Pekko menu gallery and pick a layout that fits your restaurant—tacos, café, BBQ, fast casual, brunch, bar, or a clean photo grid. There are 46 ready-to-use designs built to stay readable from across the counter.",
          bullets: [
            "Designed for TV screens in landscape or portrait",
            "Clear typography and spacing so customers can read prices fast",
            "Try templates in your browser before creating an account",
          ],
          image: {
            src: "/marketing/guides-v2/menu-gallery-en.webp",
            alt: "Pekko café templates for a coffee shop, bakery, and brunch restaurant, each with a Use this template button",
            width: 1200,
            height: 750,
            caption: "Filter the gallery and choose a template for your restaurant or café.",
          },
        },
        {
          number: "02",
          title: "Edit menu items, descriptions, and prices",
          body: "Replace the sample dishes with your own categories, item names, descriptions, and prices. Upload photos of your signature plates or drinks, and apply your brand colors and logo—no design software required.",
          bullets: [
            "See the live TV preview update as you type",
            "Update a single price or daily special anytime from your phone",
            "Already have a finished menu PDF or graphic? You can upload that too",
          ],
          image: {
            src: "/marketing/guides-v2/editor-en.webp",
            alt: "Pekko menu editor with editable coffee shop items and prices beside a live TV preview",
            width: 1200,
            height: 750,
            caption: "Edit your menu items and prices and watch the TV preview update.",
          },
        },
        {
          number: "03",
          title: "Connect your Smart TV",
          body: "Bring up Pekko on your restaurant TV to get a 6-digit pairing code. Enter that code in the Pekko phone app (Screens → Add screen) or in your web dashboard (My Screens → Add screen).",
          bullets: [
            "Compatible Smart TV browser: go to pekkotv.com/player",
            "Google TV / Android TV: install the native Pekko app from Google Play",
            "Older TV or commercial HDMI display: plug in a Pekko Box",
          ],
          image: {
            src: "/marketing/guides-v2/tv-pair-en.webp",
            alt: "Pekko TV app showing an example six-digit code for connecting the TV",
            width: 1200,
            height: 675,
            caption: "The TV app displays a six-digit pairing code.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/phone-pair-en.webp",
            alt: "Pekko phone app with the TV pairing code entered and the Pair button",
            width: 720,
            height: 881,
            caption: "In the phone app, enter the code and tap Pair.",
          }],
        },
        {
          number: "04",
          title: "Publish and switch menus automatically",
          body: "Click Publish to send your menu to one TV or multiple screens at once. Your menu updates in about 30 seconds, and you can schedule breakfast, lunch, and dinner boards to switch on their own.",
          bullets: [
            "No USB stick to unplug, re-save, or plug back in",
            "Schedule dayparts (breakfast, lunch, dinner, happy hour)",
            "Check online status for every TV from your phone",
          ],
          image: {
            src: "/marketing/guides-v2/phone-publish-en.webp",
            alt: "Pekko phone app confirmation screen for publishing a restaurant menu to the TV",
            width: 720,
            height: 468,
            caption: "Confirm Publish to TV to send your menu to the screen.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/tv-play-en.webp",
            alt: "Pekko TV app playing a sample restaurant menu with dish names and prices",
            width: 1200,
            height: 675,
            caption: "After publishing, the TV plays your content automatically.",
          }],
        },
      ],
      devicesHeading: "How Pekko connects to your restaurant TV",
      devicesIntro: "Whether you already mounted a Smart TV or have an older HDMI display behind the counter, you can run Pekko without a USB stick.",
      devices: [
        {
          badge: "TV web browser",
          title: "Compatible Smart TV browser",
          when: "Use this when your Smart TV has a built-in web browser (tested on LG, Samsung, Vizio, and Insignia).",
          how: "Open pekkotv.com/player on the TV browser to display your 6-digit pairing code—no extra hardware needed.",
        },
        {
          badge: "Google Play TV app",
          title: "Native Pekko app on Google TV / Android TV",
          when: "Use this on Google TV or Android TV sets and streaming boxes for a native app experience.",
          how: "Download Pekko from Google Play on the TV. It opens straight to the 6-digit pairing code and plays whatever you publish from your phone or computer.",
        },
        {
          badge: "Any HDMI display",
          title: "Pekko Box for non-smart or commercial displays",
          when: "Use this if your TV or monitor only has an HDMI input or its built-in browser isn’t compatible.",
          how: "Plug a Pekko Box (an onn Google TV device running the Pekko TV app) into HDMI and pair it with the same 6-digit code.",
        },
      ],
      relatedHeading: "Want to display more than menus?",
      relatedBody: "Pekko also runs retail promotions, gym schedules, salon price lists, and announcements across any business screen.",
      relatedLinkLabel: "Read: How to Display Content on a Smart TV for Your Business",
      relatedHref: "/guides/display-content-on-smart-tv",
      finalTitle: "Build your digital menu in minutes",
      finalBody: "Pick a template, enter your items and prices, and see how it looks on a TV—free to try with no credit card.",
      finalCtaLabel: "Create my free menu",
      finalCtaHref: "/create",
      heroImage: "/marketing/guides-v2/editor-en.webp",
    },
    es: {
      eyebrow: "Guía de menús para restaurantes",
      metaTitle: "Cómo poner tu menú en una Smart TV sin usar USB",
      metaDescription: "Pon tu menú digital en una Smart TV sin usar memoria USB. Elige una plantilla, edita platillos y precios, conecta tu TV con un código y publícalo.",
      h1: "Cómo poner tu menú en una Smart TV sin usar USB",
      definition: "Un menú digital sin USB es un menú en vivo que editas desde tu celular o computadora y envías por Wi-Fi a tu Smart TV, para que restaurantes y cafés puedan cambiar precios, actualizar especiales o marcar platillos agotados en unos 30 segundos sin tocar una memoria USB.",
      heroCtaLabel: "Crea tu menú gratis",
      heroCtaHref: "/es/create",
      heroCtaNote: "Prueba el editor real primero · Sin crear cuenta para empezar",
      stepsHeading: "4 pasos para poner el menú de tu restaurante en una Smart TV",
      stepsIntro: "Olvídate de exportar imágenes en una memoria USB y subirte detrás del mostrador cada vez que cambia un precio. Así funciona en Pekko.",
      steps: [
        {
          number: "01",
          title: "Elige una plantilla de menú",
          body: "Abre la galería de Pekko y elige un diseño pensado para tu negocio: tacos, café, barbacoa, comida rápida, brunch, bar o cuadrícula de fotos. Hay 46 diseños listos para leerse con claridad desde la fila.",
          bullets: [
            "Pensados para pantallas de TV en horizontal o vertical",
            "Tipografía y espacios claros para que tus clientes lean los precios rápido",
            "Prueba las plantillas en tu navegador antes de crear una cuenta",
          ],
          image: {
            src: "/marketing/guides-v2/menu-gallery-es.webp",
            alt: "Plantillas de Pekko para cafeterías, panaderías y restaurantes de brunch, cada una con el botón Usar esta plantilla",
            width: 1200,
            height: 750,
            caption: "Filtra la galería y elige una plantilla para tu restaurante o cafetería.",
          },
        },
        {
          number: "02",
          title: "Edita platillos, descripciones y precios",
          body: "Cambia los platillos de ejemplo por tus categorías, nombres, descripciones y precios reales. Sube fotos de tus especialidades o bebidas y usa los colores y logo de tu marca, sin programas de diseño.",
          bullets: [
            "Mira la vista previa de tu TV actualizarse mientras escribes",
            "Cambia un precio o especial del día en segundos desde tu celular",
            "¿Ya tienes un menú listo en PDF o imagen? También puedes subirlo",
          ],
          image: {
            src: "/marketing/guides-v2/editor-es.webp",
            alt: "Editor de menús de Pekko con productos y precios de una cafetería junto a la vista previa de la TV",
            width: 1200,
            height: 750,
            caption: "Edita los productos y precios y mira cómo se actualiza la vista previa de la TV.",
          },
        },
        {
          number: "03",
          title: "Conecta tu Smart TV",
          body: "Abre Pekko en la TV de tu restaurante para ver un código de 6 dígitos. Ingresa ese código en la app móvil de Pekko (Pantallas → Agregar pantalla) o en tu panel web (Mis pantallas → Agregar pantalla).",
          bullets: [
            "Navegador de Smart TV compatible: entra a pekkotv.com/player",
            "Google TV / Android TV: instala la app nativa de Pekko desde Google Play",
            "TV anterior o pantalla comercial HDMI: conecta un Pekko Box",
          ],
          image: {
            src: "/marketing/guides-v2/tv-pair-es.webp",
            alt: "Aplicación de Pekko para TV mostrando un código de ejemplo de seis dígitos para conectar la TV",
            width: 1200,
            height: 675,
            caption: "La aplicación de la TV muestra un código de vinculación de seis dígitos.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/phone-pair-es.webp",
            alt: "Aplicación móvil de Pekko con el código de la TV ingresado y el botón para vincularla",
            width: 720,
            height: 881,
            caption: "En la aplicación móvil, ingresa el código y vincula tu TV.",
          }],
        },
        {
          number: "04",
          title: "Publica y cambia tus menús automáticamente",
          body: "Pulsa Publicar para enviar tu menú a una TV o a varias pantallas a la vez. Tu menú se actualiza en unos 30 segundos, y puedes programar horarios de desayuno, comida y cena para que cambien solos.",
          bullets: [
            "Sin desconectar memorias USB ni volver a guardar archivos",
            "Programa horarios por turno (desayuno, comida, cena, promociones)",
            "Revisa desde tu celular que cada TV esté en línea y reproduciendo",
          ],
          image: {
            src: "/marketing/guides-v2/phone-publish-es.webp",
            alt: "Confirmación en la aplicación móvil de Pekko para publicar el menú de un restaurante en la TV",
            width: 720,
            height: 468,
            caption: "Confirma Publicar en la TV para enviar tu menú a la pantalla.",
          },
          extraImages: [{
            src: "/marketing/guides-v2/tv-play-es.webp",
            alt: "Aplicación de Pekko para TV reproduciendo un menú de ejemplo con platillos y precios",
            width: 1200,
            height: 675,
            caption: "Después de publicar, la TV reproduce tu contenido automáticamente.",
          }],
        },
      ],
      devicesHeading: "Cómo se conecta Pekko a la TV de tu restaurante",
      devicesIntro: "Tanto si ya tienes una Smart TV instalada como si usas un monitor HDMI detrás del mostrador, puedes mostrar tu menú sin USB.",
      devices: [
        {
          badge: "Navegador de TV",
          title: "Navegador web de una Smart TV compatible",
          when: "Úsalo si tu Smart TV tiene navegador web integrado (probado en LG, Samsung, Vizio e Insignia).",
          how: "Abre pekkotv.com/player en el navegador de la TV para ver tu código de 6 dígitos, sin hardware extra.",
        },
        {
          badge: "App de Google Play",
          title: "App nativa de Pekko en Google TV / Android TV",
          when: "Úsalo en televisores o reproductores con Google TV o Android TV para tener una app dedicada.",
          how: "Descarga Pekko desde Google Play en tu TV. Abre directo en el código de 6 dígitos y reproduce lo que publiques desde tu celular o computadora.",
        },
        {
          badge: "Cualquier pantalla HDMI",
          title: "Pekko Box para pantallas HDMI o sin navegador compatible",
          when: "Úsalo si tu TV o monitor solo tiene entrada HDMI o su navegador integrado no es compatible.",
          how: "Conecta un Pekko Box (un dispositivo onn Google TV con la app de Pekko TV) por HDMI y vincúlalo con el mismo código de 6 dígitos.",
        },
      ],
      relatedHeading: "¿Quieres mostrar más que menús en tus pantallas?",
      relatedBody: "Pekko también sirve para promociones en tiendas, horarios de gimnasios, listas de precios en salones y avisos en cualquier negocio.",
      relatedLinkLabel: "Leer: Cómo mostrar contenido en una Smart TV para tu negocio",
      relatedHref: "/guides/display-content-on-smart-tv",
      finalTitle: "Crea tu menú digital en minutos",
      finalBody: "Elige una plantilla, escribe tus platillos y precios, y mira cómo luce en una TV. Empieza gratis sin tarjeta de crédito.",
      finalCtaLabel: "Crea tu menú gratis",
      finalCtaHref: "/es/create",
      heroImage: "/marketing/guides-v2/editor-es.webp",
    },
  },
};
