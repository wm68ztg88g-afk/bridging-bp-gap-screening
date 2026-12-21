// Follow-up tracking for the admin view.
// Amber and red records are contacted by the SGH project team; yellow and
// green are self-directed, so only amber and red can become overdue.

import type { BpBand } from "./bp-protocol";

export const FOLLOW_UP_STATUSES = [
  "Not yet reviewed",
  "Unable to contact",
  "Contacted — advice given",
  "Referred to GP",
  "Referred to Acute Hypertension Clinic",
  "Appointment booked",
  "Attended",
  "Did not attend",
  "No contact route — self-referral advised",
  "No action needed",
] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export const RESULT_OPTIONS = [
  "Not yet known",
  "New hypertension confirmed",
  "Hypertension not confirmed",
  "Already known hypertension",
] as const;
export type ResultOption = (typeof RESULT_OPTIONS)[number];

export const NOT_REVIEWED: FollowUpStatus = "Not yet reviewed";

/** Hours allowed before an un-reviewed record is overdue. */
export const FOLLOW_UP_DEADLINE_HOURS: Partial<Record<BpBand, number>> = {
  Red: 48,
  Amber: 28 * 24,
};

/** "No action needed" on an amber or red record must carry a reason. */
export function needsReason(band: BpBand, status: string): boolean {
  return status === "No action needed" && (band === "Red" || band === "Amber");
}

export function followUpDeadline(band: BpBand, createdAtIso: string): Date | null {
  const hours = FOLLOW_UP_DEADLINE_HOURS[band];
  if (hours === undefined) return null;
  const start = new Date(createdAtIso).getTime();
  if (!Number.isFinite(start)) return null;
  return new Date(start + hours * 3600 * 1000);
}

/** Overdue = amber/red, still not reviewed, and past its deadline. */
export function isOverdue(band: BpBand, status: string, createdAtIso: string, now: Date = new Date()): boolean {
  if (status !== NOT_REVIEWED) return false;
  const deadline = followUpDeadline(band, createdAtIso);
  return deadline !== null && now.getTime() > deadline.getTime();
}

/** Amber/red that still needs the project team to act. */
export function needsAction(band: BpBand, status: string): boolean {
  return (band === "Red" || band === "Amber") && (status === NOT_REVIEWED || status === "Unable to contact");
}

const BAND_RANK: Record<BpBand, number> = { Red: 0, Amber: 1, Yellow: 2, Green: 3 };

/** Sort key: overdue first, then items needing action, then band severity, then newest. */
export function compareForAdmin(
  a: { band: BpBand; status: string; createdAt: string; flagged?: boolean },
  b: { band: BpBand; status: string; createdAt: string; flagged?: boolean },
  now: Date = new Date(),
): number {
  // Flagged (e.g. red with no contact details) and overdue come first.
  const rank = (r: typeof a) =>
    r.flagged && r.status === NOT_REVIEWED ? 0 : isOverdue(r.band, r.status, r.createdAt, now) ? 0 : needsAction(r.band, r.status) ? 1 : 2;
  return (
    rank(a) - rank(b) ||
    BAND_RANK[a.band] - BAND_RANK[b.band] ||
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

/** Unique people approximated by name + date of birth (case/space-insensitive). */
export function countUniquePeople(rows: { patientName: string; dob: string }[]): number {
  return new Set(rows.map((r) => `${r.patientName.trim().toLowerCase().replace(/\s+/g, " ")}|${r.dob}`)).size;
}

// Where and when someone was booked or seen after their check (December 2026).
export const SEEN_PLACES = ["Medical SDEC", "Acute Hypertension Clinic", "GP", "Other"] as const;
export type SeenPlace = (typeof SEEN_PLACES)[number];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date in the UK, as YYYY-MM-DD. */
export function ukDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d);
}

/** Checks the place and dates for a follow-up update. Returns a message, or null if fine. */
export function seenError(
  f: { outcome: string; seenPlace?: string | null; bookedFor?: string | null; seenOn?: string | null },
  screeningDateIso: string,
  now: Date = new Date(),
): string | null {
  const checked = ukDay(new Date(screeningDateIso));
  for (const d of [f.bookedFor, f.seenOn]) {
    if (d && (!ISO_DAY.test(d) || Number.isNaN(new Date(d).getTime()))) return "Check the date.";
    if (d && d < checked) return "The date can't be before their blood pressure check.";
  }
  if (f.seenOn && f.seenOn > ukDay(now)) return "The date they were seen can't be in the future.";
  if (f.outcome === "Attended" && (!f.seenPlace || !f.seenOn)) return "Add where and when they were seen.";
  if (f.outcome === "Appointment booked" && (!f.seenPlace || !f.bookedFor)) return "Add where and when they are booked.";
  return null;
}

/** Whole days from the check to being seen. */
export function daysToSeen(screeningDateIso: string, seenOn?: string | null): number | null {
  if (!seenOn) return null;
  const days = Math.round((Date.parse(seenOn) - Date.parse(ukDay(new Date(screeningDateIso)))) / 86400000);
  return Number.isFinite(days) ? days : null;
}

/** Tally of what happened after the check. Only "Attended" counts as seen. */
export function countSeen(rows: { band: BpBand; outcome: string; seenPlace?: string | null; seenOn?: string | null; screeningDate: string }[]) {
  const seen = rows.filter((r) => r.outcome === "Attended");
  const at = (p: SeenPlace) => seen.filter((r) => r.seenPlace === p).length;
  const redDays = seen
    .filter((r) => r.band === "Red")
    .map((r) => daysToSeen(r.screeningDate, r.seenOn))
    .filter((d): d is number => d !== null)
    .sort((a, b) => a - b);
  const mid = redDays.length / 2;
  return {
    total: seen.length,
    sdec: at("Medical SDEC"),
    clinic: at("Acute Hypertension Clinic"),
    gp: at("GP"),
    other: at("Other"),
    placeNotRecorded: seen.filter((r) => !r.seenPlace).length,
    booked: rows.filter((r) => r.outcome === "Appointment booked").length,
    didNotAttend: rows.filter((r) => r.outcome === "Did not attend").length,
    redMedianDays: redDays.length === 0 ? null
      : redDays.length % 2 ? redDays[Math.floor(mid)] : (redDays[mid - 1] + redDays[mid]) / 2,
  };
}
