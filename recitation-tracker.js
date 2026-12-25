export const GateDecision = Object.freeze({
  ADVANCE: 'advance',
  RETRY: 'retry',
  IGNORE: 'ignore',
  COMPLETE: 'complete',
});

export const HifzPacing = Object.freeze({
  NORMAL: 'normal',
  FAST: 'fast',
});

const UTHMANI_CANONICAL = new Map([
  ['الرحمان', 'الرحمن'],
  ['العالمين', 'العلمين'],
  ['مالك', 'ملك'],
  ['الصلاه', 'الصلوه'],
  ['الزكاه', 'الزكوه'],
  ['الحياه', 'الحيوه'],
  ['السماوات', 'السموت'],
  ['السموات', 'السموت'],
  ['الكتاب', 'الكتب'],
  ['اولائك', 'اوليك'],
  ['هاؤلاء', 'هولاء'],
  ['ابراهيم', 'ابرهم'],
  ['اسماعيل', 'اسمعيل'],
  ['اسحاق', 'اسحق'],
  ['سليمان', 'سليمن'],
  ['داوود', 'داود'],
  ['شيطان', 'شيطن'],
  ['الشيطان', 'الشيطن'],
  ['سبحان', 'سبحن'],
  ['قرءان', 'قران'],
  ['ياايها', 'يايها'],
  ['ملائكه', 'ملئكه'],
  ['الملائكه', 'الملئكه'],
]);

const BASMALA_NORMS = ['بسم', 'الله', 'الرحمن', 'الرحيم'];

export function normalizeArabic(text) {
  if (!text) return '';
  let s = String(text)
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u06E5\u06E6]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '')
    .replace(/[^\u0621-\u064A]/g, '')
    .trim();

  if (UTHMANI_CANONICAL.has(s)) {
    return UTHMANI_CANONICAL.get(s);
  }
  for (const prefix of ['و', 'ف', 'ب', 'ل', 'ك']) {
    if (s.startsWith(prefix) && UTHMANI_CANONICAL.has(s.slice(1))) {
      return prefix + UTHMANI_CANONICAL.get(s.slice(1));
    }
  }
  return s;
}

function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export function matchArabicWord(expectedRaw, heardRaw, { pacing = HifzPacing.NORMAL } = {}) {
  const exp = normalizeArabic(expectedRaw);
  const hrd = normalizeArabic(heardRaw);
  if (!exp || !hrd) return false;
  if (exp === hrd) return true;

  const expNoWaw = exp.length > 3 && (exp.startsWith('و') || exp.startsWith('ف')) ? exp.slice(1) : exp;
  const hrdNoWaw = hrd.length > 3 && (hrd.startsWith('و') || hrd.startsWith('ف')) ? hrd.slice(1) : hrd;
  if (expNoWaw === hrdNoWaw) return true;

  const maxLen = Math.max(exp.length, hrd.length);
  if (maxLen <= 2) return exp === hrd;

  if (pacing === HifzPacing.FAST && exp.length >= 6 && hrd.length >= exp.length && exp.startsWith(hrd)) { return true; }

  const threshold = pacing === HifzPacing.FAST ? 0.78 : 0.84;
  const dist = editDistance(exp, hrd);
  const similarity = 1 - dist / maxLen;
  return similarity >= threshold;
}

function stripOptionalBasmala(tokens, surahNum) {
  if (surahNum === 1 || tokens.length < 4) return tokens;
  for (let i = 0; i < 4; i++) {
    if (!matchArabicWord(BASMALA_NORMS[i], tokens[i])) return tokens;
  }
  return tokens.slice(4);
}

export function detectStartingAyah(words, spokenTokens, { pacing = HifzPacing.NORMAL, surah = null } = {}) {
  if (!Array.isArray(words) || words.length === 0 || !Array.isArray(spokenTokens) || spokenTokens.length === 0) {
    return null;
  }
  const cleanTokens = spokenTokens.map((t) => normalizeArabic(t)).filter((t) => t.length >= 2);
  if (cleanTokens.length < 2) {
    return null;
  }
  const surahNum = surah ?? words[0]?.surah ?? 0;
  const rawTokens = spokenTokens.map((t) => String(t || '').trim()).filter(Boolean);
  const cleaned = stripOptionalBasmala(rawTokens, surahNum);
  const basmalaSkipped = rawTokens.length - cleaned.length;
  if (cleaned.length === 0) return null;

  const ayahStarts = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i].wordInAyah === 0) {
      ayahStarts.push({
        ayah: words[i].ayah,
        startIndex: i,
        verseWordCount: words[i].verseWordCount || 1,
      });
    }
  }

  const maxOffset = Math.min(1, Math.max(0, cleaned.length - 2));
  const candidates = [];

  for (let tokOffset = 0; tokOffset <= maxOffset; tokOffset++) {
    const slice = cleaned.slice(tokOffset);
    for (const entry of ayahStarts) {
      const maxCheck = Math.min(slice.length, words.length - entry.startIndex, 6);
      let matched = 0;
      for (let k = 0; k < maxCheck; k++) {
        if (matchArabicWord(words[entry.startIndex + k].text, slice[k], { pacing })) {
          matched++;
        } else {
          break;
        }
      }

      const isSingleWordAyah = entry.verseWordCount === 1 && matched === 1
        && normalizeArabic(words[entry.startIndex].text) === normalizeArabic(slice[0]);
      const minRequired = isSingleWordAyah ? 1 : 2;
      if (matched >= minRequired) {
        candidates.push({
          ayah: entry.ayah,
          startIndex: entry.startIndex,
          matchedCount: matched,
          consumedTokens: basmalaSkipped + tokOffset + matched,
        });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (b.matchedCount - a.matchedCount) || (a.ayah - b.ayah));
  const best = candidates[0];
  const tied = candidates.filter((c) => c.matchedCount === best.matchedCount && c.ayah !== best.ayah);

  if (tied.length > 0 && best.matchedCount < 3 && cleaned.length < 3) {
    return null;
  }
  return best;
}

export class StrictGate {
  constructor(total, startAt = 0) {
    this.total = total;
    const safeStart = Number.isFinite(Number(startAt)) ? Math.floor(Number(startAt)) : 0; this.next = Math.max(0, Math.min(total, safeStart));
    this.blocked = false;
  }

  accept({ wordId, red = false, neutral = false, observed = 'match' }) {
    if (this.next >= this.total || wordId < this.next || wordId >= this.total || neutral) {
      return GateDecision.IGNORE;
    }
    if (!red && String(observed).trim() === '') {
      return GateDecision.IGNORE;
    }
    if (red || wordId > this.next) {
      this.blocked = true;
      return GateDecision.RETRY;
    }
    this.blocked = false;
    this.next++;
    return this.next === this.total ? GateDecision.COMPLETE : GateDecision.ADVANCE;
  }
}

export class RecitationTracker {
  constructor({ onAdvance, onRetry, onStateChange, onError, onAyahDetected } = {}) {
    this.onAdvance = onAdvance;
    this.onRetry = onRetry;
    this.onStateChange = onStateChange;
    this.onError = onError;
    this.onAyahDetected = onAyahDetected;
    this.recognition = null;
    this.active = false;
    this.words = [];
    this.gate = null;
    this.pacing = HifzPacing.NORMAL;
    this.detectingAyah = false;
    this.detectBuffer = [];
    this.consumedUtteranceTokens = 0;
  }

  isSupported() {
    return Boolean(
      typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
    );
  }

  setPacing(pacing) {
    this.pacing = pacing === HifzPacing.FAST ? HifzPacing.FAST : HifzPacing.NORMAL;
  }

  configure(words, startIndex = 0, { pacing = this.pacing, autoDetectAyah = false } = {}) {
    this.words = Array.isArray(words) ? words : [];
    this.setPacing(pacing);
    this.detectingAyah = Boolean(autoDetectAyah && this.words.length > 0);
    this.detectBuffer = [];
    this.gate = new StrictGate(this.words.length, this.detectingAyah ? 0 : startIndex);
    this.consumedUtteranceTokens = 0;
    this.active = true;
  }

  start(words, startIndex = 0, { pacing = this.pacing, autoDetectAyah = false } = {}) {
    if (typeof window === 'undefined' || !window.isSecureContext) {
      this.onError?.('HTTPS_REQUIRED');
      return false;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      this.onError?.('UNSUPPORTED');
      return false;
    }

    this.stop(true);
    this.configure(words, startIndex, { pacing, autoDetectAyah });

    const rec = new SR();
    rec.lang = 'ar-SA';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    this.recognition = rec;

    rec.onstart = () => {
      this.consumedUtteranceTokens = 0;
      this.onStateChange?.({
        listening: true,
        detectingAyah: this.detectingAyah,
        blocked: this.gate?.blocked || false,
        expectedWord: this.detectingAyah ? null : (this.words[this.gate?.next || 0] || null),
        heardText: '',
      });
    };

    rec.onresult = (event) => {
      if (!this.active || !this.gate) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const alternatives = [];
        for (let a = 0; a < res.length; a++) {
          alternatives.push(res[a].transcript || '');
        }
        const primary = alternatives[0] || '';
        this.feedTranscript(primary, { isFinal: Boolean(res.isFinal), alternatives });
        if (!this.active) return;
      }
    };

    rec.onerror = (ev) => {
      if (!this.active) return;
      if (ev.error === 'no-speech' || ev.error === 'aborted') {
        return;
      }
      this.active = false;
      this.onError?.(ev.error === 'not-allowed' ? 'PERMISSION_DENIED' : ev.error);
      this.onStateChange?.({
        listening: false,
        detectingAyah: false,
        blocked: false,
        expectedWord: null,
        heardText: '',
      });
    };

    rec.onend = () => {
      if (this.active) {
        try {
          rec.start();
        } catch {
          this.active = false;
          this.onStateChange?.({
            listening: false,
            detectingAyah: false,
            blocked: false,
            expectedWord: null,
            heardText: '',
          });
        }
      } else {
        this.onStateChange?.({
          listening: false,
          detectingAyah: false,
          blocked: false,
          expectedWord: null,
          heardText: '',
        });
      }
    };

    try {
      rec.start();
      return true;
    } catch {
      this.active = false;
      this.onError?.('START_FAILED');
      return false;
    }
  }

  feedTranscript(primaryTranscript, { isFinal = false, alternatives = [] } = {}) {
    if (!this.active || !this.gate) return 0;
    const spokenTokens = String(primaryTranscript || '').trim().split(/\s+/).filter(Boolean);
    const allAlts = alternatives.length > 0 ? alternatives : [primaryTranscript];

    if (this.detectingAyah) {
      const combined = [...this.detectBuffer, ...spokenTokens];
      let match = detectStartingAyah(this.words, combined, { pacing: this.pacing });
      if (!match) {
        for (const alt of allAlts.slice(1)) {
          const altToks = String(alt || '').trim().split(/\s+/).filter(Boolean);
          match = detectStartingAyah(this.words, [...this.detectBuffer, ...altToks], { pacing: this.pacing });
          if (match) break;
        }
      }

      if (match) {
        this.detectingAyah = false;
        const priorLen = this.detectBuffer.length;
        this.detectBuffer = [];
        this.gate = new StrictGate(this.words.length, match.startIndex);
        this.onAyahDetected?.({
          ayah: match.ayah,
          startIndex: match.startIndex,
          matchedCount: match.matchedCount,
        });

        let advanced = 0;
        for (let k = 0; k < match.matchedCount; k++) {
          const idx = match.startIndex + k;
          const decision = this.gate.accept({ wordId: idx, observed: spokenTokens[k] || 'match' });
          if (decision === GateDecision.ADVANCE || decision === GateDecision.COMPLETE) {
            advanced++;
            const completed = decision === GateDecision.COMPLETE;
            this.onAdvance?.({
              wordIndex: idx,
              nextIndex: this.gate.next,
              completed,
              heard: spokenTokens[k] || '',
              interim: !isFinal,
            });
            if (completed) {
              this.stop();
              return advanced;
            }
          }
        }

        const remainingStart = Math.max(0, Math.min(spokenTokens.length, match.consumedTokens - priorLen));
        this.consumedUtteranceTokens = isFinal ? 0 : remainingStart;

        for (let t = remainingStart; t < spokenTokens.length; t++) {
          const ok = this._evaluateSpokenToken(spokenTokens[t], allAlts, !isFinal);
          if (ok) {
            advanced++;
            if (!isFinal) this.consumedUtteranceTokens = t + 1;
          } else if (!isFinal) {
            break;
          }
          if (!this.active) return advanced;
        }
        if (isFinal) this.consumedUtteranceTokens = 0;
        return advanced;
      }

      if (isFinal && spokenTokens.length > 0) {
        this.detectBuffer = [...this.detectBuffer, ...spokenTokens].slice(-8);
      }
      return 0;
    }

    if (spokenTokens.length === 0) {
      if (isFinal) this.consumedUtteranceTokens = 0;
      return 0;
    }

    if (spokenTokens.length < this.consumedUtteranceTokens) {
      this.consumedUtteranceTokens = spokenTokens.length;
    }

    let advancedCount = 0;
    const startTok = Math.min(this.consumedUtteranceTokens, spokenTokens.length);

    if (isFinal) {
      for (let t = startTok; t < spokenTokens.length; t++) {
        const ok = this._evaluateSpokenToken(spokenTokens[t], allAlts, false);
        if (ok) advancedCount++;
        if (!this.active) return advancedCount;
      }
      this.consumedUtteranceTokens = 0;
    } else {
      for (let t = startTok; t < spokenTokens.length; t++) {
        const ok = this._evaluateSpokenToken(spokenTokens[t], allAlts, true);
        if (ok) {
          advancedCount++;
          this.consumedUtteranceTokens = t + 1;
        } else {
          if (this.pacing === HifzPacing.FAST && t + 1 < spokenTokens.length) {
            const combinedTwo = `${spokenTokens[t]}${spokenTokens[t + 1]}`;
            if (this._evaluateSpokenToken(combinedTwo, [], true)) {
              advancedCount++;
              this.consumedUtteranceTokens = t + 2;
              t++;
              continue;
            }
          }
          break;
        }
        if (!this.active) return advancedCount;
      }
    }

    return advancedCount;
  }

  _evaluateSpokenToken(token, alternatives = [], interimOnly = false) {
    if (!this.gate || this.gate.next >= this.gate.total) return false;
    const expectedIdx = this.gate.next;
    const expectedWord = this.words[expectedIdx];
    const matchOpts = { pacing: this.pacing };

    const altTokens = alternatives
      .flatMap((alt) => String(alt || '').trim().split(/\s+/))
      .filter(Boolean);
    const candidates = [token, ...altTokens];

    const isExpectedMatch = candidates.some((c) => matchArabicWord(expectedWord.text, c, matchOpts));
    if (isExpectedMatch) {
      const decision = this.gate.accept({ wordId: expectedIdx, observed: token });
      if (decision === GateDecision.ADVANCE || decision === GateDecision.COMPLETE) {
        const completed = decision === GateDecision.COMPLETE;
        this.onAdvance?.({
          wordIndex: expectedIdx,
          nextIndex: this.gate.next,
          completed,
          heard: token,
          interim: interimOnly,
        });
        if (completed) {
          this.stop();
        } else {
          this.onStateChange?.({
            listening: this.active,
            detectingAyah: false,
            blocked: false,
            expectedWord: this.words[this.gate.next] || null,
            heardText: token,
          });
        }
        return true;
      }
    }

    if (interimOnly) return false;

    for (let look = 1; look <= 3 && expectedIdx + look < this.gate.total; look++) {
      if (matchArabicWord(this.words[expectedIdx + look].text, token, matchOpts)) {
        this.gate.accept({ wordId: expectedIdx + look, observed: token });
        this.onRetry?.({ expectedWord, heardWord: token });
        this.onStateChange?.({
          listening: this.active,
          detectingAyah: false,
          blocked: true,
          expectedWord,
          heardText: token,
        });
        return false;
      }
    }

    if (expectedIdx > 0 && matchArabicWord(this.words[expectedIdx - 1].text, token, matchOpts)) {
      return false;
    }

    this.gate.accept({ wordId: expectedIdx, red: true, observed: token });
    this.onRetry?.({ expectedWord, heardWord: token });
    this.onStateChange?.({
      listening: this.active,
      detectingAyah: false,
      blocked: true,
      expectedWord,
      heardText: token,
    });
    return false;
  }

  stop(silent = false) {
    this.active = false;
    this.detectingAyah = false;
    this.detectBuffer = [];
    this.consumedUtteranceTokens = 0;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }
    if (!silent) {
      this.onStateChange?.({
        listening: false,
        detectingAyah: false,
        blocked: false,
        expectedWord: null,
        heardText: '',
      });
    }
  }
}
