import { wordAudioMappingForVerse } from './quran-parser.js';

export const PUBLIC_AUDIO_BASE_URL = 'https://b351r.github.io/quran-personal-ai-audio';
export const LOCAL_AUDIO_BASE_URL = './assets/word_audio';
export const AUDIO_BASE_URL = PUBLIC_AUDIO_BASE_URL;
export const SURAH_AUDIO_CACHE = 'quranpersonalai-surah-audio-v1';

// Exact byte sizes of surah_001.pack .. surah_114.pack for instant UI display
export const SURAH_PACK_SIZES = Object.freeze([
  227923, 35660945, 21162003, 20075034, 15741691, 17670212, 18252562, 6620668, 13068087, 11334268,
  11610176, 10680036, 5475325, 5073205, 4369752, 11000566, 9225209, 8830372, 5314015, 7229078,
  6722310, 6913797, 6152448, 7627470, 4943200, 7566156, 6193370, 7677182, 5006699, 4195138,
  2713921, 1983169, 6880610, 4325254, 3899983, 3663959, 4890762, 3770369, 5824249, 5956164,
  4058345, 4650044, 4972433, 2003408, 2729274, 3347951, 2988915, 2945274, 1861935, 1917009,
  1883410, 1646711, 1841432, 1909261, 2500464, 2379844, 3106913, 2604167, 2453230, 1930447,
  1198099, 923904, 1013135, 1273932, 1595475, 1363330, 1708922, 1747481, 1539606, 1284746,
  1269900, 1567330, 1137853, 1484570, 933427, 1453393, 1201494, 1189087, 1181249, 960678,
  736421, 508586, 1067968, 644941, 665468, 344226, 386212, 442784, 722472, 420761,
  283849, 385328, 230014, 132550, 198531, 362080, 155151, 473042, 183775, 205943,
  187799, 186095, 80324, 180138, 132365, 106977, 158863, 56075, 133299, 105317,
  115986, 66378, 107033, 140805,
]);

export function pad3(n) {
  return String(n).padStart(3, '0');
}

export function surahPackFilename(surah) {
  return `surah_${pad3(surah)}.pack`;
}

export function surahPackUrl(surah, baseUrl = AUDIO_BASE_URL) {
  return `${baseUrl.replace(/\/+$/, '')}/${surahPackFilename(surah)}`;
}

export function surahJsonUrl(surah, baseUrl = AUDIO_BASE_URL) {
  return `${baseUrl.replace(/\/+$/, '')}/surah_${pad3(surah)}.json`;
}

export function surahPackByteSize(surah) {
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) return 0;
  return SURAH_PACK_SIZES[surah - 1] || 0;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function isOggHeader(bytes) {
  return Boolean(
    bytes
    && bytes.byteLength >= 4
    && bytes[0] === 0x4f
    && bytes[1] === 0x67
    && bytes[2] === 0x67
    && bytes[3] === 0x53
  );
}

export function parseWordsTsv(tsvText) {
  const clips = new Map();
  const verseCounts = new Map();
  const surahBounds = new Map();

  for (const line of tsvText.split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split('\t');
    if (fields.length !== 3) {
      throw new Error(`Invalid words.tsv row: ${line}`);
    }
    const id = fields[0];
    if (!/^[0-9]{3}_[0-9]{3}_[0-9]{3}$/.test(id)) {
      throw new Error(`Invalid clip id: ${id}`);
    }
    const offset = Number(fields[1]);
    const length = Number(fields[2]);
    if (!Number.isFinite(offset) || !Number.isFinite(length) || offset < 0 || length <= 0) {
      throw new Error(`Invalid offset/length for ${id}`);
    }
    const surah = Number(id.slice(0, 3));
    const end = offset + length;
    const bounds = surahBounds.get(surah);
    if (!bounds) {
      surahBounds.set(surah, { startOffset: offset, endOffset: end, totalBytes: length, clipCount: 1 });
    } else {
      if (offset < bounds.startOffset) bounds.startOffset = offset;
      if (end > bounds.endOffset) bounds.endOffset = end;
      bounds.totalBytes += length;
      bounds.clipCount += 1;
    }
    clips.set(id, { offset, length, surah, surahOffset: 0 });
    const verseKey = id.slice(0, 7);
    verseCounts.set(verseKey, (verseCounts.get(verseKey) ?? 0) + 1);
  }

  for (const clip of clips.values()) {
    const bounds = surahBounds.get(clip.surah);
    clip.surahOffset = bounds ? clip.offset - bounds.startOffset : clip.offset;
  }

  return { clips, verseCounts, surahBounds };
}

export function parseSurahJsonIndex(jsonData, surah) {
  const map = new Map();
  if (!jsonData || typeof jsonData !== 'object') return map;
  const source = (jsonData.clips && typeof jsonData.clips === 'object') ? jsonData.clips : jsonData;
  for (const [key, val] of Object.entries(source)) {
    let offset = NaN;
    let length = NaN;
    if (Array.isArray(val) && val.length >= 2) {
      offset = Number(val[0]);
      length = Number(val[1]);
    } else if (val && typeof val === 'object') {
      offset = Number(val.offset ?? val.o);
      length = Number(val.length ?? val.len ?? val.l);
    }
    if (!Number.isFinite(offset) || !Number.isFinite(length) || offset < 0 || length <= 0) continue;
    map.set(key, { offset, length });
    if (/^\d+_\d+$/.test(key) && surah) {
      const [a, w] = key.split('_').map(Number);
      map.set(`${pad3(surah)}_${pad3(a)}_${pad3(w)}`, { offset, length });
    }
  }
  return map;
}

export class WordAudioPlayer {
  constructor({
    baseUrl = AUDIO_BASE_URL,
    localFallbackBaseUrl = LOCAL_AUDIO_BASE_URL,
    indexUrl = `${LOCAL_AUDIO_BASE_URL}/words.tsv`,
    cacheStorage = null,
    fetchImpl = null,
  } = {}) {
    this.baseUrl = baseUrl;
    this.localFallbackBaseUrl = localFallbackBaseUrl;
    this.indexUrl = indexUrl;
    this._cacheStorage = cacheStorage;
    this._fetch = fetchImpl;
    this.indexPromise = null;
    this.indexData = null;
    this.surahJsonIndexes = new Map();
    this.audioCtx = null;
    this.activeSource = null;
    this.memoryCache = new Map();
    this.activeSurahBuffer = null;
    this.opusDecoder = null;
    this.nativeOggSupported = null;
    this.playSeq = 0;
  }

  _getFetch() {
    return this._fetch || globalThis.fetch.bind(globalThis);
  }

  _getCaches() {
    if (this._cacheStorage) return this._cacheStorage;
    return typeof globalThis.caches !== 'undefined' ? globalThis.caches : null;
  }

  unlock() {
    const AudioCtx = typeof window !== 'undefined'
      ? (window.AudioContext || window.webkitAudioContext)
      : null;
    if (!AudioCtx) return;
    if (!this.audioCtx) {
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
  }

  stop() {
    this.playSeq++;
    if (this.activeSource) {
      try {
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // Ignore already stopped source
      }
      this.activeSource = null;
    }
  }

  async ensureIndex() {
    if (this.indexData) return this.indexData;
    if (!this.indexPromise) {
      const fetchFn = this._getFetch();
      this.indexPromise = (async () => {
        try {
          const res = await fetchFn(this.indexUrl);
          if (res.ok) {
            this.indexData = parseWordsTsv(await res.text());
            return this.indexData;
          }
        } catch {
          // Fall back to remote words.tsv if local shell asset is unavailable
        }
        const remoteRes = await fetchFn(`${this.baseUrl.replace(/\/+$/, '')}/words.tsv`);
        if (!remoteRes.ok) throw new Error(`HTTP ${remoteRes.status}`);
        this.indexData = parseWordsTsv(await remoteRes.text());
        return this.indexData;
      })().catch((err) => {
        this.indexPromise = null;
        throw err;
      });
    }
    return this.indexPromise;
  }

  async _ensureSurahJsonIndex(surah) {
    if (this.surahJsonIndexes.has(surah)) {
      return this.surahJsonIndexes.get(surah);
    }
    const fetchFn = this._getFetch();
    const candidates = [surahJsonUrl(surah, this.baseUrl)];
    if (this.localFallbackBaseUrl && this.localFallbackBaseUrl !== this.baseUrl) {
      candidates.push(surahJsonUrl(surah, this.localFallbackBaseUrl));
    }
    for (const url of candidates) {
      try {
        const res = await fetchFn(url);
        if (!res.ok) continue;
        const json = await res.json();
        const parsed = parseSurahJsonIndex(json, surah);
        this.surahJsonIndexes.set(surah, parsed);
        return parsed;
      } catch {
        // Try next candidate
      }
    }
    return null;
  }

  async isSurahCached(surah) {
    const cachesApi = this._getCaches();
    if (!cachesApi) return false;
    try {
      const cache = await cachesApi.open(SURAH_AUDIO_CACHE);
      const match = await cache.match(surahPackUrl(surah, this.baseUrl));
      return Boolean(match);
    } catch {
      return false;
    }
  }

  async getCachedSurahs() {
    const cachesApi = this._getCaches();
    if (!cachesApi) return { surahs: [], totalBytes: 0 };
    try {
      const cache = await cachesApi.open(SURAH_AUDIO_CACHE);
      const keys = await cache.keys();
      const surahs = [];
      let totalBytes = 0;
      for (const req of keys) {
        const url = typeof req === 'string' ? req : req.url;
        const m = /surah_(\d{3})\.pack(?:$|[?#])/.exec(url);
        if (!m) continue;
        const surah = Number(m[1]);
        let bytes = surahPackByteSize(surah);
        try {
          const resp = await cache.match(req);
          const cl = Number(resp?.headers?.get?.('content-length') || 0);
          if (cl > 0) bytes = cl;
        } catch {
          // Keep known size fallback
        }
        surahs.push({ surah, url, bytes });
        totalBytes += bytes;
      }
      surahs.sort((a, b) => a.surah - b.surah);
      return { surahs, totalBytes };
    } catch {
      return { surahs: [], totalBytes: 0 };
    }
  }

  async downloadSurahAudio(surah, { onProgress, signal } = {}) {
    const cachesApi = this._getCaches();
    if (!cachesApi) {
      throw new Error('Offline Cache Storage unavailable');
    }
    const primaryUrl = surahPackUrl(surah, this.baseUrl);
    const fetchFn = this._getFetch();
    let res;
    try {
      res = await fetchFn(primaryUrl, { signal, mode: 'cors' });
      if (!res.ok && this.localFallbackBaseUrl && this.localFallbackBaseUrl !== this.baseUrl) {
        const localRes = await fetchFn(surahPackUrl(surah, this.localFallbackBaseUrl), { signal });
        if (localRes.ok) res = localRes;
      }
    } catch (err) {
      if (this.localFallbackBaseUrl && this.localFallbackBaseUrl !== this.baseUrl && !signal?.aborted) {
        res = await fetchFn(surahPackUrl(surah, this.localFallbackBaseUrl), { signal });
      } else {
        throw err;
      }
    }

    if (!res.ok) {
      const err = new Error(res.status === 404 ? 'PACK_MISSING' : `HTTP ${res.status}`);
      err.code = res.status === 404 ? 'PACK_MISSING' : 'HTTP_ERROR';
      throw err;
    }

    const expectedTotal = Number(res.headers?.get?.('content-length') || 0) || surahPackByteSize(surah);
    let fullBytes;

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          onProgress?.({
            loaded,
            total: expectedTotal || loaded,
            ratio: expectedTotal > 0 ? Math.min(1, loaded / expectedTotal) : 0,
          });
        }
      }
      fullBytes = new Uint8Array(loaded);
      let pos = 0;
      for (const chunk of chunks) {
        fullBytes.set(chunk, pos);
        pos += chunk.byteLength;
      }
    } else {
      const buf = await res.arrayBuffer();
      fullBytes = new Uint8Array(buf);
      onProgress?.({ loaded: fullBytes.byteLength, total: fullBytes.byteLength, ratio: 1 });
    }

    const cache = await cachesApi.open(SURAH_AUDIO_CACHE);
    const cachedResponse = new Response(fullBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(fullBytes.byteLength),
        'Accept-Ranges': 'bytes',
      },
    });
    await cache.put(primaryUrl, cachedResponse);
    this.activeSurahBuffer = { surah, bytes: fullBytes };
    return { surah, bytes: fullBytes.byteLength };
  }

  async deleteSurahAudio(surah) {
    const cachesApi = this._getCaches();
    if (this.activeSurahBuffer?.surah === surah) {
      this.activeSurahBuffer = null;
    }
    for (const key of Array.from(this.memoryCache.keys())) {
      if (key.startsWith(`${surah}:`)) {
        this.memoryCache.delete(key);
      }
    }
    if (!cachesApi) return false;
    const cache = await cachesApi.open(SURAH_AUDIO_CACHE);
    return cache.delete(surahPackUrl(surah, this.baseUrl));
  }

  async deleteAllSurahAudio() {
    this.activeSurahBuffer = null;
    this.memoryCache.clear();
    const cachesApi = this._getCaches();
    if (!cachesApi) return false;
    return cachesApi.delete(SURAH_AUDIO_CACHE);
  }

  async _readCachedSurahBytes(surah) {
    if (this.activeSurahBuffer?.surah === surah) {
      return this.activeSurahBuffer.bytes;
    }
    const cachesApi = this._getCaches();
    if (!cachesApi) return null;
    try {
      const cache = await cachesApi.open(SURAH_AUDIO_CACHE);
      const match = await cache.match(surahPackUrl(surah, this.baseUrl));
      if (!match) return null;
      const buf = await match.arrayBuffer();
      const bytes = new Uint8Array(buf);
      this.activeSurahBuffer = { surah, bytes };
      return bytes;
    } catch {
      return null;
    }
  }

  async fetchClipBytes({ surah, id, clip }) {
    const cacheKey = `${surah}:${clip.surahOffset}:${clip.length}`;
    if (this.memoryCache.has(cacheKey)) {
      return this.memoryCache.get(cacheKey);
    }

    // 1. Offline-first: serve from user-downloaded per-surah cache with ZERO network requests
    const cachedSurah = await this._readCachedSurahBytes(surah);
    if (cachedSurah) {
      let slice = cachedSurah.subarray(clip.surahOffset, clip.surahOffset + clip.length);
      if (!isOggHeader(slice)) {
        const jsonIdx = await this._ensureSurahJsonIndex(surah);
        const alt = jsonIdx?.get(id);
        if (alt && alt.offset + alt.length <= cachedSurah.byteLength) {
          slice = cachedSurah.subarray(alt.offset, alt.offset + alt.length);
        }
      }
      if (slice.byteLength === clip.length) {
        this._rememberClip(cacheKey, slice);
        return slice;
      }
    }

    // 2. Online streaming via HTTP Range on public HTTPS surah_XXX.pack (with local fallback)
    const fetchFn = this._getFetch();
    const primaryUrl = surahPackUrl(surah, this.baseUrl);
    let bytes = null;

    try {
      bytes = await this._rangeFetch(fetchFn, primaryUrl, clip.surahOffset, clip.length);
      if (!isOggHeader(bytes)) {
        const jsonIdx = await this._ensureSurahJsonIndex(surah);
        const alt = jsonIdx?.get(id);
        if (alt) {
          bytes = await this._rangeFetch(fetchFn, primaryUrl, alt.offset, alt.length);
        }
      }
    } catch (primaryErr) {
      let recovered = false;
      if (this.localFallbackBaseUrl && this.localFallbackBaseUrl !== this.baseUrl) {
        try {
          bytes = await this._rangeFetch(
            fetchFn,
            surahPackUrl(surah, this.localFallbackBaseUrl),
            clip.surahOffset,
            clip.length
          );
          recovered = true;
        } catch {
          try {
            bytes = await this._rangeFetch(
              fetchFn,
              `${this.localFallbackBaseUrl.replace(/\/+$/, '')}/words.pack`,
              clip.offset,
              clip.length
            );
            recovered = true;
          } catch {
            // Fall through to offline/missing error
          }
        }
      }
      if (!recovered) {
        if (primaryErr?.name === 'TypeError' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
          const offlineErr = new Error('OFFLINE_NOT_CACHED');
          offlineErr.code = 'OFFLINE_NOT_CACHED';
          throw offlineErr;
        }
        throw primaryErr;
      }
    }

    this._rememberClip(cacheKey, bytes);
    return bytes;
  }

  async _rangeFetch(fetchFn, url, offset, length) {
    const end = offset + length - 1;
    const controller = new AbortController();
    const res = await fetchFn(url, {
      headers: { Range: `bytes=${offset}-${end}` },
      signal: controller.signal,
    });

    if (res.status === 200) {
      const contentLen = Number(res.headers?.get?.('content-length') || 0);
      if (contentLen > length * 2 || contentLen === 0) {
        controller.abort();
        throw new Error('Server does not support HTTP Range requests for audio packs');
      }
    } else if (res.status !== 206) {
      const err = new Error(res.status === 404 ? 'PACK_MISSING' : `HTTP ${res.status}`);
      err.code = res.status === 404 ? 'PACK_MISSING' : 'HTTP_ERROR';
      throw err;
    }

    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.byteLength !== length) {
      throw new Error(`Unexpected audio clip length ${bytes.byteLength} (expected ${length})`);
    }
    return bytes;
  }

  _rememberClip(cacheKey, bytes) {
    if (this.memoryCache.size > 150) {
      const oldest = this.memoryCache.keys().next().value;
      this.memoryCache.delete(oldest);
    }
    this.memoryCache.set(cacheKey, bytes);
  }

  async _decodeToAudioBuffer(bytes) {
    this.unlock();
    if (!this.audioCtx) {
      throw new Error('Web Audio API unavailable');
    }

    if (this.nativeOggSupported !== false) {
      try {
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const decoded = await this.audioCtx.decodeAudioData(copy);
        this.nativeOggSupported = true;
        return decoded;
      } catch {
        this.nativeOggSupported = false;
      }
    }

    const mod = window['ogg-opus-decoder'];
    if (!mod || !mod.OggOpusDecoder) {
      throw new Error('Ogg Opus decoder unavailable');
    }
    if (!this.opusDecoder) {
      this.opusDecoder = new mod.OggOpusDecoder();
      await this.opusDecoder.ready;
    }
    const { channelData, samplesDecoded, sampleRate } = await this.opusDecoder.decodeFile(bytes);
    await this.opusDecoder.reset();
    if (!samplesDecoded || !channelData || channelData.length === 0) {
      throw new Error('Decoded empty audio clip');
    }
    const audioBuffer = this.audioCtx.createBuffer(channelData.length, samplesDecoded, sampleRate);
    for (let ch = 0; ch < channelData.length; ch++) {
      audioBuffer.copyToChannel(channelData[ch], ch);
    }
    return audioBuffer;
  }

  async playWord({ surah, ayah, word1Based, verseTokens }) {
    this.unlock();
    const seq = ++this.playSeq;
    const mapping = wordAudioMappingForVerse(surah, ayah, verseTokens);
    if (!mapping) {
      throw new Error('Word audio alignment not verified');
    }
    const clipWord = mapping.clipFor(word1Based);
    const expectedWords = mapping.clipCount;
    const isGrouped = mapping.isGrouped(word1Based);

    const { clips, verseCounts } = await this.ensureIndex();
    const id = `${pad3(surah)}_${pad3(ayah)}_${pad3(clipWord)}`;
    const verseKey = id.slice(0, 7);
    const clip = clips.get(id);
    if (!clip || verseCounts.get(verseKey) !== expectedWords) {
      throw new Error('Word audio alignment not verified');
    }

    const bytes = await this.fetchClipBytes({ surah, id, clip });
    if (seq !== this.playSeq) return { isGrouped, cancelled: true };

    const audioBuffer = await this._decodeToAudioBuffer(bytes);
    if (seq !== this.playSeq) return { isGrouped, cancelled: true };

    if (this.activeSource) {
      try {
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // Ignore
      }
      this.activeSource = null;
    }

    const source = this.audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.audioCtx.destination);
    this.activeSource = source;
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }

    await new Promise((resolve) => {
      source.onended = () => {
        if (this.activeSource === source) this.activeSource = null;
        resolve();
      };
      source.start(0);
    });

    return { isGrouped, cancelled: seq !== this.playSeq };
  }
}