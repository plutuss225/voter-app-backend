export const DEFAULT_VOTER_STATUS = {
  colorCode: null,
  meaning: null,
  status: 'pending',
  isVisited: false,
};

export const VOTER_STATUS_COLORS = [
  { colorCode: 'green', meaning: 'loyal' },
  { colorCode: 'red', meaning: 'opponent' },
  { colorCode: 'yellow', meaning: 'doubted' },
  { colorCode: 'white', meaning: 'other' },
  { colorCode: 'chocolate', meaning: null },
  { colorCode: 'orange', meaning: null },
  { colorCode: 'blue', meaning: null },
  { colorCode: 'violet', meaning: null },
  { colorCode: 'pink', meaning: null },
];

const COLOR_MAP = new Map(VOTER_STATUS_COLORS.map((entry) => [entry.colorCode, entry]));

const MEANING_TO_COLOR = new Map([
  ['loyal', 'green'],
  ['opponent', 'red'],
  ['opponant', 'red'],
  ['doubted', 'yellow'],
  ['douted', 'yellow'],
  ['other', 'white'],
]);

/**
 * Resolves a color code, status meaning, or 'pending' into { colorCode, status, meaning, isVisited }.
 * Changing from default 'pending' to any color marks the voter as visited (isVisited: true).
 */
export function resolveVoterColorStatus(input) {
  if (typeof input !== 'string') return null;
  const normalized = input.trim().toLowerCase();
  if (!normalized) return null;

  if (normalized === 'pending') {
    return { ...DEFAULT_VOTER_STATUS };
  }

  const colorCode = COLOR_MAP.has(normalized)
    ? normalized
    : MEANING_TO_COLOR.get(normalized) ?? null;

  if (!colorCode) return null;

  const entry = COLOR_MAP.get(colorCode);
  return {
    colorCode: entry.colorCode,
    meaning: entry.meaning,
    status: entry.meaning ?? entry.colorCode,
    isVisited: true,
  };
}

/**
 * Formats status-color count rows into a complete report payload including zero-count colors and pending.
 */
export function buildStatusColorCounts(rawCountsMap = new Map(), totalVoters = 0) {
  const counts = {};
  const statusColors = VOTER_STATUS_COLORS.map((entry) => {
    const count = Number(rawCountsMap.get(entry.colorCode) ?? 0);
    counts[entry.colorCode] = count;
    return {
      colorCode: entry.colorCode,
      meaning: entry.meaning,
      status: entry.meaning ?? entry.colorCode,
      count,
      percentage: totalVoters > 0 ? Number(((count / totalVoters) * 100).toFixed(2)) : 0,
    };
  });

  const pendingCount = Number(rawCountsMap.get('pending') ?? 0);
  counts.pending = pendingCount;
  statusColors.push({
    colorCode: null,
    meaning: null,
    status: 'pending',
    count: pendingCount,
    percentage: totalVoters > 0 ? Number(((pendingCount / totalVoters) * 100).toFixed(2)) : 0,
  });

  return { counts, statusColors };
}

export const VOTER_DISTRIBUTION_SEGMENT_META = [
  {
    id: 'loyal',
    label: 'Loyal',
    color: '#16A34A',
    labelColor: '#FFFFFF',
    pillBg: '#E6F7ED',
    pillText: '#15803D',
  },
  {
    id: 'opposition',
    label: 'Opposition',
    color: '#E63928',
    labelColor: '#FFFFFF',
    pillBg: '#FCE8EA',
    pillText: '#DC2626',
  },
  {
    id: 'neutral',
    label: 'Neutral',
    color: '#F5C018',
    labelColor: '#1C1917',
    pillBg: '#FEF3DC',
    pillText: '#B45309',
  },
  {
    id: 'others',
    label: 'Others',
    color: '#ECEEF5',
    labelColor: '#1C1917',
    pillBg: '#EEF0F6',
    pillText: '#475569',
  },
];

/**
 * Formats voter status counts into dashboard VoterDistributionSegment[] with integer percentages summing to 100.
 */
export function buildVoterDistributionSegments(rawCountsMap = new Map()) {
  let loyalCount = 0;
  let oppositionCount = 0;
  let neutralCount = 0;
  let othersCount = 0;

  for (const [key, value] of rawCountsMap.entries()) {
    const count = Number(value ?? 0);
    if (key === 'green') loyalCount += count;
    else if (key === 'red') oppositionCount += count;
    else if (key === 'yellow') neutralCount += count;
    else othersCount += count;
  }

  const rawCounts = [loyalCount, oppositionCount, neutralCount, othersCount];
  const total = rawCounts.reduce((sum, n) => sum + n, 0);

  let percentages = [0, 0, 0, 0];
  if (total > 0) {
    const exact = rawCounts.map((c) => (c / total) * 100);
    percentages = exact.map((val) => Math.floor(val));
    let remainder = 100 - percentages.reduce((sum, p) => sum + p, 0);
    const ranked = exact
      .map((val, idx) => ({ idx, frac: val - Math.floor(val) }))
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
    for (let i = 0; i < ranked.length && remainder > 0; i += 1) {
      percentages[ranked[i].idx] += 1;
      remainder -= 1;
    }
  }

  return VOTER_DISTRIBUTION_SEGMENT_META.map((meta, idx) => ({
    ...meta,
    count: rawCounts[idx],
    percentage: percentages[idx],
  }));
}
