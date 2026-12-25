const STATUS_LABELS = {
  en: {
    loyal: 'Loyal',
    opponent: 'Opposition',
    doubted: 'Neutral',
    other: 'Others',
    pending: 'Pending',
    green: 'Green',
    red: 'Red',
    yellow: 'Yellow',
    white: 'White',
    chocolate: 'Chocolate',
    orange: 'Orange',
    blue: 'Blue',
    violet: 'Violet',
    pink: 'Pink',
  },
  mr: {
    loyal: 'निष्ठावंत',
    opponent: 'विरोधक',
    doubted: 'संशयित',
    other: 'इतर',
    pending: 'प्रलंबित',
    green: 'हिरवा',
    red: 'लाल',
    yellow: 'पिवळा',
    white: 'पांढरा',
    chocolate: 'चॉकलेटी',
    orange: 'केशरी',
    blue: 'निळा',
    violet: 'जांभळा',
    pink: 'गुलाबी',
  },
};

const CONDITION_LABELS = {
  en: { shifted: 'Shifted', dead: 'Dead', active: 'Active' },
  mr: { shifted: 'स्थलांतरित', dead: 'मृत', active: 'सक्रिय' },
};

const GENDER_LABELS = {
  en: { Male: 'Male', Female: 'Female', Other: 'Other' },
  mr: { Male: 'पुरुष', Female: 'महिला', Other: 'इतर' },
};

const RELATION_LABELS = {
  en: { Father: 'Father', Mother: 'Mother', Husband: 'Husband', Wife: 'Wife', Other: 'Other' },
  mr: { Father: 'वडील', Mother: 'आई', Husband: 'पती', Wife: 'पत्नी', Other: 'इतर' },
};

const RELATIONSHIP_TO_HEAD_LABELS = {
  en: { Son: 'Son', Daughter: 'Daughter', Wife: 'Wife', Husband: 'Husband', Head: 'Head', Member: 'Member' },
  mr: { Son: 'मुलगा', Daughter: 'मुलगी', Wife: 'पत्नी', Husband: 'पती', Head: 'कुटुंब प्रमुख', Member: 'सदस्य' },
};

const SEGMENT_LABELS = {
  en: { loyal: 'Loyal', opposition: 'Opposition', neutral: 'Neutral', others: 'Others' },
  mr: { loyal: 'निष्ठावंत', opposition: 'विरोधक', neutral: 'तटस्थ', others: 'इतर' },
};

const WORD_OVERRIDES = {
  shivsena: 'शिवसेना',
  prabhag: 'प्रभाग',
  maharana: 'महाराणा',
  park: 'पार्क',
  sector: 'सेक्टर',
  phase: 'फेज',
  hospital: 'हॉस्पिटल',
  temple: 'टेम्पल',
  nigdi: 'निगडी',
  akurdi: 'आकुर्डी',
  bhosari: 'भोसरी',
  kalewadi: 'काळेवाडी',
  wakad: 'वाकड',
  sangvi: 'सांगवी',
  dighi: 'दिघी',
  pcmc: 'पीसीएमसी',
  polling: 'पोलिंग',
  station: 'स्टेशन',
  center: 'सेंटर',
  hall: 'हॉल',
  building: 'बिल्डिंग',
  apartment: 'अपार्टमेंट',
  society: 'सोसायटी',
  house: 'हाऊस',
  plot: 'प्लॉट',
  lane: 'लेन',
  gandhi: 'गांधी',
  nehru: 'नेहरू',
  ambedkar: 'आंबेडकर',
  shivaji: 'शिवाजी',
  patel: 'पटेल',
  subhash: 'सुभाष',
  ward: 'प्रभाग',
  nagar: 'नगर',
  chowk: 'चौक',
  colony: 'कॉलनी',
  marg: 'मार्ग',
  road: 'रोड',
  street: 'रस्ता',
  gali: 'गल्ली',
  booth: 'मतदान केंद्र',
  school: 'शाळा',
  college: 'महाविद्यालय',
  gaon: 'गाव',
  pune: 'पुणे',
  delhi: 'दिल्ली',
  mumbai: 'मुंबई',
  maharashtra: 'महाराष्ट्र',
  pimpri: 'पिंपरी',
  pimpari: 'पिंपरी',
  chinchwad: 'चिंचवड',
  chinchavad: 'चिंचवड',
  mahanagarapalika: 'महानगरपालिका',
  shastri: 'शास्त्री',
  laxmi: 'लक्ष्मी',
  patil: 'पाटील',
  sharma: 'शर्मा',
  verma: 'वर्मा',
  kulkarni: 'कुलकर्णी',
  deshmukh: 'देशमुख',
  joshi: 'जोशी',
  pawar: 'पवार',
  jadhav: 'जाधव',
  shinde: 'शिंदे',
};

const CONSONANTS = [
  ['ksh', 'क्ष'], ['gny', 'ज्ञ'], ['sh', 'श'], ['ch', 'च'], ['kh', 'ख'], ['gh', 'घ'],
  ['jh', 'झ'], ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'], ['bh', 'भ'], ['ng', 'ंग'],
  ['k', 'क'], ['g', 'ग'], ['c', 'क'], ['j', 'ज'], ['t', 'त'], ['d', 'द'],
  ['n', 'न'], ['p', 'प'], ['f', 'फ'], ['b', 'ब'], ['m', 'म'], ['y', 'य'],
  ['r', 'र'], ['l', 'ल'], ['v', 'व'], ['w', 'व'], ['s', 'स'], ['h', 'ह'],
  ['z', 'झ'], ['q', 'क'], ['x', 'क्स'],
];

const VOWELS_INDEP = [
  ['aa', 'आ'], ['ai', 'ऐ'], ['au', 'औ'], ['ee', 'ई'], ['oo', 'ऊ'],
  ['a', 'अ'], ['i', 'इ'], ['u', 'उ'], ['e', 'ए'], ['o', 'ओ'],
];

const VOWEL_MATRAS = [
  ['aa', 'ा'], ['ai', 'ै'], ['au', 'ौ'], ['ee', 'ी'], ['oo', 'ू'],
  ['a', ''], ['i', 'ि'], ['u', 'ु'], ['e', 'े'], ['o', 'ो'],
];

function transliterateWordToMarathi(word) {
  if (!/^[a-zA-Z]+$/.test(word)) return word;
  const lower = word.toLowerCase();
  if (WORD_OVERRIDES[lower]) return WORD_OVERRIDES[lower];

  let out = '';
  let i = 0;
  let prevWasConsonant = false;

  while (i < lower.length) {
    const rest = lower.slice(i);

    if (!prevWasConsonant) {
      const indep = VOWELS_INDEP.find(([pat]) => rest.startsWith(pat));
      if (indep) {
        out += indep[1];
        i += indep[0].length;
        prevWasConsonant = false;
        continue;
      }
    } else {
      const matra = VOWEL_MATRAS.find(([pat]) => rest.startsWith(pat));
      if (matra) {
        out += matra[1];
        i += matra[0].length;
        prevWasConsonant = false;
        continue;
      }
    }

    const cons = CONSONANTS.find(([pat]) => rest.startsWith(pat));
    if (cons) {
      if (prevWasConsonant) {
        out += '्';
      }
      out += cons[1];
      i += cons[0].length;
      prevWasConsonant = true;
      continue;
    }

    out += word[i];
    i += 1;
    prevWasConsonant = false;
  }

  return out;
}

/**
 * Transliterates ASCII English text to Marathi Devanagari script when lang === 'mr'.
 */
export function toMarathiScript(text) {
  if (typeof text !== 'string' || !text.trim()) return text;
  if (/[\u0900-\u097F]/.test(text)) return text;
  return text.replace(/[a-zA-Z]+/g, (word) => transliterateWordToMarathi(word));
}

/**
 * Resolves 'mr' or 'en' from ?lang=mr|en, x-lang header, or Accept-Language header.
 */
export function resolveLanguage(req) {
  const raw =
    req.query?.lang ??
    req.query?.language ??
    req.query?.locale ??
    req.get?.('x-lang') ??
    req.get?.('x-language') ??
    req.get?.('accept-language') ??
    'en';
  const normalized = String(raw).trim().toLowerCase();
  if (normalized.startsWith('mr') || normalized === 'marathi') {
    return 'mr';
  }
  return 'en';
}

/**
 * Recursively enriches API response payloads with localized Marathi/English labels.
 */
export function localizePayload(value, lang = 'en') {
  if (Array.isArray(value)) {
    return value.map((item) => localizePayload(item, lang));
  }
  if (!value || typeof value !== 'object' || value instanceof Date) {
    return value;
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = localizePayload(v, lang);
  }

  // Enrich voter / status-color objects
  if ('epicNumber' in out || ('colorCode' in out && 'status' in out)) {
    const statusKey = out.status ?? 'pending';
    const colorKey = out.colorCode ?? 'pending';
    out.statusLabel = STATUS_LABELS[lang]?.[statusKey] ?? STATUS_LABELS.en[statusKey] ?? statusKey;
    out.colorLabel = STATUS_LABELS[lang]?.[colorKey] ?? STATUS_LABELS.en[colorKey] ?? colorKey;
  }

  if ('voterCondition' in out) {
    const condKey = out.voterCondition ?? 'active';
    out.conditionLabel = CONDITION_LABELS[lang]?.[condKey] ?? CONDITION_LABELS.en[condKey] ?? condKey;
  }

  if ('gender' in out && typeof out.gender === 'string') {
    out.genderLabel = GENDER_LABELS[lang]?.[out.gender] ?? out.gender;
  }

  if ('relationType' in out && typeof out.relationType === 'string') {
    out.relationTypeLabel = RELATION_LABELS[lang]?.[out.relationType] ?? out.relationType;
  }

  if ('relationshipToHead' in out && typeof out.relationshipToHead === 'string') {
    out.relationshipToHeadLabel =
      RELATIONSHIP_TO_HEAD_LABELS[lang]?.[out.relationshipToHead] ?? out.relationshipToHead;
  }

  if (lang === 'mr') {
    // Prefer saved Marathi columns from the database when available
    const marathiFieldPairs = [
      ['fullName', 'fullNameMr'],
      ['voterName', 'voterNameMr'],
      ['relativeName', 'relativeNameMr'],
      ['headName', 'headNameMr'],
      ['addressLine', 'addressLineMr'],
      ['wardName', 'wardNameMr'],
      ['constituency', 'constituencyMr'],
      ['name', 'nameMr'],
      ['ward', 'wardMr'],
    ];
    for (const [primaryField, mrField] of marathiFieldPairs) {
      if (
        typeof out[primaryField] === 'string' &&
        typeof out[mrField] === 'string' &&
        out[mrField].trim()
      ) {
        out[primaryField] = out[mrField].trim();
      }
    }

    const textFields = [
      'name',
      'partyName',
      'fullName',
      'voterName',
      'relativeName',
      'wardName',
      'headName',
      'addressLine',
      'pollingBooth',
      'constituency',
      'city',
      'state',
    ];
    for (const field of textFields) {
      if (typeof out[field] === 'string') {
        out[field] = toMarathiScript(out[field]);
      }
    }
  }

  // Enrich chartSegments & voter-distribution segments
  if ('key' in out && 'label' in out && 'color' in out && STATUS_LABELS[lang]?.[out.key]) {
    out.label = STATUS_LABELS[lang][out.key];
  }
  if ('id' in out && 'percentage' in out && SEGMENT_LABELS[lang]?.[out.id]) {
    out.label = SEGMENT_LABELS[lang][out.id];
  }

  return out;
}

/**
 * Express middleware that attaches req.lang and localizes JSON responses for ?lang=mr|en.
 */
export function languageMiddleware(req, res, next) {
  const lang = resolveLanguage(req);
  req.lang = lang;

  if (lang === 'en') {
    return next();
  }

  const originalJson = res.json.bind(res);
  res.json = (body) => originalJson(localizePayload(body, lang));
  return next();
}
