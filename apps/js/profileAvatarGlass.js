/**
 * Real ORIGINAL WebGL2 Liquid Glass Circular Avatar for Profile.
 * Uses the exact original shared core/ engine from ../../liquid-glass/core/
 * (same pipeline as liquid-glass/btn/, tabbar.js, and miniPlayerGlass.js):
 *  - GlassMaterialProvider::resolveGlass('regular', ..., 'light')
 *  - GLASS_BACKGROUND_FRAG_GLSL (refraction, rim, ring, bleed, dispersion, shadow)
 *  - SDF_HIGHLIGHT_FRAG_GLSL (exact 4-lobe SDF specular highlight)
 *  - FlexController squash/stretch + localized & big touch glow
 *  - Pauses automatically when not on the Profile tab or scrolled off-screen
 */

import { FULLSCREEN_VERTEX_GLSL } from '../../liquid-glass/core/shaders/common.glsl.js';
import { GLASS_BACKGROUND_FRAG_GLSL } from '../../liquid-glass/core/shaders/glass.glsl.js';
import { SDF_HIGHLIGHT_FRAG_GLSL } from '../../liquid-glass/core/shaders/sdfEffect.glsl.js';
import {
  BLIT_FRAG_GLSL,
  BINOMIAL_DOWNSAMPLE_FRAG_GLSL,
  FLEX_GLOW_FRAG_GLSL,
} from '../../liquid-glass/core/shaders/filters.glsl.js';
import {
  createProgram,
  createRenderTarget,
  resizeRenderTarget,
  buildBinomialMipmap,
} from '../../liquid-glass/core/gl/glUtils.js';
import {
  GLOW_COVERAGE_EXTENT,
  makeBigGlowMatrix,
  makeLittleGlowMatrix,
  createGlowCoverageTexture,
} from '../../liquid-glass/core/gl/glow.js';
import {
  resolveGlass,
  interpolateGlass,
  HIGHLIGHT_VIBRANCY,
} from '../../liquid-glass/core/glass/materialProvider.js';
import { buildGlassBackgroundUniforms } from '../../liquid-glass/core/glass/renderParams.js';
import { FlexController } from '../../liquid-glass/core/math/flex.js';
import { drawMusicScene } from './musicScene.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Shared geometry helper so musicScene.js and profileAvatarGlass.js stay 1:1 aligned.
 */
export function getProfileAvatarMetrics(vw, safeTop = 0) {
  const diameter = 122;
  const r = diameter * 0.5;
  const topY = safeTop + 68;
  return {
    diameter,
    r,
    cx: vw * 0.5,
    topY,
    cy: topY + r,
    bottomY: topY + diameter,
  };
}

export function mountProfileAvatarGlass(canvas, labelEl, { onScrollDelta, getSceneState }) {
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

  const progBlit = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BLIT_FRAG_GLSL, 'paBlit');
  const progGlassBg = createProgram(gl, FULLSCREEN_VERTEX_GLSL, GLASS_BACKGROUND_FRAG_GLSL, 'paGlassBg');
  const progHighlight = createProgram(gl, FULLSCREEN_VERTEX_GLSL, SDF_HIGHLIGHT_FRAG_GLSL, 'paHl');
  const progGlow = createProgram(gl, FULLSCREEN_VERTEX_GLSL, FLEX_GLOW_FRAG_GLSL, 'paGlow');
  const progDownsample = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BINOMIAL_DOWNSAMPLE_FRAG_GLSL, 'paDown');

  const rtBackdrop = createRenderTarget(gl, 2, 2, true);
  const rtSurface = createRenderTarget(gl, 2, 2, false);
  const rtScratch = createRenderTarget(gl, 2, 2, false);

  const glowCoverageTex = createGlowCoverageTexture(gl);
  const bigGlowMatrix = makeBigGlowMatrix();
  const littleGlowMatrixLight = makeLittleGlowMatrix(false);
  const littleGlowMatrixDark = makeLittleGlowMatrix(true);

  const backdropCanvas = document.createElement('canvas');
  const backdropCtx = backdropCanvas.getContext('2d');

  const flex = new FlexController('automatic', 1);
  flex.glowEnabled = true;

  const PAD_Y = 34;
  let vw = 390;
  let vh = 844;
  let bandH = 190;
  let dpr = 1;
  let visible = false;
  let backdropDirty = true;
  let rafId = 0;
  let lastTs = null;
  let activePointerId = null;
  let initialTouch = { x: 0, y: 0 };
  let lastTouchY = 0;
  let lastBandTopViewport = 0;
  let cachedGlassKey = '';
  let cachedLightGlass = null;
  let cachedDarkGlass = null;

  function getMetrics() {
    const sc = getSceneState ? getSceneState() : { scrollY: 0, safeArea: { top: 0, bottom: 0 } };
    const safeTop = sc.safeArea?.top || 0;
    const m = getProfileAvatarMetrics(vw, safeTop);
    const scrollY = sc.scrollY || 0;
    const screenTop = m.topY - scrollY;
    return { m, scrollY, screenTop, bandTopViewport: screenTop - PAD_Y, safeArea: sc.safeArea || { top: 0, bottom: 0 } };
  }

  function resize() {
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    const { m } = getMetrics();
    bandH = Math.round(m.diameter + PAD_Y * 2);

    canvas.style.height = `${bandH}px`;
    const pw = Math.max(2, Math.round(vw * dpr));
    const ph = Math.max(2, Math.round(bandH * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    resizeRenderTarget(gl, rtBackdrop, pw, ph);
    resizeRenderTarget(gl, rtSurface, pw, ph);
    resizeRenderTarget(gl, rtScratch, pw, ph);
    backdropDirty = true;
    requestFrame();
  }

  function updateBackdrop(scrollY, bandTopViewport, safeArea) {
    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    const fullPh = Math.max(ph, Math.round(vh * dpr));
    if (backdropCanvas.width !== pw || backdropCanvas.height !== ph) {
      backdropCanvas.width = pw;
      backdropCanvas.height = ph;
    }
    backdropCtx.save();
    backdropCtx.setTransform(1, 0, 0, 1, 0, 0);
    backdropCtx.clearRect(0, 0, pw, ph);
    backdropCtx.translate(0, -Math.round(bandTopViewport * dpr));
    drawMusicScene(
      backdropCtx,
      pw,
      fullPh,
      dpr,
      scrollY,
      'profile',
      '',
      safeArea,
      0,
      0,
      0,
      0
    );
    backdropCtx.restore();

    gl.bindTexture(gl.TEXTURE_2D, rtBackdrop.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, backdropCanvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    buildBinomialMipmap(gl, rtBackdrop, progDownsample, vao);
    backdropDirty = false;
  }

  function copyFboRect(srcFbo, dstFbo, rect) {
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, srcFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dstFbo);
    gl.blitFramebuffer(
      rect.x, rect.y, rect.x + rect.w, rect.y + rect.h,
      rect.x, rect.y, rect.x + rect.w, rect.y + rect.h,
      gl.COLOR_BUFFER_BIT, gl.NEAREST
    );
  }

  function drawQuad() {
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function itemDirtyRect(cx, cy, drawW, drawH, padPt = 32) {
    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    const x0 = Math.max(0, Math.floor((cx - drawW * 0.5 - padPt) * dpr));
    const x1 = Math.min(pw, Math.ceil((cx + drawW * 0.5 + padPt) * dpr));
    const glY0 = Math.max(0, ph - Math.ceil((cy + drawH * 0.5 + padPt) * dpr));
    const glY1 = Math.min(ph, ph - Math.floor((cy - drawH * 0.5 - padPt) * dpr));
    return { x: x0, y: glY0, w: Math.max(1, x1 - x0), h: Math.max(1, glY1 - glY0) };
  }

  function drawGlow(cx, cy, drawW, drawH, drawR, localCx, localCy, m, f, glow, rect, useDarkGlow) {
    if (!glow) return;
    const u = progGlow.uniforms;
    const run = (matrix, opacity, localized, gx, gy, ex, ey) => {
      if (opacity <= 0.001) return;
      copyFboRect(rtSurface.fbo, rtScratch.fbo, rect);
      gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(rect.x, rect.y, rect.w, rect.h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(progGlow.program);
      gl.uniform2f(u.uViewportSize, vw, bandH);
      gl.uniform2f(u.uPlatterCenter, cx, cy);
      gl.uniform2f(u.uPlatterHalfSize, drawW * 0.5, drawH * 0.5);
      gl.uniform1f(u.uPlatterRadius, drawR);
      gl.uniform4f(u.uColorRow0, matrix[0], matrix[1], matrix[2], matrix[3]);
      gl.uniform4f(u.uColorRow1, matrix[5], matrix[6], matrix[7], matrix[8]);
      gl.uniform4f(u.uColorRow2, matrix[10], matrix[11], matrix[12], matrix[13]);
      gl.uniform4f(u.uColorBias, matrix[4], matrix[9], matrix[14], 0);
      gl.uniform1f(u.uOpacity, opacity);
      gl.uniform1i(u.uLocalized, localized ? 1 : 0);
      gl.uniform2f(u.uGlowCenter, gx, gy);
      gl.uniform2f(u.uGlowExtent, ex, ey);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rtScratch.texture);
      gl.uniform1i(u.uBackdrop, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, glowCoverageTex);
      gl.uniform1i(u.uCoverage, 1);
      drawQuad();
    };

    run(bigGlowMatrix, glow.bigAlpha, false, cx, cy, 1, 1);
    const drawLoc = (loc) => {
      if (!loc || loc.alpha <= 0.001) return;
      const lx = (localCx - m.r) + loc.location.x;
      const ly = (localCy - m.r) + loc.location.y;
      const gx = localCx + (lx - localCx) * f.scale.x + f.translation.x * f.scale.x;
      const gy = localCy + (ly - localCy) * f.scale.y + f.translation.y * f.scale.y;
      const ext = loc.diameter * GLOW_COVERAGE_EXTENT * loc.scale;
      run(useDarkGlow ? littleGlowMatrixDark : littleGlowMatrixLight, loc.alpha, true, gx, gy, ext * f.scale.x, ext * f.scale.y);
    };
    if (glow.tails) {
      for (const tail of glow.tails) drawLoc(tail);
    }
    drawLoc(glow.little);
  }

  function syncLabel(m, screenTop, f) {
    if (!labelEl) return;
    const tx = f.translation.x * f.scale.x;
    const ty = f.translation.y * f.scale.y;
    labelEl.style.left = `${(m.cx - m.r).toFixed(1)}px`;
    labelEl.style.top = `${screenTop.toFixed(1)}px`;
    labelEl.style.width = `${m.diameter}px`;
    labelEl.style.height = `${m.diameter}px`;
    labelEl.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${f.scale.x.toFixed(4)}, ${f.scale.y.toFixed(4)})`;
  }

  function renderFrame() {
    rafId = 0;
    if (!visible) return;

    const { m, scrollY, screenTop, bandTopViewport, safeArea } = getMetrics();
    const offScreen = screenTop + m.diameter + PAD_Y < 0 || screenTop - PAD_Y > vh;
    if (offScreen) {
      canvas.style.display = 'none';
      if (labelEl) labelEl.style.display = 'none';
      return;
    }

    canvas.style.display = 'block';
    canvas.style.top = `${Math.round(bandTopViewport)}px`;
    if (labelEl) labelEl.style.display = 'flex';

    const now = performance.now() * 0.001;
    if (lastTs == null) lastTs = now;
    const dt = Math.max(0, Math.min(0.05, now - lastTs));
    lastTs = now;

    const flexRes = flex.advance({ width: m.diameter, height: m.diameter }, dt, now, null);
    const f = flex.output();
    const glow = flex.glowOutput({ width: m.diameter, height: m.diameter });

    if (backdropDirty || Math.abs(bandTopViewport - lastBandTopViewport) > 0.25) {
      updateBackdrop(scrollY, bandTopViewport, safeArea);
      lastBandTopViewport = bandTopViewport;
    }

    const localCx = m.cx;
    const localCy = PAD_Y + m.r;
    const cx = localCx + f.translation.x * f.scale.x;
    const cy = localCy + f.translation.y * f.scale.y;
    const drawW = m.diameter * f.scale.x;
    const drawH = m.diameter * f.scale.y;
    const drawR = Math.min(drawW, drawH) * 0.5;

    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    const rect = itemDirtyRect(cx, cy, drawW, drawH);

    // Adaptive original core/ WebGL2 Liquid Glass: blends light <-> dark from backdrop position
    const glassKey = `${m.diameter}|${dpr}`;
    if (cachedGlassKey !== glassKey) {
      cachedGlassKey = glassKey;
      cachedLightGlass = resolveGlass('regular', { width: m.diameter, height: m.diameter }, 'light', dpr);
      cachedDarkGlass = resolveGlass('regular', { width: m.diameter, height: m.diameter }, 'dark', dpr);
    }
    const bgNormY = clamp((screenTop + m.r) / Math.max(1, vh), 0, 1);
    const darkT = clamp((bgNormY - 0.34) / 0.32, 0, 1);
    const glass = darkT <= 0.001
      ? cachedLightGlass
      : darkT >= 0.999
        ? cachedDarkGlass
        : interpolateGlass(cachedLightGlass, cachedDarkGlass, darkT);
    const params = buildGlassBackgroundUniforms(glass, pw, ph, dpr, true);

    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(rect.x, rect.y, rect.w, rect.h);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const u = progGlassBg.uniforms;
    gl.useProgram(progGlassBg.program);
    gl.uniform2f(u.uViewportSize, vw, bandH);
    gl.uniform1f(u.uOvalization, glass.gradientOvalization);
    gl.uniform1f(u.uOpacity, 1.0);
    gl.uniform4fv(u.uUvMatrix, params.uvMatrix);
    gl.uniform4fv(u.uRefraction, params.refraction);
    gl.uniform4fv(u.uOuterAndBlur, params.outerAndBlur);
    gl.uniform4fv(u.uBlurDistances, params.blurDistances);
    gl.uniform4fv(u.uBlurWidths, params.blurWidths);
    gl.uniform4fv(u.uBlurFill, params.blurFill);
    gl.uniform4fv(u.uFaceMatrix0, params.faceMatrix0);
    gl.uniform4fv(u.uFaceMatrix1, params.faceMatrix1);
    gl.uniform4fv(u.uFaceMatrix2, params.faceMatrix2);
    gl.uniform4fv(u.uFaceAndClamp, params.faceAndClamp);
    gl.uniform4fv(u.uBleedMatrix0, params.bleedMatrix0);
    gl.uniform4fv(u.uBleedMatrix1, params.bleedMatrix1);
    gl.uniform4fv(u.uBleedMatrix2, params.bleedMatrix2);
    gl.uniform4fv(u.uBleedParams, params.bleedParams);
    gl.uniform4fv(u.uBleedBand, params.bleedBand);
    gl.uniform4fv(u.uDispersion, params.dispersion);
    gl.uniform4fv(u.uDirections, params.directions);
    gl.uniform4fv(u.uRimGeometry, params.rimGeometry);
    gl.uniform4fv(u.uRimStyle, params.rimStyle);
    gl.uniform4fv(u.uRingGeometry, params.ringGeometry);
    gl.uniform4fv(u.uRingStyle, params.ringStyle);
    gl.uniform4fv(u.uShadowGeometry, params.shadowGeometry);
    gl.uniform4fv(u.uShadowBackdrop, params.shadowBackdrop);
    gl.uniform4fv(u.uShadowMatrix0, params.shadowMatrix0);
    gl.uniform4fv(u.uShadowMatrix1, params.shadowMatrix1);
    gl.uniform4fv(u.uShadowMatrix2, params.shadowMatrix2);
    gl.uniform4fv(u.uShadowBlend, params.shadowBlend);
    gl.uniform4fv(u.uToneHold, params.toneHold);
    gl.uniform1i(u.uFlags, params.flags);
    gl.uniform2f(u.uCenter, cx, cy);
    gl.uniform2f(u.uHalfSize, drawW * 0.5, drawH * 0.5);
    gl.uniform1f(u.uCornerRadius, drawR);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtBackdrop.texture);
    gl.uniform1i(u.uSource, 0);
    drawQuad();

    // Original 4-lobe SDF specular highlight pass
    copyFboRect(rtSurface.fbo, rtScratch.fbo, rect);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(rect.x, rect.y, rect.w, rect.h);
    const uh = progHighlight.uniforms;
    gl.useProgram(progHighlight.program);
    gl.uniform2f(uh.uViewportSize, vw, bandH);
    gl.uniform2f(uh.uCenter, cx, cy);
    gl.uniform2f(uh.uHalfSize, drawW * 0.5, drawH * 0.5);
    gl.uniform1f(uh.uCornerRadius, drawR);
    gl.uniform1f(uh.uOvalization, glass.gradientOvalization);
    gl.uniform1f(uh.uHighlightSpread, glass.highlightSpread);
    gl.uniform1f(uh.uOpacity, 1.0);
    gl.uniform4f(uh.uColorRow0, HIGHLIGHT_VIBRANCY[0], HIGHLIGHT_VIBRANCY[1], HIGHLIGHT_VIBRANCY[2], 0);
    gl.uniform4f(uh.uColorRow1, HIGHLIGHT_VIBRANCY[5], HIGHLIGHT_VIBRANCY[6], HIGHLIGHT_VIBRANCY[7], 0);
    gl.uniform4f(uh.uColorRow2, HIGHLIGHT_VIBRANCY[10], HIGHLIGHT_VIBRANCY[11], HIGHLIGHT_VIBRANCY[12], 0);
    gl.uniform1f(uh.uBias, HIGHLIGHT_VIBRANCY[4]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtScratch.texture);
    gl.uniform1i(uh.uBackdrop, 0);
    drawQuad();

    // Original interactive Flex touch glow pass
    drawGlow(cx, cy, drawW, drawH, drawR, localCx, localCy, m, f, glow, rect, darkT >= 0.5);

    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(progBlit.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtSurface.texture);
    gl.uniform1i(progBlit.uniforms.uTexture, 0);
    gl.uniform1f(progBlit.uniforms.uOpacity, 1.0);
    drawQuad();

    syncLabel(m, screenTop, f);

    if (!flexRes.settled) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function requestFrame() {
    if (!visible) return;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  function handlePointerDown(e) {
    if (!visible) return false;
    const { m, screenTop } = getMetrics();
    const cy = screenTop + m.r;
    if (Math.hypot(e.clientX - m.cx, e.clientY - cy) > m.r) return false;

    activePointerId = e.pointerId;
    initialTouch = { x: e.clientX, y: e.clientY };
    lastTouchY = e.clientY;
    flex.activate();
    flex.translation = { x: 0, y: 0 };
    flex.internalTranslation = { x: 0, y: 0 };
    flex.showGlow({
      x: clamp(e.clientX - (m.cx - m.r), 0, m.diameter),
      y: clamp(e.clientY - screenTop, 0, m.diameter),
    });
    lastTs = performance.now() * 0.001;
    requestFrame();
    return true;
  }

  function handlePointerMove(e) {
    if (activePointerId == null || e.pointerId !== activePointerId) return;
    const { m, screenTop } = getMetrics();
    const dy = lastTouchY - e.clientY;
    lastTouchY = e.clientY;

    if (Math.abs(dy) > 0.25 && onScrollDelta) {
      onScrollDelta(dy);
    }

    const left = m.cx - m.r;
    const cx = clamp(e.clientX, left, left + m.diameter);
    const cy = clamp(e.clientY, screenTop, screenTop + m.diameter);
    const ix = clamp(initialTouch.x, left, left + m.diameter);
    const iy = clamp(initialTouch.y, screenTop, screenTop + m.diameter);
    flex.translation = { x: (e.clientX - initialTouch.x) * 0.22, y: (e.clientY - initialTouch.y) * 0.22 };
    flex.internalTranslation = { x: (cx - ix) * 0.22, y: (cy - iy) * 0.22 };
    flex.setGlowContact(
      { x: cx - left, y: cy - screenTop },
      Math.hypot(e.clientX - initialTouch.x, e.clientY - initialTouch.y) > 48
    );
    requestFrame();
  }

  function handlePointerUp(e) {
    if (activePointerId == null || e.pointerId !== activePointerId) return;
    activePointerId = null;
    flex.deactivate();
    requestFrame();
  }

  window.addEventListener('resize', resize);

  return {
    setVisible(flag) {
      const next = Boolean(flag);
      if (next === visible) return;
      visible = next;
      canvas.style.display = visible ? 'block' : 'none';
      if (labelEl) labelEl.style.display = visible ? 'flex' : 'none';
      if (visible) {
        requestAnimationFrame(resize);
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    invalidate() {
      backdropDirty = true;
      if (visible) requestFrame();
    },
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    },
  };
}
