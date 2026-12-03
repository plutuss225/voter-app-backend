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
