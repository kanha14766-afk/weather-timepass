/**
 * Apple Music–inspired catalog backed by real playable YouTube IDs.
 * Thumbnails load directly from i.ytimg.com with fallback gradients.
 */

export const TOP_PICKS = [
  {
    id: 'fHI8X4OXluQ',
    kicker: 'TOP PICK 1',
    title: 'Blinding Lights',
    subtitle: 'The Weeknd · After Hours',
    artist: 'The Weeknd',
    color: ['#8c1528', '#22060c'],
  },
  {
    id: 'TUVcZfQe-Kw',
    kicker: 'TOP PICK 2',
    title: 'Levitating',
    subtitle: 'Dua Lipa · Future Nostalgia',
    artist: 'Dua Lipa',
    color: ['#522461', '#1b0b21'],
  },
  {
    id: 'kTJczUoc26U',
    kicker: 'TOP PICK 3',
    title: 'STAY',
    subtitle: 'The Kid LAROI, Justin Bieber',
    artist: 'The Kid LAROI',
    color: ['#463175', '#150d26'],
  },
  {
    id: 'JGwWNGJdvx8',
    kicker: 'TOP PICK 4',
    title: 'Shape of You',
    subtitle: 'Ed Sheeran · ÷ (Divide)',
    artist: 'Ed Sheeran',
    color: ['#175b70', '#071b22'],
  },
  {
    id: '450p7goxZqg',
    kicker: 'TOP PICK 5',
    title: 'All of Me',
    subtitle: 'John Legend · Love in the Future',
    artist: 'John Legend',
    color: ['#333b47', '#13171d'],
  },
];

export const ALL_TRACKS = [
  { id: 'fHI8X4OXluQ', title: 'Blinding Lights',     artist: 'The Weeknd',                    album: 'After Hours',           explicit: true,  color: ['#6b1725', '#21060b'] },
  { id: 'TUVcZfQe-Kw', title: 'Levitating',          artist: 'Dua Lipa',                      album: 'Future Nostalgia',      explicit: false, color: ['#522461', '#1b0b21'] },
  { id: 'kTJczUoc26U', title: 'STAY',                artist: 'The Kid LAROI, Justin Bieber',  album: 'F*CK LOVE 3',           explicit: true,  color: ['#372c5e', '#130e24'] },
  { id: 'JGwWNGJdvx8', title: 'Shape of You',        artist: 'Ed Sheeran',                    album: '÷ (Divide)',            explicit: false, color: ['#1b4d5e', '#081b21'] },
  { id: '450p7goxZqg', title: 'All of Me',           artist: 'John Legend',                   album: 'Love in the Future',    explicit: false, color: ['#333b47', '#13171d'] },
  { id: 'OPf0YbXqDm0', title: 'Uptown Funk',         artist: 'Mark Ronson ft. Bruno Mars',    album: 'Uptown Special',        explicit: false, color: ['#5c3523', '#1f110b'] },
  { id: '09R8_2nJtjg', title: 'Sugar',               artist: 'Maroon 5',                      album: 'V',                     explicit: false, color: ['#592831', '#1c0c10'] },
  { id: 'rYEDA3JcQqw', title: 'Rolling in the Deep', artist: 'Adele',                         album: '21',                    explicit: false, color: ['#453c33', '#171410'] },
  { id: 'YQHsXMglC9A', title: 'Hello',               artist: 'Adele',                         album: '25',                    explicit: false, color: ['#3d362e', '#14110e'] },
  { id: 'RgKAFK5djSk', title: 'See You Again',       artist: 'Wiz Khalifa ft. Charlie Puth',  album: 'Furious 7',             explicit: false, color: ['#243a47', '#0b141a'] },
  { id: '2Vv-BfVoq4g', title: 'Perfect',             artist: 'Ed Sheeran',                    album: '÷ (Divide)',            explicit: false, color: ['#1d3f4d', '#09161c'] },
  { id: '0KSOMA3QBU0', title: 'Dark Horse',          artist: 'Katy Perry',                    album: 'PRISM',                 explicit: false, color: ['#422259', '#160b21'] },
  { id: 'hT_nvWreIhg', title: 'Counting Stars',      artist: 'OneRepublic',                   album: 'Native',                explicit: false, color: ['#4a3c28', '#1a140c'] },
  { id: '60ItHLz5WEA', title: 'Faded',               artist: 'Alan Walker',                   album: 'Different World',       explicit: false, color: ['#1c3040', '#0a1219'] },
  { id: 'kffacxfA7G4', title: 'Baby',                artist: 'Justin Bieber',                 album: 'My World 2.0',          explicit: false, color: ['#3f2642', '#170d18'] },
  { id: 'YykjpeuMNEk', title: 'Hymn for the Weekend',artist: 'Coldplay',                      album: 'A Head Full of Dreams', explicit: false, color: ['#2a3f59', '#0e1621'] },
];

export const TOP_ARTISTS = [
  { id: 'fHI8X4OXluQ', name: 'The Weeknd',   color: ['#6b1725', '#21060b'] },
  { id: 'TUVcZfQe-Kw', name: 'Dua Lipa',     color: ['#522461', '#1b0b21'] },
  { id: 'JGwWNGJdvx8', name: 'Ed Sheeran',   color: ['#1b4d5e', '#081b21'] },
  { id: 'rYEDA3JcQqw', name: 'Adele',        color: ['#453c33', '#171410'] },
  { id: 'kTJczUoc26U', name: 'Justin Bieber',color: ['#372c5e', '#130e24'] },
  { id: 'OPf0YbXqDm0', name: 'Bruno Mars',   color: ['#5c3523', '#1f110b'] },
  { id: 'YykjpeuMNEk', name: 'Coldplay',     color: ['#2a3f59', '#0e1621'] },
];

// Refined, muted editorial palette harmonized with Nordic Fjord
export const BROWSE_CATEGORIES = [
  { id: 'pop',     title: 'Pop Hits',    color: ['#4E3548', '#221720'], trackId: 'TUVcZfQe-Kw', art: ['TUVcZfQe-Kw', '09R8_2nJtjg'] },
  { id: 'chill',   title: 'Chill',       color: ['#2B4C59', '#122229'], trackId: '450p7goxZqg', art: ['450p7goxZqg', '2Vv-BfVoq4g'] },
  { id: 'hiphop',  title: 'Night Drive', color: ['#333152', '#171628'], trackId: 'kTJczUoc26U', art: ['kTJczUoc26U', 'fHI8X4OXluQ'] },
  { id: 'workout', title: 'Fitness',     color: ['#523A2E', '#241812'], trackId: 'OPf0YbXqDm0', art: ['OPf0YbXqDm0', '0KSOMA3QBU0'] },
  { id: 'focus',   title: 'Focus',       color: ['#26425A', '#0F1F2E'], trackId: '2Vv-BfVoq4g', art: ['60ItHLz5WEA', 'YykjpeuMNEk'] },
  { id: 'classic', title: 'Essentials',  color: ['#4A423A', '#1E1B17'], trackId: 'rYEDA3JcQqw', art: ['rYEDA3JcQqw', 'YQHsXMglC9A'] },
];

export function findTrackById(id) {
  return ALL_TRACKS.find((t) => t.id === id) || ALL_TRACKS[0];
}

export function searchTracks(query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return ALL_TRACKS;
  return ALL_TRACKS.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      (t.album && t.album.toLowerCase().includes(q))
  );
}

export function thumbUrl(videoId) {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

export function highResThumbUrl(videoId) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

const _thumbCache = new Map();
let _onLoadCb = null;

export function setThumbnailLoadCallback(cb) {
  _onLoadCb = cb;
}

export function getThumbnail(videoId) {
  if (!videoId) return null;
  let entry = _thumbCache.get(videoId);
  if (!entry) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    entry = { img, loaded: false, failed: false };
    img.onload = () => {
      entry.loaded = true;
      _onLoadCb?.();
    };
    img.onerror = () => {
      entry.failed = true;
    };
    img.src = thumbUrl(videoId);
    _thumbCache.set(videoId, entry);
  }
  return entry.loaded ? entry.img : null;
}
