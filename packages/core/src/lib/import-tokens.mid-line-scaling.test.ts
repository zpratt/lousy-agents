import { describe, expect, it } from "vitest";
import { findImportTokens } from "./import-tokens.js";
import { DEFAULT_MAX_FILE_BYTES } from "./instruction-import-expand.js";

const RUNS = 5;
const TEST_TIMEOUT_MS = 60_000;
const FILE_LIMIT_BUDGET_MS = 1_000;
const MAX_DOUBLING_RATIO = 3;
const MEASUREMENT_FLOOR_MS = 50;
const LINE_BYTES = 64 * 1024;
const QUARTER_MIB = 256 * 1024;

const SEPARATED_PAIRS = [
    ["a code span and a space", "`x` @a "],
    ["a no-break space", " @a "],
    ["a tab", "\t@a "],
] as const;

/** Lines of at least 64 KiB, each made of the unit repeated. */
function longLinesOf(unit: string, totalBytes: number): string {
    const unitsPerLine = Math.ceil(LINE_BYTES / unit.length);
    const line = `${unit.repeat(unitsPerLine)}\n`;
    const lines = Math.max(1, Math.floor(totalBytes / line.length));
    return line.repeat(lines);
}

/**
 * The time of one call, taken over at least the measurement floor: a run
 * shorter than the floor is repeated, and the time per call is kept.
 */
function oneTimingMs(content: string): number {
    let calls = 0;
    const start = performance.now();
    let elapsed = 0;
    do {
        findImportTokens(content);
        calls += 1;
        elapsed = performance.now() - start;
    } while (elapsed < MEASUREMENT_FLOOR_MS);
    return elapsed / calls;
}

/**
 * The fastest timing of each content, after one untimed call to warm up.
 * The contents are timed in alternation, so a slow moment on a busy machine
 * falls on both rather than on one.
 */
function fastestCallsMs(contents: readonly string[]): number[] {
    for (const content of contents) {
        findImportTokens(content);
    }
    const fastest = contents.map(() => Number.POSITIVE_INFINITY);
    for (let run = 0; run < RUNS; run += 1) {
        contents.forEach((content, index) => {
            fastest[index] = Math.min(
                fastest[index] ?? Number.POSITIVE_INFINITY,
                oneTimingMs(content),
            );
        });
    }
    return fastest;
}

/**
 * Steps the scan reports through its counting hook. Unlike a timing, the
 * count does not depend on how busy the machine is, so the doubling check is
 * deterministic; the one-second budget above still times the real call.
 */
function stepsTaken(content: string): number {
    let steps = 0;
    findImportTokens(content, (counted) => {
        steps += counted;
    });
    return steps;
}

describe("findImportTokens with mid-line @ tokens", () => {
    describe.each(SEPARATED_PAIRS)(
        "when long lines repeat @ after %s",
        (_label, unit) => {
            it(
                "should return within one second at the file size limit",
                () => {
                    const content = longLinesOf(unit, DEFAULT_MAX_FILE_BYTES);

                    const [fastest] = fastestCallsMs([content]);

                    expect(fastest).toBeLessThan(FILE_LIMIT_BUDGET_MS);
                },
                TEST_TIMEOUT_MS,
            );

            it("should take less than three times as many steps for twice the content", () => {
                const single = stepsTaken(longLinesOf(unit, QUARTER_MIB));
                const double = stepsTaken(longLinesOf(unit, 2 * QUARTER_MIB));

                expect(single).toBeGreaterThan(0);
                expect(double / single).toBeLessThan(MAX_DOUBLING_RATIO);
            });
        },
    );
});
