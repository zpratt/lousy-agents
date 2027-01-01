import { describe, expect, it } from "vitest";
import type { LintOutput } from "../entities/lint.js";
import { HumanFormatter } from "./human-formatter.js";
import { JsonFormatter } from "./json-formatter.js";
import { RdjsonlFormatter } from "./rdjsonl-formatter.js";

const NAME = "a\u001bb\nc\u007f\u009b\u202e\u{e0001}";
const ESCAPED_NAME = "a\\u001bb\\nc\\u007f\\u009b\\u202e\\u{e0001}";
const WINDOWS_PATH = "C:\\repo\\CLAUDE.md";

function outputFor(filePath: string, message: string): LintOutput {
    return {
        diagnostics: [
            {
                filePath,
                line: 1,
                severity: "warning",
                message,
                field: message,
                target: "instruction",
            },
        ],
        target: "instruction",
        filesAnalyzed: [filePath, `${message}.ok`],
        summary: {
            totalFiles: 2,
            totalErrors: 0,
            totalWarnings: 1,
            totalInfos: 0,
        },
    };
}

describe("lint formatters", () => {
    describe("when a path and a message hold control characters", () => {
        it("should escape them in human output", () => {
            const result = new HumanFormatter().format([outputFor(NAME, NAME)]);

            expect(result.split("\n")).toEqual([
                `✔ ${ESCAPED_NAME}.ok: OK`,
                `⚠ ${ESCAPED_NAME}:1 [${ESCAPED_NAME}]: ${ESCAPED_NAME}`,
            ]);
        });
    });

    describe("when a path holds backslashes", () => {
        it("should leave them as they are in human output", () => {
            const result = new HumanFormatter().format([
                outputFor(WINDOWS_PATH, "m"),
            ]);

            expect(result).toContain(`${WINDOWS_PATH}:1`);
        });
    });

    describe.each([
        ["json", new JsonFormatter()],
        ["rdjsonl", new RdjsonlFormatter()],
    ])("when %s output holds control characters", (_format, formatter) => {
        it("should write them as JSON escapes that read back unchanged", () => {
            const result = formatter.format([outputFor(NAME, NAME)]);

            const parsed: unknown = JSON.parse(result);

            expect(result).not.toMatch(/[\u007f-\u009f]|\p{Cf}/u);
            expect(JSON.stringify(parsed)).toContain(
                JSON.stringify(NAME).slice(1, -1),
            );
        });
    });
});
