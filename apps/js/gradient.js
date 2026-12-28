/**
 * Shared mobile app background gradient renderer.
 * Default palette: Smoked Iris (#F2EEF6 -> #C8BCD6 -> #6D5B7E -> #22192B).
 */

export const PALETTES = [
  {
    name: 'Smoked Iris',
    stops: ['#F2EEF6', '#C8BCD6', '#6D5B7E', '#22192B'],
    accent: '#524264',
  },
  {
    name: 'Nordic Fjord',
    stops: ['#EDF3F7', '#A3BED0', '#3A617E', '#0F1F2E'],
    accent: '#264B68',
  },
  {
    name: 'Cashmere Sand',
    stops: ['#F6F1E9', '#DFD1BF', '#9D8C7A', '#2F2721'],
    accent: '#6A5847',
  },
  {
    name: 'Velvet Bordeaux',
    stops: ['#F6ECEE', '#D5A7B1', '#7E3546', '#2A0E16'],
    accent: '#632535',
  },
  {
    name: 'Amber Dusk',
    stops: ['#FAF2E2', '#E4BE82', '#A66332', '#2C170C'],
    accent: '#7D451F',
  },
];

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpRgb(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

const DEFAULT_PALETTE = PALETTES[0];

const currentPaletteState = {
  stops: DEFAULT_PALETTE.stops.map(hexToRgb),
  accent: hexToRgb(DEFAULT_PALETTE.accent),
  topHex: DEFAULT_PALETTE.stops[0],
  name: DEFAULT_PALETTE.name,
};

export function getCurrentPalette() {
  return currentPaletteState;
}

export function getCssGradientString(palette = currentPaletteState) {
  const [s0, s1, s2, s3] = palette.stops;
  const m01 = lerpRgb(s0, s1, 0.42);
  const m12 = lerpRgb(s1, s2, 0.50);
  const m23 = lerpRgb(s2, s3, 0.56);
  const c = (rgb) => `rgb(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])})`;
  return `linear-gradient(180deg, ${c(s0)} 0%, ${c(m01)} 12%, ${c(s1)} 28%, ${c(m12)} 48%, ${c(s2)} 68%, ${c(m23)} 86%, ${c(s3)} 100%)`;
}

export function drawAppGradientBackdrop(ctx, pw, fullHeight, palette = currentPaletteState) {
  const [s0, s1, s2, s3] = palette.stops;
  const m01 = lerpRgb(s0, s1, 0.42);
  const m12 = lerpRgb(s1, s2, 0.50);
  const m23 = lerpRgb(s2, s3, 0.56);
  const c = (rgb) => `rgb(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])})`;

  const grad = ctx.createLinearGradient(0, 0, 0, fullHeight);
  grad.addColorStop(0.0, c(s0));
  grad.addColorStop(0.12, c(m01));
  grad.addColorStop(0.28, c(s1));
  grad.addColorStop(0.48, c(m12));
  grad.addColorStop(0.68, c(s2));
  grad.addColorStop(0.86, c(m23));
  grad.addColorStop(1.0, c(s3));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, pw, fullHeight);

  // Soft luminous light bloom near top
  ctx.save();
  ctx.translate(pw * 0.5, -fullHeight * 0.06);
  ctx.scale(pw * 0.58, fullHeight * 0.58);
  const topGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  topGlow.addColorStop(0, 'rgba(255, 255, 255, 0.52)');
  topGlow.addColorStop(0.42, `rgba(${Math.round(s0[0])}, ${Math.round(s0[1])}, ${Math.round(s0[2])}, 0.20)`);
  topGlow.addColorStop(0.72, `rgba(${Math.round(s0[0])}, ${Math.round(s0[1])}, ${Math.round(s0[2])}, 0)`);
  ctx.fillStyle = topGlow;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Subtle deep vignette near bottom
  ctx.save();
  ctx.translate(pw * 0.5, fullHeight * 1.08);
  ctx.scale(pw * 0.6, fullHeight * 0.52);
  const botGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  botGlow.addColorStop(0, 'rgba(0, 0, 0, 0.34)');
  botGlow.addColorStop(0.68, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = botGlow;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function getSafeAreaInsets() {
  const probe = document.getElementById('safe-area-probe');
  if (!probe) return { top: 0, bottom: 0 };
  const cs = getComputedStyle(probe);
  return {
    top: parseFloat(cs.paddingTop) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
  };
}
