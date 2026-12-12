'use strict';

(() => {
  const state = {
    series: null,
    titles: [],
    allItems: [],
    libraryStats: null,
    mediaSource: null,
    episodes: [],
    dirFilter: 'all',
    dirSearch: '',
    currentRoute: window.location.pathname || '/',
    userState: {
      progress: {},
      watchlist: [],
      bookmarks: {},
      reviews: [],
      preferences: {
        theme: 'cinema-dark',
        autoplayNext: true,
        preferredMime: 'audio-fix',
        preferredQuality: 'auto',
      },
    },
    activeTab: 'episodes',
    filter: 'all',
    searchQuery: '',
    sortBy: 'ep-asc',
    viewMode: 'grid',
    spotlightIdx: 0,
    currentEpisode: null,
    streamOffset: 0,
    activeSubMode: 'off',
    autoStallCap: null,
    stallTimestamps: [],
    selectedStars: 5,
    reelTimer: null,
    reelIdx: 0,
    nextTimer: null,
    progressSaveTimer: null,
    partySource: null,
    partyRoom: null,
    applyingRemoteSync: false,
    lanUrls: [],
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || '').replace(/[<>&"']/g, (ch) => ({
      '<': '&lt;',
      '>': '&gt;',
      '&': '&amp;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const s = Math.floor(sec);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
  }

  function toast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    $('toastStack').appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function getApiBase() {
    const params = new URLSearchParams(window.location.search);
    const qServer = params.get('server');
    if (qServer) {
      const cleaned = qServer.replace(/\/+$/, '');
      localStorage.setItem('movieweb_server_url', cleaned);
      return cleaned;
    }
    return (localStorage.getItem('movieweb_server_url') || '').replace(/\/+$/, '');
  }

  function apiUrl(path) {
    if (/^https?:\/\//i.test(path)) return path;
    const base = getApiBase();
    return base ? `${base}${path}` : path;
  }

  async function api(url, options = {}) {
    const res = await fetch(apiUrl(url), {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      throw new Error('Static preview mode: Node.js backend API is not connected.');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function applyTheme(themeName) {
    document.documentElement.setAttribute('data-theme', themeName);
    document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themePick === themeName);
    });
  }

  // -------------------- INITIALIZATION --------------------
  async function init() {
    $('heroArtLayer').innerHTML = window.PhuleraArt.generateHeroArtwork();
    $('dirHeroArtLayer').innerHTML = window.PhuleraArt.generateHeroArtwork();
    bindNavigation();
    bindDirectoryControls();
    bindToolbar();
    bindPlayerControls();
    bindModals();
    bindReviews();
    bindWatchParty();
    bindShortcuts();

    window.addEventListener('popstate', () => {
      applyRoute(window.location.pathname || '/');
    });

    await loadLibrary();
    applyRoute(window.location.pathname || '/');
    loadHealth();
  }

  async function loadLibrary() {
    try {
      let data;
      try {
        data = await api('/api/library');
        state.staticMode = false;
      } catch {
        const staticRes = await fetch('/data/library.json');
        if (!staticRes.ok) throw new Error('Unable to load library metadata.');
        data = await staticRes.json();
        state.staticMode = true;
      }

      state.titles = data.titles || [];
      state.allItems = data.allItems || data.episodes || [];
      state.libraryStats = data.libraryStats || null;
      state.series = data.series;
      state.mediaSource = data.mediaSource;
      state.episodes = data.episodes || [];
      state.userState = data.userState || state.userState;

      applyTheme(state.userState.preferences?.theme || 'cinema-dark');
      $('autoplayToggle').checked = state.userState.preferences?.autoplayNext !== false;
      $('mimeSelect').value = state.userState.preferences?.preferredMime || 'audio-fix';
      $('qualitySelect').value = state.userState.preferences?.preferredQuality || 'auto';
      updateAutoQualityLabel();

      renderDirectory();
      renderWatchedDirs();
      renderHero();
      renderSpotlight();
      renderContinueWatching();
      renderEpisodes();
      renderCast();
      renderSpecs();
      renderReviews();
      populateReviewEpisodeOptions();
    } catch (err) {
      toast(`Failed to load library: ${err.message}`);
    }
  }

  // -------------------- PAGE ROUTING & DIRECTORY --------------------
  function navigateTo(routePath, replace = false) {
    const clean = routePath || '/';
    if (window.location.pathname !== clean) {
      if (replace) window.history.replaceState({}, '', clean);
      else window.history.pushState({}, '', clean);
    }
    applyRoute(clean);
  }

  function applyRoute(rawPath) {
    const clean = (rawPath || '/').replace(/\/+$/, '') || '/';
    state.currentRoute = clean;

    if (clean === '/' || clean === '/library') {
      if (!$('playerModal').classList.contains('hidden')) {
        closePlayer(true);
      }
      $('homeDirectoryView').classList.remove('hidden');
      $('detailPageView').classList.add('hidden');
      $('navDirectoryLinks').classList.remove('hidden');
      $('navDetailLinks').classList.add('hidden');
      document.title = 'Movie Stream — Movies & Series Directory';
      renderDirectory();
      return;
    }

    // Check if path matches an episode or movie route directly
    const matchedEp = state.allItems.find(
      (item) => item.routePath && item.routePath.toLowerCase() === clean.toLowerCase()
    );

    if (matchedEp) {
      const parentTitle =
        state.titles.find((t) => t.id === matchedEp.titleId) || state.titles[0];
      if (parentTitle) activateTitleDetail(parentTitle);
      openPlayer(matchedEp.id, { skipHistoryPush: true });
      return;
    }

    // Check if path matches a title or /<slug>/seasonN
    const matchedTitle = state.titles.find((t) => {
      const base = `/${t.slug}`.toLowerCase();
      const full = (t.routePath || '').toLowerCase();
      return clean.toLowerCase() === base || clean.toLowerCase() === full;
    });

    if (matchedTitle) {
      if (!$('playerModal').classList.contains('hidden')) {
        closePlayer(true);
      }
      activateTitleDetail(matchedTitle);
      return;
    }

    // Fallback to home directory
    $('homeDirectoryView').classList.remove('hidden');
    $('detailPageView').classList.add('hidden');
    $('navDirectoryLinks').classList.remove('hidden');
    $('navDetailLinks').classList.add('hidden');
    renderDirectory();
  }

  function activateTitleDetail(titleObj) {
    state.series = titleObj;
    state.episodes = titleObj.episodes || [];
    state.spotlightIdx = 0;

    $('homeDirectoryView').classList.add('hidden');
    $('detailPageView').classList.remove('hidden');
    $('navDirectoryLinks').classList.add('hidden');
    $('navDetailLinks').classList.remove('hidden');

    $('crumbTitleName').textContent = titleObj.title;
    $('crumbRoutePath').textContent = titleObj.routePath || `/${titleObj.slug}`;
    document.title = `${titleObj.title} — Movie Stream`;

    renderHero();
    renderSpotlight();
    renderContinueWatching();
    renderEpisodes();
    renderCast();
    renderSpecs();
    populateReviewEpisodeOptions();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderDirectory() {
    const stats = state.libraryStats || {};
    const seriesCount = state.titles.filter((t) => t.type === 'series').length;
    const movieCount = state.titles.filter((t) => t.type === 'movie').length;
    $('dirStatsBadge').textContent = movieCount
      ? `${seriesCount} SERIES • ${movieCount} MOVIES`
      : `${seriesCount} SERIES • ${stats.totalItems || 0} EPISODES`;

    const featured = state.titles[0];
    if (featured) {
      $('dirFeaturedPlayBtn').textContent = `▶ Watch ${featured.title}`;
      $('dirFeaturedPlayBtn').onclick = () => navigateTo(featured.routePath);
    }

    // Continue watching across all titles
    const cwItems = state.allItems
      .map((ep) => ({ ep, prog: state.userState.progress[ep.id] }))
      .filter((x) => x.prog && x.prog.currentTime > 3)
      .sort((a, b) => new Date(b.prog.updatedAt || 0) - new Date(a.prog.updatedAt || 0));

    const dirCwSec = $('dirContinueSection');
    const dirCwGrid = $('dirContinueGrid');
    if (!cwItems.length) {
      dirCwSec.classList.add('hidden');
    } else {
      dirCwSec.classList.remove('hidden');
      dirCwGrid.innerHTML = cwItems
        .map(
          ({ ep, prog }) => `
          <div class="continue-card" data-dir-play="${ep.id}">
            <div class="continue-top">
              <span class="badge badge-gold">${escapeHtml(ep.titleName || ep.code)}</span>
              <span class="badge badge-mono">${prog.completed ? 'Completed' : `${Math.round(prog.percent || 0)}%`}</span>
            </div>
            <strong>${escapeHtml(ep.code)}: ${escapeHtml(ep.title)}</strong>
            <small class="muted">${formatTime(prog.currentTime)} / ${ep.durationFormatted}</small>
            <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, prog.percent || 0)}%"></div></div>
          </div>
        `
        )
        .join('');
      dirCwGrid.querySelectorAll('[data-dir-play]').forEach((card) => {
        card.addEventListener('click', () => {
          const item = state.allItems.find((e) => e.id === card.dataset.dirPlay);
          if (item?.routePath) navigateTo(item.routePath);
        });
      });
    }

    const q = state.dirSearch.trim().toLowerCase();
    const filtered = state.titles.filter((t) => {
      if (state.dirFilter !== 'all' && t.type !== state.dirFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.tagline || '').toLowerCase().includes(q) ||
        (t.genres || []).some((g) => g.toLowerCase().includes(q))
      );
    });

    const grid = $('titlesDirectoryGrid');
    if (!filtered.length) {
      grid.innerHTML = `<div class="metric-card"><strong>No matching titles found</strong><p class="muted">Try clearing your search or checking your media folders in Settings.</p></div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((t) => {
        const coverEp = t.episodes?.[0] || {
          code: t.type === 'series' ? `S0${t.seasonNumber || 1}` : 'MOVIE',
          title: t.title,
          motif: t.motif || 'twilight-stars',
          palette: t.palette || ['#f5a623', '#064e3b', '#090b0e'],
        };
        const firstPlayable = t.episodes?.[0];
        return `
          <article class="title-card" data-open-route="${escapeHtml(t.routePath)}" tabindex="0" role="link" aria-label="Open ${escapeHtml(t.title)}">
            <div class="title-card-art">
              ${window.PhuleraArt.generateEpisodeArt({ ...coverEp, title: t.title, code: t.type === 'series' ? `SERIES • SEASON ${t.seasonNumber || 1}` : 'FEATURE FILM' })}
              <div class="title-card-overlay">
                <div class="ep-top-pills">
                  <span class="badge badge-gold">${t.type === 'series' ? `${t.availableEpisodes} EPISODES` : 'FEATURE'}</span>
                  <span class="badge badge-emerald">4K UHD</span>
                </div>
                <div class="ep-bottom-meta">
                  <span>★ ${t.rating || '9.0'} • ${t.releaseYear || 2026}</span>
                  <span>${t.totalDurationFormatted || ''}</span>
                </div>
              </div>
              ${
                firstPlayable
                  ? `<button type="button" class="title-quick-play" data-quick-play="${escapeHtml(firstPlayable.routePath)}" title="Play ${escapeHtml(t.title)}">▶</button>`
                  : ''
              }
            </div>
            <div class="title-card-body">
              <div class="title-card-head">
                <h3>${escapeHtml(t.title)}</h3>
                <span class="title-meta-sub">${t.type === 'series' ? `Season ${t.seasonNumber || 1}` : 'Movie'}</span>
              </div>
              <p class="ep-synopsis">${escapeHtml(t.tagline || t.synopsis || '')}</p>
              <div class="ep-tags">
                ${(t.genres || []).slice(0, 4).map((g) => `<span class="ep-tag">${escapeHtml(g)}</span>`).join('')}
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-open-route]').forEach((card) => {
      card.addEventListener('click', () => navigateTo(card.dataset.openRoute));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          navigateTo(card.dataset.openRoute);
        }
      });
    });

    grid.querySelectorAll('[data-quick-play]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        navigateTo(btn.dataset.quickPlay);
      });
    });
  }

  function renderWatchedDirs() {
    const dirs = state.mediaSource?.directories || [];
    $('watchedDirsList').innerHTML = dirs
      .map(
        (d) => `
        <div class="watched-dir-item">
          <span>${d.accessible ? '🟢' : '🔴'} ${escapeHtml(d.path)}</span>
          <button type="button" class="btn-link" data-rem-dir="${escapeHtml(d.path)}">Remove</button>
        </div>
      `
      )
      .join('');
    $('watchedDirsList').querySelectorAll('[data-rem-dir]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api('/api/settings/remove-dir', {
          method: 'POST',
          body: JSON.stringify({ dir: btn.dataset.remDir }),
        });
        await loadLibrary();
        applyRoute(state.currentRoute);
        toast('Removed media folder');
      });
    });
  }

  function bindDirectoryControls() {
    $('brandHomeLink').addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo('/');
    });
    $('navHomeBtn').addEventListener('click', () => navigateTo('/'));
    $('navBackLibraryBtn').addEventListener('click', () => navigateTo('/'));
    $('crumbBackBtn').addEventListener('click', () => navigateTo('/'));

    document.querySelectorAll('[data-nav-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const filterVal = btn.dataset.navFilter;
        state.dirFilter = filterVal;
        document.querySelectorAll('[data-nav-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('[data-dir-filter]').forEach((c) => c.classList.toggle('active', c.dataset.dirFilter === filterVal));
        renderDirectory();
      });
    });

    $('dirRescanBtn').addEventListener('click', async () => {
      await api('/api/rescan', { method: 'POST' });
      await loadLibrary();
      applyRoute(state.currentRoute);
      toast('Library refreshed');
    });

    $('dirSearchInput').addEventListener('input', (e) => {
      state.dirSearch = e.target.value;
      renderDirectory();
    });

    document.querySelectorAll('[data-dir-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.dirFilter = chip.dataset.dirFilter;
        document.querySelectorAll('[data-dir-filter]').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        document.querySelectorAll('[data-nav-filter]').forEach((b) => b.classList.toggle('active', b.dataset.navFilter === state.dirFilter));
        renderDirectory();
      });
    });
  }

  async function loadHealth() {
    try {
      const health = await api('/api/health');
      state.lanUrls = health.urls || [];
      renderLanUrls();
    } catch {
      // Non-critical
    }
  }

  // -------------------- RENDER: HERO & SPOTLIGHT --------------------
  function renderHero() {
    const s = state.series;
    const ms = state.mediaSource;
    if (!s) return;

    $('heroTitle').textContent = s.title;
    $('heroHindi').textContent = s.hindiTitle
      ? `${s.hindiTitle} • SEASON ${s.seasonNumber || 1}`
      : (s.type === 'movie' ? 'LOCAL MOVIE / CLIP' : `SEASON ${s.seasonNumber || 1}`);
    $('heroTagline').textContent = s.tagline || '';
    $('heroSynopsis').textContent = s.synopsis || '';
    $('heroRating').textContent = s.rating || '9.0';
    $('heroEpSummary').textContent =
      s.type === 'movie' ? '1 Feature / Clip' : `${s.availableEpisodes}/${s.totalEpisodes} Episodes Linked`;
    $('heroTotalDuration').textContent = `${s.totalDurationFormatted} Total`;
    $('heroTotalSize').textContent = `${s.totalSizeFormatted}`;
    $('specsDirCode').textContent = s.sourceDir || ms?.activeDir || '';
    $('mediaDirInput').value = '';
    $('navEpCount').textContent = s.availableEpisodes;

    const dot = $('mediaStatusDot');
    const txt = $('mediaStatusText');
    if (state.staticMode) {
      dot.className = 'status-dot';
      txt.textContent = 'Preview Mode';
      $('mediaDirStatusMsg').textContent = ms?.error || 'Static Cloudflare preview';
    } else if (ms?.accessible && s.availableEpisodes > 0) {
      dot.className = 'status-dot ok';
      txt.textContent = `${s.availableEpisodes}/${s.totalEpisodes} 4K Linked`;
      $('mediaDirStatusMsg').textContent = `Connected: ${ms.activeDir}`;
    } else {
      dot.className = 'status-dot err';
      txt.textContent = 'Folder Offline';
      $('mediaDirStatusMsg').textContent = ms?.error || 'Could not locate episode files.';
    }

    // Resume CTA logic
    const resumeEp = getMostRecentInProgressEpisode() || state.episodes[0];
    if (resumeEp) {
      const prog = state.userState.progress[resumeEp.id];
      $('heroPlayLabel').textContent =
        prog && prog.currentTime > 10 && !prog.completed
          ? `Resume ${resumeEp.code}: ${resumeEp.title} (${formatTime(prog.currentTime)})`
          : `Watch ${resumeEp.code}: ${resumeEp.title}`;
      $('heroPlayBtn').onclick = () => openPlayer(resumeEp.id);
    }

    const inList = state.userState.watchlist.includes(s.id);
    $('heroWatchlistIcon').textContent = inList ? '✓' : '＋';
    $('heroWatchlistLabel').textContent = inList ? 'In My List' : 'My List';
  }

  function getMostRecentInProgressEpisode() {
    const entries = Object.entries(state.userState.progress || {});
    if (!entries.length) return null;
    entries.sort((a, b) => new Date(b[1].updatedAt || 0) - new Date(a[1].updatedAt || 0));
    const topId = entries[0][0];
    return state.episodes.find((ep) => ep.id === topId) || null;
  }

  function renderSpotlight() {
    const ep = state.episodes[state.spotlightIdx];
    if (!ep) return;
    $('spotlightCode').textContent = ep.code;
    $('spotlightTitle').textContent = ep.title;
    $('spotlightDur').textContent = ep.durationFormatted;
    $('spotlightQuote').textContent = ep.previewQuote;
    $('spotlightCanvas').innerHTML = window.PhuleraArt.generateEpisodeArt(ep);
    $('spotlightPlay').onclick = () => openPlayer(ep.id);
  }

  // -------------------- RENDER: CONTINUE WATCHING --------------------
  function renderContinueWatching() {
    const items = state.episodes
      .map((ep) => ({ ep, prog: state.userState.progress[ep.id] }))
      .filter((x) => x.prog && x.prog.currentTime > 3)
      .sort((a, b) => new Date(b.prog.updatedAt || 0) - new Date(a.prog.updatedAt || 0));

    const sec = $('continueSection');
    const grid = $('continueGrid');
    if (!items.length) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');
    grid.innerHTML = items
      .map(
        ({ ep, prog }) => `
        <div class="continue-card" data-play-id="${ep.id}">
          <div class="continue-top">
            <span class="badge badge-gold">${ep.code}</span>
            <span class="badge badge-mono">${prog.completed ? 'Completed' : `${Math.round(prog.percent || 0)}%`}</span>
          </div>
          <strong>${escapeHtml(ep.title)}</strong>
          <small class="muted">${formatTime(prog.currentTime)} / ${ep.durationFormatted}</small>
          <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, prog.percent || 0)}%"></div></div>
        </div>
      `
      )
      .join('');

    grid.querySelectorAll('[data-play-id]').forEach((card) => {
      card.addEventListener('click', () => openPlayer(card.dataset.playId));
    });
  }

  // -------------------- RENDER: EPISODES --------------------
  function getFilteredEpisodes() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = state.episodes.filter((ep) => {
      const prog = state.userState.progress[ep.id];
      const inWatchlist = state.userState.watchlist.includes(ep.id);
      if (state.filter === 'unwatched' && prog && prog.currentTime > 10) return false;
      if (state.filter === 'inprogress' && (!prog || prog.currentTime <= 10 || prog.completed)) return false;
      if (state.filter === 'completed' && (!prog || !prog.completed)) return false;
      if (state.filter === 'watchlist' && !inWatchlist) return false;

      if (!q) return true;
      return (
        ep.title.toLowerCase().includes(q) ||
        ep.code.toLowerCase().includes(q) ||
        ep.mood.toLowerCase().includes(q) ||
        ep.synopsis.toLowerCase().includes(q) ||
        ep.previewQuote.toLowerCase().includes(q)
      );
    });

    list = [...list];
    switch (state.sortBy) {
      case 'ep-desc':
        list.sort((a, b) => b.episodeNumber - a.episodeNumber);
        break;
      case 'dur-desc':
        list.sort((a, b) => b.durationSeconds - a.durationSeconds);
        break;
      case 'size-desc':
        list.sort((a, b) => b.sizeBytes - a.sizeBytes);
        break;
      case 'rating-desc':
        list.sort((a, b) => b.rating - a.rating);
        break;
      default:
        list.sort((a, b) => a.episodeNumber - b.episodeNumber);
    }
    return list;
  }

  function renderEpisodes() {
    const grid = $('episodesGrid');
    grid.className = `episodes-container view-${state.viewMode}`;
    const list = getFilteredEpisodes();

    if (!list.length) {
      grid.innerHTML = `<div class="metric-card"><strong>No episodes match this filter</strong><p class="muted">Try clearing your search or selecting "All (8)".</p></div>`;
      return;
    }

    grid.innerHTML = list
      .map((ep) => {
        const prog = state.userState.progress[ep.id];
        const saved = state.userState.watchlist.includes(ep.id);
        const pct = prog ? Math.min(100, prog.percent || 0) : 0;

        return `
          <article class="episode-card">
            <div class="ep-thumb" data-action="play" data-id="${ep.id}">
              ${window.PhuleraArt.generateEpisodeArt(ep)}
              <div class="ep-thumb-overlay">
                <div class="ep-top-pills">
                  <span class="badge badge-gold">${ep.code}</span>
                  <span class="badge ${ep.available ? 'badge-emerald' : 'badge-mono'}">${ep.available ? '4K READY' : 'OFFLINE'}</span>
                </div>
                <div class="ep-play-circle">▶</div>
                <div class="ep-bottom-meta">
                  <span>★ ${ep.rating}</span>
                  <span>${ep.durationFormatted} • ${ep.sizeFormatted}</span>
                </div>
              </div>
            </div>
            ${pct > 0 ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}
            <div class="ep-body">
              <div class="ep-title-row">
                <div>
                  <span class="ep-hindi">${escapeHtml(ep.hindiTitle)}</span>
                  <h3>${ep.episodeNumber}. ${escapeHtml(ep.title)}</h3>
                </div>
                <button class="icon-btn" data-action="bookmark-list" data-id="${ep.id}" title="Toggle Saved">${saved ? '★' : '☆'}</button>
              </div>
              <div class="ep-mood">${escapeHtml(ep.mood)}</div>
              <p class="ep-synopsis">${escapeHtml(ep.synopsis)}</p>
              <div class="ep-tags">
                ${(ep.tags || []).slice(0, 4).map((t) => `<span class="ep-tag">${escapeHtml(t)}</span>`).join('')}
              </div>
              <div class="ep-actions">
                <button class="btn btn-sm btn-primary" data-action="play" data-id="${ep.id}">▶ ${pct > 2 && !prog?.completed ? 'Resume' : 'Stream'}</button>
                <button class="btn btn-sm btn-glass" data-action="preview" data-id="${ep.id}">✦ Preview</button>
                <a class="btn btn-sm btn-glass" href="${ep.m3uUrl}" title="Open in VLC">♫ VLC</a>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-action="play"]').forEach((el) => {
      el.addEventListener('click', () => openPlayer(el.dataset.id));
    });
    grid.querySelectorAll('[data-action="preview"]').forEach((el) => {
      el.addEventListener('click', () => openPreviewModal(el.dataset.id));
    });
    grid.querySelectorAll('[data-action="bookmark-list"]').forEach((el) => {
      el.addEventListener('click', () => toggleWatchlist(el.dataset.id));
    });
  }

  // -------------------- RENDER: CAST & SPECS --------------------
  function renderCast() {
    const cast = state.series?.cast || [];
    $('castGrid').innerHTML = cast
      .map(
        (member) => `
        <article class="cast-card">
          <div class="cast-top">
            <div class="cast-avatar" style="background:${member.accent}">${escapeHtml(member.initials)}</div>
            <div>
              <h3>${escapeHtml(member.name)}</h3>
              <small>${escapeHtml(member.character)}</small>
              <span class="cast-role">${escapeHtml(member.role)}</span>
            </div>
          </div>
          <p class="cast-quote">${escapeHtml(member.quote)}</p>
        </article>
      `
      )
      .join('');
  }

  function renderSpecs() {
    const s = state.series;
    if (!s) return;

    $('specsSummaryCards').innerHTML = `
      <div class="metric-card"><small>Linked Episodes</small><strong>${s.availableEpisodes} / ${s.totalEpisodes}</strong></div>
      <div class="metric-card"><small>Total 4K Library Size</small><strong>${s.totalSizeFormatted}</strong></div>
      <div class="metric-card"><small>Total Season Runtime</small><strong>${s.totalDurationFormatted}</strong></div>
      <div class="metric-card"><small>Mastering Profile</small><strong>2160p HEVC • DDP5.1</strong></div>
    `;

    const maxBytes = Math.max(...state.episodes.map((e) => e.sizeBytes || 1), 1);
    $('specsBars').innerHTML = state.episodes
      .map((ep) => {
        const pct = Math.max(4, Math.round(((ep.sizeBytes || 0) / maxBytes) * 100));
        return `
          <div class="spec-bar-row">
            <span>${ep.code}</span>
            <div class="spec-bar-track"><div class="spec-bar-fill" style="width:${pct}%"></div></div>
            <span>${ep.sizeFormatted} • ${ep.durationFormatted}</span>
          </div>
        `;
      })
      .join('');

    $('specsTableBody').innerHTML = state.episodes
      .map((ep) => {
        const audioStr = (ep.audioTracks || [])
          .map((a) => `${a.language || 'hi'} ${a.codec} (${a.channels || 6}ch)`)
          .join(', ') || 'Hindi DDP 5.1';
        const subStr = (ep.subtitleTracks || [])
          .map((sub) => sub.name || sub.language)
          .join(', ') || 'EN, HI';

        return `
          <tr>
            <td><span class="badge badge-gold">${ep.code}</span></td>
            <td>
              <strong>${escapeHtml(ep.title)}</strong><br/>
              <code>${escapeHtml(ep.fileName || 'Missing')}</code>
            </td>
            <td>${ep.durationFormatted}</td>
            <td>${ep.sizeFormatted}</td>
            <td><code>${escapeHtml(ep.resolution)}<br/>${escapeHtml(ep.videoCodec)}</code></td>
            <td><code>${escapeHtml(audioStr)}</code></td>
            <td><code>${escapeHtml(subStr)}</code></td>
            <td>
              <div class="helper-actions">
                <button class="btn btn-xs btn-primary" data-spec-play="${ep.id}">▶ Play</button>
                <a class="btn btn-xs btn-glass" href="${ep.m3uUrl}">♫ .m3u</a>
                <a class="btn btn-xs btn-glass" href="${ep.downloadUrl}">↓ MKV</a>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    $('specsTableBody').querySelectorAll('[data-spec-play]').forEach((btn) => {
      btn.addEventListener('click', () => openPlayer(btn.dataset.specPlay));
    });
  }

  // -------------------- REVIEWS --------------------
  function populateReviewEpisodeOptions() {
    const sel = $('revEpisode');
    sel.innerHTML = `<option value="SERIES">Whole Season 5</option>` +
      state.episodes.map((ep) => `<option value="${ep.code}">${ep.code}: ${escapeHtml(ep.title)}</option>`).join('');
  }

  function renderReviews() {
    const reviews = state.userState.reviews || [];
    $('reviewsCountBadge').textContent = `${reviews.length} review${reviews.length === 1 ? '' : 's'}`;
    if (!reviews.length) {
      $('reviewsList').innerHTML = `<div class="review-item"><p class="muted">No reviews yet. Be the first to share your thoughts on Panchayat Season 5!</p></div>`;
      return;
    }

    $('reviewsList').innerHTML = reviews
      .map(
        (r) => `
        <div class="review-item">
          <div class="review-item-head">
            <div>
              <strong>${escapeHtml(r.author)}</strong>
              <span class="badge badge-mono">${escapeHtml(r.episodeCode)}</span>
              <span class="badge badge-gold">${escapeHtml(r.mood)}</span>
            </div>
            <div>
              <span class="review-stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span>
              <button class="btn-link" data-del-review="${r.id}" title="Delete review">✕</button>
            </div>
          </div>
          <p style="margin:0;">${escapeHtml(r.text)}</p>
        </div>
      `
      )
      .join('');

    $('reviewsList').querySelectorAll('[data-del-review]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await api(`/api/reviews/${btn.dataset.delReview}`, { method: 'DELETE' });
        state.userState.reviews = res.reviews;
        renderReviews();
        toast('Review deleted');
      });
    });
  }

  function bindReviews() {
    document.querySelectorAll('#starPicker .star').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedStars = Number(btn.dataset.star);
        document.querySelectorAll('#starPicker .star').forEach((s) => {
          s.classList.toggle('active', Number(s.dataset.star) <= state.selectedStars);
        });
      });
    });

    $('reviewForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = $('revText').value.trim();
      if (!text) return;
      try {
        const res = await api('/api/reviews', {
          method: 'POST',
          body: JSON.stringify({
            author: $('revAuthor').value.trim() || 'Phulera Viewer',
            episodeCode: $('revEpisode').value,
            mood: $('revMood').value,
            rating: state.selectedStars,
            text,
          }),
        });
        state.userState.reviews = res.reviews;
        $('revText').value = '';
        renderReviews();
        toast('Review saved!');
      } catch (err) {
        toast(err.message);
      }
    });
  }

  // -------------------- WATCHLIST --------------------
  async function toggleWatchlist(itemId) {
    try {
      const res = await api('/api/watchlist', {
        method: 'POST',
        body: JSON.stringify({ itemId }),
      });
      state.userState.watchlist = res.watchlist;
      renderHero();
      renderEpisodes();
      toast(res.added ? `Saved ${itemId} to My List` : `Removed ${itemId} from My List`);
    } catch (err) {
      toast(err.message);
    }
  }

  // -------------------- PREVIEW MODAL & REEL --------------------
  function openPreviewModal(episodeId) {
    const ep = state.episodes.find((e) => e.id === episodeId);
    if (!ep) return;

    $('previewBanner').innerHTML = window.PhuleraArt.generateEpisodeArt(ep);
    $('previewBadges').innerHTML = `
      <span class="badge badge-gold">${ep.code}</span>
      <span class="badge badge-emerald">${ep.durationFormatted}</span>
      <span class="badge badge-mono">${ep.sizeFormatted}</span>
      <span class="badge badge-mono">★ ${ep.rating}</span>
    `;
    $('previewTitle').textContent = `${ep.episodeNumber}. ${ep.title} (${ep.hindiTitle})`;
    $('previewQuote').textContent = ep.previewQuote;
    $('previewSynopsis').textContent = ep.synopsis;
    $('previewHighlights').innerHTML = (ep.highlights || [])
      .map((h) => `<span class="badge badge-mono">${escapeHtml(h)}</span>`)
      .join('');

    $('previewTechGrid').innerHTML = `
      <div class="preview-tech-cell"><small>Video</small><strong>${escapeHtml(ep.resolution)} HEVC</strong></div>
      <div class="preview-tech-cell"><small>Audio</small><strong>${ep.audioTracks?.[0]?.language || 'Hindi'} DDP 5.1</strong></div>
      <div class="preview-tech-cell"><small>Subtitles</small><strong>${(ep.subtitleTracks || []).length || 2} Tracks (EN/HI)</strong></div>
      <div class="preview-tech-cell"><small>Source File</small><strong>${escapeHtml(ep.ext.toUpperCase())}</strong></div>
    `;

    $('previewPlayBtn').onclick = () => {
      $('previewModal').classList.add('hidden');
      openPlayer(ep.id);
    };
    $('previewVlcBtn').href = ep.m3uUrl;
    $('previewDownloadBtn').href = ep.downloadUrl;
    $('previewWatchlistBtn').onclick = () => toggleWatchlist(ep.id);
    $('previewModal').classList.remove('hidden');
  }

  function startPreviewReel() {
    openPlayer(state.episodes[0]?.id || 'S05E01', { reelMode: true });
  }

  function showReelSlide(index) {
    if (!state.episodes.length) return;
    state.reelIdx = (index + state.episodes.length) % state.episodes.length;
    const ep = state.episodes[state.reelIdx];
    $('reelBg').innerHTML = window.PhuleraArt.generateEpisodeArt(ep);
    $('reelTitle').textContent = `${ep.code} — ${ep.title}`;
    $('reelQuote').textContent = `${ep.previewQuote}  •  ${ep.synopsis}`;
    $('reelProgressFill').style.width = `${((state.reelIdx + 1) / state.episodes.length) * 100}%`;
  }

  function toggleReelOverlay(show) {
    clearInterval(state.reelTimer);
    const overlay = $('previewReelOverlay');
    if (!show) {
      overlay.classList.add('hidden');
      return;
    }
    overlay.classList.remove('hidden');
    $('reelSwitchToVideoBtn').textContent = state.staticMode
      ? '⚙ Connect Stream Server (Tunnel)'
      : '▶ Switch to 4K MKV Stream';
    $('videoEl').pause();
    const curEpIdx = state.currentEpisode
      ? Math.max(0, state.episodes.findIndex((e) => e.id === state.currentEpisode.id))
      : 0;
    showReelSlide(curEpIdx);
    state.reelTimer = setInterval(() => showReelSlide(state.reelIdx + 1), 4500);
  }

  // -------------------- CINEMA VIDEO PLAYER --------------------
  const QUALITY_ORDER = ['2160p', '1080p', '720p', '480p', '360p'];

  function detectAutoQuality(ep = state.currentEpisode) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const screenH = Math.round(
      Math.min(
        window.screen?.height ? window.screen.height * dpr : 2160,
        Math.max(window.innerHeight * dpr, window.innerWidth * dpr * 0.5625)
      )
    );
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;

    let detected = '1080p';
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') {
      detected = '360p';
    } else if (conn?.effectiveType === '3g' || (conn?.downlink && conn.downlink < 2.5)) {
      detected = '480p';
    } else if (conn?.downlink && conn.downlink < 6) {
      detected = '720p';
    } else if (screenH >= 1700 && (!ep || /2160|3840|4k/i.test(ep.resolution || ''))) {
      detected = '2160p';
    } else if (screenH >= 900) {
      detected = '1080p';
    } else if (screenH >= 600) {
      detected = '720p';
    } else {
      detected = '480p';
    }

    if (state.autoStallCap) {
      const capIdx = QUALITY_ORDER.indexOf(state.autoStallCap);
      const detIdx = QUALITY_ORDER.indexOf(detected);
      if (capIdx > detIdx) detected = state.autoStallCap;
    }
    return detected;
  }

  function getResolvedQuality(ep = state.currentEpisode) {
    const sel = $('qualitySelect').value || 'auto';
    if (sel === 'auto') return detectAutoQuality(ep);
    return QUALITY_ORDER.includes(sel) ? sel : '1080p';
  }

  function updateAutoQualityLabel(ep = state.currentEpisode) {
    const autoOpt = $('qualitySelect')?.querySelector('option[value="auto"]');
    if (!autoOpt) return;
    const det = detectAutoQuality(ep);
    autoOpt.textContent = `Auto (${det})`;
  }

  function getEffectiveStreamMode(ep = state.currentEpisode) {
    const selectedMode = $('mimeSelect').value || 'audio-fix';
    const q = getResolvedQuality(ep);
    if (ep?.needsAudioFix === false && selectedMode === 'audio-fix' && ['2160p', '1080p'].includes(q)) {
      return 'video/mp4';
    }
    return selectedMode;
  }

  function isTranscodedMode(mode = getEffectiveStreamMode(), ep = state.currentEpisode) {
    if (mode === 'audio-fix' || mode === 'h264-compat') return true;
    const q = getResolvedQuality(ep);
    return ep?.needsAudioFix === false && q !== '2160p' && q !== '1080p';
  }

  function getEpisodeDuration(ep = state.currentEpisode) {
    const video = $('videoEl');
    if (ep?.durationSeconds) return ep.durationSeconds;
    return Number.isFinite(video.duration) ? video.duration : 0;
  }

  function getActualTime() {
    const video = $('videoEl');
    return isTranscodedMode() ? state.streamOffset + (video.currentTime || 0) : (video.currentTime || 0);
  }

  function buildStreamUrl(ep, mode, startSec = 0) {
    const quality = getResolvedQuality(ep);
    if (isTranscodedMode(mode, ep) || (ep.needsAudioFix === false && ['720p', '480p', '360p'].includes(quality))) {
      const effectiveMode = mode === 'h264-compat' ? 'h264-compat' : 'audio-fix';
      return apiUrl(`/api/transcode/${ep.id}?mode=${encodeURIComponent(effectiveMode)}&quality=${encodeURIComponent(quality)}&t=${Math.max(0, Math.floor(startSec))}`);
    }
    return apiUrl(`${ep.streamUrl}?mime=${encodeURIComponent(mode || 'video/webm')}`);
  }

  function seekTo(targetSec) {
    const ep = state.currentEpisode;
    if (!ep) return;
    const video = $('videoEl');
    const total = getEpisodeDuration(ep) || 99999;
    const clamped = Math.max(0, Math.min(total - 1, targetSec));
    const mode = getEffectiveStreamMode(ep);

    if (!isTranscodedMode(mode)) {
      video.currentTime = clamped;
      return;
    }

    // Check if target is already inside current buffered range
    if (clamped >= state.streamOffset && video.buffered.length > 0) {
      const localTarget = clamped - state.streamOffset;
      for (let i = 0; i < video.buffered.length; i++) {
        if (localTarget >= video.buffered.start(i) && localTarget <= video.buffered.end(i)) {
          video.currentTime = localTarget;
          return;
        }
      }
    }

    // Otherwise restart ffmpeg stream cleanly at new timestamp
    state.streamOffset = Math.floor(clamped);
    const wasPaused = video.paused;
    video.src = buildStreamUrl(ep, mode, state.streamOffset);
    if (!wasPaused) video.play().catch(() => {});
    if (state.activeSubMode !== 'off') loadEmbeddedSubtitle(state.activeSubMode);
  }

  function parseVttTime(ts) {
    const parts = ts.trim().split(':');
    if (parts.length === 3) {
      return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + parseFloat(parts[2]);
    }
    if (parts.length === 2) {
      return Number(parts[0]) * 60 + parseFloat(parts[1]);
    }
    return 0;
  }

  function formatVttTime(sec) {
    const s = Math.max(0, sec);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = (s % 60).toFixed(3).padStart(6, '0');
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${secs}`;
  }

  function shiftVttTimestamps(vttText, offsetSeconds) {
    if (!offsetSeconds) return vttText;
    return vttText.replace(
      /((?:\d{2}:)?\d{2}:\d{2}\.\d{3})\s*-->\s*((?:\d{2}:)?\d{2}:\d{2}\.\d{3})/g,
      (_, startStr, endStr) => {
        const s = parseVttTime(startStr) - offsetSeconds;
        const e = parseVttTime(endStr) - offsetSeconds;
        if (e <= 0) return '00:00:00.000 --> 00:00:00.001';
        return `${formatVttTime(Math.max(0, s))} --> ${formatVttTime(Math.max(0.001, e))}`;
      }
    );
  }

  async function loadEmbeddedSubtitle(subIndex) {
    const video = $('videoEl');
    const ep = state.currentEpisode;
    state.activeSubMode = subIndex;
    video.querySelectorAll('track[data-embedded="1"]').forEach((t) => t.remove());
    if (!ep || subIndex === 'off') return;

    try {
      toast('Extracting MKV subtitles...');
      const res = await fetch(apiUrl(`/api/subtitles/${ep.id}/${subIndex}.vtt`));
      if (!res.ok) throw new Error('Subtitle track unavailable');
      let vttText = await res.text();
      if (isTranscodedMode() && state.streamOffset > 0) {
        vttText = shiftVttTimestamps(vttText, state.streamOffset);
      }
      const blobUrl = URL.createObjectURL(new Blob([vttText], { type: 'text/vtt' }));
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = subIndex === '1' ? 'Hindi [SDH]' : 'English';
      track.srclang = subIndex === '1' ? 'hi' : 'en';
      track.src = blobUrl;
      track.default = true;
      track.dataset.embedded = '1';
      video.appendChild(track);
      if (video.textTracks[0]) video.textTracks[0].mode = 'showing';
      toast(`${track.label} subtitles active`);
    } catch (err) {
      toast(err.message);
    }
  }

  function openPlayer(episodeId, opts = {}) {
    const ep =
      state.episodes.find((e) => e.id === episodeId) ||
      state.allItems.find((e) => e.id === episodeId);
    if (!ep) return;

    clearInterval(state.nextTimer);
    $('nextUpOverlay').classList.add('hidden');
    $('codecAlert').classList.add('hidden');

    state.currentEpisode = ep;
    state.autoStallCap = null;
    state.stallTimestamps = [];
    updateAutoQualityLabel(ep);

    // Push clean directory/slug URL like /panchayat/season5/episode1
    if (!opts.skipHistoryPush && ep.routePath && window.location.pathname !== ep.routePath) {
      window.history.pushState({}, '', ep.routePath);
      state.currentRoute = ep.routePath;
    }

    // For standard MP4/WebM clips that don't need E-AC-3 audio transcode, allow direct streaming at native quality
    const resolvedQuality = getResolvedQuality(ep);
    const mode = getEffectiveStreamMode(ep);

    const savedProg = state.userState.progress[ep.id];
    const resumeAt = !opts.reelMode && savedProg && savedProg.currentTime > 5 && !savedProg.completed
      ? Math.floor(savedProg.currentTime)
      : 0;

    state.streamOffset = isTranscodedMode(mode, ep) ? resumeAt : 0;

    $('playerModal').classList.remove('hidden');
    $('playerEpCode').textContent = ep.code;
    $('playerEpTitle').textContent = `${ep.episodeNumber}. ${ep.title}${ep.hindiTitle ? ` (${ep.hindiTitle})` : ''}`;
    $('playerFileMeta').textContent = `${ep.resolution} • ${ep.sizeFormatted} • ${ep.durationFormatted}`;
    $('helperCodecPill').textContent =
      mode === 'audio-fix' || mode === 'h264-compat'
        ? `${resolvedQuality} • ${resolvedQuality === '2160p' && mode !== 'h264-compat' ? (ep.videoCodec || 'HEVC') : 'H.264'} • AAC Stereo`
        : `${ep.resolution} • ${ep.videoCodec} • Direct Stream`;

    $('playerVlcBtn').href = apiUrl(ep.m3uUrl);
    $('codecVlcLink').href = apiUrl(ep.m3uUrl);
    $('playerDownloadBtn').href = apiUrl(ep.downloadUrl);

    renderPlayerQueue();
    renderEpisodeBookmarks();
    renderTracksInspector();

    const video = $('videoEl');
    const streamSrc = buildStreamUrl(ep, mode, state.streamOffset);

    if (opts.reelMode || state.staticMode || !ep.available) {
      if (!opts.reelMode && (state.staticMode || !ep.available)) {
        toast('Preview mode: run the local Node.js server or tunnel to stream the full 4K file.');
      }
      if (!state.staticMode && ep.available) video.src = streamSrc;
      toggleReelOverlay(true);
    } else {
      toggleReelOverlay(false);
      video.src = streamSrc;
      if (!isTranscodedMode(mode) && resumeAt > 0) {
        const onMeta = () => {
          if (resumeAt > 0 && resumeAt < (video.duration || ep.durationSeconds || 9999) - 10) {
            video.currentTime = resumeAt;
            toast(`Resumed ${ep.code} at ${formatTime(resumeAt)}`);
          }
          video.removeEventListener('loadedmetadata', onMeta);
        };
        video.addEventListener('loadedmetadata', onMeta);
      } else if (resumeAt > 0) {
        toast(`Resumed ${ep.code} at ${formatTime(resumeAt)}`);
      }
      video.play().catch(() => {
        // Autoplay or codec issue handled cleanly
      });
    }
  }

  function closePlayer(skipHistoryPush = false) {
    clearInterval(state.reelTimer);
    clearInterval(state.nextTimer);
    const video = $('videoEl');
    saveCurrentProgress(true);
    video.pause();
    video.removeAttribute('src');
    video.load();
    $('playerModal').classList.add('hidden');

    if (!skipHistoryPush && state.series?.routePath && window.location.pathname !== state.series.routePath) {
      window.history.pushState({}, '', state.series.routePath);
      state.currentRoute = state.series.routePath;
    }
  }

  function renderPlayerQueue() {
    $('playerQueueList').innerHTML = state.episodes
      .map((ep) => {
        const active = state.currentEpisode?.id === ep.id;
        return `
          <button class="queue-item ${active ? 'active' : ''}" data-queue-id="${ep.id}">
            <div class="queue-item-top">
              <span>${ep.code}</span>
              <span>${ep.durationFormatted}</span>
            </div>
            <strong>${ep.episodeNumber}. ${escapeHtml(ep.title)}</strong>
            <small class="muted">${escapeHtml(ep.mood)}</small>
          </button>
        `;
      })
      .join('');

    $('playerQueueList').querySelectorAll('[data-queue-id]').forEach((btn) => {
      btn.addEventListener('click', () => openPlayer(btn.dataset.queueId));
    });
  }

  function renderEpisodeBookmarks() {
    const ep = state.currentEpisode;
    if (!ep) return;
    const list = state.userState.bookmarks[ep.id] || [];

    // Also render markers on scrub bar
    const total = $('videoEl').duration || ep.durationSeconds || 1;
    $('scrubBookmarks').innerHTML = list
      .map((b) => `<span class="scrub-marker" style="left:${Math.min(100, (b.timeSeconds / total) * 100)}%" title="${formatTime(b.timeSeconds)} - ${escapeHtml(b.note)}"></span>`)
      .join('');

    if (!list.length) {
      $('episodeBookmarksList').innerHTML = `<p class="muted">No scene notes yet for ${ep.code}. Pause or click "⚑ Note Scene" to save a moment!</p>`;
      return;
    }

    $('episodeBookmarksList').innerHTML = list
      .map(
        (b) => `
        <div class="bookmark-card">
          <div class="bookmark-head">
            <button class="btn btn-xs btn-glass" data-jump-sec="${b.timeSeconds}">▶ ${formatTime(b.timeSeconds)}</button>
            <span class="badge badge-mono">${escapeHtml(b.tag)}</span>
            <button class="btn-link" data-del-bm="${b.id}">✕</button>
          </div>
          <div>${escapeHtml(b.note)}</div>
        </div>
      `
      )
      .join('');

    $('episodeBookmarksList').querySelectorAll('[data-jump-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleReelOverlay(false);
        seekTo(Number(btn.dataset.jumpSec));
        $('videoEl').play().catch(() => {});
      });
    });

    $('episodeBookmarksList').querySelectorAll('[data-del-bm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await api(`/api/bookmarks/${ep.id}/${btn.dataset.delBm}`, { method: 'DELETE' });
        state.userState.bookmarks = res.bookmarks;
        renderEpisodeBookmarks();
      });
    });
  }

  function renderTracksInspector() {
    const ep = state.currentEpisode;
    if (!ep) return;
    const tracks = [
      { label: 'File', val: ep.fileName },
      { label: 'Path', val: ep.filePath },
      { label: 'Video', val: `${ep.resolution} • ${ep.videoCodec}` },
      ...(ep.audioTracks || []).map((a, i) => ({
        label: `Audio #${i + 1}`,
        val: `${a.name || a.language} (${a.codec}, ${a.channels || 6}ch, ${a.sampleRate || 48000}Hz)`,
      })),
      ...(ep.subtitleTracks || []).map((s, i) => ({
        label: `Subtitle #${i + 1}`,
        val: `${s.name || s.language} (${s.codec})`,
      })),
    ];

    $('playerTracksInspector').innerHTML = tracks
      .map((t) => `<div class="track-box"><small class="muted">${escapeHtml(t.label)}</small><div style="word-break:break-all;">${escapeHtml(t.val)}</div></div>`)
      .join('');
  }

  async function saveCurrentProgress(immediate = false) {
    const ep = state.currentEpisode;
    const video = $('videoEl');
    if (!ep || !video.src) return;
    const currentTime = Math.floor(getActualTime());
    const duration = Math.floor(getEpisodeDuration(ep));
    if (currentTime < 2 && !immediate) return;

    try {
      const res = await api('/api/progress', {
        method: 'POST',
        body: JSON.stringify({
          episodeId: ep.id,
          currentTime,
          duration,
        }),
      });
      state.userState.progress = res.progress;
      renderContinueWatching();
      renderEpisodes();
      renderHero();
    } catch {
      // silent
    }
  }

  function bindPlayerControls() {
    const video = $('videoEl');
    const seekBar = $('seekBar');

    $('closePlayerBtn').addEventListener('click', () => closePlayer(false));
    $('toggleAmbientBtn').addEventListener('click', () => {
      $('theaterShell').classList.toggle('ambient-active');
    });
    $('toggleSidebarBtn').addEventListener('click', () => {
      $('theaterShell').classList.toggle('sidebar-collapsed');
    });

    document.querySelectorAll('.sidebar-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.sidebar-tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.sidebar-pane').forEach((p) => p.classList.remove('active'));
        tab.classList.add('active');
        $(`side-${tab.dataset.side}`).classList.add('active');
      });
    });

    const togglePlay = () => {
      toggleReelOverlay(false);
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    };

    $('playPauseBtn').addEventListener('click', togglePlay);
    $('centerPlayBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      togglePlay();
    });
    $('centerBackBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      triggerSeekWithRipple(-10, 'left');
    });
    $('centerFwdBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      triggerSeekWithRipple(10, 'right');
    });

    video.addEventListener('play', () => {
      $('playPauseBtn').textContent = '⏸';
      $('centerPlayGlyph').textContent = '⏸';
      pushPartySyncIfConnected();
      resetHudIdle();
    });
    video.addEventListener('pause', () => {
      $('playPauseBtn').textContent = '▶';
      $('centerPlayGlyph').textContent = '▶';
      $('videoStage').classList.remove('hud-idle');
      clearTimeout(hudIdleTimer);
      saveCurrentProgress();
      pushPartySyncIfConnected();
    });

    function showSeekRipple(side) {
      const el = side === 'left' ? $('seekRippleLeft') : $('seekRippleRight');
      if (!el) return;
      el.classList.remove('hidden');
      el.style.animation = 'none';
      void el.offsetWidth;
      el.style.animation = '';
      clearTimeout(el._hideTimer);
      el._hideTimer = setTimeout(() => el.classList.add('hidden'), 560);
    }

    function triggerSeekWithRipple(deltaSec, side) {
      seekTo(getActualTime() + deltaSec);
      showSeekRipple(side);
      resetHudIdle();
    }

    // YouTube/Netflix style: double-tap/double-click left (-10s) & right (+10s), single-tap toggles HUD
    function bindGestureZone(zoneEl, side, deltaSec) {
      let lastTapTime = 0;
      let singleTapTimer = null;

      zoneEl.addEventListener('click', () => {
        const now = Date.now();
        if (now - lastTapTime < 290) {
          clearTimeout(singleTapTimer);
          lastTapTime = 0;
          triggerSeekWithRipple(deltaSec, side);
          return;
        }
        lastTapTime = now;
        clearTimeout(singleTapTimer);
        singleTapTimer = setTimeout(() => {
          const stage = $('videoStage');
          if (video.paused) {
            stage.classList.remove('hud-idle');
          } else if (stage.classList.contains('hud-idle')) {
            resetHudIdle();
          } else {
            clearTimeout(hudIdleTimer);
            stage.classList.add('hud-idle');
          }
        }, 290);
      });
    }

    bindGestureZone($('gestureLeft'), 'left', -10);
    bindGestureZone($('gestureRight'), 'right', 10);

    video.addEventListener('timeupdate', () => {
      const dur = getEpisodeDuration();
      const cur = getActualTime();
      if (dur > 0) seekBar.value = Math.min(100, (cur / dur) * 100);
      $('timeReadout').textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      $('bookmarkTimeLabel').textContent = formatTime(cur);

      // Periodic progress save every ~10s
      if (!state.progressSaveTimer) {
        state.progressSaveTimer = setTimeout(() => {
          state.progressSaveTimer = null;
          saveCurrentProgress();
        }, 10000);
      }
    });

    video.addEventListener('ended', () => {
      saveCurrentProgress(true);
      if ($('autoplayToggle').checked) {
        triggerNextEpisodeCountdown();
      }
    });

    video.addEventListener('error', () => {
      if (!$('previewReelOverlay').classList.contains('hidden')) return;
      $('codecAlert').classList.remove('hidden');
    });

    $('retryWebmBtn').addEventListener('click', () => {
      $('mimeSelect').value = 'h264-compat';
      $('codecAlert').classList.add('hidden');
      if (state.currentEpisode) openPlayer(state.currentEpisode.id);
    });
    $('dismissCodecAlert').addEventListener('click', () => $('codecAlert').classList.add('hidden'));

    seekBar.addEventListener('change', () => {
      const dur = getEpisodeDuration();
      if (dur > 0) seekTo((Number(seekBar.value) / 100) * dur);
    });

    seekBar.addEventListener('mousemove', (e) => {
      const rect = seekBar.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const dur = getEpisodeDuration();
      $('scrubTooltip').textContent = formatTime(pct * dur);
      $('scrubTooltip').style.left = `${pct * 100}%`;
      $('scrubTooltip').classList.remove('hidden');
    });
    seekBar.addEventListener('mouseleave', () => $('scrubTooltip').classList.add('hidden'));

    $('skipBackBtn').addEventListener('click', () => seekTo(getActualTime() - 10));
    $('skipFwdBtn').addEventListener('click', () => seekTo(getActualTime() + 10));

    $('muteBtn').addEventListener('click', () => {
      video.muted = !video.muted;
      $('muteBtn').textContent = video.muted ? '🔇' : '🔊';
    });
    $('volumeBar').addEventListener('input', () => {
      video.volume = Number($('volumeBar').value);
      video.muted = video.volume === 0;
      $('muteBtn').textContent = video.muted ? '🔇' : '🔊';
    });

    $('speedSelect').addEventListener('change', () => {
      video.playbackRate = Number($('speedSelect').value);
    });

    $('pipBtn').addEventListener('click', async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch {
        toast('Picture-in-Picture is unavailable for the current stream state.');
      }
    });

    let hudIdleTimer = null;
    const resetHudIdle = () => {
      const stage = $('videoStage');
      stage.classList.remove('hud-idle');
      clearTimeout(hudIdleTimer);
      if (!video.paused) {
        hudIdleTimer = setTimeout(() => {
          if (!video.paused) stage.classList.add('hud-idle');
        }, 2800);
      }
    };

    async function toggleFullscreenWithRotate() {
      const stage = $('videoStage');
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (isFs) {
        try {
          if (document.exitFullscreen) await document.exitFullscreen();
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        } catch {}
        try {
          screen.orientation?.unlock?.();
        } catch {}
        return;
      }

      try {
        if (stage.requestFullscreen) await stage.requestFullscreen({ navigationUI: 'hide' });
        else if (stage.webkitRequestFullscreen) stage.webkitRequestFullscreen();
        else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      } catch {
        try {
          if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
        } catch {}
      }

      try {
        if (screen.orientation?.lock) {
          await screen.orientation.lock('landscape');
        }
      } catch {
        // Browsers that disallow orientation lock ignore safely
      }
    }

    $('fullscreenBtn').addEventListener('click', toggleFullscreenWithRotate);

    const onFsChange = () => {
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      $('fullscreenBtn').textContent = isFs ? '✕' : '⛶';
      if (isFs) {
        try {
          screen.orientation?.lock?.('landscape')?.catch?.(() => {});
        } catch {}
        resetHudIdle();
      } else {
        resetHudIdle();
        try {
          screen.orientation?.unlock?.();
        } catch {}
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);

    $('videoViewport').addEventListener('mousemove', resetHudIdle, { passive: true });
    $('playerHud').addEventListener('touchstart', resetHudIdle, { passive: true });
    $('playerHud').addEventListener('click', resetHudIdle, { passive: true });

    $('nextEpBtn').addEventListener('click', playNextEpisode);
    $('playNextNowBtn').addEventListener('click', playNextEpisode);
    $('cancelNextBtn').addEventListener('click', () => {
      clearInterval(state.nextTimer);
      $('nextUpOverlay').classList.add('hidden');
    });

    // Picture filters & MIME switcher
    $('filtersToggleBtn').addEventListener('click', () => $('filtersPopover').classList.toggle('hidden'));
    const applyFilters = () => {
      const b = $('fltBrightness').value;
      const c = $('fltContrast').value;
      const s = $('fltSaturation').value;
      const w = $('fltWarmth').value;
      video.style.filter = `brightness(${b}%) contrast(${c}%) saturate(${s}%) sepia(${w}%)`;
    };
    ['fltBrightness', 'fltContrast', 'fltSaturation', 'fltWarmth'].forEach((id) => {
      $(id).addEventListener('input', applyFilters);
    });
    $('resetFiltersBtn').addEventListener('click', () => {
      $('fltBrightness').value = 100;
      $('fltContrast').value = 100;
      $('fltSaturation').value = 100;
      $('fltWarmth').value = 0;
      applyFilters();
    });

    $('mimeSelect').addEventListener('change', async () => {
      const mime = $('mimeSelect').value;
      await api('/api/preferences', { method: 'POST', body: JSON.stringify({ preferredMime: mime }) });
      if (state.currentEpisode) switchQualityKeepTime();
    });

    function switchQualityKeepTime(announceText = '') {
      const ep = state.currentEpisode;
      if (!ep) return;
      updateAutoQualityLabel(ep);
      const curTime = Math.floor(getActualTime());
      const wasPaused = video.paused;
      const q = getResolvedQuality(ep);
      const mode = getEffectiveStreamMode(ep);
      state.streamOffset = isTranscodedMode(mode, ep) ? curTime : 0;
      $('helperCodecPill').textContent = `${q} • ${q === '2160p' && mode !== 'h264-compat' ? (ep.videoCodec || 'HEVC') : 'H.264'} • AAC Stereo`;
      video.src = buildStreamUrl(ep, mode, state.streamOffset);
      if (!isTranscodedMode(mode, ep) && curTime > 0) {
        const onMeta = () => {
          video.currentTime = curTime;
          video.removeEventListener('loadedmetadata', onMeta);
        };
        video.addEventListener('loadedmetadata', onMeta);
      }
      if (!wasPaused) video.play().catch(() => {});
      if (state.activeSubMode !== 'off') loadEmbeddedSubtitle(state.activeSubMode);
      toast(announceText || `Quality switched to ${$('qualitySelect').value === 'auto' ? `Auto (${q})` : q}`);
    }

    $('qualitySelect').addEventListener('change', async () => {
      state.autoStallCap = null;
      const quality = $('qualitySelect').value;
      await api('/api/preferences', { method: 'POST', body: JSON.stringify({ preferredQuality: quality }) }).catch(() => {});
      if (state.currentEpisode) switchQualityKeepTime();
    });

    // Auto-detect buffering stalls & step down quality smoothly in Auto mode
    video.addEventListener('waiting', () => {
      if ($('qualitySelect').value !== 'auto' || !state.currentEpisode || video.paused) return;
      const now = Date.now();
      state.stallTimestamps = state.stallTimestamps.filter((t) => now - t < 15000);
      state.stallTimestamps.push(now);
      if (state.stallTimestamps.length >= 3) {
        state.stallTimestamps = [];
        const curQ = getResolvedQuality(state.currentEpisode);
        const idx = QUALITY_ORDER.indexOf(curQ);
        if (idx >= 0 && idx < QUALITY_ORDER.length - 1) {
          state.autoStallCap = QUALITY_ORDER[idx + 1];
          switchQualityKeepTime(`Auto-adjusted to ${state.autoStallCap} for smooth playback`);
        }
      }
    });

    const handleViewportOrNetChange = () => {
      if (!state.currentEpisode) return;
      const prevQ = getResolvedQuality(state.currentEpisode);
      updateAutoQualityLabel(state.currentEpisode);
      if ($('qualitySelect').value === 'auto') {
        const nextQ = getResolvedQuality(state.currentEpisode);
        if (nextQ !== prevQ && !$('playerModal').classList.contains('hidden')) {
          switchQualityKeepTime(`Auto-detected screen/network: ${nextQ}`);
        }
      }
    };
    window.addEventListener('resize', handleViewportOrNetChange);
    navigator.connection?.addEventListener?.('change', handleViewportOrNetChange);

    $('subTrackSelect').addEventListener('change', () => {
      loadEmbeddedSubtitle($('subTrackSelect').value);
    });

    // External Subtitle Loader (.srt -> .vtt)
    $('subFileInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      const vtt = file.name.endsWith('.vtt') ? text : srtToVtt(text);
      const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      video.querySelectorAll('track').forEach((t) => t.remove());
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = file.name;
      track.srclang = 'en';
      track.src = blobUrl;
      track.default = true;
      video.appendChild(track);
      toast(`Loaded subtitle track: ${file.name}`);
    });

    // Scene Bookmarks
    $('bookmarkNowBtn').addEventListener('click', () => {
      document.querySelector('[data-side="notes"]').click();
      $('bookmarkNoteInput').focus();
    });

    $('bookmarkForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentEpisode) return;
      const note = $('bookmarkNoteInput').value.trim();
      if (!note) return;
      try {
        const res = await api('/api/bookmarks', {
          method: 'POST',
          body: JSON.stringify({
            episodeId: state.currentEpisode.id,
            timeSeconds: Math.floor(getActualTime()),
            note,
            tag: $('bookmarkTagInput').value,
          }),
        });
        state.userState.bookmarks = res.bookmarks;
        $('bookmarkNoteInput').value = '';
        renderEpisodeBookmarks();
        toast('Scene timestamp bookmarked!');
      } catch (err) {
        toast(err.message);
      }
    });

    $('copyStreamUrlBtn').addEventListener('click', async () => {
      if (!state.currentEpisode) return;
      const url = `${window.location.origin}${state.currentEpisode.streamUrl}`;
      try {
        await navigator.clipboard.writeText(url);
        toast(`Copied stream URL: ${url}`);
      } catch {
        toast(url);
      }
    });

    $('reelSwitchToVideoBtn').addEventListener('click', () => {
      if (state.staticMode) {
        $('settingsModal').classList.remove('hidden');
        $('remoteServerInput')?.focus();
      } else {
        toggleReelOverlay(false);
      }
    });
    $('reelNextSlideBtn').addEventListener('click', () => showReelSlide(state.reelIdx + 1));
  }

  function srtToVtt(srt) {
    return (
      'WEBVTT\n\n' +
      srt
        .replace(/\r+/g, '')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    );
  }

  function playNextEpisode() {
    if (!state.currentEpisode) return;
    const idx = state.episodes.findIndex((e) => e.id === state.currentEpisode.id);
    const next = state.episodes[idx + 1];
    if (next) openPlayer(next.id);
    else toast('You reached the Season 5 Finale!');
  }

  function triggerNextEpisodeCountdown() {
    if (!state.currentEpisode) return;
    const idx = state.episodes.findIndex((e) => e.id === state.currentEpisode.id);
    const next = state.episodes[idx + 1];
    if (!next) return;
    let sec = 8;
    $('nextUpTitle').textContent = `${next.code}: ${next.title}`;
    $('nextCountdown').textContent = sec;
    $('nextUpOverlay').classList.remove('hidden');
    clearInterval(state.nextTimer);
    state.nextTimer = setInterval(() => {
      sec -= 1;
      $('nextCountdown').textContent = sec;
      if (sec <= 0) {
        clearInterval(state.nextTimer);
        openPlayer(next.id);
      }
    }, 1000);
  }

  // -------------------- WATCH PARTY (SSE) --------------------
  function bindWatchParty() {
    $('partyConnectBtn').addEventListener('click', connectWatchParty);
    $('partyPushSyncBtn').addEventListener('click', () => pushPartySyncIfConnected(true));

    document.querySelectorAll('.react-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!state.partyRoom) return toast('Join a Watch Party room first!');
        await api(`/api/party/${encodeURIComponent(state.partyRoom)}/action`, {
          method: 'POST',
          body: JSON.stringify({
            type: 'reaction',
            emoji: btn.dataset.emoji,
            sender: $('partyUserName').value || 'Viewer',
          }),
        });
      });
    });

    $('partyChatForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.partyRoom) return toast('Join a Watch Party room first!');
      const text = $('partyChatInput').value.trim();
      if (!text) return;
      await api(`/api/party/${encodeURIComponent(state.partyRoom)}/action`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'chat',
          sender: $('partyUserName').value || 'Viewer',
          text,
        }),
      });
      $('partyChatInput').value = '';
    });
  }

  function connectWatchParty() {
    const room = ($('partyRoomCode').value || 'PHULERA-05').trim().toUpperCase();
    const name = ($('partyUserName').value || 'Viewer').trim();
    if (state.partySource) state.partySource.close();

    state.partyRoom = room;
    const es = new EventSource(`/api/party/${encodeURIComponent(room)}/events?name=${encodeURIComponent(name)}`);
    state.partySource = es;
    $('partyPushSyncBtn').disabled = false;

    es.addEventListener('init', (ev) => {
      const data = JSON.parse(ev.data);
      $('partyViewerCount').textContent = `${data.viewers} connected`;
      updatePartyStateDisplay(data.state);
      $('partyMessages').innerHTML = '';
      (data.messages || []).forEach(appendChatBubble);
      toast(`Connected to Watch Party room ${data.code}`);
    });

    es.addEventListener('presence', (ev) => {
      const data = JSON.parse(ev.data);
      $('partyViewerCount').textContent = `${data.viewers} connected`;
    });

    es.addEventListener('chat', (ev) => {
      appendChatBubble(JSON.parse(ev.data));
    });

    es.addEventListener('reaction', (ev) => {
      const data = JSON.parse(ev.data);
      const span = document.createElement('span');
      span.className = 'float-emoji';
      span.textContent = data.emoji;
      $('partyFloatingReactions').appendChild(span);
      setTimeout(() => span.remove(), 1600);
    });

    es.addEventListener('sync', (ev) => {
      const syncState = JSON.parse(ev.data);
      updatePartyStateDisplay(syncState);
      if (state.currentEpisode && syncState.episodeId === state.currentEpisode.id) {
        const video = $('videoEl');
        if (Math.abs((video.currentTime || 0) - syncState.currentTime) > 2.5) {
          video.currentTime = syncState.currentTime;
        }
        if (syncState.playing && video.paused) video.play().catch(() => {});
        if (!syncState.playing && !video.paused) video.pause();
      }
    });
  }

  function updatePartyStateDisplay(s) {
    if (!s) return;
    $('partyStateText').textContent = `${s.episodeId} • ${s.playing ? 'Playing' : 'Paused'} @ ${formatTime(s.currentTime)} (by ${s.hostName})`;
  }

  function appendChatBubble(msg) {
    const wrap = $('partyMessages');
    const div = document.createElement('div');
    div.className = 'chat-bubble';
    div.innerHTML = `<strong>${escapeHtml(msg.sender)}:</strong> ${escapeHtml(msg.text)}`;
    wrap.appendChild(div);
    wrap.scrollTop = wrap.scrollHeight;
  }

  async function pushPartySyncIfConnected(forceToast = false) {
    if (!state.partyRoom || !state.currentEpisode) {
      if (forceToast) toast('Open an episode in the player to broadcast playback state.');
      return;
    }
    const video = $('videoEl');
    await api(`/api/party/${encodeURIComponent(state.partyRoom)}/action`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'sync',
        episodeId: state.currentEpisode.id,
        playing: !video.paused,
        currentTime: Math.floor(video.currentTime || 0),
        sender: $('partyUserName').value || 'Host',
      }),
    });
    if (forceToast) toast('Broadcasted playback state to room!');
  }

  // -------------------- NAVIGATION, MODALS & SHORTCUTS --------------------
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.nav-link, .tab-btn').forEach((el) => {
      el.classList.toggle('active', el.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `panel-${tabName}`);
    });
  }

  function bindNavigation() {
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tab);
        $('workspace').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    $('heroPreviewBtn').addEventListener('click', startPreviewReel);
    $('heroWatchlistBtn').addEventListener('click', () => {
      if (state.series) toggleWatchlist(state.series.id);
    });

    $('spotlightPrev').addEventListener('click', () => {
      state.spotlightIdx = (state.spotlightIdx - 1 + state.episodes.length) % Math.max(1, state.episodes.length);
      renderSpotlight();
    });
    $('spotlightNext').addEventListener('click', () => {
      state.spotlightIdx = (state.spotlightIdx + 1) % Math.max(1, state.episodes.length);
      renderSpotlight();
    });

    $('clearHistoryBtn').addEventListener('click', async () => {
      await api('/api/progress', { method: 'DELETE' });
      state.userState.progress = {};
      renderContinueWatching();
      renderEpisodes();
      renderHero();
      toast('Watch history cleared');
    });

    $('rescanBtn').addEventListener('click', async () => {
      await api('/api/rescan', { method: 'POST' });
      await loadLibrary();
      toast('Media folder rescanned!');
    });

    $('footerTopBtn').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  function bindToolbar() {
    $('episodeSearch').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderEpisodes();
    });

    document.querySelectorAll('#episodeFilters .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.filter = chip.dataset.filter;
        document.querySelectorAll('#episodeFilters .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        renderEpisodes();
      });
    });

    $('episodeSort').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderEpisodes();
    });

    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.dataset.view;
        document.querySelectorAll('.view-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderEpisodes();
      });
    });
  }

  function renderLanUrls() {
    $('lanUrlsBox').innerHTML = (state.lanUrls || [])
      .map((u) => `<button type="button" class="btn btn-xs btn-glass" data-copy-url="${escapeHtml(u)}">⧉ ${escapeHtml(u)}</button>`)
      .join('');
    $('lanUrlsBox').querySelectorAll('[data-copy-url]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await navigator.clipboard.writeText(btn.dataset.copyUrl).catch(() => {});
        toast(`Copied ${btn.dataset.copyUrl}`);
      });
    });
  }

  function bindModals() {
    $('closePreviewBtn').addEventListener('click', () => $('previewModal').classList.add('hidden'));
    $('previewModal').addEventListener('click', (e) => {
      if (e.target === $('previewModal')) $('previewModal').classList.add('hidden');
    });

    // Settings
    $('openSettingsBtn').addEventListener('click', () => $('settingsModal').classList.remove('hidden'));
    $('mediaStatusBtn').addEventListener('click', () => $('settingsModal').classList.remove('hidden'));
    $('closeSettingsBtn').addEventListener('click', () => $('settingsModal').classList.add('hidden'));
    $('settingsModal').addEventListener('click', (e) => {
      if (e.target === $('settingsModal')) $('settingsModal').classList.add('hidden');
    });

    $('remoteServerInput').value = getApiBase();
    $('remoteServerForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = $('remoteServerInput').value.trim().replace(/\/+$/, '');
      if (val) localStorage.setItem('movieweb_server_url', val);
      else localStorage.removeItem('movieweb_server_url');
      await loadLibrary();
      applyRoute(state.currentRoute);
      toast(val ? `Connected to ${val}` : 'Cleared remote server URL');
    });

    $('mediaDirForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const dirVal = $('mediaDirInput').value.trim();
      if (!dirVal) return;
      try {
        await api('/api/settings/add-dir', {
          method: 'POST',
          body: JSON.stringify({ dir: dirVal }),
        });
        $('mediaDirInput').value = '';
        await loadLibrary();
        applyRoute(state.currentRoute);
        toast('Media folder added & scanned!');
      } catch (err) {
        toast(err.message);
      }
    });

    const themes = ['cinema-dark', 'phulera-sunset', 'emerald-night'];
    $('themeCycleBtn').addEventListener('click', async () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'cinema-dark';
      const next = themes[(themes.indexOf(cur) + 1) % themes.length];
      applyTheme(next);
      await api('/api/preferences', { method: 'POST', body: JSON.stringify({ theme: next }) }).catch(() => {});
      toast(`Theme: ${next}`);
    });

    document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = btn.dataset.themePick;
        applyTheme(next);
        await api('/api/preferences', { method: 'POST', body: JSON.stringify({ theme: next }) }).catch(() => {});
      });
    });

    $('autoplayToggle').addEventListener('change', async () => {
      await api('/api/preferences', {
        method: 'POST',
        body: JSON.stringify({ autoplayNext: $('autoplayToggle').checked }),
      }).catch(() => {});
    });

    $('settingsClearHistoryBtn').addEventListener('click', async () => {
      await api('/api/progress', { method: 'DELETE' });
      state.userState.progress = {};
      renderContinueWatching();
      renderEpisodes();
      renderHero();
      toast('Watch progress reset');
    });

    // Command Palette
    $('openCmdBtn').addEventListener('click', openCmdPalette);
    $('cmdModal').addEventListener('click', (e) => {
      if (e.target === $('cmdModal')) $('cmdModal').classList.add('hidden');
    });
    $('cmdInput').addEventListener('input', renderCmdResults);
  }

  function openCmdPalette() {
    $('cmdModal').classList.remove('hidden');
    $('cmdInput').value = '';
    renderCmdResults();
    setTimeout(() => $('cmdInput').focus(), 20);
  }

  function renderCmdResults() {
    const q = $('cmdInput').value.trim().toLowerCase();
    const items = [
      { label: 'Home: All Movies & Series Directory', sub: '/', run: () => navigateTo('/') },
      ...state.titles.map((t) => ({
        label: `Open ${t.title}`,
        sub: `${t.routePath} • ${t.availableEpisodes} item(s)`,
        run: () => navigateTo(t.routePath),
      })),
      ...state.allItems.map((ep) => ({
        label: `Play ${ep.titleName || ''} ${ep.code}: ${ep.title}`,
        sub: `${ep.routePath} • ${ep.durationFormatted} • ${ep.sizeFormatted}`,
        run: () => navigateTo(ep.routePath),
      })),
      ...(state.series?.cast || []).map((c) => ({
        label: `${c.name} as ${c.character}`,
        sub: 'Cast Profile',
        run: () => switchTab('cast'),
      })),
      { label: 'Preview Trailer Reel', sub: 'Cinematic Season 5 Showcase', run: startPreviewReel },
      { label: 'Open 4K MKV Specs & Storage Analyzer', sub: 'Codec & Track Diagnostics', run: () => switchTab('specs') },
      { label: 'Open Watch Party Sync', sub: 'Real-time SSE room', run: () => switchTab('party') },
      { label: 'Open Library Settings', sub: 'Media folders & themes', run: () => $('settingsModal').classList.remove('hidden') },
    ].filter((x) => !q || x.label.toLowerCase().includes(q) || x.sub.toLowerCase().includes(q));

    $('cmdResults').innerHTML = items
      .slice(0, 12)
      .map(
        (item, idx) => `
        <button class="cmd-item" data-cmd-idx="${idx}">
          <span>${escapeHtml(item.label)}</span>
          <small class="muted">${escapeHtml(item.sub)}</small>
        </button>
      `
      )
      .join('');

    $('cmdResults').querySelectorAll('[data-cmd-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('cmdModal').classList.add('hidden');
        items[Number(btn.dataset.cmdIdx)].run();
      });
    });
  }

  function bindShortcuts() {
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCmdPalette();
        return;
      }

      if (e.key === 'Escape') {
        $('cmdModal').classList.add('hidden');
        $('previewModal').classList.add('hidden');
        $('settingsModal').classList.add('hidden');
        if (!$('playerModal').classList.contains('hidden')) closePlayer();
        return;
      }

      if (typing) return;

      if (e.key === '/') {
        e.preventDefault();
        openCmdPalette();
        return;
      }

      // Player shortcuts when player modal is open
      if (!$('playerModal').classList.contains('hidden')) {
        const video = $('videoEl');
        if (e.code === 'Space') {
          e.preventDefault();
          $('playPauseBtn').click();
        } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
          seekTo(getActualTime() + 10);
        } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
          seekTo(getActualTime() - 10);
        } else if (e.key.toLowerCase() === 'm') {
          $('muteBtn').click();
        } else if (e.key.toLowerCase() === 'f') {
          $('fullscreenBtn').click();
        } else if (e.key.toLowerCase() === 'p') {
          $('pipBtn').click();
        } else if (e.key.toLowerCase() === 'n') {
          playNextEpisode();
        } else if (e.key.toLowerCase() === 'c') {
          $('toggleAmbientBtn').click();
        }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
