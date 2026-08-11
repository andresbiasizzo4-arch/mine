/* =========================================================
   SERVERFINDER MC / MC INGOT BROWSER — script.js
   Autoria: TheDriftYT & MbororeCasique

   Datos: SERVERS ahora vive en servers.json (separado de la
   lógica, ver auditoría C6). Se carga con fetch() al iniciar.

   IMPORTANTE: por el uso de fetch() a un archivo local, este
   sitio necesita servirse desde un servidor HTTP real (Live
   Server, `python3 -m http.server`, GitHub Pages, Netlify...).
   Si abrís index.html con doble clic (protocolo file://), el
   navegador bloquea la carga de servers.json por CORS y la
   lista no va a aparecer.

   El estado en vivo (jugadores online) se consulta bajo demanda
   a la API pública y gratuita mcsrvstat.us (no requiere clave).
   No se fabrican cifras: si no se consulta, no se muestra número.

   Los LIKES sí persisten: se guardan en localStorage del
   navegador de cada visitante (ver sección 1, LIKES_STORAGE_KEY).
   ========================================================= */

(() => {
  "use strict";

  /* ---------------------------------------------------------
     1. ESTADO
     Los likes ahora persisten en localStorage del navegador de
     cada visitante (antes se perdían al recargar la página).

     Importante: esto guarda el apoyo de ESE visitante en SU
     dispositivo, no un contador global compartido entre todos
     los usuarios del sitio — eso requeriría un backend/base de
     datos propia, que este sitio (estático, sin servidor) no
     tiene. Si más adelante quieren un contador realmente
     compartido entre todos los visitantes, se puede conectar a
     un servicio como Supabase/Firebase o una API de contadores.
  --------------------------------------------------------- */
  let SERVERS = [];

  const LIKES_STORAGE_KEY = "mcIngotBrowser.likedServers";

  function loadLikedIds() {
    try {
      const raw = localStorage.getItem(LIKES_STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (err) {
      // localStorage puede fallar en navegación privada estricta (Safari);
      // en ese caso los likes simplemente no persisten, pero el botón sigue
      // funcionando durante la sesión.
      console.warn("No se pudieron leer los likes guardados:", err);
      return new Set();
    }
  }

  function saveLikedIds() {
    try {
      localStorage.setItem(LIKES_STORAGE_KEY, JSON.stringify([...state.likedIds]));
    } catch (err) {
      console.warn("No se pudieron guardar los likes:", err);
    }
  }

  const state = {
    likedIds: loadLikedIds(),
    statusCache: new Map(), // id -> { online, players, error, loading }
    filters: {
      search: "",
      edition: "todas",
      version: "todas",
      mode: "todas",
      sort: "az"
    }
  };

  /* ---------------------------------------------------------
     2. REFERENCIAS AL DOM
  --------------------------------------------------------- */
  const grid = document.getElementById("serverGrid");
  const emptyState = document.getElementById("emptyState");
  const resultsCount = document.getElementById("resultsCount");
  const toast = document.getElementById("toast");

  const searchInput = document.getElementById("search");
  const editionSelect = document.getElementById("edition");
  const versionSelect = document.getElementById("version");
  const gamemodeSelect = document.getElementById("gamemode");
  const sortSelect = document.getElementById("sort");
  const resetBtn = document.getElementById("resetBtn");

  /* ---------------------------------------------------------
     3. UTILIDAD: debounce
     (evita re-renderizar en cada tecla si la lista crece)
  --------------------------------------------------------- */
  function debounce(fn, delay) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  /* ---------------------------------------------------------
     4. CARGA DE DATOS
  --------------------------------------------------------- */
  async function loadServers() {
    resultsCount.textContent = "Cargando servidores...";
    try {
      const res = await fetch("servers.json");
      if (!res.ok) throw new Error("No se pudo leer servers.json");
      SERVERS = await res.json();
    } catch (err) {
      SERVERS = [];
      resultsCount.textContent = "No se pudieron cargar los servidores.";
      emptyState.hidden = false;
      emptyState.innerHTML = `
        <span class="empty-state__icon" aria-hidden="true">✖</span>
        No se pudo cargar <code>servers.json</code>. Si abriste este archivo con
        doble clic, el navegador bloquea esa carga: probá servirlo con un
        servidor local (ej. Live Server o <code>python3 -m http.server</code>).`;
      console.error(err);
    }
  }

  /* ---------------------------------------------------------
     5. INICIALIZAR SELECTS DE VERSIÓN Y MODALIDAD
     (se generan automáticamente a partir de los datos reales)
  --------------------------------------------------------- */
  function populateSelectOptions() {
    const versions = [...new Set(SERVERS.map(s => s.version))].sort();
    const modes = [...new Set(SERVERS.flatMap(s => s.modes))].sort();

    versions.forEach(v => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      versionSelect.appendChild(opt);
    });

    modes.forEach(m => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      gamemodeSelect.appendChild(opt);
    });
  }

  /* ---------------------------------------------------------
     6. LÓGICA DE FILTRADO Y ORDEN
  --------------------------------------------------------- */
  function getFilteredServers() {
    const { search, edition, version, mode, sort } = state.filters;

    let result = SERVERS.filter(server => {
      const matchesSearch =
        !search ||
        server.name.toLowerCase().includes(search) ||
        server.ip.toLowerCase().includes(search);

      const matchesEdition = edition === "todas" || server.editions.includes(edition);
      const matchesVersion = version === "todas" || server.version === version;
      const matchesMode = mode === "todas" || server.modes.includes(mode);

      return matchesSearch && matchesEdition && matchesVersion && matchesMode;
    });

    result = result.sort((a, b) => {
      if (sort === "likes") {
        const likesA = a.likes + (state.likedIds.has(a.id) ? 1 : 0);
        const likesB = b.likes + (state.likedIds.has(b.id) ? 1 : 0);
        return likesB - likesA;
      }
      if (sort === "players") {
        const pa = state.statusCache.get(a.id)?.players?.online ?? -1;
        const pb = state.statusCache.get(b.id)?.players?.online ?? -1;
        return pb - pa;
      }
      return a.name.localeCompare(b.name);
    });

    return result;
  }

  /* ---------------------------------------------------------
     7. RENDERIZADO DE CARTAS
  --------------------------------------------------------- */
  function editionTagClass(edition) {
    return edition === "Java" ? "tag--edition-java" : "tag--edition-bedrock";
  }

  function statusHTML(server) {
    const cached = state.statusCache.get(server.id);

    if (!cached) {
      return `
        <button class="btn btn--status" type="button" data-action="status" data-id="${server.id}">
          🔍 Consultar estado en vivo
        </button>`;
    }

    if (cached.loading) {
      return `
        <button class="btn btn--status" type="button" disabled aria-disabled="true">
          Consultando servidor...
        </button>`;
    }

    if (cached.error || !cached.online) {
      return `
        <p class="server-card__status server-card__status--offline">🔴 Sin conexión / no disponible</p>
        <button class="btn btn--status btn--status--sm" type="button" data-action="status" data-id="${server.id}">↻ Reintentar</button>`;
    }

    const online = cached.players?.online ?? "?";
    const max = cached.players?.max ?? "?";
    return `<p class="server-card__status server-card__status--online">🟢 Online — ${online}/${max} jugadores</p>`;
  }

  function createServerCard(server) {
    const card = document.createElement("article");
    card.className = "server-card";
    card.dataset.id = server.id;

    const liked = state.likedIds.has(server.id);
    const likeCount = server.likes + (liked ? 1 : 0);

    card.innerHTML = `
      <div class="server-card__top">
        <img class="server-card__icon" src="server-icon.png" alt="" width="46" height="46" loading="lazy">
        <div class="server-card__title">
          <h3 class="server-card__name">${server.name}</h3>
          <p class="server-card__ip">${server.ip}</p>
        </div>
      </div>

      <p class="server-card__desc">${server.desc}</p>

      <div class="server-card__tags">
        ${server.editions.map(e => `<span class="tag ${editionTagClass(e)}">${e}</span>`).join("")}
        <span class="tag tag--version">${server.version}</span>
        ${server.modes.map(m => `<span class="tag tag--mode">${m}</span>`).join("")}
      </div>

      <div class="server-card__status-wrap" data-status-wrap>
        ${statusHTML(server)}
      </div>

      <div class="server-card__actions">
        <button class="btn btn--like" type="button" data-liked="${liked}" data-action="like" aria-pressed="${liked}">
          <span class="gem" aria-hidden="true">💚</span>
          <span class="like-count">${likeCount}</span>
        </button>
        <button class="btn btn--copy" type="button" data-action="copy" data-ip="${server.ip}">
          Copiar IP
        </button>
      </div>
    `;

    return card;
  }

  function renderServers() {
    const filtered = getFilteredServers();

    grid.innerHTML = "";
    filtered.forEach(server => grid.appendChild(createServerCard(server)));

    const total = filtered.length;
    resultsCount.textContent = total === 1
      ? "1 servidor encontrado"
      : `${total} servidores encontrados`;

    emptyState.hidden = total !== 0;
    grid.hidden = total === 0;
  }

  /* ---------------------------------------------------------
     8. ESTADO EN VIVO (API pública mcsrvstat.us, sin clave)
  --------------------------------------------------------- */
  async function fetchServerStatus(server) {
    // Evita disparar una segunda consulta mientras la anterior sigue en curso
    const current = state.statusCache.get(server.id);
    if (current?.loading) return;

    state.statusCache.set(server.id, { loading: true });
    updateCardStatus(server.id);

    const isBedrockOnly = server.editions.length === 1 && server.editions[0] === "Bedrock";
    const endpoint = isBedrockOnly
      ? `https://api.mcsrvstat.us/bedrock/3/${encodeURIComponent(server.ip)}`
      : `https://api.mcsrvstat.us/3/${encodeURIComponent(server.ip)}`;

    try {
      const res = await fetch(endpoint);
      if (!res.ok) throw new Error("Respuesta no válida");
      const data = await res.json();

      state.statusCache.set(server.id, {
        loading: false,
        online: Boolean(data.online),
        players: data.players || null
      });
    } catch (err) {
      state.statusCache.set(server.id, { loading: false, error: true });
    }

    updateCardStatus(server.id);
  }

  function updateCardStatus(serverId) {
    const card = grid.querySelector(`.server-card[data-id="${serverId}"]`);
    if (!card) return;
    const wrap = card.querySelector("[data-status-wrap]");
    const server = SERVERS.find(s => s.id === serverId);
    if (wrap && server) wrap.innerHTML = statusHTML(server);
  }

  /* ---------------------------------------------------------
     9. TOAST DE NOTIFICACIÓN
  --------------------------------------------------------- */
  let toastTimeout = null;
  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("toast--show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      toast.classList.remove("toast--show");
    }, 2200);
  }

  /* ---------------------------------------------------------
     10. SONIDO AL ABRIR LOS FILTROS (simula abrir un cofre)

     Los <select> nativos del navegador NO tienen un evento
     estándar de "se abrió el desplegable" (no existe algo así
     como 'onopen' entre navegadores). La mejor aproximación
     multiplataforma es:
       - 'mousedown': se dispara justo antes de que el
         desplegable se abra al hacer clic.
       - 'keydown' con Enter/Espacio/flechas: cubre a quien
         navega y abre el select con el teclado.
     No es 100% perfecto (en algún navegador puntual podría
     sonar aunque el usuario cancele sin llegar a abrirlo), pero
     es el disparador más cercano posible sin reconstruir los
     selects como componentes custom.
  --------------------------------------------------------- */
  const chestSound = new Audio("chest-open.wav");
  chestSound.volume = 0.5;
  chestSound.preload = "auto";

  function playChestSound() {
    try {
      chestSound.currentTime = 0;
      chestSound.play().catch(() => {
        // Algunos navegadores bloquean el audio si todavía no hubo
        // ninguna interacción del usuario en la página; se ignora.
      });
    } catch (err) {
      // no-op: el sonido es un extra, no debe romper el filtro si falla
    }
  }

  function attachChestSoundToSelects() {
    const openKeys = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);
    [editionSelect, versionSelect, gamemodeSelect, sortSelect].forEach(select => {
      select.addEventListener("mousedown", playChestSound);
      select.addEventListener("keydown", e => {
        if (openKeys.has(e.key)) playChestSound();
      });
    });
  }

  /* ---------------------------------------------------------
     11. EVENTOS
  --------------------------------------------------------- */
  function attachFilterEvents() {
    const onSearch = debounce(value => {
      state.filters.search = value.trim().toLowerCase();
      renderServers();
    }, 150);

    searchInput.addEventListener("input", e => onSearch(e.target.value));

    attachChestSoundToSelects();

    editionSelect.addEventListener("change", e => {
      state.filters.edition = e.target.value;
      renderServers();
    });

    versionSelect.addEventListener("change", e => {
      state.filters.version = e.target.value;
      renderServers();
    });

    gamemodeSelect.addEventListener("change", e => {
      state.filters.mode = e.target.value;
      renderServers();
    });

    sortSelect.addEventListener("change", e => {
      state.filters.sort = e.target.value;
      renderServers();
    });

    resetBtn.addEventListener("click", () => {
      state.filters = { search: "", edition: "todas", version: "todas", mode: "todas", sort: "az" };
      searchInput.value = "";
      editionSelect.value = "todas";
      versionSelect.value = "todas";
      gamemodeSelect.value = "todas";
      sortSelect.value = "az";
      renderServers();
      showToast("Filtros reiniciados");
    });
  }

  function attachGridEvents() {
    grid.addEventListener("click", async e => {
      const button = e.target.closest("button[data-action]");
      if (!button || button.disabled) return;

      const card = e.target.closest(".server-card");
      const serverId = card?.dataset.id;
      const server = SERVERS.find(s => s.id === serverId);
      if (!server) return;

      if (button.dataset.action === "like") {
        if (state.likedIds.has(serverId)) {
          state.likedIds.delete(serverId);
          showToast(`Le quitaste tu apoyo a ${server.name}`);
        } else {
          state.likedIds.add(serverId);
          showToast(`💚 ¡Le diste like a ${server.name}!`);
        }
        saveLikedIds();
        renderServers();
        return;
      }

      if (button.dataset.action === "copy") {
        const ip = button.dataset.ip;
        try {
          await navigator.clipboard.writeText(ip);
          showToast(`IP copiada: ${ip}`);
        } catch (err) {
          showToast("No se pudo copiar la IP");
        }
        return;
      }

      if (button.dataset.action === "status") {
        fetchServerStatus(server);
      }
    });
  }

  /* ---------------------------------------------------------
     12. INICIO
  --------------------------------------------------------- */
  async function init() {
    attachFilterEvents();
    attachGridEvents();
    await loadServers();
    if (SERVERS.length) {
      populateSelectOptions();
      renderServers();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
