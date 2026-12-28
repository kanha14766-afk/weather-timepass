/**
 * Mobile-only Glass Weather App
 * Default theme palette: Smoked Iris (#F2EEF6 -> #C8BCD6 -> #6D5B7E -> #22192B)
 * Tabs: Home | Explore | Settings | Profile
 */

import { mountAppTabBar } from './tabbar.js';
import { mountAppTopBar } from './topbar.js';
import { getCurrentPalette, getCssGradientString, getSafeAreaInsets } from './gradient.js';
import { getWeatherContentHeight } from './weatherScene.js';
import { getSettingsContentHeight } from './settingsScene.js';
import { getSettings, subscribeSettings } from './settingsState.js';
import {
  fetchDefaultWeather,
  fetchCurrentLocationWeather,
  getWeatherData,
} from './weatherData.js';

export const APP_CONFIG = {
  name: 'Glass Weather App',
  palette: getCurrentPalette().name,
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function initApp() {
  const root = document.getElementById('app-content');
  const tabbarCanvas = document.getElementById('tabbar-canvas');
  const topbarCanvas = document.getElementById('topbar-canvas');
  const settingsCanvas = document.getElementById('settings-canvas');
  const bgGradientEl = document.querySelector('.bg-gradient');
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (!root || !tabbarCanvas || !topbarCanvas) return;

  const palette = getCurrentPalette();
  if (bgGradientEl) {
    bgGradientEl.style.background = getCssGradientString(palette);
  }
  if (themeMeta) {
    themeMeta.setAttribute('content', palette.topHex);
  }

  const state = {
    activeTab: 'home',
    paletteName: palette.name,
    scrollByTab: { home: 0, explore: 0, settings: 0, profile: 0 },
    scrollY: 0,
  };

  let maxScroll = 0;
  let scrollVel = 0;
  let scrollRaf = 0;
  let smoothScrollRaf = 0;
  let activeScrollPointer = null;
  let lastPointerY = 0;
  let lastPointerTime = 0;

  const tabbar = mountAppTabBar(tabbarCanvas, (index, item) => {
    switchPage(item.id);
    document.dispatchEvent(
      new CustomEvent('app:tabchange', { detail: { index, item } })
    );
  });
  tabbar.notifyThemeChanged(palette);
  tabbar.applySettings(getSettings());

  function redrawWeatherScene() {
    tabbar.pipeline.backdropDirty = true;
    tabbar.requestFrame();
    if (state.activeTab !== 'settings') {
      topbar.pipeline.backdropDirty = true;
      topbar.requestFrame();
    }
  }

  function applyScroll(nextY) {
    const clamped = clamp(nextY, 0, maxScroll);
    state.scrollY = clamped;
    state.scrollByTab[state.activeTab] = clamped;
    tabbar.setScrollY(clamped);
    if (state.activeTab === 'settings') {
      settingsControls?.setScrollY(clamped);
    } else {
      topbar.setScrollY(clamped);
    }
  }

  function stopMomentum() {
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    if (smoothScrollRaf) {
      cancelAnimationFrame(smoothScrollRaf);
      smoothScrollRaf = 0;
    }
    scrollVel = 0;
  }

  function smoothScrollToTop() {
    stopMomentum();
    const tick = () => {
      smoothScrollRaf = 0;
      const remaining = state.scrollY;
      if (remaining < 0.8) {
        applyScroll(0);
        return;
      }
      applyScroll(remaining * 0.82);
      smoothScrollRaf = requestAnimationFrame(tick);
    };
    smoothScrollRaf = requestAnimationFrame(tick);
  }

  const topbar = mountAppTopBar(topbarCanvas, {
    onLocation: () => {
      smoothScrollToTop();
      fetchCurrentLocationWeather()
        .then(redrawWeatherScene)
        .catch(() => {});
      document.dispatchEvent(new CustomEvent('app:location'));
    },
    onPageChange: (pageIndex) => {
      document.dispatchEvent(new CustomEvent('app:pagechange', { detail: { pageIndex } }));
    },
    onShare: () => {
      const d = getWeatherData();
      if (navigator.share) {
        navigator.share({
          title: `${d.city} Weather`,
          text: `${d.temp}° · ${d.condition} · H:${d.high}° L:${d.low}° · AQI ${d.aqi} (${d.aqiLabel})`,
        }).catch(() => {});
      }
      document.dispatchEvent(new CustomEvent('app:share'));
    },
    onMore: () => {
      tabbar.setSelectedIndex(2, true);
      switchPage('settings');
      document.dispatchEvent(new CustomEvent('app:more'));
    },
  });

  // Lazy-load Settings WebGL2 context, shaders, FBOs & Track@3x.png ONLY when user opens Settings
  let settingsControls = null;
  let settingsLoadPromise = null;

  function ensureSettingsControls() {
    if (settingsControls || !settingsCanvas) return Promise.resolve(settingsControls);
    if (!settingsLoadPromise) {
      settingsLoadPromise = import('./settingsControls.js')
        .then(({ mountSettingsControls }) => {
          settingsControls = mountSettingsControls(settingsCanvas, {
            onScrollDelta: (dy) => {
              stopMomentum();
              applyScroll(state.scrollY + dy);
            },
          });
          if (window.__glassApp) window.__glassApp.settingsControls = settingsControls;
          if (state.activeTab === 'settings') {
            settingsControls?.setScrollY(state.scrollY);
            settingsControls?.setVisible(true);
          }
          return settingsControls;
        })
        .catch(() => null);
    }
    return settingsLoadPromise;
  }

  function recomputeMaxScroll() {
    const safe = getSafeAreaInsets();
    const contentH =
      state.activeTab === 'settings'
        ? getSettingsContentHeight(window.innerWidth, safe.top, safe.bottom)
        : getWeatherContentHeight(window.innerWidth, safe.top, safe.bottom);
    maxScroll = Math.max(0, contentH - window.innerHeight);
    applyScroll(state.scrollY);
  }

  function switchPage(tabId) {
    if (!tabId || state.activeTab === tabId) return;
    stopMomentum();
    state.activeTab = tabId;
    const isSettings = tabId === 'settings';

    if (themeMeta) {
      themeMeta.setAttribute('content', isSettings ? '#F1EFEA' : palette.topHex);
    }

    tabbar.setActivePage(tabId);
    topbar.setVisible(!isSettings);
    if (isSettings) {
      if (settingsControls) {
        settingsControls.setVisible(true);
      } else {
        ensureSettingsControls();
      }
    } else {
      settingsControls?.setVisible(false);
    }

    state.scrollY = state.scrollByTab[tabId] || 0;
    recomputeMaxScroll();
    applyScroll(state.scrollY);
  }

  // Subscribe to live Settings updates -> only redraw active surfaces
  subscribeSettings((nextSettings) => {
    tabbar.applySettings(nextSettings);
    if (state.activeTab === 'settings') {
      settingsControls?.invalidate();
    } else {
      topbar.pipeline.backdropDirty = true;
      topbar.requestFrame();
    }
  });

  // Immediately fetch live Open-Meteo weather + US AQI (no API key required)
  fetchDefaultWeather()
    .then(redrawWeatherScene)
    .catch(() => {});

  // ── Wheel + Touch Momentum Scrolling ──
  function stepMomentum() {
    scrollRaf = 0;
    if (Math.abs(scrollVel) < 0.04) {
      scrollVel = 0;
      return;
    }
    const prev = state.scrollY;
    applyScroll(prev + scrollVel * 16);
    if (state.scrollY === prev) {
      scrollVel = 0;
      return;
    }
    scrollVel *= 0.92;
    scrollRaf = requestAnimationFrame(stepMomentum);
  }

  window.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      stopMomentum();
      applyScroll(state.scrollY + e.deltaY);
    },
    { passive: false }
  );

  tabbarCanvas.addEventListener('pointerdown', (e) => {
    if (tabbar.controller.tracking) return;
    stopMomentum();
    activeScrollPointer = e.pointerId;
    lastPointerY = e.clientY;
    lastPointerTime = performance.now();
    try {
      tabbarCanvas.setPointerCapture(e.pointerId);
    } catch (_) {}
  });

  tabbarCanvas.addEventListener('pointermove', (e) => {
    if (activeScrollPointer !== e.pointerId) return;
    const now = performance.now();
    const dy = lastPointerY - e.clientY;
    const dt = Math.max(4, now - lastPointerTime);
    lastPointerY = e.clientY;
    lastPointerTime = now;
    scrollVel = dy / dt;
    applyScroll(state.scrollY + dy);
  });

  const endScrollPointer = (e) => {
    if (activeScrollPointer !== e.pointerId) return;
    activeScrollPointer = null;
    if (Math.abs(scrollVel) > 0.06 && !scrollRaf) {
      scrollRaf = requestAnimationFrame(stepMomentum);
    }
  };
  tabbarCanvas.addEventListener('pointerup', endScrollPointer);
  tabbarCanvas.addEventListener('pointercancel', endScrollPointer);

  window.addEventListener('resize', recomputeMaxScroll);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', recomputeMaxScroll);
  }
  recomputeMaxScroll();

  window.__glassApp = {
    config: APP_CONFIG,
    state,
    root,
    tabbar,
    topbar,
    settingsControls,
    switchPage,
  };
}

initApp();
