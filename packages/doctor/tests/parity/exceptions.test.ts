import Chance from "chance";
import { describe, expect, it } from "vitest";
import {
    compareTranscripts,
    type ParityException,
} from "./__tests__/exceptions.js";
import type { Entry } from "./__tests__/transcript.js";

const chance = new Chance();
const TREE = chance.word();
const INVOCATION = `doctor --${chance.word()}`;
const BEFORE = chance.sentence();
const AFTER = `${BEFORE}${chance.character()}`;

function entry(overrides: Partial<Entry> = {}): Entry {
    return {
        invocation: INVOCATION,
        exitCode: 0,
        stdout: [BEFORE],
        stderr: [""],
        ...overrides,
    };
}

function exception(overrides: Partial<ParityException> = {}): ParityException {
    return {
        tree: TREE,
        invocation: INVOCATION,
        stream: "stdout",
        actual: [AFTER],
        reason: chance.sentence(),
        approvedBy: "zach",
        ...overrides,
    };
}

describe("D1 parity exceptions", () => {
    describe.each([
        { stream: "exitCode", change: { exitCode: 1 } },
        { stream: "stdout", change: { stdout: [AFTER] } },
        { stream: "stderr", change: { stderr: [AFTER] } },
    ])("when $stream differs and nothing lists it", ({ stream, change }) => {
        it("should report the difference", () => {
            const result = compareTranscripts(
                TREE,
                [entry()],
                [entry(change)],
                [],
            );

            expect(result.differences).toEqual([
                `${INVOCATION}: ${stream} differs`,
            ]);
        });
    });

    describe("when the difference is listed", () => {
        it("should pass and use the entry", () => {
            const result = compareTranscripts(
                TREE,
                [entry()],
                [entry({ stdout: [AFTER] })],
                [exception()],
            );

            expect(result).toEqual({ differences: [], unused: [] });
        });
    });

    describe("when the output differs from what was approved", () => {
        it("should report the difference and the unused entry", () => {
            const listed = exception({ actual: [chance.sentence()] });

            const result = compareTranscripts(
                TREE,
                [entry()],
                [entry({ stdout: [AFTER] })],
                [listed],
            );

            expect(result).toEqual({
                differences: [`${INVOCATION}: stdout differs`],
                unused: [listed],
            });
        });
    });

    describe.each([
        { field: "tree", wrong: { tree: `${TREE}-other` } },
        { field: "invocation", wrong: { invocation: `${INVOCATION}-other` } },
        { field: "stream", wrong: { stream: "stderr" as const } },
    ])("when an entry names another $field", ({ wrong }) => {
        it("should not excuse the difference", () => {
            const result = compareTranscripts(
                TREE,
                [entry()],
                [entry({ stdout: [AFTER] })],
                [exception(wrong)],
            );

            expect(result.differences).toEqual([
                `${INVOCATION}: stdout differs`,
            ]);
        });
    });

    describe("when a listed difference no longer happens", () => {
        it("should report the unused entry", () => {
            const listed = exception();

            const result = compareTranscripts(
                TREE,
                [entry()],
                [entry()],
                [listed],
            );

            expect(result.unused).toEqual([listed]);
        });
    });

    describe.each([
        { side: "recorded", expected: 2, actual: 1 },
        { side: "produced", expected: 1, actual: 2 },
        { side: "both", expected: 2, actual: 2 },
    ])("when an invocation repeats in the $side transcript", (counts) => {
        it("should report it", () => {
            const repeated = (count: number) =>
                Array.from({ length: count }, () => entry());

            const result = compareTranscripts(
                TREE,
                repeated(counts.expected),
                repeated(counts.actual),
                [],
            );

            expect(result.differences).toEqual([
                `${INVOCATION}: not exactly once in both transcripts`,
            ]);
        });
    });

    describe("when an invocation is missing from one side", () => {
        it("should report it", () => {
            const result = compareTranscripts(TREE, [entry()], [], []);

            expect(result.differences).toEqual([
                `${INVOCATION}: not exactly once in both transcripts`,
            ]);
        });
    });
});
