/**
 * What a scan of noshow says about a presence criterion. `missing` is noshow's
 * own finding, `present` that it saw a file the rule looks for, and
 * `not-in-use` that it saw none and still reports nothing, because it does not
 * count the harness as used. `undecided` means noshow could not look everywhere the file may
 * be, so doctor's own rule decides.
 */
export type PresenceVerdict =
    "missing" | "present" | "not-in-use" | "undecided";

/** Verdicts by doctor's criterion id. */
export type PresenceVerdicts = ReadonlyMap<string, PresenceVerdict>;

export const OWN_RULE_NOTE =
    "doctor could not look at every place this file may be, so doctor's own rule decided this.";

/**
 * noshow's condition for a missing CLAUDE.md, which a `.claude/` folder no
 * longer meets. The other two criteria's descriptions already state noshow's.
 */
export const NOSHOW_DESCRIPTIONS: ReadonlyMap<string, string> = new Map([
    [
        "missing-claude-md",
        "Claude Code has no project instructions to load: no CLAUDE.md or CLAUDE.local.md at the root or in a subdirectory, no .claude/CLAUDE.md, no rules under .claude/rules/, and no AGENTS.md. Files that Git ignores, or under node_modules/, dist/ or a test fixtures folder, do not count.",
    ],
]);
