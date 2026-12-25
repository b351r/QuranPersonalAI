// Exact port of android_app/lib/quran_text.dart and word_audio_mapping.dart

// Hafs/Kufi verse counts; 6236 verses in 114 chapters.
export const ayahCounts = [
  7,286,200,176,120,165,206,75,129,109,123,111,43,52,99,128,111,110,98,135,
  112,78,118,64,77,227,93,88,69,60,34,30,73,54,45,83,182,88,75,85,54,53,89,
  59,37,35,38,29,18,45,60,49,62,55,78,96,29,22,24,13,14,11,11,18,12,12,30,
  52,52,44,28,28,20,56,40,31,50,40,46,42,29,19,36,25,22,17,19,26,30,20,15,
  21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6,
];

export function letters(s) {
  return s
    .replaceAll('\u0671', '\u0627')
    .replaceAll('\u0649', '\u064a')
    .replace(/[^\u0621-\u063a\u0641-\u064a]/g, '');
}

export function tokens(text) {
  const result = [];
  let prefix = '';
  for (const part of text.trim().split(/\s+/)) {
    if (!part) continue;
    if (letters(part).length === 0) {
      if (result.length === 0) {
        prefix += `${part} `;
      } else {
        result[result.length - 1] += ` ${part}`;
      }
    } else {
      result.push(`${prefix}${part}`);
      prefix = '';
    }
  }
  return result;
}

// Presentation only for KFGQPC Hafs v18.
export function forHafsDisplay(text) {
  return String(text ?? '')
    .replace(/[\u0652\u06DF]/g, (ch) => (ch === '\u0652' ? '\u06E1' : '\u0652'))
    .replace(/[\u06EA\u06EB\u06EC]/g, '');
}

export function rareHafsSignForWord(rawWord) {
  if (typeof rawWord !== 'string') return null;
  if (rawWord.includes('\u06EB')) return 'ishmam'; // Surah Yusuf 12:11
  if (rawWord.includes('\u06EA')) return 'imalah'; // Surah Hud 11:41
  if (rawWord.includes('\u06EC')) return 'tashil'; // Surah Fussilat 41:44
  return null;
}

export function toArabicIndic(num) {
  const digits = '٠١٢٣٤٥٦٧٨٩';
  return String(num)
    .split('')
    .map((d) => digits[Number(d)] ?? d)
    .join('');
}

export function parseQuranText(source) {
  const chapters = new Map();
  const notices = [];
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith('#')) {
      notices.push(line);
      continue;
    }
    const m = /^(\d+)\|(\d+)\|(.+)$/.exec(line);
    if (!m) throw new Error('Invalid Quran data line');
    const s = Number(m[1]);
    const a = Number(m[2]);
    if (s < 1 || s > 114) throw new Error('Invalid chapter');
    let verses = chapters.get(s);
    if (!verses) {
      verses = [];
      chapters.set(s, verses);
    }
    if (a !== verses.length + 1 || a > ayahCounts[s - 1]) {
      throw new Error(`Invalid verse sequence ${s}:${a}`);
    }
    verses.push(m[3]);
  }
  if (chapters.size !== 114) {
    throw new Error('Incomplete Quran text');
  }
  for (let i = 0; i < 114; i++) {
    if ((chapters.get(i + 1)?.length ?? 0) !== ayahCounts[i]) {
      throw new Error(`Incomplete chapter ${i + 1}`);
    }
  }
  const basmala = chapters.get(1)[0];

  function openingBasmala(surah) {
    if (surah === 1 || surah === 9) return null;
    const original = chapters.get(surah)[0];
    const connected = basmala.replace('ب', 'بّ');
    for (const candidate of [basmala, connected]) {
      if (original.startsWith(`${candidate} `)) {
        return original.slice(0, candidate.length);
      }
    }
    return null;
  }

  function verse(surah, ayah) {
    const original = chapters.get(surah)[ayah - 1];
    const prefix = ayah === 1 ? openingBasmala(surah) : null;
    return prefix == null ? original : original.slice(prefix.length + 1);
  }

  function surahWordTokens(surah) {
    const words = [];
    const totalAyahs = ayahCounts[surah - 1];
    for (let ayah = 1; ayah <= totalAyahs; ayah++) {
      const verseTokens = tokens(verse(surah, ayah));
      for (let idx = 0; idx < verseTokens.length; idx++) {
        words.push({
          globalIndex: words.length,
          surah,
          ayah,
          wordInAyah: idx,
          verseWordCount: verseTokens.length,
          text: verseTokens[idx],
        });
      }
    }
    return words;
  }

  return {
    chapters,
    notices,
    notice: notices.join('\n'),
    basmala,
    openingBasmala,
    verse,
    surahWordTokens,
  };
}

export function wordAudioMappingForVerse(surah, ayah, verseTokens) {
  if (!verseTokens || verseTokens.length === 0) return null;
  let pair = null;
  let expectedTextCount = 0;
  if (surah === 2 && ayah === 181) {
    pair = ['بعد', 'ما'];
    expectedTextCount = 14;
  } else if (surah === 8 && ayah === 6) {
    pair = ['بعد', 'ما'];
    expectedTextCount = 12;
  } else if (surah === 13 && ayah === 37) {
    pair = ['بعد', 'ما'];
    expectedTextCount = 20;
  } else if (surah === 37 && ayah === 130) {
    pair = ['إل', 'ياسين'];
    expectedTextCount = 4;
  }

  if (!pair) {
    return {
      textCount: verseTokens.length,
      joinedAt: null,
      clipCount: verseTokens.length,
      clipFor(word1Based) {
        if (word1Based < 1 || word1Based > verseTokens.length) {
          throw new RangeError(`Word ${word1Based} out of range 1..${verseTokens.length}`);
        }
        return word1Based;
      },
      isGrouped() {
        return false;
      },
    };
  }

  if (verseTokens.length !== expectedTextCount) return null;
  const matches = [];
  for (let i = 0; i + 1 < verseTokens.length; i++) {
    if (letters(verseTokens[i]) === pair[0] && letters(verseTokens[i + 1]) === pair[1]) {
      matches.push(i + 1);
    }
  }
  if (matches.length !== 1) return null;
  const joinedAt = matches[0];
  return {
    textCount: verseTokens.length,
    joinedAt,
    clipCount: verseTokens.length - 1,
    clipFor(word1Based) {
      if (word1Based < 1 || word1Based > verseTokens.length) {
        throw new RangeError(`Word ${word1Based} out of range 1..${verseTokens.length}`);
      }
      return word1Based > joinedAt ? word1Based - 1 : word1Based;
    },
    isGrouped(word1Based) {
      return word1Based === joinedAt || word1Based === joinedAt + 1;
    },
  };
}
