/**
 * What a scan of noshow says about a presence criterion. `missing` is noshow's
 * own finding. `undecided` means noshow could not look everywhere the file may
 * be, so doctor's own rule decides.
 */
export type PresenceVerdict = "missing" | "present" | "undecided";

/** Verdicts by doctor's criterion id. */
export type PresenceVerdicts = ReadonlyMap<string, PresenceVerdict>;

export const OWN_RULE_NOTE =
    "noshow could not look at every place this file may be, so doctor's own rule decided this.";
