/**
 * Real WebGL2 Interactive Regular Liquid Glass Top Bar for the mobile weather app.
 * Three independent regular interactive light-mode glass controls:
 *  - Left:   GPS / current location circle button (44x44)
 *  - Center: Apple Weather–style page-indicator pill (location arrow + dots)
 *  - Right:  Share + More (•••) capsule button (88x44)
 *
 * Uses the exact btn/ light-mode Liquid Glass engine from ../../liquid-glass/core/:
 *  - createWhiteGlassProgram() + drawWhiteGlass() (adaptive 0.85px hairline,
 *    18px curvature shade, 6px sheen, bevel & ambient rim, dynamic pointer light)
 *  - Independent FlexController squash/stretch + localized & big touch glow
 *  - Samples live scrolled weatherScene so all 3 glass controls refract real UI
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
  createEmptyTexture,
  clearAndResizeTexture,
  uploadCanvasRegion,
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
import { drawWeatherScene } from './weatherScene.js';
import { getCurrentPalette, getSafeAreaInsets } from './gradient.js';
import { getSettings } from './settingsState.js';

const PAGE_COUNT = 7; // 1 location arrow + 6 dots (matching reference pill)

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function drawLocationArrowIcon(ctx, cx, cy, size, fillColor) {
  ctx.save();
  ctx.translate(cx, cy);
  const s = size / 20;
  ctx.scale(s, s);
  ctx.fillStyle = fillColor;
  ctx.beginPath();
  // Crisp iOS-style navigation arrow pointing top-right
  ctx.moveTo(8.2, -8.2);
  ctx.lineTo(-8.4, -1.3);
  ctx.lineTo(-1.1, 1.1);
  ctx.lineTo(1.3, 8.4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawGpsButtonIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer crosshair ring
  ctx.beginPath();
  ctx.arc(0, 0, 6.6, 0, Math.PI * 2);
  ctx.stroke();

  // Inner dot
  ctx.beginPath();
  ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // 4 short ticks
  ctx.beginPath();
  ctx.moveTo(0, -10.2); ctx.lineTo(0, -6.9);
  ctx.moveTo(0, 6.9);   ctx.lineTo(0, 10.2);
  ctx.moveTo(-10.2, 0); ctx.lineTo(-6.9, 0);
  ctx.moveTo(6.9, 0);   ctx.lineTo(10.2, 0);
  ctx.stroke();
  ctx.restore();
}

function drawShareIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // iOS share tray
  ctx.beginPath();
  ctx.moveTo(-3.6, -2.0);
  ctx.lineTo(-6.0, -2.0);
  ctx.quadraticCurveTo(-7.2, -2.0, -7.2, -0.8);
  ctx.lineTo(-7.2, 6.4);
  ctx.quadraticCurveTo(-7.2, 7.6, -6.0, 7.6);
  ctx.lineTo(6.0, 7.6);
  ctx.quadraticCurveTo(7.2, 7.6, 7.2, 6.4);
  ctx.lineTo(7.2, -0.8);
  ctx.quadraticCurveTo(7.2, -2.0, 6.0, -2.0);
  ctx.lineTo(3.6, -2.0);
  ctx.stroke();

  // Up arrow
  ctx.beginPath();
  ctx.moveTo(0, 2.8);
  ctx.lineTo(0, -8.2);
  ctx.moveTo(-3.4, -4.8);
  ctx.lineTo(0, -8.2);
  ctx.lineTo(3.4, -4.8);
  ctx.stroke();
  ctx.restore();
}

function drawMoreDotsIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.arc(i * 6.0, 0, 1.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function makeFlex() {
  const f = new FlexController('automatic', 1);
  f.glowEnabled = true;
  return f;
}

class TopBarController {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.width = 390;
    this.height = 128;
    this.activePage = 0;

    this.items = [
      { id: 'gps',   x: 16,  y: 28, width: 44,  height: 44, radius: 22, flex: makeFlex() },
      { id: 'dots',  x: 112, y: 28, width: 152, height: 44, radius: 22, flex: makeFlex() },
      { id: 'right', x: 286, y: 28, width: 88,  height: 44, radius: 22, flex: makeFlex() },
    ];

    this.activeItemId = null;
    this.activePointerId = null;
    this.initialTouch = { x: 0, y: 0 };
    this.lastTimestamp = null;
    this.dirty = true;
  }

  layout(vw, bandHeight, safeTop) {
    this.width = vw;
    this.height = bandHeight;

    const marginX = 16;
    const h = 44;
    const topY = Math.round(safeTop + 18);

    const gpsW = h;
    const rightW = 88;
    const rightX = vw - marginX - rightW;

    const leftEnd = marginX + gpsW;
    const availCenter = Math.max(88, rightX - leftEnd - 20);
    const dotsW = Math.round(Math.min(156, availCenter));
    const dotsX = Math.round((vw - dotsW) * 0.5);

    const [gps, dots, right] = this.items;
    gps.x = marginX;  gps.y = topY;   gps.width = gpsW;   gps.height = h; gps.radius = h * 0.5;
    dots.x = dotsX;   dots.y = topY;  dots.width = dotsW; dots.height = h; dots.radius = h * 0.5;
    right.x = rightX; right.y = topY; right.width = rightW; right.height = h; right.radius = h * 0.5;
    this.dirty = true;
  }

  hitTest(x, y) {
    for (const it of this.items) {
      if (x >= it.x - 4 && x <= it.x + it.width + 4 && y >= it.y - 4 && y <= it.y + it.height + 4) {
        return it;
      }
    }
    return null;
  }

  handlePointerDown(x, y, pointerId, now) {
    const it = this.hitTest(x, y);
    if (!it) return false;
    this.activeItemId = it.id;
    this.activePointerId = pointerId;
    this.initialTouch = { x, y };

    it.flex.activate();
    it.flex.translation = { x: 0, y: 0 };
    it.flex.internalTranslation = { x: 0, y: 0 };
    it.flex.showGlow({
      x: clamp(x - it.x, 0, it.width),
      y: clamp(y - it.y, 0, it.height),
    });

    if (this.lastTimestamp == null || now - this.lastTimestamp > 0.1) {
      this.lastTimestamp = now;
    }
    this.dirty = true;
    return true;
  }

  handlePointerMove(x, y, pointerId) {
    if (!this.activeItemId || pointerId !== this.activePointerId) return;
    const it = this.items.find((i) => i.id === this.activeItemId);
    if (!it) return;
    const cx = clamp(x, it.x, it.x + it.width);
    const cy = clamp(y, it.y, it.y + it.height);
    const ix = clamp(this.initialTouch.x, it.x, it.x + it.width);
    const iy = clamp(this.initialTouch.y, it.y, it.y + it.height);
    it.flex.translation = { x: (x - this.initialTouch.x) * 0.25, y: (y - this.initialTouch.y) * 0.25 };
    it.flex.internalTranslation = { x: (cx - ix) * 0.25, y: (cy - iy) * 0.25 };
    const dist = Math.hypot(x - this.initialTouch.x, y - this.initialTouch.y);
    it.flex.setGlowContact({ x: cx - it.x, y: cy - it.y }, dist > 50);
    this.dirty = true;
  }

  handlePointerUp(x, y, pointerId, cancelled = false) {
    if (!this.activeItemId || pointerId !== this.activePointerId) return;
    const it = this.items.find((i) => i.id === this.activeItemId);
    if (it) it.flex.deactivate();
    const id = this.activeItemId;
    this.activeItemId = null;
    this.activePointerId = null;

    if (!cancelled && it && Math.hypot(x - this.initialTouch.x, y - this.initialTouch.y) < 32) {
      if (id === 'gps') {
        this.activePage = 0;
        this.callbacks.onLocation?.();
      } else if (id === 'dots') {
        const rel = clamp((x - it.x - 16) / Math.max(1, it.width - 32), 0, 1);
        const idx = Math.round(rel * (PAGE_COUNT - 1));
        this.activePage = idx;
        this.callbacks.onPageChange?.(idx);
      } else if (id === 'right') {
        if (x < it.x + it.width * 0.5) {
          this.callbacks.onShare?.();
        } else {
          this.callbacks.onMore?.();
        }
      }
    }
    this.dirty = true;
  }

  step(timestamp) {
    if (this.lastTimestamp == null) this.lastTimestamp = timestamp;
    const dt = Math.max(0, Math.min(0.05, timestamp - this.lastTimestamp));
    this.lastTimestamp = timestamp;

    let active = false;
    for (const it of this.items) {
      if (!it.flex.advance({ width: it.width, height: it.height }, dt, timestamp, null).settled) {
        active = true;
      }
    }
    const keepGoing = active || this.dirty;
    this.dirty = false;
    return keepGoing;
  }

  getRenderState() {
    return {
      activePage: this.activePage,
      items: this.items.map((it) => {
        const f = it.flex.output();
        const cx = it.x + it.width * 0.5 + f.translation.x * f.scale.x;
        const cy = it.y + it.height * 0.5 + f.translation.y * f.scale.y;
        const w = it.width * f.scale.x;
        const h = it.height * f.scale.y;
        return {
          ...it,
          cx,
          cy,
          drawW: w,
          drawH: h,
          drawRadius: Math.min(w, h) * 0.5,
          flex: f,
          glow: it.flex.glowOutput({ width: it.width, height: it.height }),
        };
      }),
    };
  }
}

class TopBarGLPipeline {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not supported in this browser.');
    this.gl = gl;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.progBlit = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BLIT_FRAG_GLSL, 'tbBlit');
    this.progWhiteGlass = createWhiteGlassProgram(gl, 'tbWhiteGlass');
    this.progGlow = createProgram(gl, FULLSCREEN_VERTEX_GLSL, FLEX_GLOW_FRAG_GLSL, 'tbGlow');
    this.progDownsample = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BINOMIAL_DOWNSAMPLE_FRAG_GLSL, 'tbDownsample');
    this.pointer = null;

    this.rtBackdrop = createRenderTarget(gl, 2, 2, true);
    this.rtSurface = createRenderTarget(gl, 2, 2, false);
    this.rtScratch = createRenderTarget(gl, 2, 2, false);

    this.glowCoverageTex = createGlowCoverageTexture(gl);
    this.bigGlowMatrix = makeBigGlowMatrix();
    this.littleGlowMatrixLight = makeLittleGlowMatrix(false);

    this.backdropCanvas = document.createElement('canvas');
    this.backdropCtx = this.backdropCanvas.getContext('2d');
    this.backdropDirty = true;

    this.overlayCanvas = document.createElement('canvas');
    this.overlayCtx = this.overlayCanvas.getContext('2d');
    this.overlayTex = createEmptyTexture(gl, 2, 2);
    this.lastOverlayKey = '';

    this.scrollY = 0;
    this.width = 0;
    this.height = 0;
    this.fullHeight = 844;
    this.dpr = 1;
  }

  resize(cssWidth, bandHeight, fullHeight, dpr) {
    const pw = Math.max(2, Math.round(cssWidth * dpr));
    const ph = Math.max(2, Math.round(bandHeight * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    if (
      this.width !== cssWidth ||
      this.height !== bandHeight ||
      this.fullHeight !== fullHeight ||
      this.dpr !== dpr
    ) {
      this.width = cssWidth;
      this.height = bandHeight;
      this.fullHeight = fullHeight;
      this.dpr = dpr;
      resizeRenderTarget(this.gl, this.rtBackdrop, pw, ph);
      resizeRenderTarget(this.gl, this.rtSurface, pw, ph);
      resizeRenderTarget(this.gl, this.rtScratch, pw, ph);
      clearAndResizeTexture(this.gl, this.overlayTex, pw, ph);
      this.backdropDirty = true;
      this.lastOverlayKey = '';
    }
  }

  updateBackdrop() {
    const gl = this.gl;
    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    const fullPh = Math.max(ph, Math.round(this.fullHeight * this.dpr));
    if (this.backdropCanvas.width !== pw || this.backdropCanvas.height !== ph) {
      this.backdropCanvas.width = pw;
      this.backdropCanvas.height = ph;
    }
    drawWeatherScene(this.backdropCtx, pw, fullPh, this.dpr, this.scrollY, getCurrentPalette(), getSafeAreaInsets());

    gl.bindTexture(gl.TEXTURE_2D, this.rtBackdrop.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.backdropCanvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    buildBinomialMipmap(gl, this.rtBackdrop, this.progDownsample, this.vao);
    this.backdropDirty = false;
  }

  copyFboRect(srcFbo, dstFbo, rect) {
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, srcFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dstFbo);
    gl.blitFramebuffer(
      rect.x, rect.y, rect.x + rect.w, rect.y + rect.h,
      rect.x, rect.y, rect.x + rect.w, rect.y + rect.h,
      gl.COLOR_BUFFER_BIT, gl.NEAREST
    );
  }

  applyScissor(rect) {
    const gl = this.gl;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(rect.x, rect.y, rect.w, rect.h);
  }

  itemDirtyRect(item, padPt = 36) {
    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    const x0 = Math.max(0, Math.floor((item.cx - item.drawW * 0.5 - padPt) * this.dpr));
    const x1 = Math.min(pw, Math.ceil((item.cx + item.drawW * 0.5 + padPt) * this.dpr));
    const glY0 = Math.max(0, ph - Math.ceil((item.cy + item.drawH * 0.5 + padPt) * this.dpr));
    const glY1 = Math.min(ph, ph - Math.floor((item.cy - item.drawH * 0.5 - padPt) * this.dpr));
    return { x: x0, y: glY0, w: Math.max(1, x1 - x0), h: Math.max(1, glY1 - glY0) };
  }

  drawFullscreenQuad() {
    this.gl.bindVertexArray(this.vao);
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
  }

  blitToCurrent(texture, opacity = 1.0) {
    const gl = this.gl;
    gl.useProgram(this.progBlit.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.progBlit.uniforms.uTexture, 0);
    gl.uniform1f(this.progBlit.uniforms.uOpacity, opacity);
    this.drawFullscreenQuad();
  }

  drawGlow(item, rect) {
    if (!item.glow) return;
    const gl = this.gl;
    const u = this.progGlow.uniforms;
    const run = (matrix, opacity, localized, gx, gy, ex, ey) => {
      if (opacity <= 0.001) return;
      this.copyFboRect(this.rtSurface.fbo, this.rtScratch.fbo, rect);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtSurface.fbo);
      this.applyScissor(rect);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.progGlow.program);
      gl.uniform2f(u.uViewportSize, this.width, this.height);
      gl.uniform2f(u.uPlatterCenter, item.cx, item.cy);
      gl.uniform2f(u.uPlatterHalfSize, item.drawW * 0.5, item.drawH * 0.5);
      gl.uniform1f(u.uPlatterRadius, item.drawRadius);
      gl.uniform4f(u.uColorRow0, matrix[0], matrix[1], matrix[2], matrix[3]);
      gl.uniform4f(u.uColorRow1, matrix[5], matrix[6], matrix[7], matrix[8]);
      gl.uniform4f(u.uColorRow2, matrix[10], matrix[11], matrix[12], matrix[13]);
      gl.uniform4f(u.uColorBias, matrix[4], matrix[9], matrix[14], 0);
      gl.uniform1f(u.uOpacity, opacity);
      gl.uniform1i(u.uLocalized, localized ? 1 : 0);
      gl.uniform2f(u.uGlowCenter, gx, gy);
      gl.uniform2f(u.uGlowExtent, ex, ey);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtScratch.texture);
      gl.uniform1i(u.uBackdrop, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.glowCoverageTex);
      gl.uniform1i(u.uCoverage, 1);
      this.drawFullscreenQuad();
    };

    run(this.bigGlowMatrix, item.glow.bigAlpha, false, item.cx, item.cy, 1, 1);
    const drawLoc = (loc) => {
      if (!loc || loc.alpha <= 0.001) return;
      const lx = item.x + loc.location.x;
      const ly = item.y + loc.location.y;
      const cx0 = item.x + item.width * 0.5;
      const cy0 = item.y + item.height * 0.5;
      const gx = cx0 + (lx - cx0) * item.flex.scale.x + item.flex.translation.x * item.flex.scale.x;
      const gy = cy0 + (ly - cy0) * item.flex.scale.y + item.flex.translation.y * item.flex.scale.y;
      const baseExt = loc.diameter * GLOW_COVERAGE_EXTENT * loc.scale;
      run(this.littleGlowMatrixLight, loc.alpha, true, gx, gy, baseExt * item.flex.scale.x, baseExt * item.flex.scale.y);
    };
    if (item.glow.tails) {
      for (const tail of item.glow.tails) drawLoc(tail);
    }
    drawLoc(item.glow.little);
  }

  drawSingleGlass(item) {
    const gl = this.gl;
    const rect = this.itemDirtyRect(item);

    // Exact btn/ pointer-reactive directional light for whiteGlass light mode
    let light = [0.0, -1.0];
    if (this.pointer && Number.isFinite(this.pointer.x) && Number.isFinite(this.pointer.y)) {
      const dx = this.pointer.x - item.cx;
      const dy = this.pointer.y - item.cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 1) {
        const blend = Math.min(1, dist / 180);
        const nx = dx / dist;
        const ny = dy / dist;
        light = [nx * blend, -1.0 * (1 - blend) + ny * blend];
      }
    }

    const s = getSettings();
    const isClear = s.glassVariant === 'clear';
    const intensity = s.glassIntensity ?? 0.72;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtSurface.fbo);
    this.applyScissor(rect);
    drawWhiteGlass(gl, this.progWhiteGlass, {
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      items: [{
        cx: item.cx,
        cy: item.cy,
        halfW: item.drawW * 0.5,
        halfH: item.drawH * 0.5,
        radius: item.drawRadius,
      }],
      dark: false,
      clear: isClear,
      shadowY: 7.0,
      shadowSigma: 5.5,
      shadowAlpha: 0.03 + intensity * 0.06,
      light,
      sourceTex: this.rtBackdrop.texture,
      backdropTex: this.rtBackdrop.texture,
      vao: this.vao,
    });

    this.drawGlow(item, rect);
    gl.disable(gl.SCISSOR_TEST);
  }

  renderOverlay(state) {
    const { items, activePage } = state;
    const key = `${this.width}|${this.height}|${this.dpr}|${activePage}|` +
      items.map((it) => `${it.cx.toFixed(1)},${it.cy.toFixed(1)},${it.drawW.toFixed(1)},${it.flex.scale.x.toFixed(3)},${it.flex.scale.y.toFixed(3)}`).join('|');
    if (key === this.lastOverlayKey) return;
    this.lastOverlayKey = key;

    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    if (this.overlayCanvas.width !== pw || this.overlayCanvas.height !== ph) {
      this.overlayCanvas.width = pw;
      this.overlayCanvas.height = ph;
    }
    const ctx = this.overlayCtx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.scale(this.dpr, this.dpr);

    const ink = 'rgba(34, 25, 43, 0.86)';
    const muted = 'rgba(34, 25, 43, 0.28)';

    for (const it of items) {
      ctx.save();
      ctx.translate(it.cx, it.cy);
      ctx.scale(it.flex.scale.x, it.flex.scale.y);

      if (it.id === 'gps') {
        drawGpsButtonIcon(ctx, 0, 0, ink);
      } else if (it.id === 'dots') {
        const span = Math.max(80, it.width - 34);
        const startX = -span * 0.5;
        const step = span / (PAGE_COUNT - 1);
        for (let i = 0; i < PAGE_COUNT; i++) {
          const x = startX + i * step;
          const isActive = i === activePage;
          if (i === 0) {
            drawLocationArrowIcon(ctx, x, 0, isActive ? 12 : 10.5, isActive ? '#22192B' : muted);
          } else {
            // Subtle trailing dot taper like the Apple Weather pill
            const r = isActive ? 3.5 : i === PAGE_COUNT - 1 ? 2.1 : i === PAGE_COUNT - 2 ? 2.6 : 3.0;
            ctx.fillStyle = isActive ? '#22192B' : muted;
            ctx.beginPath();
            ctx.arc(x, 0, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (it.id === 'right') {
        // Share icon on left half + More (•••) on right half
        drawShareIcon(ctx, -it.width * 0.24, -0.5, ink);
        drawMoreDotsIcon(ctx, it.width * 0.24, 0, ink);
      }

      ctx.restore();
    }

    ctx.restore();
    uploadCanvasRegion(this.gl, this.overlayTex, this.overlayCanvas, 0, 0, ph);
  }

  render(state) {
    if (!state || !state.items) return;
    const gl = this.gl;
    if (this.backdropDirty) this.updateBackdrop();

    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;

    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtSurface.fbo);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const it of state.items) {
      this.drawSingleGlass(it);
    }
    this.renderOverlay(state);

    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.blitToCurrent(this.rtSurface.texture, 1.0);
    this.blitToCurrent(this.overlayTex, 1.0);
  }
}

export function mountAppTopBar(canvas, callbacks = {}) {
  const controller = new TopBarController(callbacks);
  const pipeline = new TopBarGLPipeline(canvas);

  let rafId = 0;
  let visible = true;
  let needsResize = false;
  let lastHoverX = -999;
  let lastHoverY = -999;

  function renderFrame() {
    rafId = 0;
    if (!visible) return;
    const keepGoing = controller.step(performance.now() * 0.001);
    pipeline.render(controller.getRenderState());
    if (keepGoing) rafId = requestAnimationFrame(renderFrame);
  }

  function requestFrame() {
    controller.dirty = true;
    if (!visible) return;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  function flushFrame() {
    controller.dirty = true;
    if (!visible) return;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    renderFrame();
  }

  function handleResize() {
    if (!visible) {
      needsResize = true;
      return;
    }
    needsResize = false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const { top: safeTop } = getSafeAreaInsets();
    const bandHeight = Math.round(safeTop + 116);
    canvas.style.height = `${bandHeight}px`;
    pipeline.resize(vw, bandHeight, vh, dpr);
    controller.layout(vw, bandHeight, safeTop);
    requestFrame();
  }

  window.addEventListener('resize', handleResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleResize);
  }
  handleResize();

  const onDown = (e) => {
    const rect = canvas.getBoundingClientRect();
    if (controller.handlePointerDown(e.clientX - rect.left, e.clientY - rect.top, e.pointerId, performance.now() * 0.001)) {
      flushFrame();
    }
  };
  const onMove = (e) => {
    if (!visible) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pipeline.pointer = { x, y };
    if (controller.activePointerId != null) {
      controller.handlePointerMove(x, y, e.pointerId);
      requestFrame();
    } else if (y <= pipeline.height && Math.hypot(x - lastHoverX, y - lastHoverY) > 1.5) {
      lastHoverX = x;
      lastHoverY = y;
      requestFrame();
    }
  };
  const onLeave = () => {
    if (!visible) return;
    pipeline.pointer = null;
    lastHoverX = -999;
    lastHoverY = -999;
    requestFrame();
  };
  const onUp = (e) => {
    if (controller.activePointerId == null) return;
    const rect = canvas.getBoundingClientRect();
    controller.handlePointerUp(e.clientX - rect.left, e.clientY - rect.top, e.pointerId, false);
    requestFrame();
  };
  const onCancel = (e) => {
    if (controller.activePointerId == null) return;
    const rect = canvas.getBoundingClientRect();
    controller.handlePointerUp(e.clientX - rect.left, e.clientY - rect.top, e.pointerId, true);
    requestFrame();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerleave', onLeave);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);

  return {
    controller,
    pipeline,
    requestFrame,
    notifyThemeChanged() {
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setScrollY(scrollY) {
      if (Math.abs(scrollY - pipeline.scrollY) < 0.01) return;
      pipeline.scrollY = scrollY;
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setVisible(flag) {
      visible = Boolean(flag);
      canvas.style.display = visible ? 'block' : 'none';
      if (visible) {
        if (needsResize) handleResize();
        pipeline.backdropDirty = true;
        requestFrame();
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      canvas.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleResize);
      }
    },
  };
}
