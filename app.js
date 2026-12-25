import { supportedLanguages, supportedLanguage, isRtlLanguage, tr } from './ui-strings.js';
import {
  ayahCounts,
  forHafsDisplay,
  rareHafsSignForWord,
  parseQuranText,
  toArabicIndic,
  tokens,
  wordAudioMappingForVerse,
} from './quran-parser.js';
import { SurahCompletionStatus, SurahProgressStore } from './progress-store.js';
import { WordAudioPlayer, formatBytes, surahPackByteSize } from './audio-player.js';
import { RecitationTracker, HifzPacing } from './recitation-tracker.js';
import { isReminderDueNow, localDateKey, downloadReminderIcs } from './reminder.js';

const PAGE_SIZE = 8;
const LONG_PRESS_MS = 500;

const store = new SurahProgressStore();
store.load();

const audioPlayer = new WordAudioPlayer();

const state = {
  screen: 'home',
  language: supportedLanguage(store.loadLanguage(navigator.language)),
  appearance: store.loadAppearance(),
  trackOnTap: store.loadTrackOnTap(),
  keepScreenOn: store.loadKeepScreenOn(),
  manualStartIndex: null,
  surah: store.lastSurah || 1,
  page: 0,
  surahs: [],
  corpus: null,
  totalWordsBySurah: new Map(),
  activeWordGlobalIndex: null,
  retryWordGlobalIndex: null,
  listening: false,
  hifzMode: false,
  hifzPacing: store.loadHifzPacing(),
  hifzDetecting: false,
  hifzDetectedAyah: null,
  hifzRevealed: new Set(),
  fullscreen: false,
  reminder: store.loadReminder(),
  reminderBannerVisible: false,
  checkpoints: store.loadCheckpoints(),
  cachedSurahs: new Set(),
  cachedSurahBytes: new Map(),
  cachedTotalBytes: 0,
  downloadingSurah: null,
  downloadProgress: 0,
  statusMessage: '',
  deferredInstallPrompt: null,
  toastTimer: null,
};

const els = {
  backBtn: document.getElementById('backBtn'),
  headerTitle: document.getElementById('headerTitle'),
  headerActions: document.getElementById('headerActions'),
  mainContent: document.getElementById('mainContent'),
  toast: document.getElementById('toast'),
  modalRoot: document.getElementById('modalRoot'),
  floatingFullscreenBar: document.getElementById('floatingFullscreenBar'),
  floatingMicDot: document.getElementById('floatingMicDot'),
  exitFullscreenBtn: document.getElementById('exitFullscreenBtn'),
};

const readDom = {
  wordButtons: new Map(),
  statusLine: null,
  progressText: null,
  statusBadge: null,
};

function t(key, args = []) {
  return tr(state.language, key, args);
}

function getSurahWords(surahNum) {
  return state.corpus ? state.corpus.surahWordTokens(surahNum) : [];
}

function surahMeta(surahNum) {
  return state.surahs[surahNum - 1] || {
    surah: surahNum,
    nameEn: `${t('surah')} ${surahNum}`,
    nameAr: '',
    ayahs: ayahCounts[surahNum - 1] || 0,
  };
}

function surahLabel(surahNum) {
  const m = surahMeta(surahNum);
  return m.nameAr ? `${m.surah}. ${m.nameEn} · ${m.nameAr}` : `${m.surah}. ${m.nameEn}`;
}

function surahTotalWords(surahNum) {
  return state.totalWordsBySurah.get(surahNum) || 0;
}

function statusFor(surahNum) {
  return store.statusFor(surahNum, surahTotalWords(surahNum));
}

function completedSurahCount() {
  let count = 0;
  for (let s = 1; s <= 114; s++) {
    if (statusFor(s) === SurahCompletionStatus.COMPLETED) count++;
  }
  return count;
}

function isIosSafari() {
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  return isIos && !standalone;
}

function showToast(message) {
  if (!message) return;
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 3400);
}

function applyThemeAndDirection() {
  document.documentElement.dataset.theme = state.appearance.dark ? 'dark' : 'light';
  document.documentElement.lang = state.language;
  document.documentElement.dir = isRtlLanguage(state.language) ? 'rtl' : 'ltr';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', state.appearance.dark ? '#1a211d' : '#166b55');
  }
}

/* ---------------- Full Screen Mode (Desktop + iOS Safari Fallback) ---------------- */

function syncFullscreenUi() {
  const active = Boolean(state.fullscreen && state.screen === 'read');
  document.body.classList.toggle('immersive-fullscreen', active);
  if (els.floatingFullscreenBar) els.floatingFullscreenBar.classList.toggle('hidden', !active);
  if (els.floatingMicDot) els.floatingMicDot.classList.toggle('hidden', !state.listening);
  if (els.exitFullscreenBtn) {
    els.exitFullscreenBtn.setAttribute('aria-label', t('exitFullScreen'));
    els.exitFullscreenBtn.title = t('exitFullScreen');
  }
}

async function enterFullscreen() {
  state.fullscreen = true;
  syncFullscreenUi();
  const root = document.documentElement;
  const req = root.requestFullscreen || root.webkitRequestFullscreen;
  if (typeof req === 'function') {
    try { await req.call(root); } catch { /* iOS Safari / PWA CSS fallback */ }
  }
}

async function exitFullscreen() {
  state.fullscreen = false;
  syncFullscreenUi();
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (fsEl) {
    const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
    if (typeof exitFn === 'function') {
      try { await exitFn.call(document); } catch { /* Ignore */ }
    }
  }
}

function toggleFullscreen() {
  if (state.fullscreen) exitFullscreen();
  else enterFullscreen();
}

function handleNativeFullscreenChange() {
  const nativeEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (!nativeEl && state.fullscreen) {
    state.fullscreen = false;
    syncFullscreenUi();
  }
}

document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleNativeFullscreenChange);
if (els.exitFullscreenBtn) {
  els.exitFullscreenBtn.addEventListener('click', () => exitFullscreen());
}

/* ---------------- In-Place Fast DOM Sync (Zero-Lag Hifz) ---------------- */

function isWordHiddenInHifz(globalIndex, doneWords) {
  if (!state.hifzMode) return false;
  if (state.hifzRevealed.has(globalIndex)) return false;
  if (state.listening) return true;
  return globalIndex >= doneWords;
}

function syncWordDomInPlace({
  prevActive = null,
  nextActive = null,
  prevRetry = null,
  nextRetry = null,
  revealedIndex = null,
  doneWords = 0,
  totalWords = 0,
}) {
  const touched = new Set();
  for (const idx of [prevActive, nextActive, prevRetry, nextRetry, revealedIndex]) {
    if (idx !== null && idx !== undefined) touched.add(idx);
  }
  for (const idx of touched) {
    const btn = readDom.wordButtons.get(idx);
    if (!btn) continue;
    btn.classList.toggle('done', state.hifzMode ? state.hifzRevealed.has(idx) : (idx < doneWords && idx < (state.activeWordGlobalIndex ?? doneWords)));
    btn.classList.toggle('active', idx === nextActive);
    btn.classList.toggle('retry', idx === nextRetry);
    btn.classList.toggle('hifz-hidden', isWordHiddenInHifz(idx, doneWords));
  }
  if (readDom.statusLine) readDom.statusLine.textContent = state.statusMessage || t('tapWordHint');
  if (readDom.progressText) readDom.progressText.textContent = t('wordsProgress', [doneWords, totalWords]);
  if (readDom.statusBadge) {
    const st = statusFor(state.surah);
    if (st === SurahCompletionStatus.NONE) {
      readDom.statusBadge.className = 'status-badge hidden';
    } else {
      readDom.statusBadge.className = `status-badge ${st}`;
      readDom.statusBadge.textContent = t(
        st === SurahCompletionStatus.COMPLETED ? 'statusCompleted' : 'statusInProgress'
      );
    }
  }
  if (els.floatingMicDot) els.floatingMicDot.classList.toggle('hidden', !state.listening);
}

/* ---------------- AI Recitation Tracker + Auto-Detect Ayah ---------------- */

/* ---------------- Rare Hafs Sign Overlay (Zero Dotted Circle) ---------------- */

function createQuranWordContent(rawText) {
  const display = forHafsDisplay(rawText);
  const sign = rareHafsSignForWord(rawText);
  if (!sign) return document.createTextNode(display);

  const wrap = document.createElement('span');
  wrap.className = 'hafs-rare-word';
  wrap.dataset.hafsSign = sign;

  const textSpan = document.createElement('span');
  textSpan.className = 'hafs-rare-text';
  textSpan.textContent = display;
  wrap.appendChild(textSpan);

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'hafs-sign-svg');
  svg.setAttribute('viewBox', '0 0 10 10');
  svg.setAttribute('aria-hidden', 'true');

  if (sign === 'ishmam') {
    const poly = document.createElementNS(svgNS, 'polygon');
    poly.setAttribute('points', '5,0.8 9.2,5 5,9.2 0.8,5');
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', 'currentColor');
    poly.setAttribute('stroke-width', '1.6');
    svg.appendChild(poly);
  } else if (sign === 'imalah') {
    const poly = document.createElementNS(svgNS, 'polygon');
    poly.setAttribute('points', '5,1.1 8.9,5 5,8.9 1.1,5');
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', 'currentColor');
    poly.setAttribute('stroke-width', '1.6');
    svg.appendChild(poly);
  } else {
    const dot = document.createElementNS(svgNS, 'circle');
    dot.setAttribute('cx', '5');
    dot.setAttribute('cy', '5');
    dot.setAttribute('r', '3.5');
    dot.setAttribute('fill', 'currentColor');
    svg.appendChild(dot);
  }
  wrap.appendChild(svg);
  return wrap;
}

function scrollToWord(globalIndex) {
  requestAnimationFrame(() => {
    const el = readDom.wordButtons.get(globalIndex);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });
}

/* ---------------- Screen Wake Lock API (Keep Screen On) ---------------- */

let wakeLockSentinel = null;
let wakeLockRequestSeq = 0;

async function acquireWakeLock() {
  if (!state.keepScreenOn || state.screen !== 'read') return;
  if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') return;
  if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
  if (wakeLockSentinel && !wakeLockSentinel.released) return;

  const seq = ++wakeLockRequestSeq;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    const stillNeeded = seq === wakeLockRequestSeq
      && state.keepScreenOn
      && state.screen === 'read'
      && (!document.visibilityState || document.visibilityState === 'visible');
    if (!stillNeeded) {
      sentinel.release().catch(() => {});
      return;
    }
    wakeLockSentinel = sentinel;
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
    });
  } catch {
    // Graceful no-op on unsupported browsers or OS power restrictions
  }
}

async function releaseWakeLock() {
  wakeLockRequestSeq++;
  if (!wakeLockSentinel) return;
  const current = wakeLockSentinel;
  wakeLockSentinel = null;
  try {
    await current.release();
  } catch {
    // Ignore
  }
}

function syncWakeLock() {
  if (state.screen === 'read' && state.keepScreenOn) acquireWakeLock();
  else releaseWakeLock();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') syncWakeLock();
  else releaseWakeLock();
});

const recitationTracker = new RecitationTracker({
  onAyahDetected: ({ ayah, startIndex }) => {
    state.hifzDetecting = false;
    state.hifzDetectedAyah = ayah;
    state.page = Math.floor((ayah - 1) / PAGE_SIZE);
    state.activeWordGlobalIndex = startIndex;
    state.retryWordGlobalIndex = null;
    state.statusMessage = t('hifzAyahLocked', [ayah]);
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },
  onAdvance: ({ wordIndex, nextIndex, completed }) => {
    const surah = state.surah;
    const total = surahTotalWords(surah);
    const saved = Math.max(store.wordsFor(surah), wordIndex + 1);
    store.saveSurahWord(surah, saved, total, true);
    if (state.hifzMode) state.hifzRevealed.add(wordIndex);
    state.manualStartIndex = null;

    const prevActive = state.activeWordGlobalIndex;
    const prevRetry = state.retryWordGlobalIndex;
    state.retryWordGlobalIndex = null;
    state.activeWordGlobalIndex = completed ? wordIndex : nextIndex;

    if (completed) {
      state.statusMessage = t('micCompleted');
      showToast(t('micCompleted'));
      render();
      return;
    }

    const allWords = getSurahWords(surah);
    const nextWord = allWords[nextIndex];
    if (nextWord) {
      const targetPage = Math.floor((nextWord.ayah - 1) / PAGE_SIZE);
      state.statusMessage = state.hifzMode
        ? `${t('hifzAyahLocked', [nextWord.ayah])} · ${t('wordsProgress', [saved, total])}`
        : t('micListening', [forHafsDisplay(nextWord.text)]);
      if (targetPage !== state.page) {
        state.page = targetPage;
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }

    syncWordDomInPlace({
      prevActive,
      nextActive: state.activeWordGlobalIndex,
      prevRetry,
      nextRetry: null,
      revealedIndex: wordIndex,
      doneWords: saved,
      totalWords: total,
    });
  },
  onRetry: ({ expectedWord }) => {
    const prevActive = state.activeWordGlobalIndex;
    const prevRetry = state.retryWordGlobalIndex;
    state.retryWordGlobalIndex = expectedWord.globalIndex;
    state.activeWordGlobalIndex = expectedWord.globalIndex;
    state.statusMessage = state.hifzMode
      ? t('micRetryWord', ['…'])
      : t('micRetryWord', [forHafsDisplay(expectedWord.text)]);
    syncWordDomInPlace({
      prevActive,
      nextActive: state.activeWordGlobalIndex,
      prevRetry,
      nextRetry: state.retryWordGlobalIndex,
      doneWords: store.wordsFor(state.surah),
      totalWords: surahTotalWords(state.surah),
    });
  },
  onStateChange: ({ listening, detectingAyah, blocked, expectedWord }) => {
    const wasListening = state.listening;
    const wasDetecting = state.hifzDetecting;
    state.listening = listening;
    state.hifzDetecting = Boolean(detectingAyah);

    if (listening && detectingAyah) {
      state.statusMessage = t('hifzDetecting');
    } else if (listening && expectedWord) {
      const prevActive = state.activeWordGlobalIndex;
      const prevRetry = state.retryWordGlobalIndex;
      state.activeWordGlobalIndex = expectedWord.globalIndex;
      if (!blocked) {
        state.retryWordGlobalIndex = null;
        if (!state.hifzMode) state.statusMessage = t('micListening', [forHafsDisplay(expectedWord.text)]);
      }
      if (wasListening === listening && wasDetecting === state.hifzDetecting) {
        syncWordDomInPlace({
          prevActive,
          nextActive: state.activeWordGlobalIndex,
          prevRetry,
          nextRetry: state.retryWordGlobalIndex,
          doneWords: store.wordsFor(state.surah),
          totalWords: surahTotalWords(state.surah),
        });
        return;
      }
    } else if (!listening) {
      state.retryWordGlobalIndex = null;
      state.hifzDetecting = false;
    }
    syncFullscreenUi();
    render();
  },
  onError: (code) => {
    state.listening = false;
    state.hifzDetecting = false;
    const msg = code === 'HTTPS_REQUIRED'
      ? t('micHttpsRequired')
      : code === 'PERMISSION_DENIED'
        ? t('micPermissionDenied')
        : t('micUnsupported');
    state.statusMessage = msg;
    showToast(msg);
    syncFullscreenUi();
    render();
  },
});

function startRecitation({ forceStartIndex = null, autoDetectAyah = false } = {}) {
  if (!state.corpus) return;
  audioPlayer.stop();
  const allWords = getSurahWords(state.surah);
  if (allWords.length === 0) return;

  const total = allWords.length;
  const saved = store.wordsFor(state.surah);
  const startAt = forceStartIndex !== null
    ? Math.max(0, Math.min(total - 1, forceStartIndex))
    : (state.retryWordGlobalIndex ?? (saved < total ? saved : 0));

  state.manualStartIndex = null;
  if (!autoDetectAyah && allWords[startAt]) {
    state.page = Math.floor((allWords[startAt].ayah - 1) / PAGE_SIZE);
    state.activeWordGlobalIndex = startAt;
  }
  recitationTracker.start(allWords, startAt, { pacing: state.hifzPacing, autoDetectAyah });
}

function toggleAiMicrophone() {
  if (state.listening) {
    recitationTracker.stop();
    state.listening = false;
    state.hifzDetecting = false;
    state.retryWordGlobalIndex = null;
    state.statusMessage = t('tapWordHint');
    syncFullscreenUi();
    render();
    return;
  }
  if (state.hifzMode) {
    if (state.manualStartIndex !== null) {
      const targetIdx = state.manualStartIndex;
      const allWords = getSurahWords(state.surah);
      state.hifzRevealed.clear();
      state.hifzDetecting = false;
      state.hifzDetectedAyah = allWords[targetIdx]?.ayah ?? null;
      startRecitation({ forceStartIndex: targetIdx, autoDetectAyah: false });
      render();
      scrollToWord(targetIdx);
      return;
    }
    state.hifzRevealed.clear();
    state.hifzDetectedAyah = null;
    startRecitation({ autoDetectAyah: true });
  } else {
    startRecitation({ forceStartIndex: state.manualStartIndex, autoDetectAyah: false });
  }
}

function repeatFromDetectedAyah(ayahNum) {
  if (!state.corpus) return;
  const allWords = getSurahWords(state.surah);
  const firstWord = allWords.find((w) => w.ayah === ayahNum);
  if (!firstWord) return;
  state.hifzRevealed.clear();
  state.hifzDetectedAyah = ayahNum;
  state.retryWordGlobalIndex = null;
  state.activeWordGlobalIndex = firstWord.globalIndex;
  state.page = Math.floor((ayahNum - 1) / PAGE_SIZE);
  startRecitation({ forceStartIndex: firstWord.globalIndex, autoDetectAyah: false });
  render();
}

/* ---------------- Daily Reading Reminder (Client-Side) ---------------- */

function checkDailyReminder() {
  if (!isReminderDueNow(state.reminder)) return;
  state.reminderBannerVisible = true;
  state.reminder = store.saveReminder({ ...state.reminder, lastNotifiedDate: localDateKey() });
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(t('appName'), {
        body: t('reminderBanner', [state.reminder.time]),
        icon: './icons/icon-192.png',
      });
    } catch { /* Ignore */ }
  }
  if (state.screen === 'home' || state.screen === 'read') render();
}

function renderReminderBannerIfVisible(container) {
  if (!state.reminderBannerVisible) return;
  const banner = document.createElement('div');
  banner.className = 'reminder-banner';
  const meta = document.createElement('div');
  meta.className = 'banner-meta';
  const title = document.createElement('div');
  title.className = 'banner-title';
  title.textContent = t('reminderTitle');
  const sub = document.createElement('div');
  sub.className = 'banner-sub';
  sub.textContent = t('reminderBanner', [state.reminder.time]);
  meta.append(title, sub);

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'btn btn-outline btn-sm';
  dismissBtn.textContent = t('reminderDismiss');
  dismissBtn.addEventListener('click', () => {
    state.reminderBannerVisible = false;
    render();
  });
  banner.append(meta, dismissBtn);
  container.appendChild(banner);
}

/* ---------------- Per-Surah Offline Audio Cache ---------------- */

async function refreshAudioCacheState() {
  const { surahs, totalBytes } = await audioPlayer.getCachedSurahs();
  state.cachedSurahs = new Set(surahs.map((s) => s.surah));
  state.cachedSurahBytes = new Map(surahs.map((s) => [s.surah, s.bytes]));
  state.cachedTotalBytes = totalBytes;
}

async function handleDownloadSurahAudio(surahNum, onUiUpdate) {
  if (state.downloadingSurah !== null) return;
  state.downloadingSurah = surahNum;
  state.downloadProgress = 0;
  onUiUpdate?.();
  try {
    await audioPlayer.downloadSurahAudio(surahNum, {
      onProgress: ({ ratio }) => {
        const pct = Math.round(ratio * 100);
        if (pct !== state.downloadProgress) {
          state.downloadProgress = pct;
          onUiUpdate?.();
        }
      },
    });
    await refreshAudioCacheState();
    showToast(t('surahAudioDownloadedToast', [surahNum]));
  } catch (err) {
    showToast(t('audioDownloadFailed', [err?.message || 'Error']));
  } finally {
    state.downloadingSurah = null;
    state.downloadProgress = 0;
    onUiUpdate?.();
  }
}

async function handleDeleteSurahAudio(surahNum, onUiUpdate) {
  audioPlayer.stop();
  await audioPlayer.deleteSurahAudio(surahNum);
  await refreshAudioCacheState();
  showToast(t('surahAudioDeletedToast', [surahNum]));
  onUiUpdate?.();
}

/* ---------------- Modal System ---------------- */

function closeModal() {
  els.modalRoot.classList.add('hidden');
  els.modalRoot.innerHTML = '';
}

function openModal(titleText, buildBody) {
  els.modalRoot.innerHTML = '';
  const sheet = document.createElement('div');
  sheet.className = 'modal-sheet';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const title = document.createElement('h2');
  title.className = 'modal-title';
  title.textContent = titleText;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.setAttribute('aria-label', t('close'));
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', closeModal);
  header.append(title, closeBtn);

  const body = document.createElement('div');
  body.className = 'modal-body';
  buildBody(body);

  sheet.append(header, body);
  els.modalRoot.appendChild(sheet);
  els.modalRoot.classList.remove('hidden');
}

els.modalRoot.addEventListener('click', (e) => {
  if (e.target === els.modalRoot) closeModal();
});

/* ---------------- Manual Save Checkpoints (Long-Press) ---------------- */

function openSaveCheckpointModal(wordObj) {
  const m = surahMeta(wordObj.surah);
  const label = `${m.surah}. ${m.nameEn}`;
  const defaultPlaceholder = `${m.nameEn} \u00B7 ${t('hifzAyahLocked', [wordObj.ayah])}`;
  const existingCp = store.getCheckpointAt(wordObj.surah, wordObj.globalIndex);

  openModal(t('saveCheckpointHere'), (body) => {
    const preview = document.createElement('div');
    preview.className = 'checkpoint-preview-word';
    preview.appendChild(createQuranWordContent(wordObj.text));

    const p = document.createElement('p');
    p.style.margin = '4px 0';
    p.textContent = existingCp
      ? t('checkpointEditPrompt', [label, wordObj.ayah])
      : t('checkpointPrompt', [label, wordObj.ayah]);

    const fieldLabel = document.createElement('label');
    fieldLabel.className = 'checkpoint-field-label';
    fieldLabel.textContent = t('checkpointNameLabel');

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'checkpoint-name-input';
    nameInput.maxLength = 80;
    nameInput.placeholder = defaultPlaceholder;
    nameInput.value = existingCp ? (existingCp.name || '') : '';
    fieldLabel.appendChild(nameInput);

    const doSave = () => {
      store.saveCheckpoint({
        surah: wordObj.surah,
        ayah: wordObj.ayah,
        wordInAyah: wordObj.wordInAyah,
        globalIndex: wordObj.globalIndex,
        page: Math.floor((wordObj.ayah - 1) / PAGE_SIZE),
        wordText: wordObj.text,
        name: nameInput.value,
      });
      state.checkpoints = store.loadCheckpoints();
      closeModal();
      render();
      const savedName = nameInput.value.trim();
      showToast(t('checkpointSaved', [savedName || label, wordObj.ayah]));
    };

    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        doSave();
      }
    });

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;align-items:center;margin-top:8px';

    if (existingCp) {
      const delHere = document.createElement('button');
      delHere.type = 'button';
      delHere.className = 'btn btn-danger-sm btn-sm';
      delHere.style.marginInlineEnd = 'auto';
      delHere.textContent = t('checkpointDeleteHere');
      delHere.addEventListener('click', () => {
        store.deleteCheckpoint(existingCp.id);
        state.checkpoints = store.loadCheckpoints();
        closeModal();
        render();
        showToast(t('checkpointDeleted'));
      });
      row.appendChild(delHere);
    }

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-outline';
    cancel.textContent = t('cancel');
    cancel.addEventListener('click', closeModal);

    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'btn btn-primary';
    confirm.textContent = existingCp ? t('updateLabel') : t('saveLabel');
    confirm.addEventListener('click', doSave);

    row.append(cancel, confirm);
    body.append(preview, p, fieldLabel, row);
    setTimeout(() => nameInput.focus(), 40);
  });
}

function jumpToCheckpoint(cp, { startAi = false } = {}) {
  recitationTracker.stop();
  audioPlayer.stop();
  state.screen = 'read';
  state.surah = cp.surah;
  store.setLastSurah(cp.surah);

  const allWords = getSurahWords(cp.surah);
  const safeIdx = allWords.length > 0
    ? Math.max(0, Math.min(allWords.length - 1, cp.globalIndex))
    : Math.max(0, cp.globalIndex);
  const targetAyah = allWords[safeIdx]?.ayah || cp.ayah;
  const m = surahMeta(cp.surah);

  state.page = Math.floor((targetAyah - 1) / PAGE_SIZE);
  state.activeWordGlobalIndex = safeIdx;
  state.retryWordGlobalIndex = null;
  state.manualStartIndex = safeIdx;
  state.hifzDetecting = false;
  state.hifzDetectedAyah = state.hifzMode ? targetAyah : null;
  if (state.hifzMode) state.hifzRevealed.clear();

  if (startAi) {
    state.statusMessage = t('checkpointAiStarting', [m.nameEn, targetAyah]);
    render();
    scrollToWord(safeIdx);
    startRecitation({ forceStartIndex: safeIdx, autoDetectAyah: false });
  } else {
    state.statusMessage = t('checkpointOpenedSilent', [m.nameEn, targetAyah]);
    render();
    scrollToWord(safeIdx);
  }
}

function openSavedCheckpointsModal() {
  state.checkpoints = store.loadCheckpoints();
  let editingId = null;

  openModal(t('savedCheckpoints'), (body) => {
    function renderBody() {
      body.innerHTML = '';
      state.checkpoints = store.loadCheckpoints();

      if (state.screen === 'read' && state.corpus) {
        const allWords = getSurahWords(state.surah);
        const firstAyahOnPage = state.page * PAGE_SIZE + 1;
        const targetWord = (state.activeWordGlobalIndex !== null && allWords[state.activeWordGlobalIndex])
          || allWords.find((w) => w.ayah === firstAyahOnPage)
          || allWords[0];
        if (targetWord) {
          const saveHereBtn = document.createElement('button');
          saveHereBtn.type = 'button';
          saveHereBtn.className = 'btn btn-primary';
          saveHereBtn.textContent = `${t('saveCurrentCheckpoint')} (${state.surah}:${targetWord.ayah})`;
          saveHereBtn.addEventListener('click', () => {
            openSaveCheckpointModal(targetWord);
          });
          body.appendChild(saveHereBtn);
        }
      }

      if (state.checkpoints.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'surah-list-meta';
        empty.textContent = t('noCheckpoints');
        body.appendChild(empty);
        return;
      }

      for (const cp of state.checkpoints) {
        const row = document.createElement('div');
        row.className = 'checkpoint-item-v11';
        const m = surahMeta(cp.surah);
        const coordText = `${cp.surah}. ${m.nameEn} \u00B7 ${t('hifzAyahLocked', [cp.ayah])}`;
        const dateStr = new Date(cp.timestamp).toLocaleDateString();

        if (editingId === cp.id) {
          const editBox = document.createElement('div');
          editBox.className = 'checkpoint-inline-rename';

          const lbl = document.createElement('label');
          lbl.className = 'checkpoint-field-label';
          lbl.textContent = t('checkpointRenameTitle');

          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'checkpoint-name-input';
          input.maxLength = 80;
          input.placeholder = coordText;
          input.value = cp.name || '';
          lbl.appendChild(input);

          const saveRename = () => {
            store.renameCheckpoint(cp.id, input.value);
            state.checkpoints = store.loadCheckpoints();
            editingId = null;
            showToast(t('checkpointRenamed'));
            renderBody();
            render();
          };
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              saveRename();
            }
          });

          const btnRow = document.createElement('div');
          btnRow.className = 'checkpoint-actions-wrap';
          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'btn btn-primary btn-sm';
          saveBtn.textContent = t('saveLabel');
          saveBtn.addEventListener('click', saveRename);

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'btn btn-outline btn-sm';
          cancelBtn.textContent = t('cancel');
          cancelBtn.addEventListener('click', () => {
            editingId = null;
            renderBody();
          });

          btnRow.append(saveBtn, cancelBtn);
          editBox.append(lbl, btnRow);
          row.appendChild(editBox);
          body.appendChild(row);
          setTimeout(() => input.focus(), 30);
          continue;
        }

        const head = document.createElement('div');
        head.className = 'checkpoint-item-head';
        const meta = document.createElement('div');
        meta.className = 'banner-meta';

        if (cp.name) {
          const customTitle = document.createElement('div');
          customTitle.className = 'checkpoint-custom-name';
          customTitle.textContent = cp.name;
          const coordEl = document.createElement('div');
          coordEl.className = 'checkpoint-item-meta';
          coordEl.textContent = coordText;
          meta.append(customTitle, coordEl);
        } else {
          const title = document.createElement('div');
          title.className = 'banner-title';
          title.textContent = coordText;
          meta.appendChild(title);
        }

        const sub = document.createElement('div');
        sub.className = 'banner-sub';
        if (cp.wordText) {
          const wordSpan = document.createElement('span');
          wordSpan.style.fontFamily = "'QuranHafs', serif";
          wordSpan.style.fontSize = '1.15rem';
          wordSpan.setAttribute('dir', 'rtl');
          wordSpan.appendChild(createQuranWordContent(cp.wordText));
          sub.append(wordSpan, document.createTextNode(` \u00B7 ${dateStr}`));
        } else {
          sub.textContent = dateStr;
        }
        meta.appendChild(sub);
        head.appendChild(meta);

        const actions = document.createElement('div');
        actions.className = 'checkpoint-actions-wrap';

        const aiBtn = document.createElement('button');
        aiBtn.type = 'button';
        aiBtn.className = 'btn btn-primary btn-sm';
        aiBtn.textContent = t('continueWithAi');
        aiBtn.addEventListener('click', () => { closeModal(); jumpToCheckpoint(cp, { startAi: true }); });

        const silentBtn = document.createElement('button');
        silentBtn.type = 'button';
        silentBtn.className = 'btn btn-outline btn-sm';
        silentBtn.textContent = t('readSilently');
        silentBtn.addEventListener('click', () => { closeModal(); jumpToCheckpoint(cp, { startAi: false }); });

        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'btn btn-outline btn-sm';
        renameBtn.textContent = t('renameLabel');
        renameBtn.addEventListener('click', () => {
          editingId = cp.id;
          renderBody();
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger-sm btn-sm';
        delBtn.textContent = t('deleteLabel');
        delBtn.addEventListener('click', () => {
          store.deleteCheckpoint(cp.id);
          state.checkpoints = store.loadCheckpoints();
          showToast(t('checkpointDeleted'));
          renderBody();
          render();
        });

        actions.append(aiBtn, silentBtn, renameBtn, delBtn);
        row.append(head, actions);
        body.appendChild(row);
      }
    }
    renderBody();
  });
}

function attachLongPress(buttonEl, wordObj, onTap) {
  let pressTimer = null;
  let longPressed = false;
  let startX = 0;
  let startY = 0;

  const clearTimer = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  };

  buttonEl.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    longPressed = false;
    startX = e.clientX;
    startY = e.clientY;
    clearTimer();
    pressTimer = setTimeout(() => {
      longPressed = true;
      pressTimer = null;
      openSaveCheckpointModal(wordObj);
    }, LONG_PRESS_MS);
  });

  buttonEl.addEventListener('pointermove', (e) => {
    if (pressTimer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) clearTimer();
  });

  buttonEl.addEventListener('pointerup', clearTimer);
  buttonEl.addEventListener('pointercancel', clearTimer);
  buttonEl.addEventListener('pointerleave', clearTimer);
  buttonEl.addEventListener('contextmenu', (e) => e.preventDefault());

  buttonEl.addEventListener('click', (e) => {
    if (longPressed) {
      e.preventDefault();
      e.stopPropagation();
      longPressed = false;
      return;
    }
    onTap();
  });
}

/* ---------------- Surah Selection & Practice Controls Modal ---------------- */

function setFontSize(nextSize) {
  const clamped = Math.max(24, Math.min(64, Number(nextSize)));
  state.appearance.fontSize = clamped;
  store.saveAppearance(state.appearance.dark, clamped);
  render();
}

function selectSurah(surahNum) {
  recitationTracker.stop();
  audioPlayer.stop();
  state.surah = Math.max(1, Math.min(114, surahNum));
  store.setLastSurah(state.surah);
  state.activeWordGlobalIndex = null;
  state.retryWordGlobalIndex = null;
  state.manualStartIndex = null;
  state.hifzDetectedAyah = null;
  state.hifzRevealed.clear();
  state.statusMessage = '';
  if (state.corpus) {
    const words = getSurahWords(state.surah);
    const saved = store.wordsFor(state.surah);
    state.page = (saved > 0 && saved < words.length)
      ? Math.floor((words[saved].ayah - 1) / PAGE_SIZE)
      : 0;
  } else {
    state.page = 0;
  }
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openSurahPickerModal() {
  openModal(t('chooseSurah'), (body) => {
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'search-input';
    search.placeholder = t('searchSurah');
    body.appendChild(search);

    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column;gap:8px';
    body.appendChild(list);

    function renderItems(query) {
      list.innerHTML = '';
      const q = query.trim().toLowerCase();
      let matches = 0;
      for (let s = 1; s <= 114; s++) {
        const m = surahMeta(s);
        if (q && !`${s} ${m.nameEn} ${m.nameAr}`.toLowerCase().includes(q)) continue;
        matches++;
        const st = statusFor(s);
        const total = surahTotalWords(s);
        const done = store.wordsFor(s);
        const isCached = state.cachedSurahs.has(s);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `surah-list-item ${st} ${s === state.surah ? 'selected' : ''}`;

        const left = document.createElement('div');
        left.style.cssText = 'display:flex;align-items:center;gap:10px';
        const dot = document.createElement('span');
        dot.className = `status-dot ${st}`;
        const info = document.createElement('div');
        const title = document.createElement('div');
        title.style.fontWeight = '700';
        title.textContent = `${s}. ${m.nameEn}${isCached ? ' ✓' : ''}`;
        const sub = document.createElement('div');
        sub.className = 'surah-list-meta';
        sub.textContent = total > 0 && done > 0
          ? `${t('versesLabel', [m.ayahs])} · ${done}/${total}`
          : t('versesLabel', [m.ayahs]);
        info.append(title, sub);
        left.append(dot, info);

        const ar = document.createElement('span');
        ar.className = 'surah-ar';
        ar.textContent = m.nameAr;

        btn.append(left, ar);
        btn.addEventListener('click', () => { closeModal(); selectSurah(s); });
        list.appendChild(btn);
      }
      if (matches === 0) {
        const empty = document.createElement('div');
        empty.className = 'surah-list-meta';
        empty.textContent = t('noSurahMatch');
        list.appendChild(empty);
      }
    }

    renderItems('');
    search.addEventListener('input', () => renderItems(search.value));
    setTimeout(() => search.focus(), 40);
  });
}

function openPracticeControlsModal() {
  openModal(t('practiceControls'), (body) => {
    function renderModalBody() {
      body.innerHTML = '';
      const surah = state.surah;
      const isCached = state.cachedSurahs.has(surah);
      const sizeStr = formatBytes(state.cachedSurahBytes.get(surah) || surahPackByteSize(surah));

      const audioPanel = document.createElement('div');
      audioPanel.className = 'audio-panel';

      if (state.downloadingSurah === surah) {
        const label = document.createElement('div');
        label.className = 'banner-title';
        label.textContent = t('downloadingAudio', [state.downloadProgress]);
        const track = document.createElement('div');
        track.className = 'progress-track';
        const fill = document.createElement('div');
        fill.className = 'progress-fill';
        fill.style.width = `${state.downloadProgress}%`;
        track.appendChild(fill);
        audioPanel.append(label, track);
      } else if (isCached) {
        const status = document.createElement('div');
        status.className = 'banner-title';
        status.textContent = `✓ ${t('surahAudioCached', [sizeStr])}`;
        const delAudioBtn = document.createElement('button');
        delAudioBtn.type = 'button';
        delAudioBtn.className = 'btn btn-danger-outline';
        delAudioBtn.textContent = t('deleteSurahAudio');
        delAudioBtn.addEventListener('click', () => {
          handleDeleteSurahAudio(surah, () => { renderModalBody(); render(); });
        });
        audioPanel.append(status, delAudioBtn);
      } else {
        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn btn-primary';
        dlBtn.textContent = t('downloadSurahAudio', [sizeStr]);
        dlBtn.disabled = state.downloadingSurah !== null;
        dlBtn.addEventListener('click', () => {
          handleDownloadSurahAudio(surah, () => { renderModalBody(); render(); });
        });
        audioPanel.appendChild(dlBtn);
      }
      body.appendChild(audioPanel);

      const toggleRow = document.createElement('label');
      toggleRow.className = 'toggle-row';
      const labelText = document.createElement('span');
      labelText.textContent = t('trackOnTap');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = state.trackOnTap;
      checkbox.addEventListener('change', () => {
        state.trackOnTap = checkbox.checked;
        store.saveTrackOnTap(state.trackOnTap);
      });
      toggleRow.append(labelText, checkbox);
      body.appendChild(toggleRow);

      const checkpointsBtn = document.createElement('button');
      checkpointsBtn.type = 'button';
      checkpointsBtn.className = 'btn btn-outline';
      checkpointsBtn.textContent = `${t('savedCheckpoints')} (${state.checkpoints.length})`;
      checkpointsBtn.addEventListener('click', openSavedCheckpointsModal);
      body.appendChild(checkpointsBtn);

      const markDoneBtn = document.createElement('button');
      markDoneBtn.type = 'button';
      markDoneBtn.className = 'btn btn-primary';
      markDoneBtn.textContent = t('markCompleted');
      markDoneBtn.addEventListener('click', () => {
        recitationTracker.stop();
        const total = surahTotalWords(state.surah);
        store.saveSurahWord(state.surah, total, total, true);
        closeModal();
        render();
        showToast(t('surahMarkedDone', [state.surah]));
      });
      body.appendChild(markDoneBtn);

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-danger-outline';
      resetBtn.textContent = t('resetSurah');
      resetBtn.addEventListener('click', () => {
        recitationTracker.stop();
        audioPlayer.stop();
        store.resetSurah(state.surah);
        state.activeWordGlobalIndex = null;
        state.retryWordGlobalIndex = null;
        state.hifzRevealed.clear();
        state.page = 0;
        closeModal();
        render();
        showToast(t('resetSurahDone', [state.surah]));
      });
      body.appendChild(resetBtn);
    }
    renderModalBody();
  });
}

async function handleWordTap(wordObj, verseTokens) {
  audioPlayer.unlock();
  const prevActive = state.activeWordGlobalIndex;
  const prevRetry = state.retryWordGlobalIndex;
  state.activeWordGlobalIndex = wordObj.globalIndex;
  state.retryWordGlobalIndex = null;

  const total = surahTotalWords(state.surah);
  if (state.trackOnTap) {
    const nextProgress = Math.max(store.wordsFor(state.surah), wordObj.globalIndex + 1);
    store.saveSurahWord(state.surah, nextProgress, total, true);
  }
  if (state.hifzMode) state.hifzRevealed.add(wordObj.globalIndex);

  const mapping = wordAudioMappingForVerse(state.surah, wordObj.ayah, verseTokens);
  const grouped = mapping?.isGrouped(wordObj.wordInAyah + 1) ?? false;
  state.statusMessage = grouped ? t('groupedAudio') : t('listenWord', [forHafsDisplay(wordObj.text)]);

  syncWordDomInPlace({
    prevActive,
    nextActive: state.activeWordGlobalIndex,
    prevRetry,
    nextRetry: null,
    revealedIndex: wordObj.globalIndex,
    doneWords: store.wordsFor(state.surah),
    totalWords: total,
  });

  try {
    await audioPlayer.playWord({
      surah: state.surah,
      ayah: wordObj.ayah,
      word1Based: wordObj.wordInAyah + 1,
      verseTokens,
    });
  } catch (err) {
    if (err?.code === 'OFFLINE_NOT_CACHED') {
      state.statusMessage = t('audioOfflineNotCached');
      showToast(t('audioOfflineNotCached'));
    } else if (err?.code === 'PACK_MISSING') {
      state.statusMessage = t('audioUnavailable');
      showToast(t('audioUnavailable'));
    } else {
      const msg = t('audioError', [err?.message || 'Error']);
      state.statusMessage = msg;
      showToast(msg);
    }
    if (readDom.statusLine) readDom.statusLine.textContent = state.statusMessage;
  }
}

/* ---------------- Screens ---------------- */

function renderHeader() {
  const isHome = state.screen === 'home';
  els.backBtn.classList.toggle('hidden', isHome);
  els.backBtn.setAttribute('aria-label', t('back'));
  els.headerTitle.textContent = isHome
    ? t('appName')
    : state.screen === 'read' ? t('homeRead') : t(state.screen);

  els.headerActions.innerHTML = '';
  if (state.screen === 'read') {
    const zoomOut = document.createElement('button');
    zoomOut.type = 'button';
    zoomOut.className = 'icon-btn';
    zoomOut.title = t('zoomOut');
    zoomOut.setAttribute('aria-label', t('zoomOut'));
    zoomOut.textContent = 'A-';
    zoomOut.disabled = state.appearance.fontSize <= 24;
    zoomOut.addEventListener('click', () => setFontSize(state.appearance.fontSize - 2));

    const zoomIn = document.createElement('button');
    zoomIn.type = 'button';
    zoomIn.className = 'icon-btn';
    zoomIn.title = t('zoomIn');
    zoomIn.setAttribute('aria-label', t('zoomIn'));
    zoomIn.textContent = 'A+';
    zoomIn.disabled = state.appearance.fontSize >= 64;
    zoomIn.addEventListener('click', () => setFontSize(state.appearance.fontSize + 2));

    els.headerActions.append(zoomOut, zoomIn);
  }
}

function renderHome(container) {
  renderReminderBannerIfVisible(container);

  const hero = document.createElement('section');
  hero.className = 'hero-card';
  hero.innerHTML = `
    <div class="hero-brand">
      <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
      <strong>QuranPersonalAI</strong>
    </div>
    <h2 class="hero-title">${t('homeTitle')}</h2>
    <p class="hero-subtitle">${t('homeSubtitle')}</p>
  `;
  container.appendChild(hero);

  const latestCp = store.getLatestCheckpoint();
  if (latestCp) {
    const cpBanner = document.createElement('div');
    cpBanner.className = 'checkpoint-banner';
    cpBanner.style.flexWrap = 'wrap';
    const meta = document.createElement('div');
    meta.className = 'banner-meta';
    const title = document.createElement('div');
    title.className = 'banner-title';
    title.textContent = latestCp.name || t('continueCheckpoint');
    const m = surahMeta(latestCp.surah);
    const sub = document.createElement('div');
    sub.className = 'banner-sub';
    sub.textContent = `${latestCp.surah}. ${m.nameEn} \u00B7 ${t('hifzAyahLocked', [latestCp.ayah])}`;
    meta.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'checkpoint-banner-actions';

    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = 'btn btn-primary btn-sm';
    aiBtn.textContent = t('continueWithAi');
    aiBtn.addEventListener('click', () => jumpToCheckpoint(latestCp, { startAi: true }));

    const silentBtn = document.createElement('button');
    silentBtn.type = 'button';
    silentBtn.className = 'btn btn-outline btn-sm';
    silentBtn.textContent = t('readSilently');
    silentBtn.addEventListener('click', () => jumpToCheckpoint(latestCp, { startAi: false }));

    const listBtn = document.createElement('button');
    listBtn.type = 'button';
    listBtn.className = 'btn btn-outline btn-sm';
    listBtn.textContent = `${state.checkpoints.length}`;
    listBtn.title = t('savedCheckpoints');
    listBtn.setAttribute('aria-label', t('savedCheckpoints'));
    listBtn.addEventListener('click', openSavedCheckpointsModal);

    actions.append(aiBtn, silentBtn, listBtn);
    cpBanner.append(meta, actions);
    container.appendChild(cpBanner);
  }

  if (state.deferredInstallPrompt || isIosSafari()) {
    const banner = document.createElement('div');
    banner.className = 'install-banner';
    const text = document.createElement('div');
    text.className = 'install-banner-text';
    text.textContent = state.deferredInstallPrompt ? t('offlineReady') : t('iosInstallHint');
    banner.appendChild(text);

    if (state.deferredInstallPrompt) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary';
      btn.textContent = t('installPwa');
      btn.addEventListener('click', async () => {
        const promptEvent = state.deferredInstallPrompt;
        if (!promptEvent) return;
        promptEvent.prompt();
        await promptEvent.userChoice.catch(() => {});
        state.deferredInstallPrompt = null;
        render();
      });
      banner.appendChild(btn);
    }
    container.appendChild(banner);
  }

  const menu = document.createElement('div');
  menu.className = 'menu-list';
  const cards = [
    {
      screen: 'read',
      title: t('homeRead'),
      desc: `${t('homeReadDesc')} (${t('completedCount', [completedSurahCount()])})`,
      icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>',
    },
    {
      screen: 'settings',
      title: t('settings'),
      desc: t('settingsDesc'),
      icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    },
    {
      screen: 'about',
      title: t('about'),
      desc: t('aboutDesc'),
      icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    },
  ];

  for (const item of cards) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-card';
    btn.innerHTML = `
      <div class="menu-card-icon">${item.icon}</div>
      <div class="menu-card-body">
        <div class="menu-card-title">${item.title}</div>
        <div class="menu-card-desc">${item.desc}</div>
      </div>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg>
    `;
    btn.addEventListener('click', () => { state.screen = item.screen; render(); });
    menu.appendChild(btn);
  }
  container.appendChild(menu);

  const footer = document.createElement('p');
  footer.className = 'footer-note';
  footer.textContent = t('free');
  container.appendChild(footer);
}

function renderRead(container) {
  readDom.wordButtons.clear();
  readDom.statusLine = null;
  readDom.progressText = null;
  readDom.statusBadge = null;

  renderReminderBannerIfVisible(container);

  if (!state.corpus) {
    const card = document.createElement('div');
    card.className = 'card';
    card.textContent = t('loadingQuran');
    container.appendChild(card);
    return;
  }

  const surah = state.surah;
  const totalWords = surahTotalWords(surah);
  const doneWords = store.wordsFor(surah);
  const st = statusFor(surah);
  const ayahCount = ayahCounts[surah - 1];
  const pageCount = Math.ceil(ayahCount / PAGE_SIZE);
  if (state.page >= pageCount) state.page = 0;

  const firstAyah = state.page * PAGE_SIZE + 1;
  const lastAyah = Math.min(ayahCount, firstAyah + PAGE_SIZE - 1);

  const toolbar = document.createElement('div');
  toolbar.className = 'surah-toolbar';

  const pickerBtn = document.createElement('button');
  pickerBtn.type = 'button';
  pickerBtn.className = 'surah-picker-btn';
  pickerBtn.innerHTML = `
    <span class="surah-picker-left">
      <span class="status-dot ${st}"></span>
      <span class="surah-picker-name">${surahLabel(surah)}</span>
    </span>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg>
  `;
  pickerBtn.addEventListener('click', openSurahPickerModal);
  toolbar.appendChild(pickerBtn);

  const statusRow = document.createElement('div');
  statusRow.className = 'status-row';
  const progressText = document.createElement('span');
  progressText.textContent = t('wordsProgress', [doneWords, totalWords]);
  readDom.progressText = progressText;
  statusRow.appendChild(progressText);

  const badge = document.createElement('span');
  if (st === SurahCompletionStatus.NONE) {
    badge.className = 'status-badge hidden';
  } else {
    badge.className = `status-badge ${st}`;
    badge.textContent = t(st === SurahCompletionStatus.COMPLETED ? 'statusCompleted' : 'statusInProgress');
  }
  readDom.statusBadge = badge;
  statusRow.appendChild(badge);
  toolbar.appendChild(statusRow);
  container.appendChild(toolbar);

  const micBar = document.createElement('div');
  micBar.className = 'ai-mic-bar';

  const micBtn = document.createElement('button');
  micBtn.type = 'button';
  micBtn.id = 'aiMicBtn';
  micBtn.className = `btn btn-mic ${state.listening ? 'listening' : ''}`;
  micBtn.innerHTML = state.listening
    ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg><span>${t('stopMic')}</span>`
    : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg><span>${t('startMic')}</span>`;
  micBtn.addEventListener('click', toggleAiMicrophone);

  const hifzBtn = document.createElement('button');
  hifzBtn.type = 'button';
  hifzBtn.className = `btn btn-outline btn-hifz ${state.hifzMode ? 'active' : ''}`;
  hifzBtn.textContent = t('hifzMode');
  hifzBtn.addEventListener('click', () => {
    state.hifzMode = !state.hifzMode;
    state.hifzDetectedAyah = null;
    state.hifzRevealed.clear();
    if (state.listening) {
      recitationTracker.stop();
      state.listening = false;
      state.hifzDetecting = false;
    }
    render();
  });

  const fsBtn = document.createElement('button');
  fsBtn.type = 'button';
  fsBtn.className = 'btn btn-outline btn-fullscreen';
  fsBtn.title = t('fullScreen');
  fsBtn.setAttribute('aria-label', t('fullScreen'));
  fsBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
  fsBtn.addEventListener('click', toggleFullscreen);

  micBar.append(micBtn, hifzBtn, fsBtn);
  container.appendChild(micBar);

  if (state.hifzMode) {
    const hifzSub = document.createElement('div');
    hifzSub.className = 'hifz-subbar';

    const pacingGroup = document.createElement('div');
    pacingGroup.className = 'pacing-toggle';
    for (const [val, key] of [[HifzPacing.NORMAL, 'hifzPacingNormal'], [HifzPacing.FAST, 'hifzPacingFast']]) {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = `pacing-btn ${state.hifzPacing === val ? 'active' : ''}`;
      pBtn.textContent = t(key);
      pBtn.addEventListener('click', () => {
        state.hifzPacing = val;
        store.saveHifzPacing(val);
        recitationTracker.setPacing(val);
        render();
      });
      pacingGroup.appendChild(pBtn);
    }
    hifzSub.appendChild(pacingGroup);

    const pillRow = document.createElement('div');
    pillRow.className = 'hifz-pill-row';
    if (state.hifzDetectedAyah) {
      const pill = document.createElement('span');
      pill.className = 'pill-badge';
      pill.textContent = t('hifzAyahLocked', [state.hifzDetectedAyah]);
      const repeatBtn = document.createElement('button');
      repeatBtn.type = 'button';
      repeatBtn.className = 'btn btn-outline btn-sm';
      repeatBtn.textContent = t('repeatFromAyah', [state.hifzDetectedAyah]);
      repeatBtn.addEventListener('click', () => repeatFromDetectedAyah(state.hifzDetectedAyah));
      pillRow.append(pill, repeatBtn);
    }
    hifzSub.appendChild(pillRow);
    container.appendChild(hifzSub);
  }

  const statusLine = document.createElement('div');
  statusLine.className = 'audio-status-line';
  statusLine.textContent = state.statusMessage || t('tapWordHint');
  readDom.statusLine = statusLine;
  container.appendChild(statusLine);

  const mushaf = document.createElement('section');
  mushaf.className = 'mushaf-box';

  const mushafHeader = document.createElement('div');
  mushafHeader.className = 'mushaf-header';
  const mTitle = document.createElement('span');
  mTitle.textContent = surahLabel(surah);
  const mRange = document.createElement('span');
  mRange.textContent = `${surah}:${firstAyah}–${lastAyah}`;
  mushafHeader.append(mTitle, mRange);
  mushaf.appendChild(mushafHeader);

  const basmala = state.page === 0 ? state.corpus.openingBasmala(surah) : null;
  if (basmala) {
    const basmalaEl = document.createElement('div');
    basmalaEl.className = 'mushaf-basmala';
    basmalaEl.style.fontSize = `${state.appearance.fontSize}px`;
    basmalaEl.textContent = forHafsDisplay(basmala);
    mushaf.appendChild(basmalaEl);
  }

  const allWords = getSurahWords(surah);
  const wordsByAyah = new Map();
  for (const w of allWords) {
    let arr = wordsByAyah.get(w.ayah);
    if (!arr) { arr = []; wordsByAyah.set(w.ayah, arr); }
    arr.push(w);
  }

  const checkpointIndices = new Set(
    state.checkpoints.filter((cp) => cp.surah === surah).map((cp) => cp.globalIndex)
  );

  const flow = document.createElement('div');
  flow.className = 'mushaf-flow';
  for (let ayah = firstAyah; ayah <= lastAyah; ayah++) {
    const verseWords = wordsByAyah.get(ayah) || [];
    const verseTokenTexts = verseWords.map((w) => w.text);
    for (const w of verseWords) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quran-word';
      if (w.globalIndex < doneWords || state.hifzRevealed.has(w.globalIndex)) btn.classList.add('done');
      if (w.globalIndex === state.activeWordGlobalIndex) btn.classList.add('active');
      if (w.globalIndex === state.retryWordGlobalIndex) btn.classList.add('retry');
      if (isWordHiddenInHifz(w.globalIndex, doneWords)) btn.classList.add('hifz-hidden');
      if (checkpointIndices.has(w.globalIndex)) btn.classList.add('checkpoint-mark');
      btn.style.fontSize = `${state.appearance.fontSize}px`;
      btn.appendChild(createQuranWordContent(w.text));
      btn.setAttribute('aria-label', `${surah}:${ayah}:${w.wordInAyah + 1}`);
      attachLongPress(btn, w, () => handleWordTap(w, verseTokenTexts));
      readDom.wordButtons.set(w.globalIndex, btn);
      flow.appendChild(btn);
    }

    const ayahBadge = document.createElement('span');
    ayahBadge.className = 'ayah-end';
    ayahBadge.style.fontSize = `${Math.max(12, Math.round(state.appearance.fontSize * 0.45))}px`;
    ayahBadge.textContent = toArabicIndic(ayah);
    ayahBadge.setAttribute('aria-label', `${surah}:${ayah}`);
    flow.appendChild(ayahBadge);
  }
  mushaf.appendChild(flow);
  container.appendChild(mushaf);

  if (pageCount > 1) {
    const pager = document.createElement('div');
    pager.className = 'pagination-bar';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-outline';
    prevBtn.textContent = t('prev');
    prevBtn.disabled = state.page === 0;
    prevBtn.addEventListener('click', () => { state.page--; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

    const pageInfo = document.createElement('span');
    pageInfo.className = 'surah-list-meta';
    pageInfo.textContent = t('page', [state.page + 1, pageCount]);

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-outline';
    nextBtn.textContent = t('next');
    nextBtn.disabled = state.page + 1 >= pageCount;
    nextBtn.addEventListener('click', () => { state.page++; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

    pager.append(prevBtn, pageInfo, nextBtn);
    container.appendChild(pager);
  }

  const actions = document.createElement('div');
  actions.className = 'reading-actions';

  const optionsBtn = document.createElement('button');
  optionsBtn.type = 'button';
  optionsBtn.className = 'btn btn-outline';
  optionsBtn.textContent = state.cachedSurahs.has(surah) ? `${t('practiceControls')} ✓` : t('practiceControls');
  optionsBtn.addEventListener('click', openPracticeControlsModal);

  const cpBtn = document.createElement('button');
  cpBtn.type = 'button';
  cpBtn.className = 'btn btn-outline';
  cpBtn.textContent = state.checkpoints.length > 0
    ? `${t('savedCheckpoints')} (${state.checkpoints.length})`
    : t('savedCheckpoints');
  cpBtn.addEventListener('click', openSavedCheckpointsModal);

  const surahsBtn = document.createElement('button');
  surahsBtn.type = 'button';
  surahsBtn.className = 'btn btn-primary';
  surahsBtn.textContent = t('chooseSurah');
  surahsBtn.addEventListener('click', openSurahPickerModal);

  actions.append(optionsBtn, cpBtn, surahsBtn);
  container.appendChild(actions);
}

function renderSettings(container) {
  const card = document.createElement('div');
  card.className = 'card setting-group';

  const themeLabel = document.createElement('div');
  themeLabel.className = 'setting-label';
  themeLabel.textContent = t('theme');
  card.appendChild(themeLabel);

  const seg = document.createElement('div');
  seg.className = 'segmented';
  for (const [isDark, key] of [[false, 'light'], [true, 'dark']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `seg-btn ${state.appearance.dark === isDark ? 'active' : ''}`;
    b.textContent = t(key);
    b.addEventListener('click', () => {
      state.appearance.dark = isDark;
      store.saveAppearance(isDark, state.appearance.fontSize);
      applyThemeAndDirection();
      render();
    });
    seg.appendChild(b);
  }
  card.appendChild(seg);

  const langLabel = document.createElement('div');
  langLabel.className = 'setting-label';
  langLabel.style.marginTop = '12px';
  langLabel.textContent = t('language');
  card.appendChild(langLabel);

  const select = document.createElement('select');
  select.className = 'select-input';
  for (const [code, label] of Object.entries(supportedLanguages)) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = label;
    opt.selected = state.language === code;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => {
    state.language = supportedLanguage(select.value);
    store.saveLanguage(state.language);
    render();
  });
  card.appendChild(select);

  const fontLabel = document.createElement('div');
  fontLabel.className = 'setting-label';
  fontLabel.style.marginTop = '12px';
  fontLabel.textContent = `${t('fontSize')} (${Math.round(state.appearance.fontSize)}px)`;
  card.appendChild(fontLabel);

  const zoomRow = document.createElement('div');
  zoomRow.className = 'zoom-row';
  const minus = document.createElement('button');
  minus.type = 'button';
  minus.className = 'btn btn-outline';
  minus.textContent = '−';
  minus.disabled = state.appearance.fontSize <= 24;
  minus.addEventListener('click', () => setFontSize(state.appearance.fontSize - 2));

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'zoom-slider';
  slider.min = '24';
  slider.max = '64';
  slider.step = '2';
  slider.value = String(state.appearance.fontSize);
  slider.addEventListener('input', () => setFontSize(Number(slider.value)));

  const plus = document.createElement('button');
  plus.type = 'button';
  plus.className = 'btn btn-outline';
  plus.textContent = '+';
  plus.disabled = state.appearance.fontSize >= 64;
  plus.addEventListener('click', () => setFontSize(state.appearance.fontSize + 2));

  zoomRow.append(minus, slider, plus);
  card.appendChild(zoomRow);

  const preview = document.createElement('div');
  preview.className = 'preview-box';
  preview.style.fontSize = `${state.appearance.fontSize}px`;
  preview.textContent = forHafsDisplay(
    state.corpus ? state.corpus.basmala : 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ'
  );
  card.appendChild(preview);
  container.appendChild(card);

  // Keep Screen On (Wake Lock) Card
  const wakeCard = document.createElement('div');
  wakeCard.className = 'card setting-group';
  const wakeRow = document.createElement('label');
  wakeRow.className = 'setting-toggle-row';
  const wakeMeta = document.createElement('div');
  wakeMeta.className = 'setting-toggle-meta';
  const wakeTitle = document.createElement('div');
  wakeTitle.className = 'setting-label';
  wakeTitle.style.margin = '0';
  wakeTitle.textContent = t('keepScreenOn');
  const wakeDesc = document.createElement('div');
  wakeDesc.className = 'setting-toggle-desc';
  wakeDesc.textContent = t('keepScreenOnDesc');
  wakeMeta.append(wakeTitle, wakeDesc);

  const wakeCheckbox = document.createElement('input');
  wakeCheckbox.type = 'checkbox';
  wakeCheckbox.id = 'keepScreenOnToggle';
  wakeCheckbox.checked = Boolean(state.keepScreenOn);
  wakeCheckbox.addEventListener('change', () => {
    state.keepScreenOn = wakeCheckbox.checked;
    store.saveKeepScreenOn(state.keepScreenOn);
    syncWakeLock();
  document.body.dataset.screen = state.screen;
  });
  wakeRow.append(wakeMeta, wakeCheckbox);
  wakeCard.appendChild(wakeRow);
  container.appendChild(wakeCard);

  // Daily Reading Reminder Card
  const remCard = document.createElement('div');
  remCard.className = 'card setting-group';
  const remHeading = document.createElement('div');
  remHeading.className = 'setting-label';
  remHeading.textContent = t('reminderTitle');
  remCard.appendChild(remHeading);

  const remToggleRow = document.createElement('label');
  remToggleRow.className = 'toggle-row';
  const remToggleLabel = document.createElement('span');
  remToggleLabel.textContent = t('reminderEnable');
  const remCheckbox = document.createElement('input');
  remCheckbox.type = 'checkbox';
  remCheckbox.checked = state.reminder.enabled;
  remCheckbox.addEventListener('change', async () => {
    state.reminder = store.saveReminder({ ...state.reminder, enabled: remCheckbox.checked, lastNotifiedDate: '' });
    if (remCheckbox.checked && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch { /* Ignore */ }
    }
    if (remCheckbox.checked) {
      showToast(t('reminderSaved', [state.reminder.time]));
      checkDailyReminder();
    }
    render();
  });
  remToggleRow.append(remToggleLabel, remCheckbox);
  remCard.appendChild(remToggleRow);

  const timeRow = document.createElement('div');
  timeRow.className = 'time-row';
  const timeLabel = document.createElement('label');
  timeLabel.textContent = t('reminderTime');
  const timeInput = document.createElement('input');
  timeInput.type = 'time';
  timeInput.className = 'time-input';
  timeInput.value = state.reminder.time;
  timeInput.addEventListener('change', () => {
    state.reminder = store.saveReminder({ ...state.reminder, time: timeInput.value, lastNotifiedDate: '' });
    showToast(t('reminderSaved', [state.reminder.time]));
  });
  timeRow.append(timeLabel, timeInput);
  remCard.appendChild(timeRow);

  const icsBtn = document.createElement('button');
  icsBtn.type = 'button';
  icsBtn.className = 'btn btn-primary';
  icsBtn.textContent = t('reminderAddCalendar');
  icsBtn.addEventListener('click', () => {
    downloadReminderIcs({
      time: state.reminder.time,
      title: `${t('appName')} — ${t('reminderTitle')}`,
      description: t('reminderBanner', [state.reminder.time]),
    });
    showToast(t('reminderCalendarExported'));
  });
  remCard.appendChild(icsBtn);

  const remNote = document.createElement('div');
  remNote.className = 'surah-list-meta';
  remNote.textContent = t('reminderCalendarNote');
  remCard.appendChild(remNote);
  container.appendChild(remCard);

  // Manage Offline Audio Card
  const audioCard = document.createElement('div');
  audioCard.className = 'card setting-group';
  const audioHeading = document.createElement('div');
  audioHeading.className = 'setting-label';
  audioHeading.textContent = t('manageOfflineAudio');
  audioCard.appendChild(audioHeading);

  const cachedCount = state.cachedSurahs.size;
  const audioSummary = document.createElement('div');
  audioSummary.className = 'surah-list-meta';
  audioSummary.textContent = cachedCount > 0
    ? t('cachedAudioSummary', [cachedCount, formatBytes(state.cachedTotalBytes)])
    : t('noCachedAudio');
  audioCard.appendChild(audioSummary);

  if (cachedCount > 0) {
    const cachedList = document.createElement('div');
    cachedList.style.cssText = 'display:flex;flex-direction:column;gap:6px';
    for (const s of Array.from(state.cachedSurahs).sort((a, b) => a - b)) {
      const item = document.createElement('div');
      item.className = 'audio-cache-item';
      const meta = document.createElement('div');
      meta.className = 'banner-meta';
      const m = surahMeta(s);
      const tEl = document.createElement('div');
      tEl.className = 'banner-title';
      tEl.textContent = `${s}. ${m.nameEn}`;
      const sEl = document.createElement('div');
      sEl.className = 'banner-sub';
      sEl.textContent = formatBytes(state.cachedSurahBytes.get(s) || surahPackByteSize(s));
      meta.append(tEl, sEl);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger-outline btn-sm';
      delBtn.textContent = t('deleteLabel');
      delBtn.addEventListener('click', () => handleDeleteSurahAudio(s, () => render()));
      item.append(meta, delBtn);
      cachedList.appendChild(item);
    }
    audioCard.appendChild(cachedList);

    const deleteAllBtn = document.createElement('button');
    deleteAllBtn.type = 'button';
    deleteAllBtn.className = 'btn btn-danger-outline';
    deleteAllBtn.textContent = t('deleteAllAudio');
    deleteAllBtn.addEventListener('click', () => {
      openModal(t('deleteAllAudio'), (body) => {
        const p = document.createElement('p');
        p.textContent = t('deleteAllAudioConfirm');
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end';

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-outline';
        cancel.textContent = t('cancel');
        cancel.addEventListener('click', closeModal);

        const confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = 'btn btn-danger-outline';
        confirm.textContent = t('confirm');
        confirm.addEventListener('click', async () => {
          audioPlayer.stop();
          await audioPlayer.deleteAllSurahAudio();
          await refreshAudioCacheState();
          closeModal();
          render();
          showToast(t('deleteAllAudioDone'));
        });
        row.append(cancel, confirm);
        body.append(p, row);
      });
    });
    audioCard.appendChild(deleteAllBtn);
  }
  container.appendChild(audioCard);

  // Reading Progress Card
  const progressCard = document.createElement('div');
  progressCard.className = 'card setting-group';
  const progLabel = document.createElement('div');
  progLabel.className = 'setting-label';
  progLabel.textContent = `${t('progressSection')} · ${t('completedCount', [completedSurahCount()])}`;
  progressCard.appendChild(progLabel);

  const resetAllBtn = document.createElement('button');
  resetAllBtn.type = 'button';
  resetAllBtn.className = 'btn btn-danger-outline';
  resetAllBtn.textContent = t('resetAll');
  resetAllBtn.addEventListener('click', () => {
    openModal(t('resetAll'), (body) => {
      const p = document.createElement('p');
      p.textContent = t('resetAllConfirm');
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end';

      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn btn-outline';
      cancel.textContent = t('cancel');
      cancel.addEventListener('click', closeModal);

      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.className = 'btn btn-danger-outline';
      confirm.textContent = t('confirm');
      confirm.addEventListener('click', () => {
        recitationTracker.stop();
        store.resetAll();
        state.surah = 1;
        state.page = 0;
        state.activeWordGlobalIndex = null;
        state.retryWordGlobalIndex = null;
        state.hifzRevealed.clear();
        closeModal();
        render();
        showToast(t('resetAllDone'));
      });
      row.append(cancel, confirm);
      body.append(p, row);
    });
  });
  progressCard.appendChild(resetAllBtn);
  container.appendChild(progressCard);
}

function renderAbout(container) {
  const duaCard = document.createElement('div');
  duaCard.className = 'card';
  duaCard.innerHTML = `<h2 style="margin:0 0 10px;font-size:1.15rem">${t('duaTitle')}</h2><p class="dua-text">${t('dua')}</p>`;
  container.appendChild(duaCard);

  const infoCard = document.createElement('div');
  infoCard.className = 'card about-card';
  infoCard.innerHTML = `
    <h2 style="margin:0 0 10px;font-size:1.15rem">${t('appInfo')}</h2>
    <strong>QuranPersonalAI \u00B7 Web / PWA V1.1</strong>
    <p class="credit-item">${t('purpose')}</p>
    <p class="credit-item">${t('free')}</p>
    <p class="credit-item">${t('offlineInfo')}</p>
    <p class="credit-item">${t('source')}</p>
    <p class="credit-item">${t('fontCredit')}</p>
    <p class="credit-item">${t('wordCredit')}</p>
  `;
  if (state.corpus?.notice) {
    const pre = document.createElement('pre');
    pre.className = 'notice-pre';
    pre.textContent = state.corpus.notice;
    infoCard.appendChild(pre);
  }
  const aboutLinkRow = document.createElement('p');
  aboutLinkRow.className = 'about-link-row';
  const webLink = document.createElement('a');
  webLink.href = 'https://b351r.github.io/QuranPersonalAI/';
  webLink.target = '_blank';
  webLink.rel = 'noopener noreferrer';
  webLink.textContent = 'Web / PWA: https://b351r.github.io/QuranPersonalAI/';
  aboutLinkRow.appendChild(webLink);
  infoCard.appendChild(aboutLinkRow);

  container.appendChild(infoCard);
}

function render() {
  applyThemeAndDirection();
  renderHeader();
  syncFullscreenUi();
  syncWakeLock();
  document.body.dataset.screen = state.screen;
  els.mainContent.innerHTML = '';
  if (state.screen === 'read') renderRead(els.mainContent);
  else if (state.screen === 'settings') renderSettings(els.mainContent);
  else if (state.screen === 'about') renderAbout(els.mainContent);
  else renderHome(els.mainContent);
}

els.backBtn.addEventListener('click', () => {
  if (state.fullscreen) exitFullscreen();
  releaseWakeLock();
  recitationTracker.stop();
  audioPlayer.stop();
  state.screen = 'home';
  render();
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredInstallPrompt = e;
  if (state.screen === 'home') render();
});

async function bootstrap() {
  render();
  try {
    const [surahsRes, quranRes] = await Promise.all([
      fetch('./surahs.json'),
      fetch('./assets/quran/quran-uthmani.txt'),
      refreshAudioCacheState(),
    ]);
    if (surahsRes.ok) state.surahs = await surahsRes.json();
    if (quranRes.ok) {
      const quranText = await quranRes.text();
      state.corpus = parseQuranText(quranText);
      for (let s = 1; s <= 114; s++) {
        let wordCount = 0;
        for (let a = 1; a <= ayahCounts[s - 1]; a++) {
          wordCount += tokens(state.corpus.verse(s, a)).length;
        }
        state.totalWordsBySurah.set(s, wordCount);
      }
      const saved = store.wordsFor(state.surah);
      const surahWords = getSurahWords(state.surah);
      if (saved > 0 && saved < surahWords.length) {
        state.page = Math.floor((surahWords[saved].ayah - 1) / PAGE_SIZE);
      }
    }
    checkDailyReminder();
    setInterval(checkDailyReminder, 60_000);
    render();
  } catch (err) {
    showToast(err?.message || 'Failed to load Quran assets');
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

bootstrap();

function syncCheckpointAfterAiStop(store, surah, globalIndex, surahName, wordText) {
  if (!store || typeof store.loadCheckpoints !== 'function') return;
  const list = store.loadCheckpoints();
  const existing = list.find((c) => c.surah === surah);
  if (existing && typeof store.renameCheckpoint === 'function') {
    store.saveCheckpoint({ surah, ayah: existing.ayah, wordInAyah: existing.wordInAyah, globalIndex, page: existing.page, wordText, surahName, name: existing.name || '' });
  }
}