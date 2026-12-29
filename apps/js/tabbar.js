/**
 * Real WebGL2 Liquid Glass TabBar for the Apple Music–inspired PWA.
 * Reuses the exact 1:1 UiUi + IPR engine from ../../liquid-glass/tabbar/.
 *
 * - 4 tabs: Home | Explore | Library | Profile
 * - Signature Apple Music Red (#FA243C) active tint
 * - Dark regular Liquid Glass physically refracting scrolling album art & lists!
 */

import { TABBAR_CONFIG } from '../../liquid-glass/tabbar/config.js';
import { TabBarController } from '../../liquid-glass/tabbar/tabbar.js';
import { TabBarGLPipeline } from '../../liquid-glass/tabbar/gl/pipeline.js';
import { buildBinomialMipmap } from '../../liquid-glass/core/gl/glUtils.js';
import { drawMusicScene } from './musicScene.js';

function getSafeAreaInsets() {
  const probe = document.getElementById('safe-area-probe');
  if (!probe) return { top: 0, bottom: 0 };
  const cs = getComputedStyle(probe);
  return {
    top: parseFloat(cs.paddingTop) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
  };
}

export function buildMusicTabBarConfig() {
  const config = structuredClone(TABBAR_CONFIG);

  config.theme = 'dark';
  config.idiom = 'phone';
  config.showControls = false;
  config.backdrop = {
    image: null,
    fit: 'cover',
    mode: 'image',
  };

  // Cool ice-blue accent matched to the Nordic Fjord background (#0F1F2E -> #3A617E -> #A3BED0 -> #EDF3F7)
  config.tintColor = {
    r: 0x76 / 255,
    g: 0xb9 / 255,
    b: 0xe0 / 255,
    a: 1.0,
  };

  config.layout.verticalAlign = 'bottom';
  config.layout.outerMargin = 16;
  config.layout.maxWidth = 420;
  config.layout.bottomOffset = Math.max(14, Math.round(getSafeAreaInsets().bottom) + 10);

  config.items = [
    { id: 'home',    label: 'Home',    icon: 'home',    enabled: true },
    { id: 'explore', label: 'Explore', icon: 'compass', enabled: true },
    { id: 'library', label: 'Library', icon: 'folder',  enabled: true },
    { id: 'profile', label: 'Profile', icon: 'profile', enabled: true },
  ];
  config.initialSelectedIndex = 0;

  return config;
}

export function mountAppTabBar(canvas, onSelectionChange = null) {
  const config = buildMusicTabBarConfig();
  const pipeline = new TabBarGLPipeline(canvas);

  let currentScrollY = 0;
  let currentQuickPicksX = 0;
  let currentArtistsX = 0;
  let currentTrendingX = 0;
  let currentNewToYouX = 0;
  let activeTab = 'home';
  let searchQuery = '';
  let lastHitboxes = [];

  pipeline.updateBackdropTexture = function updateMusicBackdrop() {
    const gl = this.gl;
    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    if (this.backdropCanvas.width !== pw || this.backdropCanvas.height !== ph) {
      this.backdropCanvas.width = pw;
      this.backdropCanvas.height = ph;
    }
    const dpr = this.dpr || 1;
    lastHitboxes = drawMusicScene(
      this.backdropCtx,
      pw,
      ph,
      dpr,
      currentScrollY,
      activeTab,
      searchQuery,
      getSafeAreaInsets(),
      currentQuickPicksX,
      currentArtistsX,
      currentTrendingX,
      currentNewToYouX
    );

    gl.bindTexture(gl.TEXTURE_2D, this.rtBackdrop.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.backdropCanvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    buildBinomialMipmap(gl, this.rtBackdrop, this.progDownsample, this.vao);

    this.fboBaseDirty = true;
    this.lastPlatterKey = '';
    this.lastDirtyRect = null;
    this.backdropDirty = false;
  };

  const controller = new TabBarController(config, (index, item) => {
    if (typeof onSelectionChange === 'function') {
      onSelectionChange(index, item);
    }
  });

  let rafId = 0;
  function renderFrame() {
    rafId = 0;
    const now = performance.now() * 0.001;
    const keepGoing = controller.step(now);
    pipeline.render(controller.getRenderState(), config);
    if (keepGoing) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function requestFrame() {
    controller.dirty = true;
    if (!rafId) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function handleResize() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    config.layout.bottomOffset = Math.max(14, Math.round(getSafeAreaInsets().bottom) + 10);
    pipeline.resize(vw, vh, dpr);
    controller.layout(vw, vh);
    requestFrame();
  }

  window.addEventListener('resize', handleResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleResize);
  }
  handleResize();

  canvas.addEventListener('pointerdown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (controller.handlePointerDown(x, y, e.pointerId, performance.now() * 0.001)) {
      canvas.setPointerCapture(e.pointerId);
      requestFrame();
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    controller.handlePointerMove(x, y, e.pointerId, performance.now() * 0.001);
    if (controller.tracking) {
      requestFrame();
    }
  });

  const onPointerFinish = (e, cancelled) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    controller.handlePointerUp(x, y, e.pointerId, performance.now() * 0.001, cancelled);
    requestFrame();
  };

  canvas.addEventListener('pointerup', (e) => onPointerFinish(e, false));
  canvas.addEventListener('pointercancel', (e) => onPointerFinish(e, true));

  return {
    config,
    controller,
    pipeline,
    requestFrame,
    setSelectedIndex(index, animated = true) {
      controller.setSelectedIndex(index, animated);
      requestFrame();
    },
    getHitboxes() {
      return lastHitboxes;
    },
    setScrollY(y) {
      if (Math.abs(y - currentScrollY) < 0.01) return;
      currentScrollY = y;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setQuickPicksX(x) {
      if (Math.abs(x - currentQuickPicksX) < 0.01) return;
      currentQuickPicksX = x;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setArtistsX(x) {
      if (Math.abs(x - currentArtistsX) < 0.01) return;
      currentArtistsX = x;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setTrendingX(x) {
      if (Math.abs(x - currentTrendingX) < 0.01) return;
      currentTrendingX = x;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setNewToYouX(x) {
      if (Math.abs(x - currentNewToYouX) < 0.01) return;
      currentNewToYouX = x;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setActiveTab(tabId) {
      if (activeTab === tabId) return;
      activeTab = tabId;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setSearchQuery(q) {
      if (searchQuery === q) return;
      searchQuery = q;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    redrawScene() {
      pipeline.backdropDirty = true;
      requestFrame();
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleResize);
      }
    },
  };
}
