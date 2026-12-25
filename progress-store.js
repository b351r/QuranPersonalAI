export const SurahCompletionStatus = {
  NONE: 'none',
  IN_PROGRESS: 'inProgress',
  COMPLETED: 'completed',
};

const PROGRESS_KEY = 'quranpersonalai_surah_words_v1';
const LAST_SURAH_KEY = 'quranpersonalai_last_surah_v1';
const APPEARANCE_KEY = 'quranpersonalai_appearance_v1';
const LANGUAGE_KEY = 'quranpersonalai_language_v1';
const TRACK_ON_TAP_KEY = 'quranpersonalai_track_on_tap_v1';
const HIFZ_PACING_KEY = 'quranpersonalai_hifz_pacing_v1';
const REMINDER_KEY = 'quranpersonalai_reminder_v1';
const CHECKPOINTS_KEY = 'quranpersonalai_checkpoints_v1';
const KEEP_SCREEN_ON_KEY = 'quranpersonalai_keep_screen_on_v1';
const MAX_CHECKPOINTS = 50;
const MAX_CHECKPOINT_NAME_LEN = 80;

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
  };
}

function sanitizeTime(value) {
  return (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    ? value
    : '20:00';
}

function sanitizeCheckpointName(value) {
  return typeof value === 'string'
    ? value.trim().slice(0, MAX_CHECKPOINT_NAME_LEN)
    : '';
}

export class SurahProgressStore {
  constructor(storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : createMemoryStorage()) {
    this.storage = storage;
    this.wordsBySurah = new Map();
    this.lastSurah = 1;
  }

  load() {
    this.wordsBySurah.clear();
    try {
      const raw = this.storage.getItem(PROGRESS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const [key, val] of Object.entries(parsed)) {
            const s = Number(key);
            const w = Number(val);
            if (Number.isInteger(s) && s >= 1 && s <= 114 && Number.isFinite(w) && w > 0) {
              this.wordsBySurah.set(s, Math.floor(w));
            }
          }
        }
      }
    } catch { /* Ignore corrupt payloads */ }

    try {
      const last = Number(this.storage.getItem(LAST_SURAH_KEY));
      if (Number.isInteger(last) && last >= 1 && last <= 114) this.lastSurah = last;
    } catch {
      this.lastSurah = 1;
    }
  }

  _persistMap() {
    const obj = {};
    for (const [surah, words] of this.wordsBySurah.entries()) obj[String(surah)] = words;
    this.storage.setItem(PROGRESS_KEY, JSON.stringify(obj));
  }

  wordsFor(surah) {
    return (surah < 1 || surah > 114) ? 0 : (this.wordsBySurah.get(surah) ?? 0);
  }

  statusFor(surah, totalWords = 0) {
    const done = this.wordsFor(surah);
    if (done <= 0) return SurahCompletionStatus.NONE;
    if (totalWords > 0 && done >= totalWords) return SurahCompletionStatus.COMPLETED;
    return SurahCompletionStatus.IN_PROGRESS;
  }

  setLastSurah(surah) {
    if (surah < 1 || surah > 114) return;
    this.lastSurah = surah;
    this.storage.setItem(LAST_SURAH_KEY, String(surah));
  }

  saveSurahWord(surah, word, totalWords, updateLastSurah = true) {
    if (surah < 1 || surah > 114) return;
    const max = totalWords > 0 ? totalWords : word;
    const clamped = Math.max(0, Math.min(Math.floor(word), max));
    if (clamped <= 0) this.wordsBySurah.delete(surah);
    else this.wordsBySurah.set(surah, clamped);
    if (updateLastSurah) this.setLastSurah(surah);
    this._persistMap();
  }

  resetSurah(surah) {
    if (surah < 1 || surah > 114) return;
    this.wordsBySurah.delete(surah);
    this._persistMap();
  }

  resetAll() {
    this.wordsBySurah.clear();
    this.lastSurah = 1;
    this.storage.setItem(PROGRESS_KEY, '{}');
    this.storage.setItem(LAST_SURAH_KEY, '1');
  }

  loadAppearance() {
    try {
      const raw = this.storage.getItem(APPEARANCE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const font = Number(parsed?.fontSize);
        return {
          dark: Boolean(parsed?.dark),
          fontSize: Number.isFinite(font) ? Math.max(24, Math.min(64, font)) : 34,
        };
      }
    } catch { /* Fallback defaults */ }
    return { dark: false, fontSize: 34 };
  }

  saveAppearance(dark, fontSize) {
    const safeFont = Math.max(24, Math.min(64, Number(fontSize) || 34));
    this.storage.setItem(APPEARANCE_KEY, JSON.stringify({ dark: Boolean(dark), fontSize: safeFont }));
  }

  loadLanguage(fallback = 'en') {
    return this.storage.getItem(LANGUAGE_KEY) || fallback;
  }

  saveLanguage(lang) {
    this.storage.setItem(LANGUAGE_KEY, lang);
  }

  loadTrackOnTap() {
    const raw = this.storage.getItem(TRACK_ON_TAP_KEY);
    return raw === null ? true : raw === 'true';
  }

  saveTrackOnTap(enabled) {
    this.storage.setItem(TRACK_ON_TAP_KEY, enabled ? 'true' : 'false');
  }

  loadKeepScreenOn() {
    const raw = this.storage.getItem(KEEP_SCREEN_ON_KEY);
    return raw === null ? true : raw === 'true';
  }

  saveKeepScreenOn(enabled) {
    this.storage.setItem(KEEP_SCREEN_ON_KEY, enabled ? 'true' : 'false');
  }

  loadHifzPacing() {
    return this.storage.getItem(HIFZ_PACING_KEY) === 'fast' ? 'fast' : 'normal';
  }

  saveHifzPacing(pacing) {
    this.storage.setItem(HIFZ_PACING_KEY, pacing === 'fast' ? 'fast' : 'normal');
  }

  loadReminder() {
    try {
      const raw = this.storage.getItem(REMINDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          enabled: Boolean(parsed?.enabled),
          time: sanitizeTime(parsed?.time),
          lastNotifiedDate: typeof parsed?.lastNotifiedDate === 'string' ? parsed.lastNotifiedDate : '',
        };
      }
    } catch { /* Ignore */ }
    return { enabled: false, time: '20:00', lastNotifiedDate: '' };
  }

  saveReminder({ enabled, time, lastNotifiedDate = '' }) {
    const next = {
      enabled: Boolean(enabled),
      time: sanitizeTime(time),
      lastNotifiedDate: typeof lastNotifiedDate === 'string' ? lastNotifiedDate : '',
    };
    this.storage.setItem(REMINDER_KEY, JSON.stringify(next));
    return next;
  }

  loadCheckpoints() {
    try {
      const raw = this.storage.getItem(CHECKPOINTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((cp) => (
          cp &&
          Number.isInteger(Number(cp.surah)) && Number(cp.surah) >= 1 && Number(cp.surah) <= 114 &&
          Number.isInteger(Number(cp.ayah)) && Number(cp.ayah) >= 1 &&
          Number.isInteger(Number(cp.globalIndex)) && Number(cp.globalIndex) >= 0
        ))
        .map((cp) => ({
          id: String(cp.id || `cp_${cp.surah}_${cp.globalIndex}_${cp.timestamp || 0}`),
          surah: Number(cp.surah),
          ayah: Number(cp.ayah),
          wordInAyah: Number.isInteger(Number(cp.wordInAyah)) ? Number(cp.wordInAyah) : 0,
          globalIndex: Number(cp.globalIndex),
          page: Number.isInteger(Number(cp.page)) && Number(cp.page) >= 0 ? Number(cp.page) : 0,
          wordText: typeof cp.wordText === 'string' ? cp.wordText : '',
          name: sanitizeCheckpointName(cp.name),
          timestamp: Number.isFinite(Number(cp.timestamp)) ? Number(cp.timestamp) : Date.now(),
        }))
        .sort((a, b) => b.timestamp - a.timestamp);
    } catch {
      return [];
    }
  }

  getCheckpointAt(surah, globalIndex) {
    const s = Math.floor(Number(surah));
    const g = Math.floor(Number(globalIndex));
    return this.loadCheckpoints().find((cp) => cp.surah === s && cp.globalIndex === g) || null;
  }

  saveCheckpoint({ surah, ayah, wordInAyah = 0, globalIndex, page = 0, wordText = '', name, timestamp = Date.now() }) {
    const s = Math.floor(Number(surah));
    const a = Math.floor(Number(ayah));
    const g = Math.floor(Number(globalIndex));
    if (!Number.isInteger(s) || s < 1 || s > 114 || !Number.isInteger(a) || a < 1 || !Number.isInteger(g) || g < 0) {
      throw new RangeError('Invalid checkpoint coordinates');
    }
    const ts = Number.isFinite(Number(timestamp)) ? Number(timestamp) : Date.now();
    const current = this.loadCheckpoints();
    const prev = current.find((cp) => cp.surah === s && cp.globalIndex === g) || null;
    const existing = current.filter((cp) => !(cp.surah === s && cp.globalIndex === g));
    const cleanName = name === undefined
      ? (prev ? prev.name : '')
      : sanitizeCheckpointName(name);
    const entry = {
      id: prev ? prev.id : `cp_${s}_${g}_${ts}`,
      surah: s,
      ayah: a,
      wordInAyah: Math.max(0, Math.floor(Number(wordInAyah) || 0)),
      globalIndex: g,
      page: Math.max(0, Math.floor(Number(page) || 0)),
      wordText: String(wordText || ''),
      name: cleanName,
      timestamp: ts,
    };
    const next = [entry, ...existing]
      .sort((x, y) => y.timestamp - x.timestamp)
      .slice(0, MAX_CHECKPOINTS);
    this.storage.setItem(CHECKPOINTS_KEY, JSON.stringify(next));
    return entry;
  }

  renameCheckpoint(id, newName) {
    const list = this.loadCheckpoints();
    const idx = list.findIndex((cp) => cp.id === id);
    if (idx === -1) return null;
    const updated = {
      ...list[idx],
      name: sanitizeCheckpointName(newName),
    };
    list[idx] = updated;
    this.storage.setItem(CHECKPOINTS_KEY, JSON.stringify(list));
    return updated;
  }

  deleteCheckpoint(id) {
    const next = this.loadCheckpoints().filter((cp) => cp.id !== id);
    this.storage.setItem(CHECKPOINTS_KEY, JSON.stringify(next));
    return next;
  }

  getLatestCheckpoint() {
    const list = this.loadCheckpoints();
    return list.length > 0 ? list[0] : null;
  }

  clearCheckpoints() {
    this.storage.setItem(CHECKPOINTS_KEY, '[]');
  }
}