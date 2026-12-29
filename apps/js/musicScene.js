/**
 * Apple Music–inspired Dark UI Canvas Renderer for ALL 4 tabs:
 *  - Home:    Large title + avatar, Top Picks hero cards, Recently Played, Top Songs
 *  - Explore: Large title, glass search bar clearance, Browse Categories, Search Results
 *  - Library: Large title, Favorites / Recently Played / History category rows + saved tracks
 *  - Profile: Large title, avatar, listening stats, Clear History action
 *
 * Rendered directly into the WebGL2 TabBar backdrop texture so the floating
 * Liquid Glass TabBar physically refracts and warps real album art & typography.
 */

import {
  TOP_ARTISTS,
  ALL_TRACKS,
  BROWSE_CATEGORIES,
  findTrackById,
  searchTracks,
  getThumbnail,
} from './songs.js';
import { getTopPicksMetrics } from './topPicksGlass.js';
import { getProfileAvatarMetrics } from './profileAvatarGlass.js';
import { getPlayerState } from './player.js';
import { getStore } from './store.js';

const FONT_UI = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Roboto, sans-serif';
const AM_RED = '#FA243C';
const INK_DARK = '#0F1F2E';
const INK_DARK_MUTED = 'rgba(15, 31, 46, 0.60)';

// Cached Nordic Fjord cool blue gradient (#EDF3F7 -> #A3BED0 -> #3A617E -> #0F1F2E)
let _fjordCache = null;
let _fjordKey = '';

function drawNordicFjordBg(ctx, pw, fullPh) {
  const key = `${pw}|${fullPh}`;
  if (!_fjordCache) _fjordCache = document.createElement('canvas');
  if (_fjordKey !== key || _fjordCache.width !== pw || _fjordCache.height !== fullPh) {
    _fjordCache.width = pw;
    _fjordCache.height = fullPh;
    const b = _fjordCache.getContext('2d');
    const g = b.createLinearGradient(0, 0, 0, fullPh);
    g.addColorStop(0.0, '#EDF3F7');
    g.addColorStop(0.30, '#A3BED0');
    g.addColorStop(0.66, '#3A617E');
    g.addColorStop(1.0, '#0F1F2E');
    b.fillStyle = g;
    b.fillRect(0, 0, pw, fullPh);
    _fjordKey = key;
  }
  ctx.drawImage(_fjordCache, 0, 0);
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

function drawArt(ctx, videoId, fallbackColors, x, y, w, h, radius = 10) {
  ctx.save();
  drawRoundRect(ctx, x, y, w, h, radius);
  ctx.clip();
  const img = getThumbnail(videoId);
  if (img) {
    const iw = img.naturalWidth || 320;
    const ih = img.naturalHeight || 180;
    const scale = Math.max(w / iw, h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
  } else {
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, fallbackColors[0]);
    g.addColorStop(1, fallbackColors[1]);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

function drawHairline(ctx, x1, x2, y, dark = false) {
  ctx.strokeStyle = dark ? 'rgba(15, 31, 46, 0.12)' : 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y + 0.5);
  ctx.lineTo(x2, y + 0.5);
  ctx.stroke();
}

function drawTrackRow(ctx, track, x, y, w, playingId, hitboxes) {
  const rowH = 62;
  const isPlaying = track.id === playingId;
  if (isPlaying) {
    drawRoundRect(ctx, x - 8, y, w + 16, rowH, 12);
    ctx.fillStyle = 'rgba(250, 36, 60, 0.14)';
    ctx.fill();
  }

  drawArt(ctx, track.id, track.color, x, y + 7, 48, 48, 9);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 15.5px ${FONT_UI}`;
  ctx.fillStyle = isPlaying ? AM_RED : '#FFFFFF';
  ctx.fillText(track.title, x + 60, y + 27);

  let ax = x + 60;
  if (track.explicit) {
    drawRoundRect(ctx, ax, y + 35, 13, 13, 2.5);
    ctx.fillStyle = 'rgba(235,235,245,0.45)';
    ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.font = `700 8.5px ${FONT_UI}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('E', ax + 6.5, y + 41.8);
    ax += 18;
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `400 13px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(235, 235, 245, 0.62)';
  ctx.fillText(track.artist, ax, y + 45);

  // Subtle trailing dots (•••)
  ctx.fillStyle = 'rgba(235, 235, 245, 0.42)';
  const dx = x + w - 10;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.arc(dx + i * 5, y + 31, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  hitboxes.push({ type: 'track', track, x, y, w, h: rowH });
  return rowH;
}

function drawLargeHeader(ctx, title, vw, safeTop) {
  const padX = 16;
  const y = safeTop + 46;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `450 32px ${FONT_UI}`;
  ctx.fillStyle = INK_DARK;
  ctx.fillText(title, padX, y);
}

let _lastContentHeight = 0;

function drawLibIcon(ctx, type, cx, cy, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (type === 'heart') {
    ctx.beginPath();
    ctx.moveTo(0, 6.2);
    ctx.bezierCurveTo(-9, 0.5, -8.5, -6.5, -4, -6.5);
    ctx.bezierCurveTo(-1.8, -6.5, -0.5, -5.0, 0, -3.7);
    ctx.bezierCurveTo(0.5, -5.0, 1.8, -6.5, 4, -6.5);
    ctx.bezierCurveTo(8.5, -6.5, 9, 0.5, 0, 6.2);
    ctx.closePath();
    ctx.stroke();
  } else if (type === 'clock') {
    ctx.beginPath();
    ctx.arc(0, 0, 7.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -4.4);
    ctx.lineTo(0, 0.4);
    ctx.lineTo(3.4, 2.2);
    ctx.stroke();
  } else if (type === 'note') {
    ctx.beginPath();
    ctx.arc(-3.5, 5, 2.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-1, 5);
    ctx.lineTo(-1, -6.5);
    ctx.lineTo(6.2, -4.5);
    ctx.lineTo(6.2, 3.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(3.6, 3.2, 2.6, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function getMusicContentHeight(
  activeTab = 'home',
  searchQuery = '',
  safeTop = 0,
  safeBottom = 0,
  vw = 390,
  hasMiniPlayer = false
) {
  const store = getStore();
  // Exact bottom clearance: floating TabBar (62 + bottomOffset) + tight 18px breathing room
  const tabReserve = 62 + Math.max(14, safeBottom + 10) + 18 + (hasMiniPlayer ? 68 : 0);

  if (activeTab === 'explore') {
    if ((searchQuery || '').trim()) {
      const count = searchTracks(searchQuery).length;
      return Math.round(safeTop + 132 + 12 + (count > 0 ? count * 62 : 48) + tabReserve);
    }
    const catsH = 14 + 3 * (104 + 12) + 34;
    const trendingH = 14 + 4 * 62 + 34;
    const newToYouH = 14 + 132 + 40;
    return Math.round(safeTop + 132 + catsH + trendingH + newToYouH + tabReserve);
  }
  if (activeTab === 'library') {
    const favCount = store.favorites.length;
    const histCount = Math.min(6, store.history.length);
    const favH = favCount === 0 ? 48 : favCount * 62;
    const histH = histCount > 0 ? 28 + 12 + histCount * 62 : 0;
    return Math.round(safeTop + 68 + 3 * 54 + 34 + 12 + favH + histH + tabReserve);
  }
  if (activeTab === 'profile') {
    const av = getProfileAvatarMetrics(vw, safeTop);
    const afterNameY = av.bottomY + 26 + 34; // subtitle + centered name
    const statsBlock = 36 + 34;              // gap + stats row height
    const grp1 = 22 + 4 * 50 + 26;           // Preferences (4 rows)
    const grp2 = 22 + 3 * 50 + 26;           // Support & Legal (3 rows)
    const grp3 = 22 + 2 * 50 + 16;           // Account (2 rows)
    return Math.round(afterNameY + statsBlock + grp1 + grp2 + grp3 + tabReserve);
  }
  // Home: exact match to drawMusicScene() vertical math
  const tp = getTopPicksMetrics(vw, safeTop);
  const histH = store.history.length > 0 ? (14 + 112 + 72) : 0;
  const qpH = 14 + 4 * 62 + 34;
  const artH = 16 + (42 * 2 + 30);
  return Math.round(tp.bottomY + 42 + histH + qpH + artH + tabReserve);
}

export function getLastContentHeight() {
  return _lastContentHeight;
}

export function drawMusicScene(
  ctx,
  pw,
  fullPh,
  dpr,
  scrollY,
  activeTab = 'home',
  searchQuery = '',
  safeArea = { top: 0, bottom: 0 },
  quickPicksX = 0,
  artistsX = 0,
  trendingX = 0,
  newToYouX = 0
) {
  // Cached Nordic Fjord cool blue gradient background
  drawNordicFjordBg(ctx, pw, fullPh);

  const vw = pw / dpr;
  const safeTop = safeArea.top || 0;
  const padX = 16;
  const contentW = vw - padX * 2;
  const player = getPlayerState();
  const playingId = player.currentTrack ? player.currentTrack.id : null;
  const store = getStore();
  const hitboxes = [];

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.translate(0, -scrollY);

  // ═══════════════════ HOME ═══════════════════
  if (activeTab === 'home') {
    drawLargeHeader(ctx, 'Home', vw, safeTop);
    const tp = getTopPicksMetrics(vw, safeTop);
    // Reserve space for the real WebGL2 interactive regular glass "Top Picks for You" container
    let y = tp.bottomY + 42;

    // Recently Played (real saved history!)
    if (store.history.length > 0) {
      ctx.textAlign = 'left';
      ctx.font = `700 22px ${FONT_UI}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText('Recently Played', padX, y);
      y += 14;

      const rSize = 112;
      let rx = padX;
      for (const hTrack of store.history.slice(0, 6)) {
        drawArt(ctx, hTrack.id, hTrack.color || ['#2c2c2e', '#141416'], rx, y, rSize, rSize, 12);
        ctx.font = `600 13px ${FONT_UI}`;
        ctx.fillStyle = '#FFFFFF';
        const title = hTrack.title.length > 15 ? `${hTrack.title.slice(0, 14)}…` : hTrack.title;
        ctx.fillText(title, rx, y + rSize + 17);
        ctx.font = `400 12px ${FONT_UI}`;
        ctx.fillStyle = 'rgba(235,235,245,0.58)';
        const artist = hTrack.artist.length > 16 ? `${hTrack.artist.slice(0, 15)}…` : hTrack.artist;
        ctx.fillText(artist, rx, y + rSize + 33);
        hitboxes.push({ type: 'track', track: hTrack, x: rx, y, w: rSize, h: rSize + 38 });
        rx += rSize + 12;
        if (rx > vw + 40) break;
      }
      y += rSize + 72;
    }

    // Quick Picks: 4 rows x 4 columns horizontal scrolling grid (YT Music / Spotify style)
    ctx.textAlign = 'left';
    ctx.font = `700 22px ${FONT_UI}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('Quick Picks', padX, y);
    y += 14;

    const rows = 4;
    const cols = 4;
    const colGap = 16;
    const rowH = 62;
    const colW = Math.round(Math.min(316, vw * 0.80));
    const gridH = rows * rowH;
    const totalGridW = padX * 2 + cols * colW + (cols - 1) * colGap;
    const maxQpX = Math.max(0, totalGridW - vw);
    const clampedQpX = Math.max(0, Math.min(maxQpX, quickPicksX));

    // Register horizontal scroll zone hitbox so app.js can axis-lock swipe gestures
    hitboxes.push({
      type: 'quickPicksZone',
      x: 0,
      y,
      w: vw,
      h: gridH,
      maxScrollX: maxQpX,
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y, vw, gridH + 4);
    ctx.clip();

    for (let c = 0; c < cols; c++) {
      const colX = padX + c * (colW + colGap) - clampedQpX;
      if (colX + colW < -10 || colX > vw + 10) continue;
      for (let r = 0; r < rows; r++) {
        const track = ALL_TRACKS[c * rows + r];
        if (!track) continue;
        const rowY = y + r * rowH;
        drawTrackRow(ctx, track, colX, rowY, colW, playingId, hitboxes);
        if (r < rows - 1) {
          drawHairline(ctx, colX + 60, colX + colW, rowY + rowH);
        }
      }
    }
    ctx.restore();

    y += gridH + 34;

    // ── Top Artists: horizontal scrolling circular photos ──
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 22px ${FONT_UI}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('Top Artists', padX, y);
    y += 16;

    const r = 42;
    const itemW = r * 2;
    const aGap = 16;
    const rowTotalW = padX * 2 + TOP_ARTISTS.length * itemW + (TOP_ARTISTS.length - 1) * aGap;
    const maxArtX = Math.max(0, rowTotalW - vw);
    const clampedArtX = Math.max(0, Math.min(maxArtX, artistsX));
    const aBandH = r * 2 + 30;

    hitboxes.push({
      type: 'topArtistsZone',
      x: 0,
      y,
      w: vw,
      h: aBandH,
      maxScrollX: maxArtX,
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y - 4, vw, aBandH + 8);
    ctx.clip();

    for (let i = 0; i < TOP_ARTISTS.length; i++) {
      const artist = TOP_ARTISTS[i];
      const ax = padX + i * (itemW + aGap) - clampedArtX;
      if (ax + itemW < -10 || ax > vw + 10) continue;
      const acx = ax + r;
      const acy = y + r;

      // Circular photo clip
      ctx.save();
      ctx.beginPath();
      ctx.arc(acx, acy, r, 0, Math.PI * 2);
      ctx.clip();
      const img = getThumbnail(artist.id);
      if (img) {
        const iw = img.naturalWidth || 320;
        const ih = img.naturalHeight || 180;
        const sc = Math.max(itemW / iw, itemW / ih);
        const dw = iw * sc;
        const dh = ih * sc;
        ctx.drawImage(img, acx - dw * 0.5, acy - dh * 0.5, dw, dh);
      } else {
        const g = ctx.createLinearGradient(ax, y, ax + itemW, y + itemW);
        g.addColorStop(0, artist.color[0]);
        g.addColorStop(1, artist.color[1]);
        ctx.fillStyle = g;
        ctx.fillRect(ax, y, itemW, itemW);
      }
      ctx.restore();

      // Subtle hairline ring
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(acx, acy, r, 0, Math.PI * 2);
      ctx.stroke();

      // Artist name
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `500 12.5px ${FONT_UI}`;
      ctx.fillStyle = 'rgba(237, 243, 247, 0.92)';
      const label = artist.name.length > 13 ? `${artist.name.slice(0, 12)}…` : artist.name;
      ctx.fillText(label, acx, y + itemW + 18);

      hitboxes.push({
        type: 'track',
        track: findTrackById(artist.id),
        x: ax,
        y,
        w: itemW,
        h: aBandH,
      });
    }
    ctx.restore();

    y += aBandH + 16;

    _lastContentHeight = Math.round(y);
    ctx.restore();
    return hitboxes;
  }

  // ═══════════════════ EXPLORE ═══════════════════
  if (activeTab === 'explore') {
    drawLargeHeader(ctx, 'Explore', vw, safeTop);
    // Space reserved for the floating HTML glass search bar at safeTop + 64
    let y = safeTop + 132;

    const q = (searchQuery || '').trim();
    if (q) {
      const results = searchTracks(q);
      ctx.textAlign = 'left';
      ctx.font = `700 19px ${FONT_UI}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(`Results (${results.length})`, padX, y);
      y += 12;
      if (results.length === 0) {
        ctx.font = `400 15px ${FONT_UI}`;
        ctx.fillStyle = 'rgba(235,235,245,0.58)';
        ctx.fillText(`No songs found for "${q}".`, padX, y + 26);
      } else {
        for (const track of results) {
          y += drawTrackRow(ctx, track, padX, y, contentW, playingId, hitboxes);
          drawHairline(ctx, padX + 60, vw - padX, y);
        }
      }
      ctx.restore();
      return hitboxes;
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 22px ${FONT_UI}`;
    ctx.fillStyle = INK_DARK;
    ctx.fillText('Browse Categories', padX, y);
    y += 14;

    const colGap = 12;
    const catW = (contentW - colGap) * 0.5;
    const catH = 104;
    BROWSE_CATEGORIES.forEach((cat, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const bx = padX + col * (catW + colGap);
      const by = y + row * (catH + colGap);

      ctx.save();
      drawRoundRect(ctx, bx, by, catW, catH, 16);
      ctx.clip();

      // Rich color-matched gradient background
      const g = ctx.createLinearGradient(bx, by, bx + catW, by + catH);
      g.addColorStop(0, cat.color[0]);
      g.addColorStop(1, cat.color[1]);
      ctx.fillStyle = g;
      ctx.fillRect(bx, by, catW, catH);

      // Tilted overlapping stack of 2 real album covers tucked into bottom-right
      const artSize = 62;
      const backArt = cat.art?.[1] || cat.trackId;
      const frontArt = cat.art?.[0] || cat.trackId;

      // Back cover (rotated +14 deg)
      ctx.save();
      ctx.translate(bx + catW - 14, by + catH - 18);
      ctx.rotate((14 * Math.PI) / 180);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.36)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      drawArt(ctx, backArt, cat.color, -artSize * 0.5, -artSize * 0.5, artSize, artSize, 8);
      ctx.restore();

      // Front cover (rotated -7 deg)
      ctx.save();
      ctx.translate(bx + catW - 34, by + catH - 12);
      ctx.rotate((-7 * Math.PI) / 180);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.44)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 5;
      drawArt(ctx, frontArt, cat.color, -artSize * 0.5, -artSize * 0.5, artSize, artSize, 8);
      ctx.restore();

      // Subtle left vignette so white title always pops cleanly
      const vg = ctx.createLinearGradient(bx, by, bx + catW * 0.65, by);
      vg.addColorStop(0, 'rgba(0, 0, 0, 0.24)');
      vg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = vg;
      ctx.fillRect(bx, by, catW, catH);

      // Crisp category title anchored top-left (never blocked by tilted art)
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `700 16px ${FONT_UI}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(cat.title, bx + 13, by + 26);

      ctx.restore();

      hitboxes.push({ type: 'track', track: findTrackById(cat.trackId), x: bx, y: by, w: catW, h: catH });
    });

    y += 3 * (catH + colGap) + 34;
    // ── Trending Songs: 4x4 horizontal scrolling grid ──
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 22px ${FONT_UI}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('Trending Songs', padX, y);
    y += 14;

    const tRows = 4;
    const tCols = 4;
    const tGap = 16;
    const tRowH = 62;
    const tColW = Math.round(Math.min(316, vw * 0.80));
    const tGridH = tRows * tRowH;
    const tTotalW = padX * 2 + tCols * tColW + (tCols - 1) * tGap;
    const maxTrX = Math.max(0, tTotalW - vw);
    const clampedTrX = Math.max(0, Math.min(maxTrX, trendingX));

    hitboxes.push({
      type: 'exploreTrendingZone',
      x: 0,
      y,
      w: vw,
      h: tGridH,
      maxScrollX: maxTrX,
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y, vw, tGridH + 4);
    ctx.clip();

    for (let c = 0; c < tCols; c++) {
      const colX = padX + c * (tColW + tGap) - clampedTrX;
      if (colX + tColW < -10 || colX > vw + 10) continue;
      for (let r = 0; r < tRows; r++) {
        const track = ALL_TRACKS[(c * tRows + r + 3) % ALL_TRACKS.length];
        if (!track) continue;
        const rowY = y + r * tRowH;
        drawTrackRow(ctx, track, colX, rowY, tColW, playingId, hitboxes);
        if (r < tRows - 1) {
          drawHairline(ctx, colX + 60, colX + tColW, rowY + tRowH);
        }
      }
    }
    ctx.restore();

    y += tGridH + 34;

    // ── New to You: single horizontal row of square song cards ──
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 22px ${FONT_UI}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('New to You', padX, y);
    y += 14;

    const nTracks = ALL_TRACKS.slice(8).concat(ALL_TRACKS.slice(0, 4));
    const nSize = 132;
    const nGap = 12;
    const nTotalW = padX * 2 + nTracks.length * nSize + (nTracks.length - 1) * nGap;
    const maxNewX = Math.max(0, nTotalW - vw);
    const clampedNewX = Math.max(0, Math.min(maxNewX, newToYouX));
    const nBandH = nSize + 40;

    hitboxes.push({
      type: 'exploreNewZone',
      x: 0,
      y,
      w: vw,
      h: nBandH,
      maxScrollX: maxNewX,
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y - 2, vw, nBandH + 6);
    ctx.clip();

    for (let i = 0; i < nTracks.length; i++) {
      const tr = nTracks[i];
      const nx = padX + i * (nSize + nGap) - clampedNewX;
      if (nx + nSize < -10 || nx > vw + 10) continue;

      drawArt(ctx, tr.id, tr.color, nx, y, nSize, nSize, 12);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `600 13.5px ${FONT_UI}`;
      ctx.fillStyle = tr.id === playingId ? AM_RED : '#FFFFFF';
      const title = tr.title.length > 16 ? `${tr.title.slice(0, 15)}…` : tr.title;
      ctx.fillText(title, nx, y + nSize + 18);

      ctx.font = `400 12px ${FONT_UI}`;
      ctx.fillStyle = 'rgba(237, 243, 247, 0.64)';
      const artist = tr.artist.length > 18 ? `${tr.artist.slice(0, 17)}…` : tr.artist;
      ctx.fillText(artist, nx, y + nSize + 34);

      hitboxes.push({ type: 'track', track: tr, x: nx, y, w: nSize, h: nBandH });
    }
    ctx.restore();

    y += nBandH + 16;

    ctx.restore();
    return hitboxes;
  }

  // ═══════════════════ LIBRARY ═══════════════════
  if (activeTab === 'library') {
    drawLargeHeader(ctx, 'Library', vw, safeTop);
    let y = safeTop + 68;
    drawHairline(ctx, padX, vw - padX, y, true);

    const rows = [
      { id: 'favorites', icon: 'heart', label: 'Favorites',       meta: `${store.favorites.length}`, targetY: 0 },
      { id: 'history',   icon: 'clock', label: 'Recently Played', meta: `${store.history.length}`,   targetY: 0 },
      { id: 'all',       icon: 'note',  label: 'All Songs',       meta: `${ALL_TRACKS.length}`,      targetY: 0 },
    ];
    const rowStartY = y;
    for (const r of rows) {
      drawLibIcon(ctx, r.icon, padX + 12, y + 27, '#264B68');

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `500 18px ${FONT_UI}`;
      ctx.fillStyle = INK_DARK;
      ctx.fillText(r.label, padX + 38, y + 27);

      ctx.textAlign = 'right';
      ctx.font = `500 14px ${FONT_UI}`;
      ctx.fillStyle = 'rgba(15, 31, 46, 0.56)';
      ctx.fillText(`${r.meta}  ›`, vw - padX, y + 27);

      hitboxes.push({ type: 'libJump', section: r.id, x: padX, y, w: contentW, h: 54 });
      y += 54;
      drawHairline(ctx, padX + 38, vw - padX, y, true);
    }
    void rowStartY;

    // Favorites section
    y += 32;
    const favJumpY = Math.max(0, y - (safeTop + 26));
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 22px ${FONT_UI}`;
    ctx.fillStyle = INK_DARK;
    ctx.fillText('Favorite Songs', padX, y);
    y += 12;

    if (store.favorites.length === 0) {
      ctx.font = `400 14.5px ${FONT_UI}`;
      ctx.fillStyle = INK_DARK_MUTED;
      ctx.fillText('Tap the ★ star in Now Playing to save favorites.', padX, y + 24);
      y += 48;
    } else {
      for (const id of store.favorites) {
        const track = findTrackById(id);
        y += drawTrackRow(ctx, track, padX, y, contentW, playingId, hitboxes);
        drawHairline(ctx, padX + 60, vw - padX, y);
      }
    }

    // History section
    let histJumpY = favJumpY;
    if (store.history.length > 0) {
      y += 28;
      histJumpY = Math.max(0, y - (safeTop + 26));
      ctx.textAlign = 'left';
      ctx.font = `700 22px ${FONT_UI}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText('Listening History', padX, y);
      y += 12;
      for (const hTrack of store.history.slice(0, 6)) {
        y += drawTrackRow(ctx, hTrack, padX, y, contentW, playingId, hitboxes);
        drawHairline(ctx, padX + 60, vw - padX, y);
      }
    }

    // Attach smooth scroll targets to the Library row hitboxes
    for (const h of hitboxes) {
      if (h.type === 'libJump') {
        h.targetY = h.section === 'favorites' ? favJumpY : h.section === 'history' ? histJumpY : histJumpY;
      }
    }

    ctx.restore();
    return hitboxes;
  }

  // ═══════════════════ PROFILE ═══════════════════
  drawLargeHeader(ctx, 'Profile', vw, safeTop);
  const av = getProfileAvatarMetrics(vw, safeTop);

  // Centered handle subtitle + bold name directly beneath the glass circle (Apple Contacts style)
  let y = av.bottomY + 26;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 10.5px ${FONT_UI}`;
  ctx.fillStyle = 'rgba(15, 31, 46, 0.52)';
  ctx.fillText('@PERSONAL · MUSIC PWA', av.cx, y);

  y += 30;
  ctx.font = `700 28px ${FONT_UI}`;
  ctx.fillStyle = INK_DARK;
  ctx.fillText('Kanha', av.cx, y);

  // Clean Stats Row (Songs Played | Followers | Your Songs)
  y += 40;
  const stats = [
    { val: `${store.history.length}`,   label: 'Songs Played' },
    { val: '0',                         label: 'Followers' },
    { val: `${store.favorites.length}`, label: 'Your Songs' },
  ];
  const sW = contentW / 3;
  stats.forEach((s, i) => {
    const sx = padX + sW * (i + 0.5);
    ctx.textAlign = 'center';
    ctx.font = `700 22px ${FONT_UI}`;
    ctx.fillStyle = INK_DARK;
    ctx.fillText(s.val, sx, y);
    ctx.font = `500 11.5px ${FONT_UI}`;
    ctx.fillStyle = INK_DARK_MUTED;
    ctx.fillText(s.label, sx, y + 18);
    if (i < 2) {
      ctx.strokeStyle = 'rgba(15, 31, 46, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX + sW * (i + 1), y - 16);
      ctx.lineTo(padX + sW * (i + 1), y + 16);
      ctx.stroke();
    }
  });

  // Helper to draw clean translucent glass-styled grouped lists on Nordic Fjord
  const drawGroup = (title, rows, lightSection = false) => {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `600 11px ${FONT_UI}`;
    ctx.fillStyle = lightSection ? 'rgba(15, 31, 46, 0.54)' : 'rgba(237, 243, 247, 0.58)';
    ctx.fillText(title, padX + 4, y);
    y += 10;

    const rH = 50;
    const gH = rows.length * rH;
    drawRoundRect(ctx, padX, y, contentW, gH, 18);
    ctx.fillStyle = lightSection ? 'rgba(255, 255, 255, 0.42)' : 'rgba(15, 31, 46, 0.46)';
    ctx.fill();
    ctx.strokeStyle = lightSection ? 'rgba(255, 255, 255, 0.60)' : 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1;
    ctx.stroke();

    rows.forEach((row, i) => {
      const ry = y + i * rH;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `500 15.5px ${FONT_UI}`;
      ctx.fillStyle = row.danger ? '#E54858' : lightSection ? INK_DARK : '#FFFFFF';
      ctx.fillText(row.label, padX + 16, ry + rH * 0.5);

      if (row.val) {
        ctx.textAlign = 'right';
        ctx.font = `500 14px ${FONT_UI}`;
        ctx.fillStyle = lightSection ? 'rgba(15, 31, 46, 0.56)' : 'rgba(237, 243, 247, 0.64)';
        ctx.fillText(`${row.val}  ›`, vw - padX - 16, ry + rH * 0.5);
      } else if (!row.danger) {
        ctx.textAlign = 'right';
        ctx.font = `500 15px ${FONT_UI}`;
        ctx.fillStyle = lightSection ? 'rgba(15, 31, 46, 0.38)' : 'rgba(237, 243, 247, 0.45)';
        ctx.fillText('›', vw - padX - 16, ry + rH * 0.5);
      }

      if (i < rows.length - 1) {
        drawHairline(ctx, padX + 16, vw - padX - 16, ry + rH, lightSection);
      }
      if (row.type && row.type !== 'none') {
        hitboxes.push({ type: row.type, x: padX, y: ry, w: contentW, h: rH });
      }
    });

    y += gH + 26;
  };

  y += 44;
  const repeatLabel = store.repeat === 'one' ? 'One' : store.repeat === 'all' ? 'All' : 'Off';

  drawGroup('PREFERENCES', [
    { type: 'none',          label: 'Appearance',  val: 'Nordic Fjord' },
    { type: 'none',          label: 'Language',    val: 'English' },
    { type: 'toggleShuffle', label: 'Shuffle',     val: store.shuffle ? 'On' : 'Off' },
    { type: 'cycleRepeat',   label: 'Repeat Mode', val: repeatLabel },
  ], true);

  drawGroup('SUPPORT & LEGAL', [
    { type: 'none', label: 'Help',               val: '' },
    { type: 'none', label: 'Send Feedback',      val: '' },
    { type: 'none', label: 'Terms & Conditions', val: '' },
  ], false);

  drawGroup('ACCOUNT', [
    { type: 'clearHistory', label: 'Clear Listening History', danger: true },
    { type: 'none',         label: 'Log Out',                 danger: true },
  ], false);

  ctx.restore();
  return hitboxes;
}
