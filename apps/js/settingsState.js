/**
 * Shared live settings state for the mobile Weather & Liquid Glass app.
 * Any change here immediately updates the Settings controls, TabBar, TopBar,
 * and Weather page units (°C/°F, km/h/mph).
 */

export const TINT_PRESETS = [
  { id: 'iris',     name: 'Iris',     hex: '#524264', rgb: [0x52 / 255, 0x42 / 255, 0x64 / 255] },
  { id: 'slate',    name: 'Slate',    hex: '#3A5F7D', rgb: [0x3a / 255, 0x5f / 255, 0x7d / 255] },
  { id: 'sage',     name: 'Sage',     hex: '#3E6B5C', rgb: [0x3e / 255, 0x6b / 255, 0x5c / 255] },
  { id: 'sand',     name: 'Sand',     hex: '#8C6D46', rgb: [0x8c / 255, 0x6d / 255, 0x46 / 255] },
  { id: 'graphite', name: 'Graphite', hex: '#3B3D42', rgb: [0x3b / 255, 0x3d / 255, 0x42 / 255] },
];

const listeners = new Set();

const state = {
  glassVariant: 'regular', // 'regular' | 'clear'
  glassIntensity: 0.72,    // 0.15 .. 1.0
  tintIndex: 0,            // index into TINT_PRESETS
  useFahrenheit: false,    // °C vs °F
  useMph: false,           // km/h vs mph
  autoLocation: true,      // auto GPS location
  weatherAlerts: true,     // severe weather alerts
  haptics: true,           // press feedback
};

export function getSettings() {
  return state;
}

export function getActiveTint() {
  return TINT_PRESETS[state.tintIndex] || TINT_PRESETS[0];
}

export function updateSettings(patch) {
  let changed = false;
  for (const [k, v] of Object.entries(patch)) {
    if (k in state && state[k] !== v) {
      state[k] = v;
      changed = true;
    }
  }
  if (changed) {
    for (const fn of listeners) fn(state);
  }
  return changed;
}

export function subscribeSettings(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Helper to format temperature in °C or °F based on current settings.
 */
export function formatTempValue(tempC) {
  if (state.useFahrenheit) {
    return Math.round((tempC * 9) / 5 + 32);
  }
  return Math.round(tempC);
}

/**
 * Helper to format wind speed in km/h or mph based on current settings.
 */
export function formatWind(windKmh) {
  if (state.useMph) {
    return `${Math.round(windKmh * 0.621371)} mph`;
  }
  return `${Math.round(windKmh)} km/h`;
}
