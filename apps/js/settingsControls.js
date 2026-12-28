/**
 * Exact 1:1 UiUi Settings Controls (Switch, Slider, SegmentedControl).
 * Mirrors liquid-glass/switch/pipeline.js, liquid-glass/slider/pipeline.js,
 * and liquid-glass/segmented-control/ directly:
 *  - Resting Switch knobs, Slider thumb, & Segmented pill: crisp SOLID pure white
 *    capsules (SOLID_CAPSULE_FRAG_GLSL) with punchout Gaussian drop shadow (BLUR_CAPSULE_FRAG_GLSL)
 *  - Switch well: exact off capsule + sliding Track@3x.png tinted by systemGreen (#34C759)
 *  - Slider bar: exact maximumTrackLight (0,0,0,0.1) + accelerated systemBlue (#0088FF) fill
 *  - Lifted LiquidLens: exact GLASS_BACKGROUND + INNER_SHADOW + GLASS_FOREGROUND (chromatic
 *    dispersion) + 4-lobe SDF_HIGHLIGHT, crossfading cleanly with unsquared active=1.0!
 */

import { FULLSCREEN_VERTEX_GLSL, COMMON_GLSL } from '../../liquid-glass/core/shaders/common.glsl.js';
import { SDF_ELEMENT_GLSL } from '../../liquid-glass/core/shaders/sdfElement.glsl.js';
import { GLASS_BACKGROUND_FRAG_GLSL, GLASS_FOREGROUND_FRAG_GLSL } from '../../liquid-glass/core/shaders/glass.glsl.js';
import { SDF_HIGHLIGHT_FRAG_GLSL, DISPLACEMENT_WARP_FRAG_GLSL } from '../../liquid-glass/core/shaders/sdfEffect.glsl.js';
import {
  BLIT_FRAG_GLSL,
  INNER_SHADOW_FRAG_GLSL,
  BINOMIAL_DOWNSAMPLE_FRAG_GLSL,
  SOLID_CAPSULE_FRAG_GLSL,
  BLUR_CAPSULE_FRAG_GLSL,
} from '../../liquid-glass/core/shaders/filters.glsl.js';
import {
  createProgram,
  createRenderTarget,
  resizeRenderTarget,
  buildBinomialMipmap,
  createEmptyTexture,
  clearAndResizeTexture,
  uploadCanvasRegion,
} from '../../liquid-glass/core/gl/glUtils.js';
import {
  resolveGlass,
  interpolateGlass,
  createIdentityGlass,
  HIGHLIGHT_VIBRANCY,
} from '../../liquid-glass/core/glass/materialProvider.js';
import {
  buildGlassBackgroundUniforms,
  buildGlassForegroundUniforms,
} from '../../liquid-glass/core/glass/renderParams.js';
import {
  createWhiteGlassProgram,
  drawWhiteGlass,
} from '../../liquid-glass/core/gl/whiteGlass.js';
import { SWITCH_CONFIG } from '../../liquid-glass/switch/config.js';
import { SwitchController } from '../../liquid-glass/switch/switch.js';
import { SLIDER_CONFIG } from '../../liquid-glass/slider/config.js';
import { SliderController } from '../../liquid-glass/slider/slider.js';
import { SEGMENTED_CONFIG } from '../../liquid-glass/segmented-control/config.js';
import { SegmentedControlController } from '../../liquid-glass/segmented-control/segmented.js';
import { getSettings, updateSettings } from './settingsState.js';
import { drawSettingsScene, getSettingsLayout } from './settingsScene.js';
import { getSafeAreaInsets } from './gradient.js';

const WELL_TRACK_GRADIENT_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTrackTex;
uniform vec2 uViewportSize;
uniform vec2 uWellCenter;
uniform vec2 uWellHalfSize;
uniform float uWellRadius;
uniform float uImageLeft;
uniform float uImageWidth;
uniform vec4 uOnTint;
uniform float uOpacity;
uniform int uFlipX;

${COMMON_GLSL}
${SDF_ELEMENT_GLSL}

void main() {
    vec2 logicalPos = vec2(vUv.x * uViewportSize.x, (1.0 - vUv.y) * uViewportSize.y);
    vec2 p = logicalPos - uWellCenter;
    vec2 blend = continuousCornerBlend(uWellHalfSize, uWellRadius);
    float d = sdfElementTexel(p, uWellHalfSize, uWellRadius, blend, 0.0).x;
    float fw = max(fwidth(d), 1e-4);
    float clip = saturate(-d / fw + 0.5);
    if (clip <= 0.001) discard;
    float u = (logicalPos.x - uImageLeft) / max(uImageWidth, 1e-4);
    if (uFlipX != 0) u = 1.0 - u;
    float texA = texture(uTrackTex, vec2(clamp(u, 0.0, 1.0), 0.5)).a;
    float a = saturate(texA * clip * uOnTint.a * uOpacity);
    if (a <= 0.001) discard;
    fragColor = vec4(uOnTint.rgb * a, a);
}
`;

const FONT_UI = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Roboto, sans-serif';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function makeSwitchController(initialOn, onChange) {
  const cfg = structuredClone(SWITCH_CONFIG);
  cfg.theme = 'light';
  cfg.on = Boolean(initialOn);
  cfg.previewScale = 1.0;
  return new SwitchController(cfg, onChange);
}

function makeSliderController(initialValue, onChange) {
  const cfg = structuredClone(SLIDER_CONFIG);
  cfg.theme = 'light';
  cfg.minimumValue = 0.15;
  cfg.maximumValue = 1.0;
  cfg.value = clamp(initialValue, 0.15, 1.0);
  cfg.trackEnabled = true;
  // Exact iOS systemBlue from SLIDER_CONFIG
  cfg.colors.minimumTrackTint = { r: 0.0, g: 136 / 255, b: 1.0, a: 1.0 };
  return new SliderController(cfg, onChange);
}

function makeSegmentedController(initialVariant, onChange) {
  const cfg = structuredClone(SEGMENTED_CONFIG);
  cfg.theme = 'light';
  cfg.mode = 'titles';
  cfg.control.byContent = false;
  cfg.control.previewScale = 1.0;
  cfg.bars.titles.segments = [
    { id: 'regular', title: 'Regular' },
    { id: 'clear', title: 'Clear' },
  ];
  cfg.bars.titles.selectedIndex = initialVariant === 'clear' ? 1 : 0;
  return new SegmentedControlController(cfg, onChange);
}

export function mountSettingsControls(canvas, { onScrollDelta = null } = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const progBlit = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BLIT_FRAG_GLSL, 'scBlit');
  const progCapsule = createProgram(gl, FULLSCREEN_VERTEX_GLSL, SOLID_CAPSULE_FRAG_GLSL, 'scCapsule');
  const progWellGrad = createProgram(gl, FULLSCREEN_VERTEX_GLSL, WELL_TRACK_GRADIENT_FRAG_GLSL, 'scWellGrad');
  const progGlassBg = createProgram(gl, FULLSCREEN_VERTEX_GLSL, GLASS_BACKGROUND_FRAG_GLSL, 'scGlassBg');
  const progGlassFg = createProgram(gl, FULLSCREEN_VERTEX_GLSL, GLASS_FOREGROUND_FRAG_GLSL, 'scGlassFg');
  const progHighlight = createProgram(gl, FULLSCREEN_VERTEX_GLSL, SDF_HIGHLIGHT_FRAG_GLSL, 'scHl');
  const progWarp = createProgram(gl, FULLSCREEN_VERTEX_GLSL, DISPLACEMENT_WARP_FRAG_GLSL, 'scWarp');
  const progBlurCapsule = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BLUR_CAPSULE_FRAG_GLSL, 'scBlurCap');
  const progInnerShadow = createProgram(gl, FULLSCREEN_VERTEX_GLSL, INNER_SHADOW_FRAG_GLSL, 'scInSh');
  const progWhiteGlass = createWhiteGlassProgram(gl, 'scPreviewGlass');
  const progDownsample = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BINOMIAL_DOWNSAMPLE_FRAG_GLSL, 'scDown');

  const rtBackdrop = createRenderTarget(gl, 2, 2, true);
  const rtSurface = createRenderTarget(gl, 2, 2, false);
  const rtLensSrc = createRenderTarget(gl, 2, 2, true);
  const rtScratch = createRenderTarget(gl, 2, 2, false);

  // Load the REAL Track@3x.png sliding alpha mask from liquid-glass/switch/
  const trackTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, trackTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 2, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255, 255, 255, 255, 0]));
  gl.bindTexture(gl.TEXTURE_2D, null);

  const trackImg = new Image();
  trackImg.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, trackTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, trackImg);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    requestFrame();
  };
  trackImg.src = new URL('../../liquid-glass/switch/Track@3x.png', import.meta.url).href;

  const backdropCanvas = document.createElement('canvas');
  const backdropCtx = backdropCanvas.getContext('2d');
  const overlayCanvas = document.createElement('canvas');
  const overlayCtx = overlayCanvas.getContext('2d');
  const overlayTex = createEmptyTexture(gl, 2, 2);

  const identityGlass = createIdentityGlass();
  const init = getSettings();

  let width = 390;
  let height = 700;
  let fullHeight = 844;
  let dpr = 1;
  let scrollY = 0;
  let visible = false;
  let needsResize = false;
  let lastBackdropKey = '';
  let lastOverlayKey = '';
  let rafId = 0;
  let initialized = false;

  let activeKind = null; // 'seg' | 'slider' | 'switch' | 'scroll' | null
  let activeSwitchKey = null;
  let activePointerId = null;
  let lastPointerY = 0;

  // Real 1:1 UiUi controllers
  const segCtrl = makeSegmentedController(init.glassVariant, (sel) => {
    if (!initialized) return;
    const next = sel && sel.index === 1 ? 'clear' : 'regular';
    updateSettings({ glassVariant: next });
    requestFrame();
  });

  const sliderCtrl = makeSliderController(init.glassIntensity, (val) => {
    if (!initialized) return;
    updateSettings({ glassIntensity: clamp(val, 0.15, 1.0) });
    requestFrame();
  });

  const switchKeys = ['useFahrenheit', 'useMph', 'autoLocation', 'weatherAlerts', 'haptics'];
  const switchCtrls = {};
  for (const key of switchKeys) {
    switchCtrls[key] = makeSwitchController(init[key], (on) => {
      if (!initialized) return;
      updateSettings({ [key]: Boolean(on) });
      requestFrame();
    });
  }
  initialized = true;

  // Override computeFrames so SegmentedControl stays locked to layout.segmented
  segCtrl.computeFrames = function computeSettingsSegFrames() {
    const layout = getSettingsLayout(width, getSafeAreaInsets().top || 0);
    const seg = layout.segmented;
    this.controlRect = {
      x: seg.x,
      y: seg.y - scrollY,
      width: seg.w,
      height: seg.h,
    };
    const count = this.segments.length || 1;
    const eqW = seg.w / count;
    this.frames = this.segments.map((_, i) => ({
      x: i * eqW,
      y: 0,
      width: eqW,
      height: seg.h,
    }));
  };

  function syncControllerOrigins() {
    const layout = getSettingsLayout(width, getSafeAreaInsets().top || 0);

    segCtrl.computeFrames();
    if (!segCtrl.tracking && !segCtrl.draggingLens && segCtrl.lift.value < 0.01) {
      segCtrl.syncIndicator(false, true);
    }

    sliderCtrl.bounds = {
      x: layout.slider.x,
      y: layout.slider.y - scrollY,
      width: layout.slider.w,
      height: layout.slider.h,
    };

    for (const sw of layout.switches) {
      switchCtrls[sw.key].origin = {
        x: sw.x,
        y: sw.y + (layout.rowH - sw.h) * 0.5 - scrollY,
      };
    }
    return layout;
  }

  function resize() {
    if (!visible) {
      needsResize = true;
      return;
    }
    needsResize = false;
    const safe = getSafeAreaInsets();
    const bottomReserve = Math.round(86 + safe.bottom);
    width = window.innerWidth;
    fullHeight = window.innerHeight;
    height = Math.max(120, fullHeight - bottomReserve);
    dpr = Math.min(window.devicePixelRatio || 1, 3);

    canvas.style.height = `${height}px`;
    const pw = Math.max(2, Math.round(width * dpr));
    const ph = Math.max(2, Math.round(height * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    resizeRenderTarget(gl, rtBackdrop, pw, ph);
    resizeRenderTarget(gl, rtSurface, pw, ph);
    resizeRenderTarget(gl, rtLensSrc, pw, ph);
    resizeRenderTarget(gl, rtScratch, pw, ph);
    clearAndResizeTexture(gl, overlayTex, pw, ph);
    lastBackdropKey = '';
    lastOverlayKey = '';

    segCtrl.viewportWidth = width;
    segCtrl.viewportHeight = height;
    sliderCtrl.viewportWidth = width;
    sliderCtrl.viewportHeight = height;
    for (const key of switchKeys) {
      switchCtrls[key].viewportWidth = width;
      switchCtrls[key].viewportHeight = height;
    }
    syncControllerOrigins();
    requestFrame();
  }

  function drawQuad() {
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function drawCapsule(cx, cy, hw, hh, radius, color, opacity = 1.0, clip = null, shadow = null) {
    const u = progCapsule.uniforms;
    gl.useProgram(progCapsule.program);
    gl.uniform2f(u.uViewportSize, width, height);
    gl.uniform2f(u.uCenter, cx, cy);
    gl.uniform2f(u.uHalfSize, Math.max(hw, 0.001), Math.max(hh, 0.001));
    gl.uniform1f(u.uCornerRadius, radius);
    gl.uniform4f(u.uColor, color.r, color.g, color.b, color.a);
    gl.uniform1f(u.uOpacity, opacity);
    if (clip) {
      gl.uniform1i(u.uUseClip, 1);
      gl.uniform2f(u.uClipCenter, clip.cx, clip.cy);
      gl.uniform2f(u.uClipHalfSize, clip.hw, clip.hh);
      gl.uniform1f(u.uClipRadius, clip.radius);
    } else {
      gl.uniform1i(u.uUseClip, 0);
      gl.uniform2f(u.uClipCenter, 0, 0);
      gl.uniform2f(u.uClipHalfSize, 1, 1);
      gl.uniform1f(u.uClipRadius, 0);
    }
    if (shadow) {
      gl.uniform1i(u.uShadowOnly, 1);
      gl.uniform2f(u.uShadowOffset, shadow.offsetX, shadow.offsetY);
      gl.uniform1f(u.uShadowRadius, Math.max(shadow.radius, 1e-4));
    } else {
      gl.uniform1i(u.uShadowOnly, 0);
      gl.uniform2f(u.uShadowOffset, 0, 0);
      gl.uniform1f(u.uShadowRadius, 1);
    }
    drawQuad();
  }

  function drawRestingThumb(cx, cy, w, h, r, opacity = 1.0, shadowAlpha = 0.14) {
    if (opacity <= 0.004) return;
    const hw = w * 0.5;
    const hh = h * 0.5;
    // Exact SliderGlassVisualElement.cpp punchout Gaussian drop shadow (uShadowOnly = 1)
    drawCapsule(cx, cy, hw, hh, r, { r: 0, g: 0, b: 0, a: shadowAlpha }, opacity, null, {
      offsetX: 0,
      offsetY: 1,
      radius: 5.0,
    });
    // Exact solid pure white resting capsule (#FFFFFF)
    drawCapsule(cx, cy, hw, hh, r, { r: 1, g: 1, b: 1, a: 1 }, opacity);
  }

  function applyGlassBgUniforms(p, cx, cy, hw, hh, r, oval, opacity) {
    const u = progGlassBg.uniforms;
    gl.useProgram(progGlassBg.program);
    gl.uniform2f(u.uViewportSize, width, height);
    gl.uniform2f(u.uCenter, cx, cy);
    gl.uniform2f(u.uHalfSize, hw, hh);
    gl.uniform1f(u.uCornerRadius, r);
    gl.uniform1f(u.uOvalization, oval);
    gl.uniform1f(u.uOpacity, opacity);
    gl.uniform4fv(u.uUvMatrix, p.uvMatrix);
    gl.uniform4fv(u.uRefraction, p.refraction);
    gl.uniform4fv(u.uOuterAndBlur, p.outerAndBlur);
    gl.uniform4fv(u.uBlurDistances, p.blurDistances);
    gl.uniform4fv(u.uBlurWidths, p.blurWidths);
    gl.uniform4fv(u.uBlurFill, p.blurFill);
    gl.uniform4fv(u.uFaceMatrix0, p.faceMatrix0);
    gl.uniform4fv(u.uFaceMatrix1, p.faceMatrix1);
    gl.uniform4fv(u.uFaceMatrix2, p.faceMatrix2);
    gl.uniform4fv(u.uFaceAndClamp, p.faceAndClamp);
    gl.uniform4fv(u.uBleedMatrix0, p.bleedMatrix0);
    gl.uniform4fv(u.uBleedMatrix1, p.bleedMatrix1);
    gl.uniform4fv(u.uBleedMatrix2, p.bleedMatrix2);
    gl.uniform4fv(u.uBleedParams, p.bleedParams);
    gl.uniform4fv(u.uBleedBand, p.bleedBand);
    gl.uniform4fv(u.uDispersion, p.dispersion);
    gl.uniform4fv(u.uDirections, p.directions);
    gl.uniform4fv(u.uRimGeometry, p.rimGeometry);
    gl.uniform4fv(u.uRimStyle, p.rimStyle);
    gl.uniform4fv(u.uRingGeometry, p.ringGeometry);
    gl.uniform4fv(u.uRingStyle, p.ringStyle);
    gl.uniform4fv(u.uShadowGeometry, p.shadowGeometry);
    gl.uniform4fv(u.uShadowBackdrop, p.shadowBackdrop);
    gl.uniform4fv(u.uShadowMatrix0, p.shadowMatrix0);
    gl.uniform4fv(u.uShadowMatrix1, p.shadowMatrix1);
    gl.uniform4fv(u.uShadowMatrix2, p.shadowMatrix2);
    gl.uniform4fv(u.uShadowBlend, p.shadowBlend);
    gl.uniform4fv(u.uToneHold, p.toneHold);
    gl.uniform1i(u.uFlags, p.flags);
  }

  function snapshotSurfaceTo(targetFbo) {
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rtSurface.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targetFbo);
    gl.blitFramebuffer(
      0, 0, rtBackdrop.width, rtBackdrop.height,
      0, 0, rtBackdrop.width, rtBackdrop.height,
      gl.COLOR_BUFFER_BIT, gl.NEAREST
    );
  }

  function drawRealLiquidLens(cx, cy, w, h, r, lift, expansion, variant = 'slider', controlTint = null, isSmall = true) {
    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    const effLift = clamp(lift, 0, 1);
    const effExp = clamp(expansion, 0, 1);
    const rawGlass = resolveGlass(variant, { width: w, height: h }, 'light', dpr, controlTint);
    const glass = interpolateGlass(identityGlass, rawGlass, effLift);
    const bgP = buildGlassBackgroundUniforms(glass, pw, ph, dpr, isSmall);
    const fgP = buildGlassForegroundUniforms(glass, pw, ph, dpr);

    // 1) Snapshot current rtSurface -> rtLensSrc and mipmap (scene/track underneath lens!)
    snapshotSurfaceTo(rtLensSrc.fbo);
    buildBinomialMipmap(gl, rtLensSrc, progDownsample, vao);

    gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // 2) Exact PASS 2 from switch/pipeline.js & slider/pipeline.js: backgroundWarp + backgroundBlur
    const warpAmount = isSmall ? (50.0 - 41.0 * effExp) : (9.0 * effExp);
    gl.useProgram(progWarp.program);
    gl.uniform2f(progWarp.uniforms.uViewportSize, width, height);
    gl.uniform2f(progWarp.uniforms.uCenter, cx, cy);
    gl.uniform2f(progWarp.uniforms.uHalfSize, w * 0.5, h * 0.5);
    gl.uniform1f(progWarp.uniforms.uCornerRadius, r);
    gl.uniform1f(progWarp.uniforms.uOvalization, 0.5);
    gl.uniform1f(progWarp.uniforms.uMapHeight, 36.0);
    gl.uniform1f(progWarp.uniforms.uAmount, warpAmount);
    gl.uniform1f(progWarp.uniforms.uOpacity, effLift);
    gl.uniform1i(progWarp.uniforms.uClipToLens, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtLensSrc.texture);
    gl.uniform1i(progWarp.uniforms.uSource, 0);
    drawQuad();

    if (isSmall) {
      const blurRadius = Math.max(0, 6.0 * (1 - effExp));
      if (blurRadius > 0.05) {
        const sigma = blurRadius * dpr * 2.0;
        const lod = 0.5 * Math.log2(Math.max(1.0, 1.0 + (12.0 / 11.0) * sigma * sigma));
        gl.useProgram(progBlurCapsule.program);
        gl.uniform2f(progBlurCapsule.uniforms.uViewportSize, width, height);
        gl.uniform2f(progBlurCapsule.uniforms.uCenter, cx, cy);
        gl.uniform2f(progBlurCapsule.uniforms.uHalfSize, w * 0.5, h * 0.5);
        gl.uniform1f(progBlurCapsule.uniforms.uCornerRadius, r);
        gl.uniform1f(progBlurCapsule.uniforms.uBlurLod, lod);
        gl.uniform1f(progBlurCapsule.uniforms.uOpacity, effLift);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, rtLensSrc.texture);
        gl.uniform1i(progBlurCapsule.uniforms.uSource, 0);
        drawQuad();
      }
    }

    // Re-snapshot warped/blurred backdrop for GlassBackground
    snapshotSurfaceTo(rtLensSrc.fbo);
    buildBinomialMipmap(gl, rtLensSrc, progDownsample, vao);

    gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // 3) GlassBackground (exact MaterialView.cpp:433 active = 1.0 unsquared!)
    applyGlassBgUniforms(bgP, cx, cy, w * 0.5, h * 0.5, r, 0.0, 1.0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtLensSrc.texture);
    gl.uniform1i(progGlassBg.uniforms.uSource, 0);
    drawQuad();

    // 4) Inner shadow (MaterialView.cpp: r=3*lift, offsetY=7*lift, opacity=0.06*lift)
    gl.useProgram(progInnerShadow.program);
    gl.uniform2f(progInnerShadow.uniforms.uViewportSize, width, height);
    gl.uniform2f(progInnerShadow.uniforms.uCenter, cx, cy);
    gl.uniform2f(progInnerShadow.uniforms.uHalfSize, w * 0.5, h * 0.5);
    gl.uniform1f(progInnerShadow.uniforms.uCornerRadius, r);
    gl.uniform1f(progInnerShadow.uniforms.uShadowRadius, 3.0 * effLift);
    gl.uniform1f(progInnerShadow.uniforms.uShadowOffsetY, 7.0 * effLift);
    gl.uniform1f(progInnerShadow.uniforms.uOpacity, 0.06 * effLift);
    drawQuad();

    // 5) Snapshot clean composite (rtScratch) -> GlassForeground + 4-lobe Highlight both sample it!
    snapshotSurfaceTo(rtScratch.fbo);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
    const uf = progGlassFg.uniforms;
    gl.useProgram(progGlassFg.program);
    gl.uniform2f(uf.uViewportSize, width, height);
    gl.uniform2f(uf.uCenter, cx, cy);
    gl.uniform2f(uf.uHalfSize, w * 0.5, h * 0.5);
    gl.uniform1f(uf.uCornerRadius, r);
    gl.uniform1f(uf.uOpacity, 1.0);
    gl.uniform4fv(uf.uUvMatrix, fgP.uvMatrix);
    gl.uniform4fv(uf.uRefraction, fgP.refraction);
    gl.uniform4fv(uf.uDispersion, fgP.dispersion);
    gl.uniform4fv(uf.uDirections, fgP.directions);
    gl.uniform4fv(uf.uEdgeFade, fgP.edgeFade);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtScratch.texture);
    gl.uniform1i(uf.uSource, 0);
    drawQuad();

    const uh = progHighlight.uniforms;
    gl.useProgram(progHighlight.program);
    gl.uniform2f(uh.uViewportSize, width, height);
    gl.uniform2f(uh.uCenter, cx, cy);
    gl.uniform2f(uh.uHalfSize, w * 0.5, h * 0.5);
    gl.uniform1f(uh.uCornerRadius, r);
    gl.uniform1f(uh.uOvalization, 0.0);
    gl.uniform1f(uh.uHighlightSpread, rawGlass.highlightSpread);
    gl.uniform1f(uh.uOpacity, effLift);
    gl.uniform4f(uh.uColorRow0, HIGHLIGHT_VIBRANCY[0], HIGHLIGHT_VIBRANCY[1], HIGHLIGHT_VIBRANCY[2], 0);
    gl.uniform4f(uh.uColorRow1, HIGHLIGHT_VIBRANCY[5], HIGHLIGHT_VIBRANCY[6], HIGHLIGHT_VIBRANCY[7], 0);
    gl.uniform4f(uh.uColorRow2, HIGHLIGHT_VIBRANCY[10], HIGHLIGHT_VIBRANCY[11], HIGHLIGHT_VIBRANCY[12], 0);
    gl.uniform1f(uh.uBias, HIGHLIGHT_VIBRANCY[4]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtScratch.texture);
    gl.uniform1i(uh.uBackdrop, 0);
    drawQuad();
  }

  function renderBackdropScene() {
    const cur = getSettings();
    const pct = Math.round(cur.glassIntensity * 100);
    const key = `${width}|${height}|${fullHeight}|${dpr}|${scrollY.toFixed(1)}|${pct}`;
    if (key === lastBackdropKey) return;
    lastBackdropKey = key;

    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    const fullPh = Math.max(ph, Math.round(fullHeight * dpr));
    if (backdropCanvas.width !== pw || backdropCanvas.height !== ph) {
      backdropCanvas.width = pw;
      backdropCanvas.height = ph;
    }
    drawSettingsScene(backdropCtx, pw, fullPh, dpr, scrollY, getSafeAreaInsets());

    gl.bindTexture(gl.TEXTURE_2D, rtBackdrop.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, backdropCanvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    buildBinomialMipmap(gl, rtBackdrop, progDownsample, vao);
  }

  function renderOverlay(layout, segState) {
    const cur = getSettings();
    const pct = Math.round(cur.glassIntensity * 100);
    const dimsKey = segState.dimAlphas ? segState.dimAlphas.map((d) => d.toFixed(2)).join(',') : '';
    const key = `${width}|${height}|${dpr}|${scrollY.toFixed(1)}|${cur.glassVariant}|${pct}|${segState.selectedIndex}|${dimsKey}`;
    if (key === lastOverlayKey) return;
    lastOverlayKey = key;

    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    if (overlayCanvas.width !== pw || overlayCanvas.height !== ph) {
      overlayCanvas.width = pw;
      overlayCanvas.height = ph;
    }
    const ctx = overlayCtx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.scale(dpr, dpr);

    // Segmented control labels synced with real SegmentedControlController
    const seg = layout.segmented;
    const cur = getSettings();
    ctx.font = `600 13px ${FONT_UI}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const segY = seg.y - scrollY + seg.h * 0.5 + 0.5;
    segState.segments.forEach((sItem, i) => {
      const f = segState.frames[i];
      if (!f) return;
      const dim = (segState.dimAlphas && segState.dimAlphas[i]) ?? 1.0;
      ctx.fillStyle = i === segState.selectedIndex ? '#1C1A18' : `rgba(28, 26, 24, ${(0.52 * dim).toFixed(3)})`;
      ctx.fillText(sItem.title || sItem.label || '', seg.x + f.x + f.width * 0.5, segY);
    });

    // Live Glass Preview pill label
    const pr = layout.preview;
    ctx.font = `600 13px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(28, 26, 24, 0.78)';
    const modeName = cur.glassVariant === 'clear' ? 'Clear Glass' : 'Regular Glass';
    ctx.fillText(`${modeName}  ·  ${Math.round(cur.glassIntensity * 100)}%`, pr.x + pr.w * 0.5, pr.y - scrollY + pr.h * 0.5 + 0.5);

    ctx.restore();
    uploadCanvasRegion(gl, overlayTex, overlayCanvas, 0, 0, ph);
  }

  function renderFrame() {
    rafId = 0;
    if (!visible) return;

    const now = performance.now() * 0.001;
    const layout = syncControllerOrigins();

    let keepGoing = false;
    if (segCtrl.step(now)) keepGoing = true;
    if (sliderCtrl.step(now)) keepGoing = true;
    for (const key of switchKeys) {
      if (switchCtrls[key].step(now)) keepGoing = true;
    }

    const segState = segCtrl.getRenderState();
    const sliderState = sliderCtrl.getRenderState();
    const switchStates = {};
    for (const key of switchKeys) {
      switchStates[key] = switchCtrls[key].getRenderState();
    }

    // Upload crisp Settings text/layout backdrop
    renderBackdropScene();

    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
    gl.viewport(0, 0, pw, ph);
    gl.disable(gl.BLEND);
    gl.useProgram(progBlit.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtBackdrop.texture);
    gl.uniform1i(progBlit.uniforms.uTexture, 0);
    gl.uniform1f(progBlit.uniforms.uOpacity, 1.0);
    drawQuad();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const cur = getSettings();
    const isClear = cur.glassVariant === 'clear';

    // ── 1) SegmentedControl (Regular | Clear): exact white pill -> lifted Large LiquidLens ──
    {
      const ind = segState.indicator;
      const restingOp = 1 - ind.lift;
      drawRestingThumb(ind.cx, ind.cy, ind.width, ind.height, ind.radius, restingOp, 0.12);
      if (ind.lift > 0.004) {
        drawRealLiquidLens(ind.cx, ind.cy, ind.width, ind.height, ind.radius, ind.lift, ind.lift, 'control', null, false);
      }
    }

    // ── 2) Live Glass Preview pill (uses exact btn/ light-mode whiteGlass!) ──
    {
      const pr = layout.preview;
      gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
      drawWhiteGlass(gl, progWhiteGlass, {
        width,
        height,
        dpr,
        items: [{ cx: pr.x + pr.w * 0.5, cy: pr.y - scrollY + pr.h * 0.5, halfW: pr.w * 0.5, halfH: pr.h * 0.5, radius: pr.h * 0.5 }],
        dark: false,
        clear: isClear,
        shadowY: 4.0,
        shadowSigma: 5.0,
        shadowAlpha: 0.04 + cur.glassIntensity * 0.08,
        light: [0.0, -1.0],
        sourceTex: rtBackdrop.texture,
        backdropTex: rtBackdrop.texture,
        vao,
      });
    }

    // ── 3) EXACT UiUi Slider (clipRect = full track, barRect = systemBlue fill!) ──
    {
      const clip = sliderState.clipRect;
      const bar = sliderState.barRect;
      const lr = sliderState.lensRect;
      const lift = sliderState.lift;
      const blue = { r: 0.0, g: 136 / 255, b: 1.0, a: 1.0 };
      const clipInfo = {
        cx: clip.x + clip.width * 0.5,
        cy: clip.y + clip.height * 0.5,
        hw: clip.width * 0.5,
        hh: clip.height * 0.5,
        radius: clip.radius,
      };

      drawCapsule(clipInfo.cx, clipInfo.cy, clipInfo.hw, clipInfo.hh, clipInfo.radius, { r: 0, g: 0, b: 0, a: 0.1 }, 1.0);
      if (bar.width > 0.01) {
        drawCapsule(
          bar.x + bar.width * 0.5,
          bar.y + bar.height * 0.5,
          bar.width * 0.5,
          bar.height * 0.5,
          bar.radius,
          blue,
          1.0,
          clipInfo
        );
      }

      const thCx = lr.x + lr.width * 0.5;
      const thCy = lr.y + lr.height * 0.5;
      const thR = Math.min(lr.width, lr.height) * 0.5;
      drawRestingThumb(thCx, thCy, lr.width, lr.height, thR, 1 - lift, 0.14);
      if (lift > 0.004) {
        drawRealLiquidLens(thCx, thCy, lr.width, lr.height, thR, lift, sliderState.expansion, 'slider', blue, true);
      }
    }

    // ── 4) EXACT UiUi Switches (off capsule + Track@3x.png systemGreen + white knob -> LiquidLens) ──
    const offWell = { r: 60 / 255, g: 60 / 255, b: 67 / 255, a: 76 / 255 };
    const onGreen = { r: 52 / 255, g: 199 / 255, b: 89 / 255, a: 1.0 };
    for (const sw of layout.switches) {
      const st = switchStates[sw.key];
      const wr = st.wellRect;
      const lr = st.lensRect;
      const lift = st.lift;
      const wCx = wr.x + wr.width * 0.5;
      const wCy = wr.y + wr.height * 0.5;

      // Exact off track capsule
      drawCapsule(wCx, wCy, wr.width * 0.5, wr.height * 0.5, wr.radius, offWell, 1.0);

      // Exact SwitchModernVisualElement well reveal (solid when static, Track@3x.png while animating!)
      if (st.wellStatic) {
        if (st.on) {
          drawCapsule(wCx, wCy, wr.width * 0.5, wr.height * 0.5, wr.radius, onGreen, 1.0);
        }
      } else {
        const ug = progWellGrad.uniforms;
        gl.useProgram(progWellGrad.program);
        gl.uniform2f(ug.uViewportSize, width, height);
        gl.uniform2f(ug.uWellCenter, wCx, wCy);
        gl.uniform2f(ug.uWellHalfSize, wr.width * 0.5, wr.height * 0.5);
        gl.uniform1f(ug.uWellRadius, wr.radius);
        gl.uniform1f(ug.uImageLeft, st.wellImageX);
        gl.uniform1f(ug.uImageWidth, st.wellImageWidth);
        gl.uniform4f(ug.uOnTint, onGreen.r, onGreen.g, onGreen.b, onGreen.a);
        gl.uniform1f(ug.uOpacity, 1.0);
        gl.uniform1i(ug.uFlipX, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, trackTex);
        gl.uniform1i(ug.uTrackTex, 0);
        drawQuad();
      }

      // Exact resting white thumb -> lifted 58x38.33 Small LiquidLens (exact switch/pipeline.js tint!)
      const knCx = lr.x + lr.width * 0.5;
      const knCy = lr.y + lr.height * 0.5;
      const knR = Math.min(lr.width, lr.height) * 0.5;
      drawRestingThumb(knCx, knCy, lr.width, lr.height, knR, 1 - lift, 0.14);
      if (lift > 0.004) {
        drawRealLiquidLens(knCx, knCy, lr.width, lr.height, knR, lift, st.expansion, 'slider', st.on ? onGreen : offWell, true);
      }
    }

    renderOverlay(layout, segState);

    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const blit = (tex) => {
      gl.useProgram(progBlit.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(progBlit.uniforms.uTexture, 0);
      gl.uniform1f(progBlit.uniforms.uOpacity, 1.0);
      drawQuad();
    };
    blit(rtSurface.texture);
    blit(overlayTex);

    if (keepGoing) rafId = requestAnimationFrame(renderFrame);
  }

  function requestFrame() {
    if (!visible) return;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  function handlePointerDown(e) {
    if (!visible) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const now = performance.now() * 0.001;
    syncControllerOrigins();

    if (segCtrl.handlePointerDown(x, y, e.pointerId, now)) {
      activeKind = 'seg';
      activePointerId = e.pointerId;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      requestFrame();
      return;
    }

    if (sliderCtrl.handlePointerDown(x, y, e.pointerId, now)) {
      activeKind = 'slider';
      activePointerId = e.pointerId;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      requestFrame();
      return;
    }

    for (const key of switchKeys) {
      if (switchCtrls[key].handlePointerDown(x, y, e.pointerId, now)) {
        activeKind = 'switch';
        activeSwitchKey = key;
        activePointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        requestFrame();
        return;
      }
    }

    activeKind = 'scroll';
    activePointerId = e.pointerId;
    lastPointerY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  }

  function handlePointerMove(e) {
    if (!visible || activePointerId !== e.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const now = performance.now() * 0.001;

    if (activeKind === 'seg') {
      segCtrl.handlePointerMove(x, y, e.pointerId);
      requestFrame();
    } else if (activeKind === 'slider') {
      sliderCtrl.handlePointerMove(x, y, e.pointerId, now);
      requestFrame();
    } else if (activeKind === 'switch' && activeSwitchKey) {
      switchCtrls[activeSwitchKey].handlePointerMove(x, y, e.pointerId);
      requestFrame();
    } else if (activeKind === 'scroll') {
      const dy = lastPointerY - e.clientY;
      lastPointerY = e.clientY;
      onScrollDelta?.(dy);
    }
  }

  function finishPointer(e, cancelled) {
    if (activePointerId !== e.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const now = performance.now() * 0.001;

    if (activeKind === 'seg') {
      segCtrl.handlePointerUp(x, y, e.pointerId, cancelled);
      requestFrame();
    } else if (activeKind === 'slider') {
      sliderCtrl.handlePointerUp(x, y, e.pointerId, now);
      requestFrame();
    } else if (activeKind === 'switch' && activeSwitchKey) {
      switchCtrls[activeSwitchKey].handlePointerUp(x, y, e.pointerId, now, cancelled);
      requestFrame();
    }

    activeKind = null;
    activeSwitchKey = null;
    activePointerId = null;
  }

  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', (e) => finishPointer(e, false));
  canvas.addEventListener('pointercancel', (e) => finishPointer(e, true));
  window.addEventListener('resize', resize);
  resize();

  return {
    setVisible(flag) {
      visible = Boolean(flag);
      canvas.style.display = visible ? 'block' : 'none';
      if (visible) {
        if (needsResize) resize();
        requestFrame();
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    setScrollY(y) {
      if (Math.abs(y - scrollY) < 0.01) return;
      scrollY = y;
      requestFrame();
    },
    invalidate() {
      lastBackdropKey = '';
      lastOverlayKey = '';
      requestFrame();
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    },
  };
}
