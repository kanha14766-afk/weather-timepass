/**
 * YouTube IFrame Player API wrapper powering our Apple Music–inspired Liquid Glass PWA.
 * Supports: play, pause, seekTo(ratio), next, prev, shuffle, repeat (off/all/one),
 * automatic history recording, and navigator.mediaSession lock-screen controls.
 */

import { ALL_TRACKS, highResThumbUrl } from './songs.js';
import { getStore, recordHistory } from './store.js';

let ytPlayer = null;
let apiReady = false;
let pendingVideoId = null;
let progressTimer = 0;

const state = {
  queue: ALL_TRACKS,
  currentTrack: null,
  playing: false,
  progress: 0,
  currentTime: 0,
  duration: 0,
};

const listeners = new Set();

function emit() {
  for (const fn of listeners) fn(state);
}

export function subscribePlayer(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getPlayerState() {
  return state;
}

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function updateMediaSession(track) {
  if (!('mediaSession' in navigator) || !track) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist || 'Music',
      album: track.album || '',
      artwork: [{ src: highResThumbUrl(track.id), sizes: '480x360', type: 'image/jpeg' }],
    });
    navigator.mediaSession.setActionHandler('play', () => togglePlay(true));
    navigator.mediaSession.setActionHandler('pause', () => togglePlay(false));
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
  } catch (_) {}
}

function startProgressLoop() {
  if (progressTimer) return;
  progressTimer = setInterval(() => {
    if (!ytPlayer || !state.playing) return;
    try {
      const dur = ytPlayer.getDuration?.() || 0;
      const cur = ytPlayer.getCurrentTime?.() || 0;
      state.duration = dur;
      state.currentTime = cur;
      state.progress = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
      emit();
    } catch (_) {}
  }, 300);
}

function stopProgressLoop() {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = 0;
  }
}

export function initYouTubePlayer() {
  if (document.getElementById('yt-iframe-api-script')) return;
  window.onYouTubeIframeAPIReady = () => {
    apiReady = true;
    ytPlayer = new window.YT.Player('yt-player', {
      height: '1',
      width: '1',
      playerVars: {
        autoplay: 1,
        controls: 0,
        disablekb: 1,
        fs: 0,
        playsinline: 1,
        rel: 0,
      },
      events: {
        onReady: () => {
          if (pendingVideoId) {
            ytPlayer.loadVideoById(pendingVideoId);
            pendingVideoId = null;
          }
        },
        onStateChange: (e) => {
          const YT = window.YT;
          if (!YT) return;
          if (e.data === YT.PlayerState.PLAYING) {
            state.playing = true;
            state.duration = ytPlayer.getDuration?.() || state.duration;
            startProgressLoop();
            emit();
          } else if (e.data === YT.PlayerState.PAUSED) {
            state.playing = false;
            stopProgressLoop();
            emit();
          } else if (e.data === YT.PlayerState.ENDED) {
            const store = getStore();
            if (store.repeat === 'one' && state.currentTrack) {
              seekTo(0);
              ytPlayer.playVideo();
            } else {
              playNext();
            }
          }
        },
      },
    });
  };
  const tag = document.createElement('script');
  tag.id = 'yt-iframe-api-script';
  tag.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(tag);
}

export function playTrack(track) {
  if (!track) return;
  state.currentTrack = track;
  state.playing = true;
  state.progress = 0;
  state.currentTime = 0;
  recordHistory(track);
  updateMediaSession(track);
  emit();

  if (apiReady && ytPlayer && typeof ytPlayer.loadVideoById === 'function') {
    try {
      ytPlayer.loadVideoById(track.id);
    } catch (_) {}
  } else {
    pendingVideoId = track.id;
  }
}

export function togglePlay(force) {
  if (!state.currentTrack) {
    playTrack(state.queue[0]);
    return;
  }
  const shouldPlay = typeof force === 'boolean' ? force : !state.playing;
  state.playing = shouldPlay;
  if (ytPlayer) {
    try {
      if (shouldPlay) ytPlayer.playVideo();
      else ytPlayer.pauseVideo();
    } catch (_) {}
  }
  emit();
}

export function seekTo(ratio) {
  const r = Math.max(0, Math.min(1, ratio));
  state.progress = r;
  if (state.duration > 0) {
    state.currentTime = r * state.duration;
    if (ytPlayer && typeof ytPlayer.seekTo === 'function') {
      try {
        ytPlayer.seekTo(state.currentTime, true);
      } catch (_) {}
    }
  }
  emit();
}

export function playNext() {
  if (!state.queue.length) return;
  const store = getStore();
  if (store.shuffle && state.queue.length > 1) {
    const curId = state.currentTrack?.id;
    const pool = state.queue.filter((t) => t.id !== curId);
    playTrack(pool[Math.floor(Math.random() * pool.length)]);
    return;
  }
  const idx = state.currentTrack
    ? state.queue.findIndex((t) => t.id === state.currentTrack.id)
    : -1;
  playTrack(state.queue[(idx + 1) % state.queue.length]);
}

export function playPrev() {
  if (state.currentTime > 3) {
    seekTo(0);
    return;
  }
  if (!state.queue.length) return;
  const idx = state.currentTrack
    ? state.queue.findIndex((t) => t.id === state.currentTrack.id)
    : 0;
  playTrack(state.queue[(idx - 1 + state.queue.length) % state.queue.length]);
}
