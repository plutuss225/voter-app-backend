export const DEFAULT_STAFF_ROLE = 'field_executive';

export const STAFF_ROLE_DEFINITIONS = [
  { role: 'field_executive', label: 'Field Executive' },
  { role: 'event_executive', label: 'Event Executive' },
  { role: 'pr_office_executive', label: 'PR Office Executive' },
];

export const STAFF_ROLES = STAFF_ROLE_DEFINITIONS.map((entry) => entry.role);

const STAFF_ROLE_SET = new Set(STAFF_ROLES);

/**
 * Normalizes and validates a staff role string.
 * Returns the canonical role name, or null if the input is not a recognized role.
 */
export function resolveStaffRole(input) {
  if (typeof input !== 'string') return null;
  const normalized = input.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!normalized) return null;
  return STAFF_ROLE_SET.has(normalized) ? normalized : null;
}
