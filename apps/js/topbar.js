/**
 * Real WebGL2 Interactive Regular Liquid Glass Search Pill + Metaball Scroll-Up Button.
 * Uses the exact shared core/ engine & btn/ physics from ../../liquid-glass/:
 *  - GlassMaterialProvider::resolveGlass('regular', ..., 'light')
 *  - Merged sdfUnion(12 pt) GLASS_GROUP_BG + GLASS_GROUP_HIGHLIGHT metaball shaders
 *  - Exact btn.js Spring.fromDurationBounce(0.416, 0.25), ScalePulse, TranslationKick
 *  - Exact FlexController squash/stretch + localized & big touch glow on both items
 *
 * When scrolled down (scrollY >= 40), a circular scroll-to-top button with an up-arrow
 * icon splits out of the right side of the search pill via real C^2 smooth-min metaball
 * physics while the search pill springs to a shorter width.
 */

import { FULLSCREEN_VERTEX_GLSL } from '../../liquid-glass/core/shaders/common.glsl.js';
import { GLASS_BACKGROUND_FRAG_GLSL } from '../../liquid-glass/core/shaders/glass.glsl.js';
import {
  GLASS_GROUP_BG_FRAG_GLSL,
  GLASS_GROUP_HIGHLIGHT_FRAG_GLSL,
  MAX_GLASS_GROUP_PLATTERS,
} from '../../liquid-glass/core/shaders/glassGroup.glsl.js';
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
  resolveGlass,
  HIGHLIGHT_VIBRANCY,
} from '../../liquid-glass/core/glass/materialProvider.js';
import { buildGlassBackgroundUniforms } from '../../liquid-glass/core/glass/renderParams.js';
import { FlexController } from '../../liquid-glass/core/math/flex.js';
import { Spring } from '../../liquid-glass/core/math/spring.js';
import { ScalePulse, TranslationKick } from '../../liquid-glass/btn/btn.js';
import { drawWeatherScene } from './weatherScene.js';
import { getCurrentPalette, getSafeAreaInsets } from './gradient.js';

const SPLIT_GAP = 10;
const UNION_SMOOTHNESS = 12; // exact NavigationBar / btn/ smoothness (pt)
const SCROLL_TRIGGER_Y = 40;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function stepScalar(sv, spring, dt) {
  const st = { position: sv.value, velocity: sv.velocity };
  spring.update(st, sv.target, dt);
  sv.value = st.position;
  sv.velocity = st.velocity;
  if (Math.abs(sv.value - sv.target) < 0.0001 && Math.abs(sv.velocity) < 0.001) {
    sv.value = sv.target;
    sv.velocity = 0;
    return false;
  }
  return true;
}

function drawSearchIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Lens circle
  ctx.beginPath();
  ctx.arc(-1.8, -1.8, 6.2, 0, Math.PI * 2);
  ctx.stroke();

  // Handle
  ctx.beginPath();
  ctx.moveTo(2.9, 2.9);
  ctx.lineTo(7.4, 7.4);
  ctx.stroke();
  ctx.restore();
}

function drawUpArrowIcon(ctx, cx, cy, color, alpha, blurPx) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.translate(cx, cy);
  if (blurPx > 0.2) {
    ctx.filter = `blur(${Math.min(4.0, blurPx * 0.4).toFixed(2)}px)`;
  }
  ctx.strokeStyle = color;
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Shaft
  ctx.beginPath();
  ctx.moveTo(0, 6.5);
  ctx.lineTo(0, -6.5);
  ctx.stroke();

  // Chevron head
  ctx.beginPath();
  ctx.moveTo(-5.5, -1.2);
  ctx.lineTo(0, -6.7);
  ctx.lineTo(5.5, -1.2);
  ctx.stroke();

  ctx.restore();
}

class SearchBarController {
  constructor(onScrollTop = null) {
    this.onScrollTop = onScrollTop;
    this.width = 390;
    this.height = 138;
    this.compact = false;

    this.fullWidth = 370;
    this.pillHeight = 48.4;
    this.topY = 28;
    this.leftEdge = 10;
    this.rightEdge = 380;

    // Exact btn/ springs
    this.pillWidth = { value: 370, velocity: 0, target: 370 };
    this.pillCx = { value: 195, velocity: 0, target: 195 };
    this.btnCx = { value: 355.8, velocity: 0, target: 355.8 };
    this.btnScale = { value: 0, velocity: 0, target: 0 };
    this.btnHide = { value: 1, velocity: 0, target: 1 };

    this.pillPulse = new ScalePulse();
    this.btnPulse = new ScalePulse();
    this.pillKick = new TranslationKick();
    this.btnKick = new TranslationKick();

    this.flex = new FlexController('automatic', 1);
    this.flex.glowEnabled = true;
    this.btnFlex = new FlexController('automatic', 1);
    this.btnFlex.glowEnabled = true;

    this.activeTarget = null; // 'pill' | 'upbtn'
    this.activePointerId = null;
    this.initialTouch = { x: 0, y: 0 };
    this.lastTimestamp = null;
    this.dirty = true;
  }

  targetsForMode(compact) {
    const h = this.pillHeight;
    if (compact) {
      const w = Math.max(120, this.fullWidth - h - SPLIT_GAP);
      return {
        pillW: w,
        pillCx: this.leftEdge + w * 0.5,
        btnCx: this.rightEdge - h * 0.5,
        btnScale: 1,
        btnHide: 0,
      };
    }
    return {
      pillW: this.fullWidth,
      pillCx: (this.leftEdge + this.rightEdge) * 0.5,
      btnCx: this.rightEdge - h * 0.5,
      btnScale: 0,
      btnHide: 1,
    };
  }

  layout(vw, bandHeight, safeTop) {
    this.width = vw;
    this.height = bandHeight;

    const pillH = 48.4;
    const pillW = Math.max(200, Math.round(vw * 0.95));
    const pillX = Math.round((vw - pillW) * 0.5);
    const topY = Math.round(safeTop + 28);

    this.fullWidth = pillW;
    this.pillHeight = pillH;
    this.topY = topY;
    this.leftEdge = pillX;
    this.rightEdge = pillX + pillW;

    const t = this.targetsForMode(this.compact);
    this.pillWidth.target = t.pillW;
    this.pillWidth.value = t.pillW;
    this.pillWidth.velocity = 0;
    this.pillCx.target = t.pillCx;
    this.pillCx.value = t.pillCx;
    this.pillCx.velocity = 0;
    this.btnCx.target = t.btnCx;
    this.btnCx.value = t.btnCx;
    this.btnCx.velocity = 0;
    this.btnScale.target = t.btnScale;
    this.btnScale.value = t.btnScale;
    this.btnScale.velocity = 0;
    this.btnHide.target = t.btnHide;
    this.btnHide.value = t.btnHide;
    this.btnHide.velocity = 0;
    this.dirty = true;
  }

  setCompact(nextCompact) {
    const flag = Boolean(nextCompact);
    if (flag === this.compact) return false;
    this.compact = flag;

    const t = this.targetsForMode(flag);
    this.pillWidth.target = t.pillW;
    this.pillCx.target = t.pillCx;
    this.btnCx.target = t.btnCx;
    this.btnScale.target = t.btnScale;
    this.btnHide.target = t.btnHide;

    // Exact btn/ ScalePulse + TranslationKick metaball launch impulse
    const halfSpan = (this.pillHeight + SPLIT_GAP) * 0.5;
    this.pillPulse.start(true);
    this.btnPulse.start(true);
    if (flag) {
      this.pillKick.start({ x: -halfSpan * 0.45, y: 0 });
      this.btnKick.start({ x: halfSpan * 0.7, y: 0 });
    } else {
      this.pillKick.start({ x: halfSpan * 0.45, y: 0 });
      this.btnKick.start({ x: -halfSpan * 0.4, y: 0 });
    }

    this.dirty = true;
    return true;
  }

  hitTest(x, y) {
    const cy = this.topY + this.pillHeight * 0.5;
    const h = this.pillHeight;

    // Check companion scroll-up button first when visible
    if (this.btnScale.value > 0.35) {
      const r = h * 0.5 + 6;
      if (Math.hypot(x - this.btnCx.value, y - cy) <= r) {
        return 'upbtn';
      }
    }

    // Check search pill
    const pw = this.pillWidth.value;
    const px = this.pillCx.value - pw * 0.5;
    if (x >= px - 4 && x <= px + pw + 4 && y >= this.topY - 4 && y <= this.topY + h + 4) {
      return 'pill';
    }
    return null;
  }

  handlePointerDown(x, y, pointerId, now) {
    const target = this.hitTest(x, y);
    if (!target) return false;

    this.activeTarget = target;
    this.activePointerId = pointerId;
    this.initialTouch = { x, y };

    const isBtn = target === 'upbtn';
    const fx = isBtn ? this.btnFlex : this.flex;
    const w = isBtn ? this.pillHeight : this.pillWidth.value;
    const cx = isBtn ? this.btnCx.value : this.pillCx.value;
    const left = cx - w * 0.5;

    fx.activate();
    fx.translation = { x: 0, y: 0 };
    fx.internalTranslation = { x: 0, y: 0 };
    fx.showGlow({
      x: clamp(x - left, 0, w),
      y: clamp(y - this.topY, 0, this.pillHeight),
    });

    if (this.lastTimestamp == null || now - this.lastTimestamp > 0.1) {
      this.lastTimestamp = now;
    }
    this.dirty = true;
    return true;
  }

  handlePointerMove(x, y, pointerId) {
    if (this.activePointerId == null || pointerId !== this.activePointerId || !this.activeTarget) return;
    const isBtn = this.activeTarget === 'upbtn';
    const fx = isBtn ? this.btnFlex : this.flex;
    const w = isBtn ? this.pillHeight : this.pillWidth.value;
    const h = this.pillHeight;
    const left = (isBtn ? this.btnCx.value : this.pillCx.value) - w * 0.5;
    const cx = clamp(x, left, left + w);
    const cy = clamp(y, this.topY, this.topY + h);
    const ix = clamp(this.initialTouch.x, left, left + w);
    const iy = clamp(this.initialTouch.y, this.topY, this.topY + h);

    fx.translation = { x: (x - this.initialTouch.x) * 0.25, y: (y - this.initialTouch.y) * 0.25 };
    fx.internalTranslation = { x: (cx - ix) * 0.25, y: (cy - iy) * 0.25 };
    const dist = Math.hypot(x - this.initialTouch.x, y - this.initialTouch.y);
    fx.setGlowContact({ x: cx - left, y: cy - this.topY }, dist > 50);
    this.dirty = true;
  }

  handlePointerUp(x, y, pointerId, cancelled = false) {
    if (this.activePointerId == null || pointerId !== this.activePointerId) return;
    const target = this.activeTarget;
    this.flex.deactivate();
    this.btnFlex.deactivate();
    this.activeTarget = null;
    this.activePointerId = null;

    if (
      !cancelled &&
      target === 'upbtn' &&
      Math.hypot(x - this.initialTouch.x, y - this.initialTouch.y) < 36
    ) {
      if (typeof this.onScrollTop === 'function') {
        this.onScrollTop();
      }
    }
    this.dirty = true;
  }

  step(timestamp) {
    if (this.lastTimestamp == null) this.lastTimestamp = timestamp;
    const dt = Math.max(0, Math.min(0.05, timestamp - this.lastTimestamp));
    this.lastTimestamp = timestamp;

    // Slightly relaxed btn/ geometry & appearance springs for a smoother metaball morph
    const geomSp = Spring.fromDurationBounce(0.58, 0.22);
    const appSp = Spring.fromDurationBounce(0.46, 0.0);

    let active = false;
    if (stepScalar(this.pillWidth, geomSp, dt)) active = true;
    if (stepScalar(this.pillCx, geomSp, dt)) active = true;
    if (stepScalar(this.btnCx, geomSp, dt)) active = true;
    if (stepScalar(this.btnScale, geomSp, dt)) active = true;
    if (stepScalar(this.btnHide, appSp, dt)) active = true;

    if (this.pillPulse.advance(dt)) active = true;
    if (this.btnPulse.advance(dt)) active = true;
    if (this.pillKick.advance(dt)) active = true;
    if (this.btnKick.advance(dt)) active = true;

    if (!this.flex.advance({ width: this.pillWidth.value, height: this.pillHeight }, dt, timestamp, null).settled) {
      active = true;
    }
    if (!this.btnFlex.advance({ width: this.pillHeight, height: this.pillHeight }, dt, timestamp, null).settled) {
      active = true;
    }

    const keepGoing = active || this.dirty;
    this.dirty = false;
    return keepGoing;
  }

  getRenderState() {
    const h = this.pillHeight;
    const baseCy = this.topY + h * 0.5;

    // Main search pill
    const pw = Math.max(h, this.pillWidth.value);
    const pf = this.flex.output();
    const pk = this.pillKick.translation();
    const psx = pf.scale.x * this.pillPulse.scale(0, pw);
    const psy = pf.scale.y * this.pillPulse.scale(1, h);
    const pcx = this.pillCx.value + pk.x + pf.translation.x * pf.scale.x;
    const pcy = baseCy + pk.y + pf.translation.y * pf.scale.y;
    const pDrawW = pw * psx;
    const pDrawH = h * psy;

    const pill = {
      id: 'search-pill',
      x: this.pillCx.value - pw * 0.5,
      y: this.topY,
      width: pw,
      height: h,
      cx: pcx,
      cy: pcy,
      drawW: pDrawW,
      drawH: pDrawH,
      drawRadius: Math.min(pDrawW, pDrawH) * 0.5,
      flex: { scale: { x: psx, y: psy }, translation: pf.translation },
      glow: this.flex.glowOutput({ width: pw, height: h }),
    };

    // Companion scroll-up circle button (metaball-splits out from right end)
    let upBtn = null;
    if (this.btnScale.value > 0.02) {
      const bf = this.btnFlex.output();
      const bk = this.btnKick.translation();
      const bs = Math.max(0.01, this.btnScale.value);
      const bsx = bf.scale.x * this.btnPulse.scale(0, h) * bs;
      const bsy = bf.scale.y * this.btnPulse.scale(1, h) * bs;
      const bcx = this.btnCx.value + bk.x + bf.translation.x * bf.scale.x;
      const bcy = baseCy + bk.y + bf.translation.y * bf.scale.y;
      const bDrawW = h * bsx;
      const bDrawH = h * bsy;
      const hideAmt = clamp(this.btnHide.value, 0, 1);
      const pulseBlur = this.btnPulse.blurRadius();
      upBtn = {
        id: 'scroll-up-btn',
        x: this.btnCx.value - h * 0.5,
        y: this.topY,
        width: h,
        height: h,
        cx: bcx,
        cy: bcy,
        drawW: bDrawW,
        drawH: bDrawH,
        drawRadius: Math.min(bDrawW, bDrawH) * 0.5,
        scale: bs,
        opacity: 1 - hideAmt,
        blur: Math.hypot(pulseBlur, 10 * hideAmt),
        flex: { scale: { x: bsx, y: bsy }, translation: bf.translation },
        glow: this.btnFlex.glowOutput({ width: h, height: h }),
      };
    }

    return { pill, upBtn, unionSmoothness: UNION_SMOOTHNESS };
  }
}

class SearchBarGLPipeline {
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
    this.progGlassBg = createProgram(gl, FULLSCREEN_VERTEX_GLSL, GLASS_BACKGROUND_FRAG_GLSL, 'tbGlassBg');
    this.progHighlight = createProgram(gl, FULLSCREEN_VERTEX_GLSL, SDF_HIGHLIGHT_FRAG_GLSL, 'tbHighlight');
    this.progGroupBg = createProgram(gl, FULLSCREEN_VERTEX_GLSL, GLASS_GROUP_BG_FRAG_GLSL, 'tbGroupBg');
    this.progGroupHl = createProgram(gl, FULLSCREEN_VERTEX_GLSL, GLASS_GROUP_HIGHLIGHT_FRAG_GLSL, 'tbGroupHl');
    this.progGlow = createProgram(gl, FULLSCREEN_VERTEX_GLSL, FLEX_GLOW_FRAG_GLSL, 'tbGlow');
    this.progDownsample = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BINOMIAL_DOWNSAMPLE_FRAG_GLSL, 'tbDownsample');

    this.rtBackdrop = createRenderTarget(gl, 2, 2, true);
    this.rtSurface = createRenderTarget(gl, 2, 2, false);
    this.rtScratch = createRenderTarget(gl, 2, 2, false);

    this.glowCoverageTex = createGlowCoverageTexture(gl);
    this.bigGlowMatrix = makeBigGlowMatrix();
    this.littleGlowMatrixLight = makeLittleGlowMatrix(false);

    this.rectBuf = new Float32Array(MAX_GLASS_GROUP_PLATTERS * 4);
    this.radiiBuf = new Float32Array(MAX_GLASS_GROUP_PLATTERS);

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

  itemDirtyRect(item, padPt = 38) {
    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    const x0 = Math.max(0, Math.floor((item.cx - item.drawW * 0.5 - padPt) * this.dpr));
    const x1 = Math.min(pw, Math.ceil((item.cx + item.drawW * 0.5 + padPt) * this.dpr));
    const glY0 = Math.max(0, ph - Math.ceil((item.cy + item.drawH * 0.5 + padPt) * this.dpr));
    const glY1 = Math.min(ph, ph - Math.floor((item.cy - item.drawH * 0.5 - padPt) * this.dpr));
    return { x: x0, y: glY0, w: Math.max(1, x1 - x0), h: Math.max(1, glY1 - glY0) };
  }

  unionRects(a, b) {
    if (!a) return b;
    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    const x0 = Math.max(0, Math.min(a.x, b.x));
    const y0 = Math.max(0, Math.min(a.y, b.y));
    const x1 = Math.min(pw, Math.max(a.x + a.w, b.x + b.w));
    const y1 = Math.min(ph, Math.max(a.y + a.h, b.y + b.h));
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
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

  drawGlassGroup(state) {
    const { pill, upBtn, unionSmoothness } = state;
    const gl = this.gl;
    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;
    const glass = resolveGlass('regular', { width: pill.height, height: pill.height }, 'light', this.dpr);
    const params = buildGlassBackgroundUniforms(glass, pw, ph, this.dpr, true);

    let rect = this.itemDirtyRect(pill);
    if (upBtn) rect = this.unionRects(rect, this.itemDirtyRect(upBtn));

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtSurface.fbo);
    this.applyScissor(rect);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    if (upBtn) {
      // Exact btn/ merged sdfUnion(12 pt) metaball glass group!
      this.rectBuf.fill(0);
      this.radiiBuf.fill(0);
      this.rectBuf[0] = pill.cx;
      this.rectBuf[1] = pill.cy;
      this.rectBuf[2] = Math.max(0.5, pill.drawW * 0.5);
      this.rectBuf[3] = Math.max(0.5, pill.drawH * 0.5);
      this.radiiBuf[0] = pill.drawRadius;

      this.rectBuf[4] = upBtn.cx;
      this.rectBuf[5] = upBtn.cy;
      this.rectBuf[6] = Math.max(0.5, upBtn.drawW * 0.5);
      this.rectBuf[7] = Math.max(0.5, upBtn.drawH * 0.5);
      this.radiiBuf[1] = upBtn.drawRadius;

      const ub = this.progGroupBg.uniforms;
      gl.useProgram(this.progGroupBg.program);
      gl.uniform2f(ub.uViewportSize, this.width, this.height);
      gl.uniform1f(ub.uOvalization, glass.gradientOvalization);
      gl.uniform1f(ub.uOpacity, 1.0);
      gl.uniform1i(ub.uCount, 2);
      gl.uniform4fv(ub['uRects[0]'], this.rectBuf);
      gl.uniform1fv(ub['uRadii[0]'], this.radiiBuf);
      gl.uniform1f(ub.uSmoothness, unionSmoothness);
      gl.uniform4fv(ub.uUvMatrix, params.uvMatrix);
      gl.uniform4fv(ub.uRefraction, params.refraction);
      gl.uniform4fv(ub.uOuterAndBlur, params.outerAndBlur);
      gl.uniform4fv(ub.uBlurDistances, params.blurDistances);
      gl.uniform4fv(ub.uBlurWidths, params.blurWidths);
      gl.uniform4fv(ub.uBlurFill, params.blurFill);
      gl.uniform4fv(ub.uFaceMatrix0, params.faceMatrix0);
      gl.uniform4fv(ub.uFaceMatrix1, params.faceMatrix1);
      gl.uniform4fv(ub.uFaceMatrix2, params.faceMatrix2);
      gl.uniform4fv(ub.uFaceAndClamp, params.faceAndClamp);
      gl.uniform4fv(ub.uBleedMatrix0, params.bleedMatrix0);
      gl.uniform4fv(ub.uBleedMatrix1, params.bleedMatrix1);
      gl.uniform4fv(ub.uBleedMatrix2, params.bleedMatrix2);
      gl.uniform4fv(ub.uBleedParams, params.bleedParams);
      gl.uniform4fv(ub.uBleedBand, params.bleedBand);
      gl.uniform4fv(ub.uDispersion, params.dispersion);
      gl.uniform4fv(ub.uDirections, params.directions);
      gl.uniform4fv(ub.uRimGeometry, params.rimGeometry);
      gl.uniform4fv(ub.uRimStyle, params.rimStyle);
      gl.uniform4fv(ub.uRingGeometry, params.ringGeometry);
      gl.uniform4fv(ub.uRingStyle, params.ringStyle);
      gl.uniform4fv(ub.uShadowGeometry, params.shadowGeometry);
      gl.uniform4fv(ub.uShadowBackdrop, params.shadowBackdrop);
      gl.uniform4fv(ub.uShadowMatrix0, params.shadowMatrix0);
      gl.uniform4fv(ub.uShadowMatrix1, params.shadowMatrix1);
      gl.uniform4fv(ub.uShadowMatrix2, params.shadowMatrix2);
      gl.uniform4fv(ub.uShadowBlend, params.shadowBlend);
      gl.uniform4fv(ub.uToneHold, params.toneHold);
      gl.uniform1i(ub.uFlags, params.flags);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtBackdrop.texture);
      gl.uniform1i(ub.uSource, 0);
      this.drawFullscreenQuad();

      this.copyFboRect(this.rtSurface.fbo, this.rtScratch.fbo, rect);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtSurface.fbo);
      this.applyScissor(rect);
      const uh = this.progGroupHl.uniforms;
      gl.useProgram(this.progGroupHl.program);
      gl.uniform2f(uh.uViewportSize, this.width, this.height);
      gl.uniform1f(uh.uOvalization, glass.gradientOvalization);
      gl.uniform1f(uh.uHighlightSpread, glass.highlightSpread);
      gl.uniform1f(uh.uOpacity, 1.0);
      gl.uniform1i(uh.uCount, 2);
      gl.uniform4fv(uh['uRects[0]'], this.rectBuf);
      gl.uniform1fv(uh['uRadii[0]'], this.radiiBuf);
      gl.uniform1f(uh.uSmoothness, unionSmoothness);
      gl.uniform4f(uh.uColorRow0, HIGHLIGHT_VIBRANCY[0], HIGHLIGHT_VIBRANCY[1], HIGHLIGHT_VIBRANCY[2], 0);
      gl.uniform4f(uh.uColorRow1, HIGHLIGHT_VIBRANCY[5], HIGHLIGHT_VIBRANCY[6], HIGHLIGHT_VIBRANCY[7], 0);
      gl.uniform4f(uh.uColorRow2, HIGHLIGHT_VIBRANCY[10], HIGHLIGHT_VIBRANCY[11], HIGHLIGHT_VIBRANCY[12], 0);
      gl.uniform1f(uh.uBias, HIGHLIGHT_VIBRANCY[4]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtScratch.texture);
      gl.uniform1i(uh.uBackdrop, 0);
      this.drawFullscreenQuad();

      this.drawGlow(pill, rect);
      this.drawGlow(upBtn, rect);
    } else {
      const u = this.progGlassBg.uniforms;
      gl.useProgram(this.progGlassBg.program);
      gl.uniform2f(u.uViewportSize, this.width, this.height);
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
      gl.uniform2f(u.uCenter, pill.cx, pill.cy);
      gl.uniform2f(u.uHalfSize, pill.drawW * 0.5, pill.drawH * 0.5);
      gl.uniform1f(u.uCornerRadius, pill.drawRadius);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtBackdrop.texture);
      gl.uniform1i(u.uSource, 0);
      this.drawFullscreenQuad();

      this.copyFboRect(this.rtSurface.fbo, this.rtScratch.fbo, rect);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtSurface.fbo);
      this.applyScissor(rect);
      const uh = this.progHighlight.uniforms;
      gl.useProgram(this.progHighlight.program);
      gl.uniform2f(uh.uViewportSize, this.width, this.height);
      gl.uniform2f(uh.uCenter, pill.cx, pill.cy);
      gl.uniform2f(uh.uHalfSize, pill.drawW * 0.5, pill.drawH * 0.5);
      gl.uniform1f(uh.uCornerRadius, pill.drawRadius);
      gl.uniform1f(uh.uOvalization, glass.gradientOvalization);
      gl.uniform1f(uh.uHighlightSpread, glass.highlightSpread);
      gl.uniform1f(uh.uOpacity, 1.0);
      gl.uniform4f(uh.uColorRow0, HIGHLIGHT_VIBRANCY[0], HIGHLIGHT_VIBRANCY[1], HIGHLIGHT_VIBRANCY[2], 0);
      gl.uniform4f(uh.uColorRow1, HIGHLIGHT_VIBRANCY[5], HIGHLIGHT_VIBRANCY[6], HIGHLIGHT_VIBRANCY[7], 0);
      gl.uniform4f(uh.uColorRow2, HIGHLIGHT_VIBRANCY[10], HIGHLIGHT_VIBRANCY[11], HIGHLIGHT_VIBRANCY[12], 0);
      gl.uniform1f(uh.uBias, HIGHLIGHT_VIBRANCY[4]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtScratch.texture);
      gl.uniform1i(uh.uBackdrop, 0);
      this.drawFullscreenQuad();

      this.drawGlow(pill, rect);
    }

    gl.disable(gl.SCISSOR_TEST);
  }

  renderOverlay(state) {
    const { pill, upBtn } = state;
    const btnKey = upBtn
      ? `${upBtn.cx.toFixed(1)},${upBtn.cy.toFixed(1)},${upBtn.scale.toFixed(3)},${upBtn.opacity.toFixed(3)},${upBtn.blur.toFixed(2)}`
      : 'none';
    const key = `${this.width}|${this.height}|${this.dpr}|${pill.cx.toFixed(1)},${pill.cy.toFixed(1)},${pill.drawW.toFixed(1)},${pill.flex.scale.x.toFixed(3)},${pill.flex.scale.y.toFixed(3)}|${btnKey}`;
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

    // Search magnifying glass icon inside pill
    ctx.save();
    ctx.translate(pill.cx, pill.cy);
    ctx.scale(pill.flex.scale.x, pill.flex.scale.y);
    drawSearchIcon(ctx, -pill.width * 0.5 + 24, 0, 'rgba(0, 0, 0, 0.55)');
    ctx.restore();

    // Up-arrow SVG icon inside companion scroll-up button
    if (upBtn && upBtn.opacity > 0.01) {
      ctx.save();
      ctx.translate(upBtn.cx, upBtn.cy);
      ctx.scale(upBtn.flex.scale.x, upBtn.flex.scale.y);
      drawUpArrowIcon(ctx, 0, 0, 'rgba(0, 0, 0, 0.78)', upBtn.opacity, upBtn.blur);
      ctx.restore();
    }

    ctx.restore();
    uploadCanvasRegion(this.gl, this.overlayTex, this.overlayCanvas, 0, 0, ph);
  }

  render(state) {
    if (!state || !state.pill) return;
    const gl = this.gl;
    if (this.backdropDirty) this.updateBackdrop();

    const pw = this.rtBackdrop.width;
    const ph = this.rtBackdrop.height;

    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtSurface.fbo);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    this.drawGlassGroup(state);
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

export function mountAppTopBar(canvas, onSearch = null, onScrollTop = null) {
  const controller = new SearchBarController(onScrollTop);
  const pipeline = new SearchBarGLPipeline(canvas);

  const searchOverlay = document.getElementById('search-pill-overlay');
  const searchInput = document.getElementById('search-pill-input');
  const searchClear = document.getElementById('search-pill-clear');

  function syncOverlay(state) {
    if (!searchOverlay || !state || !state.pill) return;
    const p = state.pill;
    searchOverlay.style.left = `${p.x.toFixed(2)}px`;
    searchOverlay.style.top = `${p.y.toFixed(2)}px`;
    searchOverlay.style.width = `${p.width.toFixed(2)}px`;
    searchOverlay.style.height = `${p.height.toFixed(2)}px`;
    const tx = p.flex.translation.x * p.flex.scale.x;
    const ty = p.flex.translation.y * p.flex.scale.y;
    searchOverlay.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${p.flex.scale.x.toFixed(4)}, ${p.flex.scale.y.toFixed(4)})`;
  }

  let rafId = 0;
  function renderFrame() {
    rafId = 0;
    const keepGoing = controller.step(performance.now() * 0.001);
    const state = controller.getRenderState();
    pipeline.render(state);
    syncOverlay(state);
    if (keepGoing) rafId = requestAnimationFrame(renderFrame);
  }

  function requestFrame() {
    controller.dirty = true;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  function flushFrame() {
    controller.dirty = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    renderFrame();
  }

  function handleResize() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const { top: safeTop } = getSafeAreaInsets();
    const bandHeight = Math.round(safeTop + 138);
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

  // Trigger real glass flex, glow & button tap
  const onDown = (e) => {
    const rect = canvas.getBoundingClientRect();
    if (controller.handlePointerDown(e.clientX - rect.left, e.clientY - rect.top, e.pointerId, performance.now() * 0.001)) {
      flushFrame();
    }
  };
  const onMove = (e) => {
    if (controller.activePointerId == null) return;
    const rect = canvas.getBoundingClientRect();
    controller.handlePointerMove(e.clientX - rect.left, e.clientY - rect.top, e.pointerId);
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

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('pointerdown', onDown);

  if (searchOverlay) {
    searchOverlay.addEventListener('pointerdown', onDown);
  }

  if (searchInput) {
    const syncClear = () => {
      if (searchClear) {
        searchClear.hidden = searchInput.value.length === 0;
      }
    };
    searchInput.addEventListener('input', () => {
      syncClear();
      if (typeof onSearch === 'function') {
        onSearch(searchInput.value);
      }
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        searchInput.blur();
        if (typeof onSearch === 'function') {
          onSearch(searchInput.value);
        }
      }
    });
    if (searchClear) {
      searchClear.addEventListener('click', (e) => {
        e.stopPropagation();
        searchInput.value = '';
        syncClear();
        searchInput.focus();
        if (typeof onSearch === 'function') {
          onSearch('');
        }
      });
    }
    syncClear();
  }

  return {
    controller,
    pipeline,
    requestFrame,
    notifyThemeChanged() {
      pipeline.backdropDirty = true;
      requestFrame();
    },
    setScrollY(scrollY) {
      const changedScroll = Math.abs(scrollY - pipeline.scrollY) >= 0.01;
      const changedCompact = controller.setCompact(scrollY >= SCROLL_TRIGGER_Y);
      if (changedScroll) {
        pipeline.scrollY = scrollY;
        pipeline.backdropDirty = true;
      }
      if (changedScroll || changedCompact) {
        requestFrame();
      }
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleResize);
      }
    },
  };
}
