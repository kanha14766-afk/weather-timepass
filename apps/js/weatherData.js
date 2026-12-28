/**
 * Live weather & air quality data via Open-Meteo (100% free, no API key needed).
 * Starts with instant default Jodhpur data so frame 0 renders cleanly, then
 * refreshes with real-time forecast + US AQI + sunrise/sunset data.
 */

const JODHPUR = { lat: 26.2389, lon: 73.0243, city: 'Jodhpur' };

const WMO_LABELS = {
  0: 'Clear',
  1: 'Mostly Clear',
  2: 'Partly Cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime Fog',
  51: 'Light Drizzle',
  53: 'Drizzle',
  55: 'Heavy Drizzle',
  61: 'Light Rain',
  63: 'Rain',
  65: 'Heavy Rain',
  71: 'Light Snow',
  73: 'Snow',
  75: 'Heavy Snow',
  80: 'Showers',
  81: 'Rain Showers',
  82: 'Heavy Showers',
  95: 'Thunderstorm',
  96: 'Storm & Hail',
  99: 'Severe Storm',
};

function wmoToLabel(code) {
  return WMO_LABELS[code] || 'Clear';
}

function wmoToIcon(code, isDay = 1) {
  if (code === 0 || code === 1) return isDay ? 'sun' : 'moon';
  return isDay ? 'sun' : 'moon';
}

function aqiInfo(aqi) {
  if (aqi <= 50) return { label: 'Good', color: '#21B573', desc: 'Clean air with little or no risk.' };
  if (aqi <= 100) return { label: 'Moderate', color: '#E2B93B', desc: 'Acceptable air quality for most.' };
  if (aqi <= 150) return { label: 'Sensitive', color: '#F2994A', desc: 'Sensitive groups should limit outdoor exertion.' };
  if (aqi <= 200) return { label: 'Unhealthy', color: '#EB5757', desc: 'Everyone may begin to feel effects.' };
  if (aqi <= 300) return { label: 'Very Unhealthy', color: '#C62898', desc: 'Health alert: avoid prolonged outdoors.' };
  return { label: 'Hazardous', color: '#7A102F', desc: 'Emergency conditions for everyone.' };
}

function formatDateHeading(date = new Date()) {
  try {
    return date.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });
  } catch (_) {
    return 'Today';
  }
}

function formatShortTime(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '--:--';
  const match = isoStr.match(/T(\d{2}):(\d{2})/);
  if (!match) return '--:--';
  return `${parseInt(match[1], 10)}:${match[2]}`;
}

function formatHourLabel(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '--';
  const match = isoStr.match(/T(\d{2}):/);
  return match ? match[1] : '--';
}

function formatDayShort(isoDate, index) {
  if (index === 0) return 'Today';
  try {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' });
  } catch (_) {
    return `D${index + 1}`;
  }
}

/**
 * Evaluates a point along the exact symmetric cubic Bézier sun arc
 * (viewBox 0 0 360 100, dots at x=40 and x=320, peak at x=180,y=14).
 */
export function getSunArcPoint(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const evalCubic = (p0, p1, p2, p3, t) => {
    const u = 1 - t;
    return {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
  };
  if (p <= 0.5) {
    return evalCubic(
      { x: 40, y: 80 }, { x: 92, y: 80 }, { x: 128, y: 14 }, { x: 180, y: 14 },
      p * 2
    );
  }
  return evalCubic(
    { x: 180, y: 14 }, { x: 232, y: 14 }, { x: 268, y: 80 }, { x: 320, y: 80 },
    (p - 0.5) * 2
  );
}

let currentData = {
  city: 'Jodhpur',
  kicker: 'MY LOCATION',
  date: formatDateHeading(new Date()),
  temp: 15,
  condition: 'Clear',
  high: 20,
  low: 9,
  wind: 13,
  humidity: 37,
  uvMax: 5,
  sunrise: '7:24',
  sunset: '17:55',
  sunProgress: 0.285,
  todaySummary: 'clear, wind 13 km/h',
  weekSummary: 'mostly calm week ahead',
  hourly: [
    { temp: '15°', time: 'Now', icon: 'sun', now: true },
    { temp: '19°', time: '13', icon: 'sun', now: false },
    { temp: '19°', time: '16', icon: 'sun', now: false },
    { temp: '16°', time: '19', icon: 'sunset', now: false },
    { temp: '13°', time: '22', icon: 'moon', now: false },
    { temp: '11°', time: '01', icon: 'moon', now: false },
  ],
  week: [
    { temp: '20°', day: 'Today', h: 22, today: true },
    { temp: '19°', day: 'Wed', h: 18, today: false },
    { temp: '22°', day: 'Thu', h: 30, today: false },
    { temp: '24°', day: 'Fri', h: 38, today: false },
    { temp: '27°', day: 'Sat', h: 48, today: false },
    { temp: '28°', day: 'Sun', h: 54, today: false },
    { temp: '24°', day: 'Mon', h: 38, today: false },
  ],
  aqi: 90,
  aqiLabel: 'Moderate',
  aqiColor: '#E2B93B',
  aqiDesc: 'Acceptable air quality for most.',
  aqiThumb: 0.29,
  pollutants: [
    { label: 'PM2.5', sub: '', val: '53' },
    { label: 'PM10', sub: '', val: '57' },
    { label: 'NO', sub: '2', val: '4' },
    { label: 'O', sub: '3', val: '91' },
  ],
  loaded: false,
};

export function getWeatherData() {
  return currentData;
}

function parseMinutesOfDay(isoStr) {
  const m = isoStr && isoStr.match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

export async function fetchWeatherForCoords(lat, lon, cityName = 'Current Location') {
  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,is_day` +
    `&hourly=temperature_2m,weather_code,is_day` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max` +
    `&timezone=auto&forecast_days=7`;

  const aqiUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
    `&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone&timezone=auto`;

  const [fRes, aRes] = await Promise.all([fetch(forecastUrl), fetch(aqiUrl)]);
  if (!fRes.ok) throw new Error(`Forecast request failed (${fRes.status})`);
  const forecast = await fRes.json();
  const aqiJson = aRes.ok ? await aRes.json() : null;

  const cur = forecast.current || {};
  const daily = forecast.daily || {};
  const hourly = forecast.hourly || {};

  const temp = Math.round(cur.temperature_2m ?? currentData.temp);
  const humidity = Math.round(cur.relative_humidity_2m ?? currentData.humidity);
  const wind = Math.round(cur.wind_speed_10m ?? currentData.wind);
  const condition = wmoToLabel(cur.weather_code ?? 0);
  const high = Math.round((daily.temperature_2m_max && daily.temperature_2m_max[0]) ?? temp);
  const low = Math.round((daily.temperature_2m_min && daily.temperature_2m_min[0]) ?? temp);
  const uvMax = Math.round((daily.uv_index_max && daily.uv_index_max[0]) ?? 0);

  const sunriseIso = daily.sunrise && daily.sunrise[0];
  const sunsetIso = daily.sunset && daily.sunset[0];
  const srMin = parseMinutesOfDay(sunriseIso);
  const ssMin = parseMinutesOfDay(sunsetIso);
  const nowMin = parseMinutesOfDay(cur.time);

  let sunProgress = 0.5;
  if (srMin != null && ssMin != null && nowMin != null && ssMin > srMin) {
    sunProgress = Math.max(0, Math.min(1, (nowMin - srMin) / (ssMin - srMin)));
  }

  // Pick 6 hourly points starting from current hour, spaced every 3 hours
  const hTimes = hourly.time || [];
  let startIdx = hTimes.findIndex((t) => cur.time && t >= cur.time.slice(0, 13));
  if (startIdx < 0) startIdx = 0;

  const nextHourly = [];
  for (let i = 0; i < 6; i++) {
    const idx = Math.min(hTimes.length - 1, startIdx + i * 3);
    const tIso = hTimes[idx];
    const hTemp = Math.round((hourly.temperature_2m && hourly.temperature_2m[idx]) ?? temp);
    const hIsDay = (hourly.is_day && hourly.is_day[idx]) ?? 1;
    const hCode = (hourly.weather_code && hourly.weather_code[idx]) ?? 0;
    const hMin = parseMinutesOfDay(tIso);
    const nearSunset = ssMin != null && hMin != null && Math.abs(hMin - ssMin) <= 95;
    nextHourly.push({
      temp: `${hTemp}°`,
      time: i === 0 ? 'Now' : formatHourLabel(tIso),
      icon: nearSunset ? 'sunset' : wmoToIcon(hCode, hIsDay),
      now: i === 0,
    });
  }

  // 7-day bar chart auto-scaled to 18..54 px height
  const maxArr = daily.temperature_2m_max || [];
  const dTimes = daily.time || [];
  const dMin = maxArr.length ? Math.min(...maxArr) : 0;
  const dMax = maxArr.length ? Math.max(...maxArr) : 1;
  const span = Math.max(1, dMax - dMin);
  const nextWeek = dTimes.slice(0, 7).map((dIso, i) => {
    const v = Math.round(maxArr[i] ?? temp);
    const norm = (v - dMin) / span;
    return {
      temp: `${v}°`,
      day: formatDayShort(dIso, i),
      h: Math.round(18 + norm * 36),
      today: i === 0,
    };
  });

  // AQI values
  const ac = (aqiJson && aqiJson.current) || {};
  const aqiVal = Math.round(ac.us_aqi ?? currentData.aqi);
  const info = aqiInfo(aqiVal);
  const pm25 = Math.round(ac.pm2_5 ?? 0);
  const pm10 = Math.round(ac.pm10 ?? 0);
  const no2 = Math.round(ac.nitrogen_dioxide ?? 0);
  const o3 = Math.round(ac.ozone ?? 0);

  const rainyDays = (daily.weather_code || []).filter((c) => c >= 51).length;
  const weekSummary = rainyDays > 1 ? 'showers expected this week' : 'mostly calm week ahead';

  currentData = {
    city: cityName,
    kicker: 'MY LOCATION',
    date: formatDateHeading(new Date()),
    temp,
    condition,
    high,
    low,
    wind,
    humidity,
    uvMax,
    sunrise: formatShortTime(sunriseIso),
    sunset: formatShortTime(sunsetIso),
    sunProgress,
    todaySummary: `${condition.toLowerCase()}, wind ${wind} km/h`,
    weekSummary,
    hourly: nextHourly.length ? nextHourly : currentData.hourly,
    week: nextWeek.length ? nextWeek : currentData.week,
    aqi: aqiVal,
    aqiLabel: info.label,
    aqiColor: info.color,
    aqiDesc: info.desc,
    aqiThumb: Math.max(0.02, Math.min(0.98, aqiVal / 300)),
    pollutants: [
      { label: 'PM2.5', sub: '', val: `${pm25}` },
      { label: 'PM10', sub: '', val: `${pm10}` },
      { label: 'NO', sub: '2', val: `${no2}` },
      { label: 'O', sub: '3', val: `${o3}` },
    ],
    loaded: true,
  };

  return currentData;
}

export function fetchDefaultWeather() {
  return fetchWeatherForCoords(JODHPUR.lat, JODHPUR.lon, JODHPUR.city);
}

export function fetchCurrentLocationWeather() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      fetchDefaultWeather().then(resolve).catch(reject);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        let cityName = 'My Location';
        try {
          const geoRes = await fetch(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`
          );
          if (geoRes.ok) {
            const geo = await geoRes.json();
            cityName = geo.city || geo.locality || geo.principalSubdivision || 'My Location';
          }
        } catch (_) {}
        try {
          resolve(await fetchWeatherForCoords(lat, lon, cityName));
        } catch (err) {
          reject(err);
        }
      },
      async () => {
        try {
          resolve(await fetchDefaultWeather());
        } catch (err) {
          reject(err);
        }
      },
      { timeout: 8000, maximumAge: 300000 }
    );
  });
}
