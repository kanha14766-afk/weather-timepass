/**
 * Interactive Regular Light-Mode Liquid Glass container for the Home "Top Picks for You" section.
 * Uses the real WebGL2 whiteGlass shader + FlexController from ../../liquid-glass/core/:
 *  - Refracts the live Nordic Fjord backdrop behind the glass container
 *  - Keeps the "Top Picks for You" heading and album art cards razor-sharp on top
 *  - Responds with physical FlexController squash/stretch + localized glow on press
 *  - Passes vertical drags smoothly through to page scrolling & taps straight to playTrack()
 *  - Pauses automatically when not on the Home tab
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
import { TOP_PICKS, findTrackById, getThumbnail } from './songs.js';

const FONT_UI = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Roboto, sans-serif';
const INK_DARK = '#0F1F2E';
const INK_DARK_MUTED = 'rgba(15, 31, 46, 0.58)';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function drawRoundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawNordicFjordBg(ctx, pw, fullPh) {
  const g = ctx.createLinearGradient(0, 0, 0, fullPh);
  g.addColorStop(0.0, '#EDF3F7');
  g.addColorStop(0.30, '#A3BED0');
  g.addColorStop(0.66, '#3A617E');
  g.addColorStop(1.0, '#0F1F2E');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, pw, fullPh);
}

/**
 * Shared vertical geometry helper so musicScene.js leaves the exact matching space.
 */
export function getTopPicksMetrics(vw, safeTop = 0) {
  const padX = 12;
  const topY = safeTop + 78;
  const innerPad = 14;
  const cardW = Math.round(Math.min(188, vw * 0.52));
  const cardH = Math.round(cardW * 1.14);
  const scrollbarSpace = 20;
  const sectionH = 54 + 20 + cardH + innerPad + scrollbarSpace;
  return {
    x: padX,
    y: topY,
    w: vw - padX * 2,
    h: sectionH,
    radius: 26,
    innerPad,
    cardW,
    cardH,
    cardGap: 12,
    bottomY: topY + sectionH,
  };
}

export function mountTopPicksGlass(canvas, { onPlayTrack, onScrollDelta, getSceneState }) {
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

  const progBlit = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BLIT_FRAG_GLSL, 'tpBlit');
  const progWhiteGlass = createWhiteGlassProgram(gl, 'tpWhiteGlass');
  const progGlow = createProgram(gl, FULLSCREEN_VERTEX_GLSL, FLEX_GLOW_FRAG_GLSL, 'tpGlow');
  const progDownsample = createProgram(gl, FULLSCREEN_VERTEX_GLSL, BINOMIAL_DOWNSAMPLE_FRAG_GLSL, 'tpDown');

  const rtBackdrop = createRenderTarget(gl, 2, 2, true);
  const rtSurface = createRenderTarget(gl, 2, 2, false);
  const rtScratch = createRenderTarget(gl, 2, 2, false);

  const glowCoverageTex = createGlowCoverageTexture(gl);
  const bigGlowMatrix = makeBigGlowMatrix();
  const littleGlowMatrixLight = makeLittleGlowMatrix(false);

  const backdropCanvas = document.createElement('canvas');
  const backdropCtx = backdropCanvas.getContext('2d');
  const overlayCanvas = document.createElement('canvas');
  const overlayCtx = overlayCanvas.getContext('2d');
  const overlayTex = createEmptyTexture(gl, 2, 2);

  const flex = new FlexController('automatic', 1);
  flex.glowEnabled = true;

  let width = 390;
  let height = 844;
  let dpr = 1;
  let visible = true;
  let backdropDirty = true;
  let overlayDirty = true;
  let rafId = 0;
  let lastTs = null;
  let cardHitboxes = [];

  let activePointerId = null;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastMoveTs = 0;
  let dragged = false;
  let dragAxis = null; // null | 'x' | 'y'
  let carouselX = 0;
  let carouselVel = 0;
  let carouselRaf = 0;

  function maxCarouselScroll(m) {
    const totalW = m.innerPad * 2 + TOP_PICKS.length * m.cardW + Math.max(0, TOP_PICKS.length - 1) * m.cardGap;
    return Math.max(0, totalW - m.w);
  }

  function stopCarouselMomentum() {
    if (carouselRaf) {
      cancelAnimationFrame(carouselRaf);
      carouselRaf = 0;
    }
    carouselVel = 0;
  }

  function stepCarouselMomentum() {
    carouselRaf = 0;
    if (Math.abs(carouselVel) < 0.04) {
      carouselVel = 0;
      return;
    }
    const sc = getSceneState();
    const m = getTopPicksMetrics(width, sc.safeArea?.top || 0);
    const maxX = maxCarouselScroll(m);
    const prev = carouselX;
    carouselX = clamp(prev + carouselVel * 16, 0, maxX);
    if (carouselX === prev) {
      carouselVel = 0;
      return;
    }
    carouselVel *= 0.92;
    overlayDirty = true;
    requestFrame();
    carouselRaf = requestAnimationFrame(stepCarouselMomentum);
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    const pw = Math.max(2, Math.round(width * dpr));
    const ph = Math.max(2, Math.round(height * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    resizeRenderTarget(gl, rtBackdrop, pw, ph);
    resizeRenderTarget(gl, rtSurface, pw, ph);
    resizeRenderTarget(gl, rtScratch, pw, ph);
    clearAndResizeTexture(gl, overlayTex, pw, ph);
    backdropDirty = true;
    overlayDirty = true;
    requestFrame();
  }

  function updateBackdrop() {
    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;
    if (backdropCanvas.width !== pw || backdropCanvas.height !== ph) {
      backdropCanvas.width = pw;
      backdropCanvas.height = ph;
    }
    drawNordicFjordBg(backdropCtx, pw, ph);

    gl.bindTexture(gl.TEXTURE_2D, rtBackdrop.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, backdropCanvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    buildBinomialMipmap(gl, rtBackdrop, progDownsample, vao);
    backdropDirty = false;
  }

  function drawOverlay(m, scrollY, f) {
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

    const drawY = m.y - scrollY;
    const cx = m.x + m.w * 0.5 + f.translation.x * f.scale.x;
    const cy = drawY + m.h * 0.5 + f.translation.y * f.scale.y;

    // Clip crisp card contents inside the morphing glass container
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(f.scale.x, f.scale.y);
    ctx.translate(-m.w * 0.5, -m.h * 0.5);
    drawRoundRect(ctx, 0, 0, m.w, m.h, m.radius);
    ctx.clip();

    // Section heading inside the glass card
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 20px ${FONT_UI}`;
    ctx.fillStyle = INK_DARK;
    ctx.fillText('Top Picks for You', m.innerPad, 34);

    // Horizontally scrollable 5 top song cards
    const maxX = maxCarouselScroll(m);
    carouselX = clamp(carouselX, 0, maxX);
    cardHitboxes = [];
    let cardX = m.innerPad - carouselX;
    const kickerY = 56;
    const artY = 64;
    for (const pick of TOP_PICKS) {
      if (cardX + m.cardW >= -10 && cardX <= m.w + 10) {
        ctx.font = `600 10px ${FONT_UI}`;
        ctx.fillStyle = INK_DARK_MUTED;
        ctx.fillText(pick.kicker, cardX, kickerY);

        ctx.save();
        drawRoundRect(ctx, cardX, artY, m.cardW, m.cardH, 16);
        ctx.clip();
        const img = getThumbnail(pick.id);
        if (img) {
          const iw = img.naturalWidth || 320;
          const ih = img.naturalHeight || 180;
          const sc = Math.max(m.cardW / iw, m.cardH / ih);
          const dw = iw * sc;
          const dh = ih * sc;
          ctx.drawImage(img, cardX + (m.cardW - dw) * 0.5, artY + (m.cardH - dh) * 0.5, dw, dh);
        } else {
          const g = ctx.createLinearGradient(cardX, artY, cardX + m.cardW, artY + m.cardH);
          g.addColorStop(0, pick.color[0]);
          g.addColorStop(1, pick.color[1]);
          ctx.fillStyle = g;
          ctx.fillRect(cardX, artY, m.cardW, m.cardH);
        }
        const cg = ctx.createLinearGradient(0, artY + m.cardH * 0.48, 0, artY + m.cardH);
        cg.addColorStop(0, 'rgba(0,0,0,0)');
        cg.addColorStop(1, 'rgba(0,0,0,0.82)');
        ctx.fillStyle = cg;
        ctx.fillRect(cardX, artY, m.cardW, m.cardH);
        ctx.restore();

        ctx.font = `700 16px ${FONT_UI}`;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(pick.title, cardX + 12, artY + m.cardH - 28);
        ctx.font = `400 11.5px ${FONT_UI}`;
        ctx.fillStyle = 'rgba(255,255,255,0.78)';
        ctx.fillText(pick.subtitle, cardX + 12, artY + m.cardH - 12);

        cardHitboxes.push({
          track: findTrackById(pick.id),
          x: m.x + Math.max(0, cardX),
          y: drawY + artY,
          w: Math.min(m.cardW, m.w - Math.max(0, cardX)),
          h: m.cardH,
        });
      }
      cardX += m.cardW + m.cardGap;
    }

    // Minimal horizontal scrollbar track + thumb inside the glass container
    const barW = m.w - m.innerPad * 2;
    const barH = 4;
    const barX = m.innerPad;
    const barY = m.h - 14;
    drawRoundRect(ctx, barX, barY, barW, barH, 2);
    ctx.fillStyle = 'rgba(15, 31, 46, 0.14)';
    ctx.fill();

    const totalW = maxX + m.w;
    const thumbW = Math.max(28, barW * (m.w / Math.max(1, totalW)));
    const ratio = maxX > 0 ? carouselX / maxX : 0;
    const thumbX = barX + ratio * (barW - thumbW);
    drawRoundRect(ctx, thumbX, barY, thumbW, barH, 2);
    ctx.fillStyle = 'rgba(15, 31, 46, 0.56)';
    ctx.fill();

    ctx.restore();
    ctx.restore();
    uploadCanvasRegion(gl, overlayTex, overlayCanvas, 0, 0, ph);
    overlayDirty = false;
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

  function drawGlow(cx, cy, drawW, drawH, drawR, m, drawY, f, glow, rect) {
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
      const lx = m.x + loc.location.x;
      const ly = drawY + loc.location.y;
      const cx0 = m.x + m.w * 0.5;
      const cy0 = drawY + m.h * 0.5;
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

    const sc = getSceneState();
    const safeTop = sc.safeArea?.top || 0;
    const scrollY = sc.scrollY || 0;
    const m = getTopPicksMetrics(width, safeTop);
    const drawY = m.y - scrollY;

    const pw = rtBackdrop.width;
    const ph = rtBackdrop.height;

    // Skip all drawing if scrolled completely off-screen above viewport
    if (drawY + m.h < -36 || drawY > height + 36) {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }

    const now = performance.now() * 0.001;
    if (lastTs == null) lastTs = now;
    const dt = Math.max(0, Math.min(0.05, now - lastTs));
    lastTs = now;

    const flexRes = flex.advance({ width: m.w, height: m.h }, dt, now, null);
    const f = flex.output();
    const glow = flex.glowOutput({ width: m.w, height: m.h });

    if (backdropDirty) updateBackdrop();

    const cx = m.x + m.w * 0.5 + f.translation.x * f.scale.x;
    const cy = drawY + m.h * 0.5 + f.translation.y * f.scale.y;
    const drawW = m.w * f.scale.x;
    const drawH = m.h * f.scale.y;
    const drawR = Math.min(m.radius * Math.min(f.scale.x, f.scale.y), Math.min(drawW, drawH) * 0.5);

    const pad = 28;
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
      shadowY: 8.0,
      shadowSigma: 12.0,
      shadowAlpha: 0.10,
      light: [0.0, -1.0],
      sourceTex: rtBackdrop.texture,
      backdropTex: rtBackdrop.texture,
      vao,
    });

    drawGlow(cx, cy, drawW, drawH, drawR, m, drawY, f, glow, rect);

    if (overlayDirty || !flexRes.settled) {
      drawOverlay(m, scrollY, f);
    } else {
      drawOverlay(m, scrollY, f);
    }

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

    if (!flexRes.settled) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function requestFrame() {
    if (!visible) return;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  function hitTestContainer(x, y) {
    const sc = getSceneState();
    const m = getTopPicksMetrics(width, sc.safeArea?.top || 0);
    const drawY = m.y - (sc.scrollY || 0);
    return x >= m.x && x <= m.x + m.w && y >= drawY && y <= drawY + m.h;
  }

  // Exported hit handler invoked by app.js only when user taps inside container
  function handlePointerDown(e) {
    if (!visible) return false;
    const x = e.clientX;
    const y = e.clientY;
    if (!hitTestContainer(x, y)) return false;

    const sc = getSceneState();
    const m = getTopPicksMetrics(width, sc.safeArea?.top || 0);
    const drawY = m.y - (sc.scrollY || 0);

    stopCarouselMomentum();
    activePointerId = e.pointerId;
    downX = x;
    downY = y;
    lastX = x;
    lastY = y;
    lastMoveTs = performance.now();
    dragged = false;
    dragAxis = null;

    flex.activate();
    flex.translation = { x: 0, y: 0 };
    flex.internalTranslation = { x: 0, y: 0 };
    flex.showGlow({
      x: clamp(x - m.x, 0, m.w),
      y: clamp(y - drawY, 0, m.h),
    });
    lastTs = performance.now() * 0.001;
    requestFrame();
    return true;
  }

  function handlePointerMove(e) {
    if (activePointerId == null || e.pointerId !== activePointerId) return;
    const x = e.clientX;
    const y = e.clientY;
    const dx = lastX - x;
    const dy = lastY - y;
    const now = performance.now();
    const dt = Math.max(4, now - lastMoveTs);
    lastX = x;
    lastY = y;
    lastMoveTs = now;

    if (!dragAxis && Math.hypot(x - downX, y - downY) > 7) {
      dragged = true;
      dragAxis = Math.abs(x - downX) >= Math.abs(y - downY) ? 'x' : 'y';
    }

    const sc = getSceneState();
    const m = getTopPicksMetrics(width, sc.safeArea?.top || 0);
    const drawY = m.y - (sc.scrollY || 0);
    flex.setGlowContact({ x: clamp(x - m.x, 0, m.w), y: clamp(y - drawY, 0, m.h) }, dragged);

    if (dragAxis === 'x') {
      const maxX = maxCarouselScroll(m);
      carouselX = clamp(carouselX + dx, 0, maxX);
      carouselVel = dx / dt;
      overlayDirty = true;
    } else if (dragAxis === 'y' && Math.abs(dy) > 0.1) {
      onScrollDelta?.(dy);
    }
    requestFrame();
  }

  function handlePointerUp(e) {
    if (activePointerId == null || e.pointerId !== activePointerId) return;
    const x = e.clientX;
    const y = e.clientY;
    const wasAxisX = dragAxis === 'x';
    activePointerId = null;
    dragAxis = null;
    flex.deactivate();

    if (!dragged) {
      for (const hb of cardHitboxes) {
        if (x >= hb.x && x <= hb.x + hb.w && y >= hb.y && y <= hb.y + hb.h) {
          onPlayTrack?.(hb.track);
          break;
        }
      }
    } else if (wasAxisX && Math.abs(carouselVel) > 0.06 && !carouselRaf) {
      carouselRaf = requestAnimationFrame(stepCarouselMomentum);
    }
    requestFrame();
  }

  window.addEventListener('resize', resize);
  resize();

  return {
    setVisible(flag) {
      const next = Boolean(flag);
      visible = next;
      canvas.style.display = visible ? 'block' : 'none';
      if (visible) {
        overlayDirty = true;
        requestFrame();
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    invalidate() {
      overlayDirty = true;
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
