import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Chance from "chance";
import { describe, expect, it } from "vitest";
import {
    applyBreak,
    type Break,
    BreaksSchema,
    targetPath,
    verdictFor,
} from "./__tests__/mutations.js";

const chance = new Chance();
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve("/", chance.word());
const FOUND = chance.guid();

function change(): Break {
    return {
        name: chance.word(),
        file: `${chance.word()}.ts`,
        find: FOUND,
        replace: chance.word(),
    };
}

describe("D1 parity mutation check", () => {
    describe("when a break's text is in the file once", () => {
        it("should replace it", () => {
            const broken = change();

            const result = applyBreak(`a ${FOUND} b`, broken);

            expect(result).toBe(`a ${broken.replace} b`);
        });
    });

    describe.each([
        { times: 0, source: chance.sentence() },
        { times: 2, source: `${FOUND} ${FOUND}` },
    ])("when a break's text is there $times times", ({ times, source }) => {
        it("should refuse it", () => {
            expect(() => applyBreak(source, change())).toThrow(
                `found it ${times} times`,
            );
        });
    });

    describe.each(["../outside.ts", "/etc/hosts"])(
        "when a break names %s",
        (file) => {
            it("should refuse it", () => {
                expect(() => targetPath(ROOT, file)).toThrow(
                    "outside the repository",
                );
            });
        },
    );

    describe("when a break names a file in the repository", () => {
        it("should resolve it there", () => {
            expect(targetPath(ROOT, "src/a.ts")).toBe(
                join(ROOT, "src", "a.ts"),
            );
        });
    });

    describe.each([
        {
            outcome: "a test failed",
            report: { success: false, numFailedTests: 1 },
            verdict: "caught",
        },
        {
            outcome: "every test passed",
            report: { success: true, numFailedTests: 0 },
            verdict: "survived",
        },
        {
            outcome: "the suite broke without a failing test",
            report: { success: false, numFailedTests: 0 },
            verdict: "did not run",
        },
        {
            outcome: "no report was written",
            report: undefined,
            verdict: "did not run",
        },
    ])("when $outcome", ({ report, verdict }) => {
        it(`should report the break as ${verdict}`, () => {
            expect(verdictFor(report)).toBe(verdict);
        });
    });

    describe("when the listed breaks are read", () => {
        it("should accept every entry and give each its own name", async () => {
            const listed = BreaksSchema.parse(
                JSON.parse(
                    await readFile(resolve(here, "breaks.json"), "utf8"),
                ),
            );

            const names = listed.map((item) => item.name);

            expect(new Set(names).size).toBe(names.length);
        });
    });
});
