/**
 * Real WebGL2 Interactive Regular Light-Mode Liquid Glass Search Pill for Explore.
 * Uses createWhiteGlassProgram() + drawWhiteGlass() + FlexController from ../../liquid-glass/core/:
 *  - Full pill capsule borders (radius = height * 0.5)
 *  - Matches the light Nordic Fjord upper gradient (#EDF3F7 -> #A3BED0)
 *  - Interactive press squash/stretch + localized touch glow synced with the HTML input
 *  - Pauses automatically when not on the Explore tab
 */

import { FULLSCREEN_VERTEX_GLSL } from '../../liquid-glass/core/shaders/common.glsl.js';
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
  createWhiteGlassProgram,
  drawWhiteGlass,
} from '../../liquid-glass/core/gl/whiteGlass.js';
import { FlexController } from '../../liquid-glass/core/math/flex.js';
import { drawMusicScene } from './musicScene.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function mountExploreSearchGlass(canvas, wrapEl, getSceneState) {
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

  const progBlit = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BLIT_FRAG_GLSL, 'esBlit');
  const progWhiteGlass = createWhiteGlassProgram(gl, 'esWhiteGlass');
  const progGlow = createProgram(gl, FULLSCREEN_VERTEX_GLSL, FLEX_GLOW_FRAG_GLSL, 'esGlow');
  const progDownsample = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BINOMIAL_DOWNSAMPLE_FRAG_GLSL, 'esDown');

  const rtBackdrop = createRenderTarget(gl, 2, 2, true);
  const rtSurface = createRenderTarget(gl, 2, 2, false);
  const rtScratch = createRenderTarget(gl, 2, 2, false);

  const glowCoverageTex = createGlowCoverageTexture(gl);
  const bigGlowMatrix = makeBigGlowMatrix();
  const littleGlowMatrixLight = makeLittleGlowMatrix(false);

  const backdropCanvas = document.createElement('canvas');
  const backdropCtx = backdropCanvas.getContext('2d');

  const flex = new FlexController('automatic', 1);
  flex.glowEnabled = true;

  let width = 390;
  let height = 96;
  let fullHeight = 844;
  let bandTopY = 40;
  let dpr = 1;
  let visible = false;
  let backdropDirty = true;
  let rafId = 0;
  let lastTs = null;
  let activePointerId = null;
  let initialTouch = { x: 0, y: 0 };
  let pill = { x: 16, y: 24, width: 358, height: 46, radius: 23 };

  function resize() {
    if (!wrapEl) return;
    const rect = wrapEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 3);

    const padY = 24;
    const pH = rect.height > 0 ? rect.height : 46;
    const pW = rect.width > 0 ? rect.width : Math.max(200, vw - 32);
    const pX = rect.width > 0 ? rect.left : 16;
    const pTopViewport = rect.height > 0 ? rect.top : 64;

    bandTopY = Math.max(0, Math.round(pTopViewport - padY));
    width = vw;
    height = Math.round(pH + padY * 2);
    fullHeight = vh;

    canvas.style.top = `${bandTopY}px`;
    canvas.style.height = `${height}px`;

    pill = {
      x: pX,
      y: pTopViewport - bandTopY,
      width: pW,
      height: pH,
      radius: pH * 0.5,
    };

    const pw = Math.max(2, Math.round(width * dpr));
    const ph = Math.max(2, Math.round(height * dpr));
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

  function updateBackdrop() {
    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    const fullPh = Math.max(ph, Math.round(fullHeight * dpr));
    if (backdropCanvas.width !== pw || backdropCanvas.height !== ph) {
      backdropCanvas.width = pw;
      backdropCanvas.height = ph;
    }
    const sc = getSceneState ? getSceneState() : { scrollY: 0, activeTab: 'explore', searchQuery: '', safeArea: { top: 0, bottom: 0 } };
    backdropCtx.save();
    backdropCtx.setTransform(1, 0, 0, 1, 0, 0);
    backdropCtx.clearRect(0, 0, pw, ph);
    backdropCtx.translate(0, -Math.round(bandTopY * dpr));
    drawMusicScene(
      backdropCtx,
      pw,
      fullPh,
      dpr,
      sc.scrollY || 0,
      'explore',
      sc.searchQuery || '',
      sc.safeArea || { top: 0, bottom: 0 },
      0,
      0,
      sc.trendingX || 0,
      sc.newToYouX || 0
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

  function drawGlow(cx, cy, drawW, drawH, drawR, f, glow, rect) {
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
      gl.uniform2f(u.uViewportSize, width, height);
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
      const lx = pill.x + loc.location.x;
      const ly = pill.y + loc.location.y;
      const cx0 = pill.x + pill.width * 0.5;
      const cy0 = pill.y + pill.height * 0.5;
      const gx = cx0 + (lx - cx0) * f.scale.x + f.translation.x * f.scale.x;
      const gy = cy0 + (ly - cy0) * f.scale.y + f.translation.y * f.scale.y;
      const ext = loc.diameter * GLOW_COVERAGE_EXTENT * loc.scale;
      run(littleGlowMatrixLight, loc.alpha, true, gx, gy, ext * f.scale.x, ext * f.scale.y);
    };
    if (glow.tails) {
      for (const tail of glow.tails) drawLoc(tail);
    }
    drawLoc(glow.little);
  }

  function renderFrame() {
    rafId = 0;
    if (!visible) return;

    const now = performance.now() * 0.001;
    if (lastTs == null) lastTs = now;
    const dt = Math.max(0, Math.min(0.05, now - lastTs));
    lastTs = now;

    const flexRes = flex.advance({ width: pill.width, height: pill.height }, dt, now, null);
    const f = flex.output();
    const glow = flex.glowOutput({ width: pill.width, height: pill.height });

    if (backdropDirty) updateBackdrop();

    const cx = pill.x + pill.width * 0.5 + f.translation.x * f.scale.x;
    const cy = pill.y + pill.height * 0.5 + f.translation.y * f.scale.y;
    const drawW = pill.width * f.scale.x;
    const drawH = pill.height * f.scale.y;
    const drawR = Math.min(drawW, drawH) * 0.5;

    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    const pad = 24;
    const x0 = Math.max(0, Math.floor((cx - drawW * 0.5 - pad) * dpr));
    const x1 = Math.min(pw, Math.ceil((cx + drawW * 0.5 + pad) * dpr));
    const glY0 = Math.max(0, ph - Math.ceil((cy + drawH * 0.5 + pad) * dpr));
    const glY1 = Math.min(ph, ph - Math.floor((cy - drawH * 0.5 - pad) * dpr));
    const rect = { x: x0, y: glY0, w: Math.max(1, x1 - x0), h: Math.max(1, glY1 - glY0) };

    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtSurface.fbo);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(rect.x, rect.y, rect.w, rect.h);
    drawWhiteGlass(gl, progWhiteGlass, {
      width,
      height,
      dpr,
      items: [{ cx, cy, halfW: drawW * 0.5, halfH: drawH * 0.5, radius: drawR }],
      dark: false,
      clear: false,
      shadowY: 6.0,
      shadowSigma: 5.5,
      shadowAlpha: 0.08,
      light: [0.0, -1.0],
      sourceTex: rtBackdrop.texture,
      backdropTex: rtBackdrop.texture,
      vao,
    });

    drawGlow(cx, cy, drawW, drawH, drawR, f, glow, rect);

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

    if (wrapEl) {
      const tx = f.translation.x * f.scale.x;
      const ty = f.translation.y * f.scale.y;
      wrapEl.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${f.scale.x.toFixed(4)}, ${f.scale.y.toFixed(4)})`;
    }

    if (!flexRes.settled) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function requestFrame() {
    if (!visible) return;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  const onDown = (e) => {
    if (!visible) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    activePointerId = e.pointerId;
    initialTouch = { x, y };
    flex.activate();
    flex.translation = { x: 0, y: 0 };
    flex.internalTranslation = { x: 0, y: 0 };
    flex.showGlow({
      x: clamp(x - pill.x, 0, pill.width),
      y: clamp(y - pill.y, 0, pill.height),
    });
    lastTs = performance.now() * 0.001;
    requestFrame();
  };

  const onMove = (e) => {
    if (activePointerId == null || e.pointerId !== activePointerId) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const cx = clamp(x, pill.x, pill.x + pill.width);
    const cy = clamp(y, pill.y, pill.y + pill.height);
    const ix = clamp(initialTouch.x, pill.x, pill.x + pill.width);
    const iy = clamp(initialTouch.y, pill.y, pill.y + pill.height);
    flex.translation = { x: (x - initialTouch.x) * 0.22, y: (y - initialTouch.y) * 0.22 };
    flex.internalTranslation = { x: (cx - ix) * 0.22, y: (cy - iy) * 0.22 };
    flex.setGlowContact({ x: cx - pill.x, y: cy - pill.y }, Math.hypot(x - initialTouch.x, y - initialTouch.y) > 48);
    requestFrame();
  };

  const onUp = (e) => {
    if (activePointerId == null || e.pointerId !== activePointerId) return;
    activePointerId = null;
    flex.deactivate();
    requestFrame();
  };

  wrapEl?.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('resize', resize);

  return {
    setVisible(flag) {
      const next = Boolean(flag);
      if (next === visible) return;
      visible = next;
      canvas.style.display = visible ? 'block' : 'none';
      if (visible) {
        requestAnimationFrame(resize);
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    invalidateBackdrop() {
      backdropDirty = true;
      if (visible) requestFrame();
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    },
  };
}
