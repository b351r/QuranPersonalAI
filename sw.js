const APP_CACHE = 'quranpersonalai-shell-v8';
const CLIPS_CACHE = 'quranpersonalai-word-clips-v2';
const SURAH_AUDIO_CACHE = 'quranpersonalai-surah-audio-v1';
const PUBLIC_AUDIO_PREFIX = 'https://b351r.github.io/quran-personal-ai-audio/';
const MAX_CACHED_CLIPS = 600;

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './ui-strings.js',
  './quran-parser.js',
  './progress-store.js',
  './reminder.js',
  './audio-player.js',
  './recitation-tracker.js',
  './surahs.json',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './assets/home-bg.jpeg',
  './vendor/ogg-opus-decoder.min.js',
  './assets/fonts/UthmanicHafs1Ver18.ttf',
  './assets/quran/quran-uthmani.txt',
  './assets/word_audio/words.tsv',
  './assets/word_audio/LICENSE-APACHE-2.0.txt',
  './assets/word_audio/NOTICE.txt',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== APP_CACHE && k !== CLIPS_CACHE && k !== SURAH_AUDIO_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

async function synthesizeRangeResponse(fullResponse, rangeHeader) {
  const buf = await fullResponse.arrayBuffer();
  const total = buf.byteLength;
  const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
  if (!m) return fullResponse;
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  if (start >= total || end < start) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  const slice = buf.slice(start, end + 1);
  return new Response(slice, {
    status: 206,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(slice.byteLength),
      'Accept-Ranges': 'bytes',
    },
  });
}

async function handleAudioPackRequest(request) {
  const range = request.headers.get('range');
  const surahCache = await caches.open(SURAH_AUDIO_CACHE);
  const fullCached = await surahCache.match(request.url);
  if (fullCached) {
    return range ? synthesizeRangeResponse(fullCached, range) : fullCached;
  }

  if (!range) {
    return fetch(request);
  }

  const clipCache = await caches.open(CLIPS_CACHE);
  const cacheKey = new Request(`${request.url}#${range}`);
  const cachedSlice = await clipCache.match(cacheKey);
  if (cachedSlice) return cachedSlice;

  const response = await fetch(request);
  if (response.status === 206) {
    const keys = await clipCache.keys();
    if (keys.length >= MAX_CACHED_CLIPS) {
      await clipCache.delete(keys[0]);
    }
    clipCache.put(cacheKey, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isPublicAudioPack = request.url.startsWith(PUBLIC_AUDIO_PREFIX) && /\/surah_\d{3}\.pack$/.test(url.pathname);
  if (isPublicAudioPack) {
    event.respondWith(handleAudioPackRequest(request));
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (/\/(surah_\d{3}|words)\.pack$/.test(url.pathname)) {
    event.respondWith(handleAudioPackRequest(request));
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((networkResponse) => {
        if (networkResponse.ok && networkResponse.status === 200) {
          const clone = networkResponse.clone();
          caches.open(APP_CACHE).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return networkResponse;
      }).catch(() => {
        if (request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        throw new Error('Offline and not cached');
      });
    })
  );
});