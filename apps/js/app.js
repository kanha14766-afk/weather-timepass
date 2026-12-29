/**
 * Apple Music–inspired Liquid Glass PWA
 * Tabs: Home | Explore | Library | Profile
 * Features: Real WebGL2 Liquid Glass TabBar, floating Mini-Player,
 * Full-Screen Now Playing sheet (artwork scale, scrubber, shuffle, repeat,
 * favorite, lyrics toggle, queue drawer), Explore search, local History & Favorites.
 */

import { mountAppTabBar } from './tabbar.js';
import { mountMiniPlayerGlass } from './miniPlayerGlass.js';
import { mountTopPicksGlass } from './topPicksGlass.js';
import { mountExploreSearchGlass } from './exploreSearchGlass.js';
import { mountProfileAvatarGlass } from './profileAvatarGlass.js';
import { getMusicContentHeight } from './musicScene.js';
import { setThumbnailLoadCallback, thumbUrl, highResThumbUrl } from './songs.js';
import {
  getStore,
  subscribeStore,
  isFavorite,
  toggleFavorite,
  clearHistory,
  toggleShuffle,
  cycleRepeat,
} from './store.js';
import {
  initYouTubePlayer,
  getPlayerState,
  playTrack,
  togglePlay,
  playNext,
  playPrev,
  seekTo,
  formatTime,
  subscribePlayer,
} from './player.js';

const PLAY_SVG = '<path d="M8 5v14l11-7z" />';
const PAUSE_SVG = '<path d="M6 5h4v14H6zm8 0h4v14h-4z" />';

const TAB_INDEX = { home: 0, explore: 1, library: 2, profile: 3 };

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function getSafeAreaInsets() {
  const probe = document.getElementById('safe-area-probe');
  if (!probe) return { top: 0, bottom: 0 };
  const cs = getComputedStyle(probe);
  return {
    top: parseFloat(cs.paddingTop) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
  };
}

function initApp() {
  const canvas = document.getElementById('tabbar-canvas');
  const topPicksCanvas = document.getElementById('top-picks-canvas');
  const profileAvatarCanvas = document.getElementById('profile-avatar-canvas');
  const profileAvatarLabel = document.getElementById('profile-avatar-label');
  if (!canvas) return;

  // Explore search bar
  const searchCanvas = document.getElementById('explore-search-canvas');
  const searchWrap = document.getElementById('explore-search-wrap');
  const searchInput = document.getElementById('explore-search-input');
  const searchClear = document.getElementById('explore-search-clear');

  // Mini-player
  const miniPlayerCanvas = document.getElementById('mini-player-canvas');
  const miniPlayer = document.getElementById('mini-player');
  const miniArt = document.getElementById('mini-art');
  const miniTitle = document.getElementById('mini-title');
  const miniArtist = document.getElementById('mini-artist');
  const miniPlay = document.getElementById('mini-play');
  const miniPlayIcon = document.getElementById('mini-play-icon');
  const miniNext = document.getElementById('mini-next');
  const miniProgress = document.getElementById('mini-progress');

  // Full-Screen Now Playing Sheet
  const npSheet = document.getElementById('now-playing');
  const npBackdrop = document.getElementById('np-backdrop');
  const npGrabber = document.getElementById('np-grabber');
  const npMainView = document.getElementById('np-main-view');
  const npLyricsView = document.getElementById('np-lyrics-view');
  const npQueueView = document.getElementById('np-queue-view');
  const npQueueList = document.getElementById('np-queue-list');
  const npArt = document.getElementById('np-art');
  const npTitle = document.getElementById('np-title');
  const npArtist = document.getElementById('np-artist');
  const npFavBtn = document.getElementById('np-fav-btn');
  const npMoreBtn = document.getElementById('np-more-btn');
  const npScrubber = document.getElementById('np-scrubber');
  const npScrubberFill = document.getElementById('np-scrubber-fill');
  const npTimeCur = document.getElementById('np-time-cur');
  const npTimeRem = document.getElementById('np-time-rem');
  const npPrev = document.getElementById('np-prev');
  const npPlay = document.getElementById('np-play');
  const npPlayIcon = document.getElementById('np-play-icon');
  const npNext = document.getElementById('np-next');
  const npLyricsBtn = document.getElementById('np-lyrics-btn');
  const npShuffleBtn = document.getElementById('np-shuffle-btn');
  const npRepeatBtn = document.getElementById('np-repeat-btn');
  const npRepeatBadge = document.getElementById('np-repeat-badge');
  const npQueueBtn = document.getElementById('np-queue-btn');

  initYouTubePlayer();

  let activeTab = 'home';
  let searchQuery = '';
  let quickPicksX = 0;
  let qpVel = 0;
  let qpRaf = 0;
  let qpMaxX = 0;
  let artistsX = 0;
  let arVel = 0;
  let arRaf = 0;
  let arMaxX = 0;
  let trendingX = 0;
  let trVel = 0;
  let trRaf = 0;
  let trMaxX = 0;
  let newToYouX = 0;
  let nyVel = 0;
  let nyRaf = 0;
  let nyMaxX = 0;
  let activeHorizZone = null; // 'quickPicksZone' | 'topArtistsZone' | 'exploreTrendingZone' | 'exploreNewZone' | null
  let npMode = 'art'; // 'art' | 'lyrics' | 'queue'
  const scrollByTab = { home: 0, explore: 0, library: 0, profile: 0 };
  let scrollY = 0;
  let maxScroll = 0;
  let scrollVel = 0;
  let scrollRaf = 0;
  let activePointer = null;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastTime = 0;
  let dragged = false;
  let dragAxis = null; // null | 'x' | 'y'
  let inQuickPicks = false;

  const tabbar = mountAppTabBar(canvas, (_index, item) => {
    switchTab(item.id, false);
  });

  // Lazy-mounted WebGL2 glass instances: non-visible glass never loads until needed
  let miniGlass = null;
  let topPicksGlass = null;
  let exploreSearchGlass = null;
  let profileAvatarGlass = null;

  function ensureMiniPlayerGlass() {
    if (miniGlass || !miniPlayerCanvas || !miniPlayer) return miniGlass;
    miniGlass = mountMiniPlayerGlass(miniPlayerCanvas, miniPlayer, () => ({
      scrollY,
      activeTab,
      searchQuery,
      safeArea: getSafeAreaInsets(),
      quickPicksX,
      artistsX,
      trendingX,
      newToYouX,
    }));
    return miniGlass;
  }

  function ensureTopPicksGlass() {
    if (topPicksGlass || !topPicksCanvas) return topPicksGlass;
    topPicksGlass = mountTopPicksGlass(topPicksCanvas, {
      onPlayTrack: (track) => playTrack(track),
      onScrollDelta: (dy) => {
        stopMomentum();
        applyScroll(scrollY + dy);
      },
      getSceneState: () => ({
        scrollY,
        activeTab,
        safeArea: getSafeAreaInsets(),
      }),
    });
    return topPicksGlass;
  }

  function ensureExploreSearchGlass() {
    if (exploreSearchGlass || !searchCanvas || !searchWrap) return exploreSearchGlass;
    exploreSearchGlass = mountExploreSearchGlass(searchCanvas, searchWrap, () => ({
      scrollY,
      activeTab,
      searchQuery,
      safeArea: getSafeAreaInsets(),
      trendingX,
      newToYouX,
    }));
    return exploreSearchGlass;
  }

  function ensureProfileAvatarGlass() {
    if (profileAvatarGlass || !profileAvatarCanvas) return profileAvatarGlass;
    profileAvatarGlass = mountProfileAvatarGlass(profileAvatarCanvas, profileAvatarLabel, {
      onScrollDelta: (dy) => {
        stopMomentum();
        applyScroll(scrollY + dy);
      },
      getSceneState: () => ({
        scrollY,
        activeTab,
        safeArea: getSafeAreaInsets(),
      }),
    });
    return profileAvatarGlass;
  }

  // Mount initial visible Home glass only
  ensureTopPicksGlass()?.setVisible(true);

  function switchTab(tabId, syncBar = true) {
    if (!tabId) return;
    stopMomentum();
    activeTab = tabId;
    if (syncBar && tabId in TAB_INDEX) {
      tabbar.setSelectedIndex(TAB_INDEX[tabId], true);
    }
    tabbar.setActiveTab(tabId);
    if (tabId === 'home') ensureTopPicksGlass()?.setVisible(true);
    else topPicksGlass?.setVisible(false);
    if (tabId === 'profile') ensureProfileAvatarGlass()?.setVisible(true);
    else profileAvatarGlass?.setVisible(false);
    if (searchWrap) searchWrap.hidden = tabId !== 'explore';
    if (tabId === 'explore') ensureExploreSearchGlass()?.setVisible(true);
    else exploreSearchGlass?.setVisible(false);
    if (lastHasMini) miniGlass?.invalidateBackdrop();
    scrollY = scrollByTab[tabId] || 0;
    recomputeMaxScroll();
    applyScroll(scrollY);
  }

  let thumbTimer = 0;
  setThumbnailLoadCallback(() => {
    if (thumbTimer) return;
    thumbTimer = setTimeout(() => {
      thumbTimer = 0;
      tabbar.redrawScene();
      if (activeTab === 'home') topPicksGlass?.invalidate();
      if (activeTab === 'explore') exploreSearchGlass?.invalidateBackdrop();
      if (lastHasMini) miniGlass?.invalidateBackdrop();
    }, 60);
  });

  function recomputeMaxScroll() {
    const safe = getSafeAreaInsets();
    const hasMini = Boolean(getPlayerState().currentTrack);
    const contentH = getMusicContentHeight(
      activeTab,
      searchQuery,
      safe.top,
      safe.bottom,
      window.innerWidth,
      hasMini
    );
    maxScroll = Math.max(0, contentH - window.innerHeight);
    applyScroll(scrollY);
  }

  let scrollSyncRaf = 0;
  function flushScrollSync() {
    scrollSyncRaf = 0;
    tabbar.setScrollY(scrollY);
    if (activeTab === 'home') topPicksGlass?.invalidate();
    else if (activeTab === 'profile') profileAvatarGlass?.invalidate();
    else if (activeTab === 'explore') exploreSearchGlass?.invalidateBackdrop();
    if (lastHasMini) miniGlass?.invalidateBackdrop();
  }

  function applyScroll(nextY) {
    scrollY = clamp(nextY, 0, maxScroll);
    scrollByTab[activeTab] = scrollY;
    if (!scrollSyncRaf) scrollSyncRaf = requestAnimationFrame(flushScrollSync);
  }

  function stopMomentum() {
    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
    if (qpRaf) { cancelAnimationFrame(qpRaf); qpRaf = 0; }
    if (arRaf) { cancelAnimationFrame(arRaf); arRaf = 0; }
    if (trRaf) { cancelAnimationFrame(trRaf); trRaf = 0; }
    if (nyRaf) { cancelAnimationFrame(nyRaf); nyRaf = 0; }
    scrollVel = 0;
    qpVel = 0;
    arVel = 0;
    trVel = 0;
    nyVel = 0;
  }

  function applyTrendingX(nextX) {
    trendingX = clamp(nextX, 0, trMaxX);
    tabbar.setTrendingX(trendingX);
    exploreSearchGlass?.invalidateBackdrop();
    miniGlass?.invalidateBackdrop();
  }

  function stepTrMomentum() {
    trRaf = 0;
    if (Math.abs(trVel) < 0.04) { trVel = 0; return; }
    const prev = trendingX;
    applyTrendingX(prev + trVel * 16);
    if (trendingX === prev) { trVel = 0; return; }
    trVel *= 0.92;
    trRaf = requestAnimationFrame(stepTrMomentum);
  }

  function applyNewToYouX(nextX) {
    newToYouX = clamp(nextX, 0, nyMaxX);
    tabbar.setNewToYouX(newToYouX);
    exploreSearchGlass?.invalidateBackdrop();
    miniGlass?.invalidateBackdrop();
  }

  function stepNyMomentum() {
    nyRaf = 0;
    if (Math.abs(nyVel) < 0.04) { nyVel = 0; return; }
    const prev = newToYouX;
    applyNewToYouX(prev + nyVel * 16);
    if (newToYouX === prev) { nyVel = 0; return; }
    nyVel *= 0.92;
    nyRaf = requestAnimationFrame(stepNyMomentum);
  }

  function applyArtistsX(nextX) {
    artistsX = clamp(nextX, 0, arMaxX);
    tabbar.setArtistsX(artistsX);
    miniGlass?.invalidateBackdrop();
  }

  function stepArMomentum() {
    arRaf = 0;
    if (Math.abs(arVel) < 0.04) {
      arVel = 0;
      return;
    }
    const prev = artistsX;
    applyArtistsX(prev + arVel * 16);
    if (artistsX === prev) {
      arVel = 0;
      return;
    }
    arVel *= 0.92;
    arRaf = requestAnimationFrame(stepArMomentum);
  }

  function applyQuickPicksX(nextX) {
    quickPicksX = clamp(nextX, 0, qpMaxX);
    tabbar.setQuickPicksX(quickPicksX);
    miniGlass?.invalidateBackdrop();
  }

  function stepQpMomentum() {
    qpRaf = 0;
    if (Math.abs(qpVel) < 0.04) {
      qpVel = 0;
      return;
    }
    const prev = quickPicksX;
    applyQuickPicksX(prev + qpVel * 16);
    if (quickPicksX === prev) {
      qpVel = 0;
      return;
    }
    qpVel *= 0.92;
    qpRaf = requestAnimationFrame(stepQpMomentum);
  }

  function stepMomentum() {
    scrollRaf = 0;
    if (Math.abs(scrollVel) < 0.04) {
      scrollVel = 0;
      return;
    }
    const prev = scrollY;
    applyScroll(prev + scrollVel * 16);
    if (scrollY === prev) {
      scrollVel = 0;
      return;
    }
    scrollVel *= 0.92;
    scrollRaf = requestAnimationFrame(stepMomentum);
  }

  // ── Explore Search Bar ──
  function syncSearch() {
    searchQuery = searchInput?.value || '';
    if (searchClear) searchClear.hidden = searchQuery.length === 0;
    tabbar.setSearchQuery(searchQuery);
    exploreSearchGlass?.invalidateBackdrop();
    miniGlass?.invalidateBackdrop();
    scrollY = 0;
    scrollByTab.explore = 0;
    recomputeMaxScroll();
  }
  searchInput?.addEventListener('input', syncSearch);
  searchClear?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    syncSearch();
    searchInput?.focus();
  });

  // ── Now Playing Sheet Helpers ──
  function openNowPlaying() {
    if (!getPlayerState().currentTrack || !npSheet) return;
    npSheet.classList.add('is-open');
    npSheet.setAttribute('aria-hidden', 'false');
    renderQueue();
  }

  function closeNowPlaying() {
    if (!npSheet) return;
    npSheet.classList.remove('is-open');
    npSheet.setAttribute('aria-hidden', 'true');
  }

  function setNpMode(mode) {
    npMode = npMode === mode ? 'art' : mode;
    if (npMainView) npMainView.hidden = npMode !== 'art';
    if (npLyricsView) npLyricsView.hidden = npMode !== 'lyrics';
    if (npQueueView) npQueueView.hidden = npMode !== 'queue';
    npLyricsBtn?.classList.toggle('is-active', npMode === 'lyrics');
    npQueueBtn?.classList.toggle('is-active', npMode === 'queue');
    if (npMode === 'queue') renderQueue();
  }

  function renderQueue() {
    if (!npQueueList) return;
    const pState = getPlayerState();
    const curId = pState.currentTrack?.id;
    npQueueList.innerHTML = '';
    for (const t of pState.queue) {
      const row = document.createElement('div');
      row.className = `np-queue-item${t.id === curId ? ' is-active' : ''}`;
      row.innerHTML = `
        <img src="${thumbUrl(t.id)}" alt="" />
        <div class="np-queue-meta">
          <div class="np-queue-title">${t.title}</div>
          <div class="np-queue-artist">${t.artist}</div>
        </div>
      `;
      row.addEventListener('click', () => playTrack(t));
      npQueueList.appendChild(row);
    }
  }

  function syncStoreUi() {
    const store = getStore();
    const curId = getPlayerState().currentTrack?.id;
    npFavBtn?.classList.toggle('is-liked', Boolean(curId && isFavorite(curId)));
    npShuffleBtn?.classList.toggle('is-active', store.shuffle);
    npRepeatBtn?.classList.toggle('is-active', store.repeat !== 'off');
    if (npRepeatBadge) npRepeatBadge.hidden = store.repeat !== 'one';
    tabbar.redrawScene();
    miniGlass?.invalidateBackdrop();
  }

  subscribeStore(syncStoreUi);

  let lastHasMini = false;
  let lastPlayingId = null;
  subscribePlayer((pState) => {
    const t = pState.currentTrack;
    const hasMini = Boolean(t);
    const curId = t ? t.id : null;
    if (!t) {
      if (miniPlayer) miniPlayer.hidden = true;
      miniGlass?.setVisible(false);
      if (lastHasMini) {
        lastHasMini = false;
        recomputeMaxScroll();
      }
      if (lastPlayingId !== null) {
        lastPlayingId = null;
        tabbar.redrawScene();
      }
      return;
    }
    if (miniPlayer) miniPlayer.hidden = false;
    ensureMiniPlayerGlass()?.setVisible(true);
    if (!lastHasMini) {
      lastHasMini = true;
      recomputeMaxScroll();
    }
    const artSmall = thumbUrl(t.id);
    const artBig = highResThumbUrl(t.id);

    if (miniArt) miniArt.src = artSmall;
    if (miniTitle) miniTitle.textContent = t.title;
    if (miniArtist) miniArtist.textContent = t.artist;
    if (miniPlayIcon) miniPlayIcon.innerHTML = pState.playing ? PAUSE_SVG : PLAY_SVG;
    if (miniProgress) miniProgress.style.width = `${(pState.progress * 100).toFixed(1)}%`;

    if (npSheet) npSheet.classList.toggle('is-playing', pState.playing);
    if (npArt && npArt.getAttribute('src') !== artBig) npArt.src = artBig;
    if (npBackdrop) npBackdrop.style.backgroundImage = `url(${artBig})`;
    if (npTitle) npTitle.textContent = t.title;
    if (npArtist) npArtist.textContent = t.artist;
    if (npPlayIcon) npPlayIcon.innerHTML = pState.playing ? PAUSE_SVG : PLAY_SVG;
    if (npScrubberFill) npScrubberFill.style.width = `${(pState.progress * 100).toFixed(2)}%`;
    if (npTimeCur) npTimeCur.textContent = formatTime(pState.currentTime);
    if (npTimeRem) npTimeRem.textContent = `-${formatTime(Math.max(0, pState.duration - pState.currentTime))}`;
    npFavBtn?.classList.toggle('is-liked', isFavorite(t.id));

    if (npMode === 'queue' && curId !== lastPlayingId) renderQueue();
    // Only redraw full-screen canvas + WebGL mipmaps when the playing track actually changes
    if (curId !== lastPlayingId) {
      lastPlayingId = curId;
      tabbar.redrawScene();
      miniGlass?.invalidateBackdrop();
    }
  });

  // Mini-player clicks
  miniPlayer?.addEventListener('click', openNowPlaying);
  miniPlay?.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
  miniNext?.addEventListener('click', (e) => { e.stopPropagation(); playNext(); });

  // Now Playing controls
  npGrabber?.addEventListener('click', closeNowPlaying);
  npPrev?.addEventListener('click', playPrev);
  npPlay?.addEventListener('click', () => togglePlay());
  npNext?.addEventListener('click', playNext);
  npFavBtn?.addEventListener('click', () => {
    const id = getPlayerState().currentTrack?.id;
    if (id) toggleFavorite(id);
  });
  npMoreBtn?.addEventListener('click', () => {
    const t = getPlayerState().currentTrack;
    if (t && navigator.share) {
      navigator.share({ title: t.title, text: `${t.title} — ${t.artist}` }).catch(() => {});
    }
  });
  npLyricsBtn?.addEventListener('click', () => setNpMode('lyrics'));
  npQueueBtn?.addEventListener('click', () => setNpMode('queue'));
  npShuffleBtn?.addEventListener('click', toggleShuffle);
  npRepeatBtn?.addEventListener('click', cycleRepeat);

  // Scrubber drag/seek
  let scrubbing = false;
  const scrubAt = (clientX) => {
    if (!npScrubber) return;
    const r = npScrubber.getBoundingClientRect();
    seekTo((clientX - r.left) / Math.max(1, r.width));
  };
  npScrubber?.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    try { npScrubber.setPointerCapture(e.pointerId); } catch (_) {}
    scrubAt(e.clientX);
  });
  npScrubber?.addEventListener('pointermove', (e) => {
    if (scrubbing) scrubAt(e.clientX);
  });
  npScrubber?.addEventListener('pointerup', () => { scrubbing = false; });
  npScrubber?.addEventListener('pointercancel', () => { scrubbing = false; });

  // Wheel / trackpad scrolling (only when Now Playing sheet is closed)
  window.addEventListener(
    'wheel',
    (e) => {
      if (npSheet?.classList.contains('is-open')) return;
      e.preventDefault();
      stopMomentum();
      applyScroll(scrollY + e.deltaY);
    },
    { passive: false }
  );

  // Touch drag scrolling + tap hit-testing on canvas (Top Picks glass handles its own press/glow)
  canvas.addEventListener('pointerdown', (e) => {
    if (tabbar.controller.tracking) return;
    if (activeTab === 'home' && topPicksGlass?.handlePointerDown(e)) {
      stopMomentum();
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }
    if (activeTab === 'profile' && profileAvatarGlass?.handlePointerDown(e)) {
      stopMomentum();
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }
    stopMomentum();
    activePointer = e.pointerId;
    downX = e.clientX;
    downY = e.clientY;
    lastX = e.clientX;
    lastY = e.clientY;
    lastTime = performance.now();
    dragged = false;
    dragAxis = null;
    inQuickPicks = false;
    activeHorizZone = null;
    const docY = e.clientY + scrollY;
    const hits = tabbar.getHitboxes();
    const qpZone = hits.find((h) => h.type === 'quickPicksZone');
    const arZone = hits.find((h) => h.type === 'topArtistsZone');
    const trZone = hits.find((h) => h.type === 'exploreTrendingZone');
    const nyZone = hits.find((h) => h.type === 'exploreNewZone');
    if (qpZone && docY >= qpZone.y && docY <= qpZone.y + qpZone.h) {
      inQuickPicks = true;
      activeHorizZone = 'quickPicksZone';
      qpMaxX = qpZone.maxScrollX || 0;
    } else if (arZone && docY >= arZone.y && docY <= arZone.y + arZone.h) {
      inQuickPicks = true;
      activeHorizZone = 'topArtistsZone';
      arMaxX = arZone.maxScrollX || 0;
    } else if (trZone && docY >= trZone.y && docY <= trZone.y + trZone.h) {
      inQuickPicks = true;
      activeHorizZone = 'exploreTrendingZone';
      trMaxX = trZone.maxScrollX || 0;
    } else if (nyZone && docY >= nyZone.y && docY <= nyZone.y + nyZone.h) {
      inQuickPicks = true;
      activeHorizZone = 'exploreNewZone';
      nyMaxX = nyZone.maxScrollX || 0;
    }
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  });

  canvas.addEventListener('pointermove', (e) => {
    topPicksGlass?.handlePointerMove(e);
    profileAvatarGlass?.handlePointerMove(e);
    if (activePointer !== e.pointerId) return;
    const now = performance.now();
    const dx = lastX - e.clientX;
    const dy = lastY - e.clientY;
    const dt = Math.max(4, now - lastTime);
    lastX = e.clientX;
    lastY = e.clientY;
    lastTime = now;

    if (!dragAxis && Math.hypot(e.clientX - downX, e.clientY - downY) > 7) {
      dragged = true;
      dragAxis = inQuickPicks && Math.abs(e.clientX - downX) > Math.abs(e.clientY - downY) ? 'x' : 'y';
    }

    if (dragAxis === 'x') {
      if (activeHorizZone === 'topArtistsZone') {
        arVel = dx / dt;
        applyArtistsX(artistsX + dx);
      } else if (activeHorizZone === 'exploreTrendingZone') {
        trVel = dx / dt;
        applyTrendingX(trendingX + dx);
      } else if (activeHorizZone === 'exploreNewZone') {
        nyVel = dx / dt;
        applyNewToYouX(newToYouX + dx);
      } else {
        qpVel = dx / dt;
        applyQuickPicksX(quickPicksX + dx);
      }
    } else if (dragAxis === 'y' || !inQuickPicks) {
      scrollVel = dy / dt;
      applyScroll(scrollY + dy);
    }
  });

  const onPointerUp = (e) => {
    topPicksGlass?.handlePointerUp(e);
    profileAvatarGlass?.handlePointerUp(e);
    if (activePointer !== e.pointerId) return;
    const wasAxisX = dragAxis === 'x';
    activePointer = null;
    dragAxis = null;

    if (!dragged) {
      const x = e.clientX;
      const y = e.clientY + scrollY;
      for (const h of tabbar.getHitboxes()) {
        if (
          h.type === 'quickPicksZone' ||
          h.type === 'topArtistsZone' ||
          h.type === 'exploreTrendingZone' ||
          h.type === 'exploreNewZone'
        ) continue;
        if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) {
          if (h.type === 'track') {
            playTrack(h.track);
          } else if (h.type === 'tab') {
            switchTab(h.tab, true);
          } else if (h.type === 'libJump') {
            if (h.section === 'all') {
              switchTab('home', true);
            } else {
              applyScroll(h.targetY || 0);
            }
          } else if (h.type === 'toggleShuffle') {
            toggleShuffle();
          } else if (h.type === 'cycleRepeat') {
            cycleRepeat();
          } else if (h.type === 'clearHistory') {
            clearHistory();
            recomputeMaxScroll();
          }
          break;
        }
      }
      return;
    }

    if (wasAxisX) {
      if (activeHorizZone === 'topArtistsZone') {
        if (Math.abs(arVel) > 0.06 && !arRaf) arRaf = requestAnimationFrame(stepArMomentum);
      } else if (activeHorizZone === 'exploreTrendingZone') {
        if (Math.abs(trVel) > 0.06 && !trRaf) trRaf = requestAnimationFrame(stepTrMomentum);
      } else if (activeHorizZone === 'exploreNewZone') {
        if (Math.abs(nyVel) > 0.06 && !nyRaf) nyRaf = requestAnimationFrame(stepNyMomentum);
      } else if (Math.abs(qpVel) > 0.06 && !qpRaf) {
        qpRaf = requestAnimationFrame(stepQpMomentum);
      }
    } else if (Math.abs(scrollVel) > 0.06 && !scrollRaf) {
      scrollRaf = requestAnimationFrame(stepMomentum);
    }
  };
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', () => { activePointer = null; });

  window.addEventListener('resize', recomputeMaxScroll);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', recomputeMaxScroll);
  }
  syncStoreUi();
  recomputeMaxScroll();

  window.__musicApp = { tabbar, switchTab, playTrack, togglePlay, playNext, playPrev, openNowPlaying, closeNowPlaying };
}

initApp();
