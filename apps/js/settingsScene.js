/**
 * Shared 2D Canvas renderer for the minimal, neutral Settings screen.
 * Drawn into the TabBar WebGL2 backdrop texture (and Settings controls backdrop)
 * so ALL Liquid Glass controls physically refract the real Settings layout.
 *
 * Palette: natural warm alabaster/stone neutral (#F1EFEA -> #E7E4DE -> #D7D3CB).
 * Clean, airy, no heavy cards, no forced accent tint picker.
 */

import { getSettings } from './settingsState.js';

const FONT_UI = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Roboto, sans-serif';

// Offscreen cache for the static neutral stone/alabaster backdrop gradient
let _settingsBgCache = null;
let _settingsBgKey = '';

function drawCachedNeutralBg(ctx, pw, fullPh) {
  const key = `${pw}|${fullPh}`;
  if (!_settingsBgCache) {
    _settingsBgCache = document.createElement('canvas');
  }
  if (_settingsBgKey !== key || _settingsBgCache.width !== pw || _settingsBgCache.height !== fullPh) {
    _settingsBgCache.width = pw;
    _settingsBgCache.height = fullPh;
    const bctx = _settingsBgCache.getContext('2d');
    const bg = bctx.createLinearGradient(0, 0, 0, fullPh);
    bg.addColorStop(0.0, '#F1EFEA');
    bg.addColorStop(0.45, '#E7E4DE');
    bg.addColorStop(1.0, '#D7D3CB');
    bctx.fillStyle = bg;
    bctx.fillRect(0, 0, pw, fullPh);
    _settingsBgKey = key;
  }
  ctx.drawImage(_settingsBgCache, 0, 0);
}

/**
 * Single source of truth for Settings vertical layout & hitboxes in CSS px.
 * Shared between settingsScene.js (drawing) and settingsControls.js (real controllers).
 */
export function getSettingsLayout(vw, safeTop = 0) {
  const padX = 20;
  const contentW = vw - padX * 2;
  const headerY = safeTop + 38;

  // Section 1: Glass Material
  const secGlassY = headerY + 62;
  const segRowY = secGlassY + 18;
  const segH = 38;
  const segW = contentW;

  const intensityLabelY = segRowY + segH + 34;
  const sliderY = intensityLabelY + 14;
  const sliderW = contentW;
  const sliderH = 34;

  const previewY = sliderY + sliderH + 26;
  const previewH = 54;

  // Section 2: Units
  const secUnitsY = previewY + previewH + 34;
  const rowH = 54;
  const rowTempY = secUnitsY + 12;
  const rowWindY = rowTempY + rowH;

  // Section 3: Preferences
  const secPrefY = rowWindY + rowH + 28;
  const rowGpsY = secPrefY + 12;
  const rowAlertsY = rowGpsY + rowH;
  const rowHapticsY = rowAlertsY + rowH;

  const totalHeight = rowHapticsY + rowH + 132;

  // Exact UiUi Switch dimensions (63 x 28 logical pt)
  const switchW = 63;
  const switchH = 28;
  const switchX = vw - padX - switchW;

  return {
    padX,
    contentW,
    headerY,
    secGlassY,
    segmented: { x: padX, y: segRowY, w: segW, h: segH },
    intensityLabelY,
    slider: { x: padX, y: sliderY, w: sliderW, h: sliderH },
    preview: { x: padX, y: previewY, w: contentW, h: previewH },
    secUnitsY,
    secPrefY,
    rowH,
    switches: [
      { key: 'useFahrenheit', label: 'Fahrenheit (°F)', y: rowTempY,    x: switchX, w: switchW, h: switchH },
      { key: 'useMph',        label: 'Wind in mph',     y: rowWindY,    x: switchX, w: switchW, h: switchH },
      { key: 'autoLocation',  label: 'Auto Location',   y: rowGpsY,     x: switchX, w: switchW, h: switchH },
      { key: 'weatherAlerts', label: 'Weather Alerts',  y: rowAlertsY,  x: switchX, w: switchW, h: switchH },
      { key: 'haptics',       label: 'Touch Feedback',  y: rowHapticsY, x: switchX, w: switchW, h: switchH },
    ],
    totalHeight,
  };
}

export function getSettingsContentHeight(vw, safeTop = 0, safeBottom = 0) {
  return Math.round(getSettingsLayout(vw, safeTop).totalHeight + safeBottom);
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

function drawHairline(ctx, x1, x2, y) {
  ctx.strokeStyle = 'rgba(28, 26, 24, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y + 0.5);
  ctx.lineTo(x2, y + 0.5);
  ctx.stroke();
}

function drawSectionLabel(ctx, text, x, y) {
  ctx.font = `600 11px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(28, 26, 24, 0.44)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const chars = Array.from(text.toUpperCase());
  let cx = x;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cx, y);
    cx += ctx.measureText(chars[i]).width + 1.1;
  }
}

export function drawSettingsScene(ctx, pw, fullPh, dpr, scrollY, safeArea = { top: 0, bottom: 0 }) {
  const vw = pw / dpr;
  const s = getSettings();
  const layout = getSettingsLayout(vw, safeArea.top || 0);

  // Clean cached natural neutral stone/alabaster backdrop
  drawCachedNeutralBg(ctx, pw, fullPh);

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.translate(0, -scrollY);
  ctx.textBaseline = 'alphabetic';

  const { padX } = layout;

  // ── Header ──
  ctx.textAlign = 'left';
  ctx.font = `700 30px ${FONT_UI}`;
  ctx.fillStyle = '#1C1A18';
  ctx.fillText('Settings', padX, layout.headerY);

  ctx.font = `400 13px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(28, 26, 24, 0.50)';
  ctx.fillText('Glass material & weather preferences', padX, layout.headerY + 21);

  // ── Glass Material Section ──
  drawSectionLabel(ctx, 'Glass Material', padX, layout.secGlassY);

  // Segmented track recess
  const seg = layout.segmented;
  drawRoundRect(ctx, seg.x, seg.y, seg.w, seg.h, seg.h * 0.5);
  ctx.fillStyle = 'rgba(28, 26, 24, 0.065)';
  ctx.fill();

  // Intensity header + live percentage
  ctx.textAlign = 'left';
  ctx.font = `500 15px ${FONT_UI}`;
  ctx.fillStyle = '#1C1A18';
  ctx.fillText('Glass Intensity', padX, layout.intensityLabelY);

  ctx.textAlign = 'right';
  ctx.font = `600 14px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(28, 26, 24, 0.58)';
  ctx.fillText(`${Math.round(s.glassIntensity * 100)}%`, vw - padX, layout.intensityLabelY);

  // Subtle neutral striped backdrop behind preview pill so live refraction pops
  const pr = layout.preview;
  ctx.save();
  drawRoundRect(ctx, pr.x, pr.y, pr.w, pr.h, pr.h * 0.5);
  ctx.clip();
  const stripeGrad = ctx.createLinearGradient(pr.x, pr.y, pr.x + pr.w, pr.y + pr.h);
  stripeGrad.addColorStop(0, '#CBC6BD');
  stripeGrad.addColorStop(0.5, '#524264');
  stripeGrad.addColorStop(1, '#EFEDE9');
  ctx.fillStyle = stripeGrad;
  ctx.globalAlpha = 0.24;
  ctx.fillRect(pr.x, pr.y, pr.w, pr.h);
  ctx.restore();

  // ── Units Section ──
  ctx.textBaseline = 'alphabetic';
  drawSectionLabel(ctx, 'Units', padX, layout.secUnitsY);
  const unitRows = layout.switches.slice(0, 2);
  unitRows.forEach((row, i) => {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `500 15px ${FONT_UI}`;
    ctx.fillStyle = '#1C1A18';
    ctx.fillText(row.label, padX, row.y + layout.rowH * 0.5);
    if (i < unitRows.length - 1) {
      drawHairline(ctx, padX, vw - padX, row.y + layout.rowH);
    }
  });

  // ── Preferences Section ──
  ctx.textBaseline = 'alphabetic';
  drawSectionLabel(ctx, 'Preferences', padX, layout.secPrefY);
  const prefRows = layout.switches.slice(2);
  prefRows.forEach((row, i) => {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `500 15px ${FONT_UI}`;
    ctx.fillStyle = '#1C1A18';
    ctx.fillText(row.label, padX, row.y + layout.rowH * 0.5);
    if (i < prefRows.length - 1) {
      drawHairline(ctx, padX, vw - padX, row.y + layout.rowH);
    }
  });

  ctx.restore();
}
