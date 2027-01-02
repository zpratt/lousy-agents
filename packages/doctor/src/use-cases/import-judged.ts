/** Which files noshow reads `@` imports and mentions in. */

import type { ImportVerdicts } from "./import-verdicts.js";

/**
 * The files Claude Code starts from, as noshow reads them: memory files and
 * rules in any folder, commands at the root, and a skill's own SKILL.md.
 */
const ENTRY_FILES: readonly RegExp[] = [
    /(^|\/)CLAUDE(\.local)?\.md$/,
    /(^|\/)\.claude\/rules\/.+\.md$/,
    /^\.claude\/commands\/.+\.md$/,
    /(^|\/)\.claude\/skills\/[^/]+\/SKILL\.md$/,
];

/** Claude Code reads a command's or a SKILL.md's mention from the root. */
export const COMMAND_OR_SKILL =
    /(^|\/)\.claude\/(commands\/|skills\/([^/]+\/)*SKILL\.md$)/;

/**
 * Whether doctor's own check still speaks for this file: anything noshow does
 * not read, so that nothing doctor finds today is dropped for want of a look.
 */
export function checksItself(path: string, verdicts: ImportVerdicts): boolean {
    return (
        !verdicts.loaded.has(path) &&
        !ENTRY_FILES.some((entry) => entry.test(path))
    );
}
