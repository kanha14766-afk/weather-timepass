/**
 * Real WebGL2 Liquid Glass TabBar for the mobile demo app.
 * Reuses the exact 1:1 UiUi + IPR engine from ../../liquid-glass/tabbar/
 * with zero modifications to the core library.
 *
 * - 4 mobile links (Home, Explore, Search, Profile)
 * - Exact spring physics, LiquidLens lift/warp/dispersion, Flex glow
 * - Gradient backdrop (#0F1F2E -> #3A617E -> #A3BED0 -> #EDF3F7) rendered
 *   inside WebGL2 so the glass physically refracts the real app background
 * - Active tab tint matched to our palette (#264B68) instead of #0091FF
 */

import { TABBAR_CONFIG } from '../../liquid-glass/tabbar/config.js';
import { TabBarController } from '../../liquid-glass/tabbar/tabbar.js';
import { TabBarGLPipeline } from '../../liquid-glass/tabbar/gl/pipeline.js';
import { buildBinomialMipmap } from '../../liquid-glass/core/gl/glUtils.js';
import { drawWeatherScene } from './weatherScene.js';
import { drawSettingsScene } from './settingsScene.js';
import { getActiveTint } from './settingsState.js';
import { getCurrentPalette, getSafeAreaInsets } from './gradient.js';

export function buildMobileTabBarConfig() {
  const config = structuredClone(TABBAR_CONFIG);

  // Regular dark glass material matches the dark bottom (#22192B)
  config.theme = 'dark';
  config.idiom = 'phone';
  config.showControls = false;

  // Keep mode as 'image' so raw UiUi refraction, bleed, rim & dispersion shaders run
  config.backdrop = {
    image: null,
    fit: 'cover',
    mode: 'image',
  };

  // Matching deep steel-navy accent from our palette (replaces classic #0091FF)
  config.tintColor = {
    r: 0x26 / 255,
    g: 0x4b / 255,
    b: 0x68 / 255,
    a: 1.0,
  };

  // Mobile bottom placement (floating pill above safe-area)
  config.layout.verticalAlign = 'bottom';
  config.layout.outerMargin = 18;
  config.layout.maxWidth = 420;
  config.layout.bottomOffset = Math.max(14, Math.round(getSafeAreaInsets().bottom) + 10);

  // 4 mobile navigation links (Search replaced with Settings)
  config.items = [
    { id: 'home',     label: 'Home',     icon: 'home',     enabled: true },
    { id: 'explore',  label: 'Explore',  icon: 'compass',  enabled: true },
    {
      id: 'settings',
      label: 'Settings',
      icon: 'settings',
      iconViewBox: 1024,
      iconPath:
        'M512 326.4a185.6 185.6 0 1 0 0 371.2 185.6 185.6 0 0 0 0-371.2zM398.933333 512a113.066667 113.066667 0 1 1 226.133334 0 113.066667 113.066667 0 0 1-226.133334 0z ' +
        'M640.426667 113.066667H383.573333a206.933333 206.933333 0 0 0-185.728 115.626666l-94.378666 192a206.933333 206.933333 0 0 0 0 182.613334l94.378666 192a206.933333 206.933333 0 0 0 185.728 115.626666h256.768a206.933333 206.933333 0 0 0 185.728-115.626666l94.378667-192a206.933333 206.933333 0 0 0 0-182.613334l-94.378667-192a206.933333 206.933333 0 0 0-185.728-115.626666zM383.573333 185.6h256.768c51.242667 0 98.005333 29.141333 120.618667 75.093333l94.378667 192a134.4 134.4 0 0 1 0 118.613334l-94.378667 192a134.4 134.4 0 0 1-120.618667 75.093333H383.616a134.4 134.4 0 0 1-120.618667-75.093333l-94.378666-192a134.4 134.4 0 0 1 0-118.613334l94.378666-192a134.4 134.4 0 0 1 120.618667-75.093333z',
      enabled: true,
    },
    { id: 'profile',  label: 'Profile',  icon: 'profile',  enabled: true },
  ];
  config.initialSelectedIndex = 0;

  return config;
}

export function mountAppTabBar(canvas, onSelectionChange = null) {
  const config = buildMobileTabBarConfig();
  const pipeline = new TabBarGLPipeline(canvas);

  let currentScrollY = 0;
  let activePage = 'home';

  // Render our exact live scrolled scene (Weather or neutral Settings) into the WebGL2 backdrop texture
  pipeline.updateBackdropTexture = function updateGradientBackdrop() {
    const gl = this.gl;
    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    if (this.backdropCanvas.width !== pw || this.backdropCanvas.height !== ph) {
      this.backdropCanvas.width = pw;
      this.backdropCanvas.height = ph;
    }
    const dpr = this.dpr || 1;
    if (activePage === 'settings') {
      drawSettingsScene(this.backdropCtx, pw, ph, dpr, currentScrollY, getSafeAreaInsets());
    } else {
      drawWeatherScene(this.backdropCtx, pw, ph, dpr, currentScrollY, getCurrentPalette(), getSafeAreaInsets());
    }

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

  // Touch & pointer handling (tap, continuous drag, LiquidLens lift, Flex glow)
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
    setScrollY(scrollY) {
      if (Math.abs(scrollY - currentScrollY) < 0.01) return;
      currentScrollY = scrollY;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setActivePage(pageId) {
      activePage = pageId || 'home';
      // Match TabBar glass theme to backdrop brightness: light on neutral Settings, dark on Smoked Iris bottom
      config.theme = activePage === 'settings' ? 'light' : 'dark';
      pipeline.lastPlatterKey = '';
      pipeline.backdropDirty = true;
      requestFrame();
    },
    applySettings(settings) {
      if (!settings) return;
      const intensity = Math.max(0.15, Math.min(1.0, settings.glassIntensity ?? 0.72));
      config.glass.variant = settings.glassVariant === 'clear' ? 'clear' : 'regular';
      config.glass.blurScale = 0.35 + intensity * 0.95;
      config.glass.refractionScale = 0.45 + intensity * 0.85;
      config.glass.bleedScale = intensity;
      config.glass.lightingScale = 0.55 + intensity * 0.7;
      const tint = getActiveTint();
      config.tintColor.r = tint.rgb[0];
      config.tintColor.g = tint.rgb[1];
      config.tintColor.b = tint.rgb[2];
      pipeline.lastPlatterKey = '';
      pipeline.backdropDirty = true;
      requestFrame();
    },
    notifyThemeChanged(palette = getCurrentPalette()) {
      config.tintColor.r = palette.accent[0] / 255;
      config.tintColor.g = palette.accent[1] / 255;
      config.tintColor.b = palette.accent[2] / 255;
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
