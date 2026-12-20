// Known hypertension (asked as Yes / No / Don't know since December 2026)
// and the anonymous tally of people who were offered a check but declined.

export const KNOWN_HTN_OPTIONS = ["Yes", "No", "Don't know"] as const;
export type KnownHtnStatus = (typeof KNOWN_HTN_OPTIONS)[number];

// The old yes/no boolean is kept for earlier records and for anything that
// still reads it: Yes -> true, No -> false, Don't know -> null.
export function knownHtnBoolean(status: KnownHtnStatus): boolean | null {
  return status === "Yes" ? true : status === "No" ? false : null;
}

// Label for a record, falling back to the old boolean for records saved
// before the three-way question existed.
export function knownHtnLabel(status: string | null | undefined, legacy: boolean | null | undefined): string {
  if (status) return status;
  return legacy === true ? "Yes" : legacy === false ? "No" : "Not recorded";
}

export function countKnownHtn(rows: { knownHypertensionStatus?: string | null; knownHypertension?: boolean | null }[]) {
  return rows.reduce((c, r) => {
    const label = knownHtnLabel(r.knownHypertensionStatus, r.knownHypertension);
    if (label === "Yes") c.yes++;
    else if (label === "No") c.no++;
    else if (label === "Don't know") c.dontKnow++;
    else c.notRecorded++;
    return c;
  }, { yes: 0, no: 0, dontKnow: 0, notRecorded: 0 });
}

// Uptake: of everyone offered a check, how many had one. Declines hold no
// personal data, so this counts screening records, not unique people.
export function uptake(screened: number, declined: number) {
  const offered = screened + declined;
  return { offered, screened, declined, percent: offered ? Math.round((screened / offered) * 100) : null };
}

export const DECLINE_REASON_MAX = 300;
