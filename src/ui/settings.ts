/**
 * Settings-screen logic as pure functions (T14, specs S3/S6): goal targets
 * and milestone interval mapped onto the store's settings keys (the exact
 * keys `GoalProjector` reads: `goal.<g>.target`, `goal.milestones.followers_every`).
 *
 * Pure and synchronous: validation issues are returned, never thrown, so the
 * UI can show them inline and keep the user's input.
 */

export interface GoalTargetsInput {
  followers?: string | number;
  kicks?: string | number;
  subs?: string | number;
  followersEvery?: string | number;
}

export interface FieldIssue {
  field: string;
  message: string;
}

export interface GoalSettingsResult {
  /** Settings keys to persist (only for valid, non-empty values). */
  settings: Record<string, string>;
  /** Invalid fields (shown inline); their values are never persisted. */
  issues: FieldIssue[];
}

const GOAL_FIELDS = ["followers", "kicks", "subs"] as const;

/** Finite positive number from a number or numeric string; undefined otherwise. */
export function positiveNumber(value: string | number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const text = typeof value === "number" ? String(value) : value.trim();
  if (text === "") return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Whether the form actually provided a value (empty string counts as absent). */
export function provided(value: string | number | undefined): boolean {
  return typeof value === "number" ? true : value !== undefined && value.trim() !== "";
}

/**
 * Maps the goal form to settings. Empty values are omitted (that goal stays
 * untargeted — the projector never invents a target); invalid values produce
 * a field issue and are omitted too.
 */
export function goalSettings(input: GoalTargetsInput): GoalSettingsResult {
  const settings: Record<string, string> = {};
  const issues: FieldIssue[] = [];

  for (const field of GOAL_FIELDS) {
    const raw = input[field];
    const value = positiveNumber(raw);
    if (value !== undefined) {
      settings[`goal.${field}.target`] = String(value);
    } else if (provided(raw)) {
      issues.push({ field, message: "Enter a number greater than zero, or leave it empty." });
    }
  }

  const everyRaw = input.followersEvery;
  const every = positiveNumber(everyRaw);
  if (every !== undefined) {
    settings["goal.milestones.followers_every"] = String(Math.floor(every));
  } else if (provided(everyRaw)) {
    issues.push({
      field: "followersEvery",
      message: "Enter a whole number of at least 1, or leave it empty.",
    });
  }

  return { settings, issues };
}
