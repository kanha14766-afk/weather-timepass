/**
 * Mobile-only Glass Demo App
 * Default theme palette: Smoked Iris (#22192B -> #6D5B7E -> #C8BCD6 -> #F2EEF6)
 */

import { mountAppTabBar } from './tabbar.js';
import { mountAppTopBar } from './topbar.js';
import { getCurrentPalette, getCssGradientString, getSafeAreaInsets } from './gradient.js';
import { getWeatherContentHeight } from './weatherScene.js';

export const APP_CONFIG = {
  name: 'Glass Demo App',
  palette: getCurrentPalette().name,
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function initApp() {
  const root = document.getElementById('app-content');
  const tabbarCanvas = document.getElementById('tabbar-canvas');
  const topbarCanvas = document.getElementById('topbar-canvas');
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
    scrollY: 0,
  };

  const tabbar = mountAppTabBar(tabbarCanvas, (index, item) => {
    state.activeTab = item.id;
    document.dispatchEvent(
      new CustomEvent('app:tabchange', { detail: { index, item } })
    );
  });
  tabbar.notifyThemeChanged(palette);

  let smoothScrollRaf = 0;
  function smoothScrollToTop() {
    stopMomentum();
    if (smoothScrollRaf) cancelAnimationFrame(smoothScrollRaf);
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

  const topbar = mountAppTopBar(
    topbarCanvas,
    (query) => {
      document.dispatchEvent(
        new CustomEvent('app:search', { detail: { query } })
      );
    },
    smoothScrollToTop
  );

  // ── Smooth Touch + Wheel Scroll Controller (feeds live scrollY to both glass canvases) ──
  let maxScroll = 0;
  let scrollVel = 0;
  let scrollRaf = 0;
  let activeScrollPointer = null;
  let lastPointerY = 0;
  let lastPointerTime = 0;

  function recomputeMaxScroll() {
    const safe = getSafeAreaInsets();
    const contentH = getWeatherContentHeight(window.innerWidth, safe.top, safe.bottom);
    maxScroll = Math.max(0, contentH - window.innerHeight);
    applyScroll(state.scrollY);
  }

  function applyScroll(nextY) {
    const clamped = clamp(nextY, 0, maxScroll);
    state.scrollY = clamped;
    tabbar.setScrollY(clamped);
    topbar.setScrollY(clamped);
  }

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

  // Wheel / trackpad scrolling anywhere on screen
  window.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      stopMomentum();
      applyScroll(state.scrollY + e.deltaY);
    },
    { passive: false }
  );

  // Touch / pointer drag scrolling on canvas (skips drags handled by the TabBar pill)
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
  };
}

initApp();
