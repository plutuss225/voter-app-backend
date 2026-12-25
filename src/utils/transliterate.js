const DEVANAGARI_DIGITS = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const DEVANAGARI_INDEPENDENT_VOWELS = {
  अ: ['a'],
  आ: ['a', 'aa'],
  इ: ['i'],
  ई: ['i', 'ee'],
  उ: ['u'],
  ऊ: ['u', 'oo'],
  ऋ: ['ri'],
  ए: ['e'],
  ऐ: ['ai'],
  ओ: ['o'],
  औ: ['au'],
  अं: ['an', 'am'],
  अः: ['ah'],
  ॲ: ['a'],
  ऑ: ['o'],
};

const DEVANAGARI_MATRAS = {
  'ा': ['a'],
  'ि': ['i'],
  'ी': ['i', 'ee'],
  'ु': ['u'],
  'ू': ['u', 'oo'],
  'ृ': ['ri'],
  'े': ['e'],
  'ै': ['ai'],
  'ो': ['o'],
  'ौ': ['au'],
  'ॅ': ['a'],
  'ॉ': ['o'],
};

const DEVANAGARI_CONSONANTS = {
  क: ['k'],
  ख: ['kh'],
  ग: ['g'],
  घ: ['gh'],
  ङ: ['ng'],
  च: ['ch'],
  छ: ['chh'],
  ज: ['j'],
  झ: ['jh'],
  ञ: ['ny'],
  ट: ['t'],
  ठ: ['th'],
  ड: ['d'],
  ढ: ['dh'],
  ण: ['n'],
  त: ['t'],
  थ: ['th'],
  द: ['d'],
  ध: ['dh'],
  न: ['n'],
  प: ['p'],
  फ: ['ph', 'f'],
  ब: ['b'],
  भ: ['bh'],
  म: ['m'],
  य: ['y'],
  र: ['r'],
  ल: ['l'],
  व: ['v', 'w'],
  श: ['sh'],
  ष: ['sh'],
  स: ['s'],
  ह: ['h'],
  ळ: ['l'],
  क़: ['q', 'k'],
  ख़: ['kh'],
  ग़: ['gh'],
  ज़: ['z', 'j'],
  ड़: ['d', 'r'],
  ढ़: ['dh'],
  फ़: ['f', 'ph'],
};

const HALANT = '्';
const ANUSVARA = 'ं';
const CHANDRABINDU = 'ँ';
const VISARGA = 'ः';
const NUKTA = '़';

export function hasDevanagari(text) {
  return typeof text === 'string' && /[\u0900-\u097F]/.test(text);
}

export function normalizeDevanagariDigits(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

function addVariants(prefixes, suffixes, maxVariants = 12) {
  const out = [];
  const seen = new Set();
  for (const p of prefixes) {
    for (const s of suffixes) {
      const combined = p + s;
      if (!seen.has(combined)) {
        seen.add(combined);
        out.push(combined);
        if (out.length >= maxVariants) return out;
      }
    }
  }
  return out;
}

function transliterateDevanagariWord(word) {
  const normalized = normalizeDevanagariDigits(word);
  let variants = [''];

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    // Special Marathi/Sanskrit conjuncts: क्ष, ज्ञ, श्र
    if (ch === 'क' && next === HALANT && normalized[i + 2] === 'ष') {
      const after = normalized[i + 3];
      if (after === HALANT) {
        variants = addVariants(variants, ['ksh']);
        i += 3;
      } else if (after && DEVANAGARI_MATRAS[after]) {
        variants = addVariants(variants, addVariants(['ksh'], DEVANAGARI_MATRAS[after]));
        i += 3;
      } else {
        const atWordEnd = i + 3 >= normalized.length;
        variants = addVariants(variants, atWordEnd ? ['ksh'] : ['ksha', 'ksh']);
        i += 2;
      }
      continue;
    }

    if (ch === 'ज' && next === HALANT && normalized[i + 2] === 'ञ') {
      const after = normalized[i + 3];
      if (after === HALANT) {
        variants = addVariants(variants, ['dny', 'gy']);
        i += 3;
      } else if (after && DEVANAGARI_MATRAS[after]) {
        variants = addVariants(variants, addVariants(['dny', 'gy'], DEVANAGARI_MATRAS[after]));
        i += 3;
      } else {
        const atWordEnd = i + 3 >= normalized.length;
        variants = addVariants(variants, atWordEnd ? ['dny', 'gy'] : ['dnya', 'gya']);
        i += 2;
      }
      continue;
    }

    if (ch === 'श' && next === HALANT && normalized[i + 2] === 'र') {
      const after = normalized[i + 3];
      if (after === HALANT) {
        variants = addVariants(variants, ['shr']);
        i += 3;
      } else if (after && DEVANAGARI_MATRAS[after]) {
        variants = addVariants(variants, addVariants(['shr'], DEVANAGARI_MATRAS[after]));
        i += 3;
      } else {
        const atWordEnd = i + 3 >= normalized.length;
        variants = addVariants(variants, atWordEnd ? ['shr'] : ['shra', 'shr']);
        i += 2;
      }
      continue;
    }

    // Consonant + optional Nukta
    const withNukta = next === NUKTA ? `${ch}${next}` : ch;
    const consKey = DEVANAGARI_CONSONANTS[withNukta] ? withNukta : ch;
    if (DEVANAGARI_CONSONANTS[consKey]) {
      const baseCons = DEVANAGARI_CONSONANTS[consKey];
      if (consKey.length === 2) i += 1;

      const afterCons = normalized[i + 1];
      if (afterCons === HALANT) {
        variants = addVariants(variants, baseCons);
        i += 1;
      } else if (afterCons && DEVANAGARI_MATRAS[afterCons]) {
        variants = addVariants(variants, addVariants(baseCons, DEVANAGARI_MATRAS[afterCons]));
        i += 1;
      } else {
        const atEnd = i + 1 >= normalized.length;
        const followedByAnusvara = afterCons === ANUSVARA || afterCons === CHANDRABINDU;
        if (atEnd) {
          variants = addVariants(variants, baseCons);
        } else if (followedByAnusvara) {
          variants = addVariants(variants, addVariants(baseCons, ['a']));
        } else if (variants[0].length >= 2 && normalized[i + 2] !== HALANT) {
          // Allow schwa deletion in medial syllables (e.g. कुलकर्णी -> kulkarni / kulakarni)
          variants = addVariants(
            variants,
            addVariants(baseCons, ['a', ''])
          );
        } else {
          variants = addVariants(variants, addVariants(baseCons, ['a']));
        }
      }
      continue;
    }

    if (DEVANAGARI_INDEPENDENT_VOWELS[ch]) {
      variants = addVariants(variants, DEVANAGARI_INDEPENDENT_VOWELS[ch]);
      continue;
    }

    if (ch === ANUSVARA || ch === CHANDRABINDU) {
      const isBeforeLabial = next && 'पफबभम'.includes(next);
      variants = addVariants(variants, isBeforeLabial ? ['m', 'n'] : ['n', 'm']);
      continue;
    }

    if (ch === VISARGA) {
      variants = addVariants(variants, ['h']);
      continue;
    }

    if (!DEVANAGARI_MATRAS[ch] && ch !== HALANT && ch !== NUKTA) {
      variants = addVariants(variants, [ch]);
    }
  }

  return variants;
}

/**
 * Generates common phonetic/spelling mismatch variants for Indian names (e.g. sumit <-> sumeet, pooja <-> puja).
 */
export function expandFuzzyNameVariants(input) {
  if (typeof input !== 'string' || !input.trim()) return [];
  const base = input.trim().toLowerCase();
  const variants = new Set([base]);

  const rules = [
    [/ee/g, 'i'],
    [/i/g, 'ee'],
    [/oo/g, 'u'],
    [/u/g, 'oo'],
    [/ph/g, 'f'],
    [/f/g, 'ph'],
    [/sh/g, 's'],
    [/v/g, 'w'],
    [/w/g, 'v'],
    [/z/g, 'j'],
    [/([bcdfghjklmnpqrstvwxyz])\1+/g, '$1'],
  ];

  for (const [pattern, replacement] of rules) {
    const next = base.replace(pattern, replacement);
    if (next && next !== base) variants.add(next);
  }

  return Array.from(variants).slice(0, 8);
}

export function devanagariToLatinVariants(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const words = normalizeDevanagariDigits(text.trim()).split(/\s+/);
  let phrases = [''];
  for (let idx = 0; idx < words.length; idx += 1) {
    const wordVariants = hasDevanagari(words[idx])
      ? transliterateDevanagariWord(words[idx])
      : [words[idx]];
    const sep = idx === 0 ? '' : ' ';
    phrases = addVariants(
      phrases,
      wordVariants.map((w) => `${sep}${w}`),
      10
    );
  }
  return phrases;
}

const LATIN_CONSONANTS = [
  ['ksh', 'क्ष'],
  ['dny', 'ज्ञ'],
  ['chh', 'छ'],
  ['shr', 'श्र'],
  ['kh', 'ख'],
  ['gh', 'घ'],
  ['ch', 'च'],
  ['jh', 'झ'],
  ['th', 'थ'],
  ['dh', 'ध'],
  ['ph', 'फ'],
  ['bh', 'भ'],
  ['sh', 'श'],
  ['ng', 'ंग'],
  ['ny', 'न्य'],
  ['k', 'क'],
  ['g', 'ग'],
  ['j', 'ज'],
  ['t', 'त'],
  ['d', 'द'],
  ['n', 'न'],
  ['p', 'प'],
  ['f', 'फ'],
  ['b', 'ब'],
  ['m', 'म'],
  ['y', 'य'],
  ['r', 'र'],
  ['l', 'ल'],
  ['v', 'व'],
  ['w', 'व'],
  ['s', 'स'],
  ['h', 'ह'],
  ['z', 'ज'],
];

const LATIN_VOWELS = [
  ['aa', 'ा', 'आ'],
  ['ee', 'ी', 'ई'],
  ['oo', 'ू', 'ऊ'],
  ['ai', 'ै', 'ऐ'],
  ['au', 'ौ', 'औ'],
  ['a', 'ा', 'अ'],
  ['i', 'ि', 'इ'],
  ['u', 'ु', 'उ'],
  ['e', 'े', 'ए'],
  ['o', 'ो', 'ओ'],
];

function transliterateLatinWord(word) {
  const lower = word.toLowerCase();
  let states = [{ text: '', prevWasConsonant: false }];

  const pushState = (nextStates, seen, text, prevWasConsonant) => {
    const key = `${text}|${prevWasConsonant ? 1 : 0}`;
    if (!seen.has(key) && nextStates.length < 10) {
      seen.add(key);
      nextStates.push({ text, prevWasConsonant });
    }
  };

  let i = 0;
  while (i < lower.length) {
    const slice = lower.slice(i);
    const consMatch = LATIN_CONSONANTS.find(([lat]) => slice.startsWith(lat));
    if (consMatch) {
      const [lat, dev] = consMatch;
      const devOptions = [dev];
      if (lat === 'n') devOptions.push('ण');
      if (lat === 't') devOptions.push('ट');
      if (lat === 'd') devOptions.push('ड');

      const nextStates = [];
      const seen = new Set();
      for (const st of states) {
        for (const opt of devOptions) {
          if (st.prevWasConsonant) {
            pushState(nextStates, seen, `${st.text}${HALANT}${opt}`, true);
            pushState(nextStates, seen, `${st.text}${opt}`, true);
          } else {
            pushState(nextStates, seen, `${st.text}${opt}`, true);
          }
        }
      }
      states = nextStates;
      i += lat.length;
      continue;
    }

    const vowelMatch = LATIN_VOWELS.find(([lat]) => slice.startsWith(lat));
    if (vowelMatch) {
      const [lat, matra, indep] = vowelMatch;
      const atEnd = i + lat.length >= lower.length;
      const matraOptions = [matra];
      if (lat === 'i') matraOptions.push('ी');
      if (lat === 'u') matraOptions.push('ू');

      const nextStates = [];
      const seen = new Set();
      for (const st of states) {
        if (st.prevWasConsonant) {
          if (lat === 'a') {
            if (atEnd) {
              pushState(nextStates, seen, `${st.text}${matra}`, false);
            } else {
              pushState(nextStates, seen, st.text, false);
              pushState(nextStates, seen, `${st.text}${matra}`, false);
            }
          } else {
            for (const mOpt of matraOptions) {
              pushState(nextStates, seen, `${st.text}${mOpt}`, false);
            }
          }
        } else {
          pushState(nextStates, seen, `${st.text}${indep}`, false);
        }
      }
      states = nextStates;
      i += lat.length;
      continue;
    }

    states = states.map((st) => ({ text: `${st.text}${lower[i]}`, prevWasConsonant: false }));
    i += 1;
  }

  return Array.from(new Set(states.map((st) => st.text)));
}

export function latinToDevanagariVariants(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const words = text.trim().split(/\s+/);
  let phrases = [''];
  for (let idx = 0; idx < words.length; idx += 1) {
    const w = words[idx];
    const wordVariants = /^[a-zA-Z]+$/.test(w) ? transliterateLatinWord(w) : [w];
    const sep = idx === 0 ? '' : ' ';
    phrases = addVariants(
      phrases,
      wordVariants.map((v) => `${sep}${v}`),
      10
    );
  }
  return phrases;
}

/**
 * Expands a search/ward query into bilingual (Marathi Devanagari + English Latin) candidate terms.
 */
export function expandBilingualSearchTerms(query) {
  if (typeof query !== 'string') return [];
  const trimmed = query.trim();
  if (!trimmed) return [];

  const seen = new Set();
  const terms = [];
  const pushTerm = (value) => {
    const clean = typeof value === 'string' ? value.trim() : '';
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      terms.push(clean);
    }
  };

  pushTerm(trimmed);

  const normalizedDigits = normalizeDevanagariDigits(trimmed);
  pushTerm(normalizedDigits);

  if (hasDevanagari(trimmed)) {
    for (const latin of devanagariToLatinVariants(trimmed)) {
      pushTerm(latin);
    }
  } else if (/[a-zA-Z]/.test(trimmed)) {
    for (const devanagari of latinToDevanagariVariants(trimmed)) {
      pushTerm(devanagari);
    }
  }

  return terms.slice(0, 12);
}
