const DAY = 86_400_000;
// The phone's Hermes has no Intl.RelativeTimeFormat, so these spell out its "en" short form with numeric "auto".
const UNITS = [
  [365 * DAY, "last yr.", "yr."],
  [30 * DAY, "last mo.", "mo."],
  [DAY, "yesterday", "days"],
  [3_600_000, "1 hr. ago", "hr."],
  [60_000, "1 min. ago", "min."],
] as const;

/** How long ago an ISO time was, in Orca's short form, or "now" inside a minute. */
export function ago(iso: string, now = Date.now()): string {
  const elapsed = now - new Date(iso).getTime();
  for (const [size, one, unit] of UNITS) {
    const count = Math.floor(elapsed / size);
    if (count >= 1) return count === 1 ? one : `${count} ${unit} ago`;
  }
  return "now";
}
