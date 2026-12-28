/**
 * Shared 2D Canvas renderer for the Smoked Iris mobile weather screen.
 * Both WebGL2 glass pipelines (TabBar and Top Search Pill) render this
 * exact scene into their backdrop textures so the Liquid Glass refracts,
 * blurs, and warps the live scrolling UI content behind it.
 */

import { drawAppGradientBackdrop } from './gradient.js';
import { getWeatherData, getSunArcPoint } from './weatherData.js';
import { formatTempValue, formatWind } from './settingsState.js';

const FONT_UI = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Roboto, sans-serif';

// Offscreen cache for the static full-height gradient backdrop (never moves on scroll)
let _bgCacheCanvas = null;
let _bgCacheKey = '';

function drawCachedGradient(ctx, pw, fullPh, palette) {
  const key = `${pw}|${fullPh}|${palette?.name || ''}`;
  if (!_bgCacheCanvas) {
    _bgCacheCanvas = document.createElement('canvas');
  }
  if (_bgCacheKey !== key || _bgCacheCanvas.width !== pw || _bgCacheCanvas.height !== fullPh) {
    _bgCacheCanvas.width = pw;
    _bgCacheCanvas.height = fullPh;
    const bctx = _bgCacheCanvas.getContext('2d');
    drawAppGradientBackdrop(bctx, pw, fullPh, palette);
    _bgCacheKey = key;
  }
  ctx.drawImage(_bgCacheCanvas, 0, 0);
}

function drawSunIcon(ctx, cx, cy, r, color, lw = 1.6) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
  ctx.stroke();

  const inner = r * 0.78;
  const outer = r * 1.08;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSunsetIcon(ctx, cx, cy, r, color, lw = 1.6) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-r * 0.95, r * 0.25);
  ctx.lineTo(r * 0.95, r * 0.25);
  ctx.moveTo(-r * 0.58, r * 0.62);
  ctx.lineTo(r * 0.58, r * 0.62);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, r * 0.25, r * 0.48, Math.PI, 0, false);
  ctx.stroke();

  // Top rays
  const angles = [-Math.PI / 2, -Math.PI * 0.75, -Math.PI * 0.25];
  for (const a of angles) {
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.78, r * 0.25 + Math.sin(a) * r * 0.78);
    ctx.lineTo(Math.cos(a) * r * 1.04, r * 0.25 + Math.sin(a) * r * 1.04);
    ctx.stroke();
  }
  ctx.restore();
}

function drawMoonIcon(ctx, cx, cy, r, color, lw = 1.6) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.78, 0.35 * Math.PI, 1.65 * Math.PI, false);
  ctx.quadraticCurveTo(-r * 0.08, -r * 0.05, Math.cos(0.35 * Math.PI) * r * 0.78, Math.sin(0.35 * Math.PI) * r * 0.78);
  ctx.stroke();
  ctx.restore();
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

/**
 * Computes the total scrollable content height in CSS pixels.
 */
export function getWeatherContentHeight(vw, safeTop = 0, safeBottom = 0) {
  const padTop = safeTop + 86;
  const arcH = Math.round((vw * 100) / 360);
  // Sum of vertical sections matching drawWeatherScene layout
  const sections =
    26 + // top meta row + gap
    224 + // hero section (kicker + city + temp + clear + hilo)
    arcH + 46 + // edge-to-edge sun arc + endpoint meta row
    30 + // spacing
    108 + // Today header + hourly strip
    28 + // spacing
    136 + // This week header + bars
    36 + // divider + spacing
    176 + // Air quality header + score + meter + pollutants
    36 + // divider + spacing
    66; // bottom stats row
  return Math.round(padTop + sections + safeBottom + 110);
}

/**
 * Draws the full Smoked Iris background gradient + live scrolled weather UI.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} pw - Canvas buffer width in device pixels
 * @param {number} fullPh - Full viewport height in device pixels
 * @param {number} dpr - Device pixel ratio
 * @param {number} scrollY - Scroll offset in CSS pixels (>= 0)
 * @param {object} palette - Current gradient palette from gradient.js
 * @param {{top: number, bottom: number}} safeArea - Safe area insets in CSS pixels
 */
export function drawWeatherScene(ctx, pw, fullPh, dpr, scrollY, palette, safeArea = { top: 0, bottom: 0 }) {
  // 1) Draw cached static Smoked Iris background gradient (zero gradient recompute on scroll)
  drawCachedGradient(ctx, pw, fullPh, palette);

  const vw = pw / dpr;
  const padX = 18;
  const contentW = vw - padX * 2;
  const safeTop = safeArea.top || 0;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.translate(0, -scrollY);
  ctx.textBaseline = 'alphabetic';

  let y = safeTop + 86;

  const data = getWeatherData();
  const orb = getSunArcPoint(data.sunProgress);
  const fmtT = (str) => {
    const n = parseFloat(str);
    return Number.isFinite(n) ? `${formatTempValue(n)}°` : str;
  };
  const stats = [
    { val: `${data.humidity}%`, label: 'Humidity' },
    { val: formatWind(data.wind), label: 'Wind' },
    { val: `${data.uvMax}`, label: 'Max UV' },
  ];

  // ── Top Meta Row (under top toolbar) ──
  ctx.font = `500 13px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(34, 25, 43, 0.68)';
  ctx.textAlign = 'left';
  ctx.fillText(data.date, padX, y);

  ctx.textAlign = 'right';
  const aqiText = `AQI ${data.aqi} · ${data.aqiLabel}`;
  const aqiTextW = ctx.measureText(aqiText).width;
  ctx.fillStyle = 'rgba(34, 25, 43, 0.74)';
  ctx.fillText(aqiText, vw - padX, y);

  // Colored dot left of AQI text
  const dotX = vw - padX - aqiTextW - 10;
  const dotY = y - 4.2;
  ctx.save();
  ctx.fillStyle = data.aqiColor;
  ctx.shadowColor = data.aqiColor;
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.arc(dotX, dotY, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // ── Hero Section ──
  y += 42;
  ctx.textAlign = 'center';
  ctx.font = `600 11px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(34, 25, 43, 0.54)';
  drawSpacedText(ctx, data.kicker, vw * 0.5, y, 1.5);

  y += 38;
  const citySize = Math.round(Math.max(30, Math.min(38, vw * 0.088)));
  ctx.font = `400 ${citySize}px ${FONT_UI}`;
  ctx.fillStyle = '#22192B';
  ctx.fillText(data.city, vw * 0.5, y);

  y += 82;
  const tempSize = Math.round(Math.max(68, Math.min(88, vw * 0.21)));
  ctx.font = `200 ${tempSize}px ${FONT_UI}`;
  ctx.fillStyle = '#22192B';
  const tempNum = `${formatTempValue(data.temp)}`;
  const tempW = ctx.measureText(tempNum).width;
  ctx.textAlign = 'center';
  ctx.fillText(tempNum, vw * 0.5 - 4, y);
  // Degree ring offset top-right
  const degSize = Math.round(tempSize * 0.5);
  ctx.font = `200 ${degSize}px ${FONT_UI}`;
  ctx.textAlign = 'left';
  ctx.fillText('°', vw * 0.5 + tempW * 0.5 - 2, y - tempSize * 0.42);

  y += 30;
  ctx.textAlign = 'center';
  ctx.font = `400 20px ${FONT_UI}`;
  ctx.fillStyle = '#22192B';
  ctx.fillText(data.condition, vw * 0.5, y);

  y += 24;
  ctx.font = `500 16px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(34, 25, 43, 0.80)';
  ctx.fillText(`H:${formatTempValue(data.high)}°   L:${formatTempValue(data.low)}°`, vw * 0.5, y);

  // ── Edge-to-Edge Smoked Iris Sun Arc ──
  y += 20;
  const arcScale = vw / 360;
  const arcH = 100 * arcScale;
  ctx.save();
  ctx.translate(0, y);
  ctx.scale(arcScale, arcScale);

  // Split curve cleanly at the live sun orb position
  const drawArcPath = () => {
    ctx.beginPath();
    ctx.moveTo(0, 80);
    ctx.lineTo(40, 80);
    ctx.bezierCurveTo(92, 80, 128, 14, 180, 14);
    ctx.bezierCurveTo(232, 14, 268, 80, 320, 80);
    ctx.lineTo(360, 80);
  };

  // Left elapsed portion
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, orb.x, 100);
  ctx.clip();
  const leftGrad = ctx.createLinearGradient(0, 0, Math.max(12, orb.x), 0);
  leftGrad.addColorStop(0, 'rgba(82, 66, 100, 0.18)');
  leftGrad.addColorStop(0.16, 'rgba(82, 66, 100, 0.92)');
  leftGrad.addColorStop(1, 'rgba(109, 91, 126, 0.95)');
  ctx.strokeStyle = leftGrad;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'butt';
  drawArcPath();
  ctx.stroke();
  ctx.restore();

  // Right remaining portion
  ctx.save();
  ctx.beginPath();
  ctx.rect(orb.x, 0, Math.max(1, 360 - orb.x), 100);
  ctx.clip();
  const rightGrad = ctx.createLinearGradient(orb.x, 0, 360, 0);
  rightGrad.addColorStop(0, 'rgba(34, 25, 43, 0.88)');
  rightGrad.addColorStop(0.86, 'rgba(34, 25, 43, 0.84)');
  rightGrad.addColorStop(1, 'rgba(34, 25, 43, 0.18)');
  ctx.strokeStyle = rightGrad;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'butt';
  drawArcPath();
  ctx.stroke();
  ctx.restore();

  // Endpoint dots
  ctx.fillStyle = '#22192B';
  ctx.beginPath();
  ctx.arc(40, 80, 3.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(320, 80, 3.8, 0, Math.PI * 2);
  ctx.fill();

  // Glowing marker orb at real solar position
  const halo = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, 14);
  halo.addColorStop(0, 'rgba(200, 188, 214, 0.72)');
  halo.addColorStop(0.55, 'rgba(109, 91, 126, 0.38)');
  halo.addColorStop(1, 'rgba(109, 91, 126, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(orb.x, orb.y, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(109, 91, 126, 0.30)';
  ctx.beginPath();
  ctx.arc(orb.x, orb.y, 8.8, 0, Math.PI * 2);
  ctx.fill();

  const core = ctx.createRadialGradient(orb.x - 0.85, orb.y - 1.2, 0.5, orb.x, orb.y, 5.2);
  core.addColorStop(0, '#FFFFFF');
  core.addColorStop(0.48, '#F2EEF6');
  core.addColorStop(1, '#6D5B7E');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(orb.x, orb.y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // ── Arc Meta Row ──
  y += arcH + 6;
  const leftAnchor = 40 * arcScale;
  const rightAnchor = 320 * arcScale;

  ctx.textAlign = 'center';
  ctx.font = `500 18px ${FONT_UI}`;
  ctx.fillStyle = '#22192B';
  ctx.fillText(data.sunrise, leftAnchor, y);
  ctx.fillText(data.sunset, rightAnchor, y);

  ctx.font = `500 11px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(34, 25, 43, 0.62)';
  ctx.fillText('Sunrise', leftAnchor, y + 15);
  ctx.fillText('Sunset', rightAnchor, y + 15);

  ctx.font = `500 14px ${FONT_UI}`;
  const uvLabel = `${data.condition}, UV ${data.uvMax}`;
  const uvW = ctx.measureText(uvLabel).width;
  const uvStartX = vw * 0.5 - (uvW + 20) * 0.5;
  drawSunIcon(ctx, uvStartX + 7, y - 3, 6.2, 'rgba(34, 25, 43, 0.88)', 1.5);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(34, 25, 43, 0.88)';
  ctx.fillText(uvLabel, uvStartX + 20, y + 1);

  // ── Today Section ──
  y += 58;
  ctx.textAlign = 'left';
  ctx.font = `700 18px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.96)';
  ctx.fillText('Today', padX, y);

  ctx.textAlign = 'right';
  ctx.font = `500 13px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.74)';
  ctx.fillText(`${data.condition.toLowerCase()}, wind ${formatWind(data.wind)}`, vw - padX, y);

  y += 34;
  const colW = contentW / data.hourly.length;
  ctx.textAlign = 'center';
  data.hourly.forEach((item, i) => {
    const cx = padX + colW * (i + 0.5);
    const ink = item.now ? '#FFFFFF' : 'rgba(242, 238, 246, 0.86)';
    ctx.font = `${item.now ? 700 : 500} 15px ${FONT_UI}`;
    ctx.fillStyle = ink;
    ctx.fillText(fmtT(item.temp), cx, y);

    if (item.icon === 'sun') {
      drawSunIcon(ctx, cx, y + 23, 7.6, ink, 1.55);
    } else if (item.icon === 'sunset') {
      drawSunsetIcon(ctx, cx, y + 23, 7.8, ink, 1.55);
    } else {
      drawMoonIcon(ctx, cx, y + 23, 7.5, ink, 1.55);
    }

    ctx.font = `${item.now ? 700 : 500} 12px ${FONT_UI}`;
    ctx.fillStyle = item.now ? '#FFFFFF' : 'rgba(242, 238, 246, 0.76)';
    ctx.fillText(item.time, cx, y + 50);
  });

  // ── This Week Section ──
  y += 96;
  ctx.textAlign = 'left';
  ctx.font = `700 18px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.96)';
  ctx.fillText('This week', padX, y);

  ctx.textAlign = 'right';
  ctx.font = `500 13px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.74)';
  ctx.fillText(data.weekSummary, vw - padX, y);

  y += 28;
  const barColW = contentW / data.week.length;
  const barBaseY = y + 72;
  ctx.textAlign = 'center';
  data.week.forEach((item, i) => {
    const cx = padX + barColW * (i + 0.5);
    const barW = 7;
    const barY = barBaseY - item.h;

    ctx.font = `600 13px ${FONT_UI}`;
    ctx.fillStyle = item.today ? '#FFFFFF' : 'rgba(242, 238, 246, 0.88)';
    ctx.fillText(fmtT(item.temp), cx, barY - 10);

    ctx.save();
    drawRoundRect(ctx, cx - barW * 0.5, barY, barW, item.h, barW * 0.5);
    if (item.today) {
      ctx.fillStyle = '#F2EEF6';
      ctx.shadowColor = 'rgba(242, 238, 246, 0.40)';
      ctx.shadowBlur = 10;
    } else {
      ctx.fillStyle = 'rgba(242, 238, 246, 0.34)';
    }
    ctx.fill();
    ctx.restore();

    ctx.font = `${item.today ? 700 : 500} 12px ${FONT_UI}`;
    ctx.fillStyle = item.today ? '#FFFFFF' : 'rgba(242, 238, 246, 0.82)';
    ctx.fillText(item.day, cx, barBaseY + 20);
  });

  // ── Divider ──
  y = barBaseY + 42;
  ctx.strokeStyle = 'rgba(242, 238, 246, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(vw - padX, y);
  ctx.stroke();

  // ── Air Quality Section ──
  y += 32;
  ctx.textAlign = 'left';
  ctx.font = `700 18px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.96)';
  ctx.fillText('Air quality', padX, y);

  ctx.textAlign = 'right';
  ctx.font = `600 13px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.88)';
  ctx.fillText(`${data.aqiLabel} · US AQI`, vw - padX, y);

  y += 42;
  ctx.textAlign = 'left';
  ctx.font = `250 38px ${FONT_UI}`;
  ctx.fillStyle = '#F2EEF6';
  ctx.fillText(`${data.aqi}`, padX, y);

  ctx.font = `500 13px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.82)';
  const scoreW = ctx.measureText(`${data.aqi}`).width;
  ctx.fillText(data.aqiDesc, padX + Math.max(58, scoreW + 18), y - 9);

  // Rainbow AQI spectrum meter
  y += 22;
  const trackH = 7;
  const trackGrad = ctx.createLinearGradient(padX, 0, vw - padX, 0);
  trackGrad.addColorStop(0.0, '#1FB87A');
  trackGrad.addColorStop(0.16, '#9CD93E');
  trackGrad.addColorStop(0.32, '#F2C94C');
  trackGrad.addColorStop(0.46, '#F2994A');
  trackGrad.addColorStop(0.60, '#EB5757');
  trackGrad.addColorStop(0.76, '#C62898');
  trackGrad.addColorStop(0.88, '#8E24AA');
  trackGrad.addColorStop(1.0, '#7A102F');
  drawRoundRect(ctx, padX, y, contentW, trackH, trackH * 0.5);
  ctx.fillStyle = trackGrad;
  ctx.fill();

  // Thumb at real US AQI position
  const thumbX = padX + contentW * data.aqiThumb;
  const thumbY = y + trackH * 0.5;
  ctx.save();
  ctx.fillStyle = data.aqiColor;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.5;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 4;
  ctx.beginPath();
  ctx.arc(thumbX, thumbY, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Ticks
  y += 22;
  const ticks = ['0', '50', '100', '150', '200', '300+'];
  ctx.font = `500 11px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(242, 238, 246, 0.68)';
  ticks.forEach((t, i) => {
    const frac = i / (ticks.length - 1);
    const tx = padX + contentW * frac;
    ctx.textAlign = i === 0 ? 'left' : i === ticks.length - 1 ? 'right' : 'center';
    ctx.fillText(t, tx, y);
  });

  // Pollutants row
  y += 32;
  const pColW = contentW / data.pollutants.length;
  data.pollutants.forEach((p, i) => {
    const cx = padX + pColW * (i + 0.5);
    ctx.textAlign = 'center';
    ctx.font = `500 11px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(242, 238, 246, 0.68)';
    if (p.sub) {
      const mainW = ctx.measureText(p.label).width;
      ctx.font = `500 8.5px ${FONT_UI}`;
      const subW = ctx.measureText(p.sub).width;
      const sx = cx - (mainW + subW) * 0.5;
      ctx.textAlign = 'left';
      ctx.font = `500 11px ${FONT_UI}`;
      ctx.fillText(p.label, sx, y);
      ctx.font = `500 8.5px ${FONT_UI}`;
      ctx.fillText(p.sub, sx + mainW, y + 2);
    } else {
      ctx.fillText(p.label, cx, y);
    }
    ctx.textAlign = 'center';
    ctx.font = `700 16px ${FONT_UI}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(p.val, cx, y + 22);
  });

  // ── Divider ──
  y += 46;
  ctx.strokeStyle = 'rgba(242, 238, 246, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(vw - padX, y);
  ctx.stroke();

  // ── Bottom Stats Row ──
  y += 34;
  const sColW = contentW / stats.length;
  stats.forEach((s, i) => {
    const cx = padX + sColW * (i + 0.5);
    ctx.textAlign = 'center';
    ctx.font = `700 20px ${FONT_UI}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(s.val, cx, y);
    ctx.font = `500 12px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(242, 238, 246, 0.72)';
    ctx.fillText(s.label, cx, y + 20);

    if (i < stats.length - 1) {
      const divX = padX + sColW * (i + 1);
      ctx.strokeStyle = 'rgba(242, 238, 246, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(divX, y - 14);
      ctx.lineTo(divX, y + 18);
      ctx.stroke();
    }
  });

  ctx.restore();
}

function drawSpacedText(ctx, text, centerX, y, spacing) {
  const chars = Array.from(text);
  let totalW = 0;
  for (let i = 0; i < chars.length; i++) {
    totalW += ctx.measureText(chars[i]).width + (i < chars.length - 1 ? spacing : 0);
  }
  let x = centerX - totalW * 0.5;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += ctx.measureText(chars[i]).width + spacing;
  }
  ctx.textAlign = prevAlign;
}
