import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Chance from "chance";
import { describe, expect, it } from "vitest";
import { record } from "./__tests__/record.js";
import {
    type Entry,
    requireRecordable,
    toEntry,
} from "./__tests__/transcript.js";

const chance = new Chance();
function entry(overrides: Partial<Entry> = {}): Entry {
    return {
        invocation: `doctor --${chance.word()}`,
        exitCode: 0,
        stdout: [chance.sentence()],
        stderr: [""],
        ...overrides,
    };
}

const ESCAPE = String.fromCharCode(27);
const LINE_LENGTH = 998;

function logLine(message: string, time: string, length = LINE_LENGTH) {
    return `${message.padEnd(length - time.length)}${time}`;
}

function transcribed(stdout: string, terminal = true) {
    return toEntry(
        {
            args: [],
            ...(terminal
                ? { terminal: { prompt: "Is this intentional?", keys: "y" } }
                : {}),
        },
        { exitCode: 0, stdout, stderr: "" },
        chance.guid(),
    ).stdout;
}

describe("D1 parity recording", () => {
    describe.each([0, 1, 2])("when a run exits %i", (exitCode) => {
        it("should accept it", () => {
            expect(() =>
                requireRecordable([entry({ exitCode })]),
            ).not.toThrow();
        });
    });

    describe.each([
        { crash: "an undocumented exit code", change: { exitCode: 134 } },
        {
            crash: "a stack trace on stderr",
            change: {
                exitCode: 1,
                stderr: ["    at run (file:///cli.js:1:2)"],
            },
        },
        {
            crash: "a stack frame that opens its properties",
            change: {
                exitCode: 1,
                stderr: ["    at open (node:fs:1:2) {"],
            },
        },
        {
            crash: "a system error without frames",
            change: {
                exitCode: 1,
                stderr: ["[Error: EACCES: permission denied] {"],
            },
        },
        {
            crash: "a thrown value that is not an Error",
            change: { exitCode: 1, stderr: [chance.word(), ""] },
        },
    ])("when a run ends with $crash", ({ change }) => {
        it("should refuse it", () => {
            expect(() => requireRecordable([entry(change)])).toThrow(
                "refusing to record a crash",
            );
        });
    });
});

describe("D1 parity recording warnings", () => {
    describe("when stderr holds only warnings", () => {
        it.each([" WARN  ", "[warn] "])(
            "should accept lines that start with %j",
            (prefix) => {
                const stderr = ["", `${prefix}${chance.sentence()}`, ""];

                expect(() =>
                    requireRecordable([entry({ stderr })]),
                ).not.toThrow();
            },
        );
    });
});

describe("D1 parity recording to a file", () => {
    describe("when the run crashed", () => {
        it("should refuse and leave the file alone", async () => {
            const directory = await mkdtemp(join(tmpdir(), "parity-"));
            const path = join(directory, "expected.json");
            const before = chance.sentence();
            await writeFile(path, before);

            const recording = record(path, [entry({ exitCode: 134 })]);

            await expect(recording).rejects.toThrow("refusing to record");
            expect(await readFile(path, "utf8")).toBe(before);
            await rm(directory, { recursive: true });
        });
    });
});

describe("D1 parity terminal output", () => {
    const report = `ℹ ${chance.sentence()}`;
    const question = `${chance.sentence()} Is this intentional?`;
    const highlighted = "○ Yes / ● No";
    const shown = `${ESCAPE}[?25h`;

    function screen(
        overrides: {
            line?: string;
            options?: string;
            cursor?: string;
            after?: string;
        } = {},
    ) {
        const {
            line = logLine(report, "9:59:59 AM"),
            options = `${highlighted}\r\n`,
            cursor = shown,
            after = "",
        } = overrides;
        return `❯ ${question}\r\n${options}${cursor}${line}\r\n${after}`;
    }

    describe.each([
        { change: "an erase sequence", output: { after: `${ESCAPE}[2K` } },
        { change: "a cursor-up sequence", output: { after: `${ESCAPE}[1A` } },
        { change: "no cursor-show", output: { cursor: "" } },
        {
            change: "the highlight on the other option",
            output: { options: "● Yes / ○ No\r\n" },
        },
        { change: "no option line", output: { options: "" } },
        { change: "no clock", output: { line: report } },
        {
            change: "a shifted clock",
            output: { line: logLine(report, "9:59:59 AM", LINE_LENGTH - 1) },
        },
        {
            change: "a carriage return in a report line",
            output: { line: logLine(`\r${report}`, "9:59:59 AM") },
        },
        { change: "an extra blank line", output: { after: "\r\n" } },
    ])("when it has $change", ({ output }) => {
        it("should differ", () => {
            expect(transcribed(screen(output))).not.toEqual(
                transcribed(screen()),
            );
        });
    });

    describe("when only the clock has moved on", () => {
        it("should match", () => {
            const later = screen({ line: logLine(report, "10:00:00 AM") });

            expect(transcribed(later)).toEqual(transcribed(screen()));
        });
    });

    describe("when a log line is padded to the terminal width", () => {
        it("should keep its length in place of the clock", () => {
            const line = logLine(report, "9:59:59 AM");

            expect(transcribed(`${line}\r`)).toEqual([
                `${report}<clock ${LINE_LENGTH}>\r`,
            ]);
        });
    });

    describe.each([
        { edge: "989 characters", line: logLine(report, "9:59:59 AM", 989) },
        {
            edge: "989 characters and a carriage return",
            line: `${logLine(report, "9:59:59 AM", 989)}\r`,
        },
        {
            edge: "one space before its time",
            line: `${report.padEnd(LINE_LENGTH - 11, "x")} 9:59:59 AM`,
        },
    ])("when a line has $edge", ({ line }) => {
        it("should keep the time", () => {
            expect(transcribed(line)).toEqual([line]);
        });
    });

    describe.each([
        { edge: "is 990 characters", time: "9:59:59 AM", length: 990 },
        { edge: "has a 24-hour time", time: "21:59:59", length: LINE_LENGTH },
    ])("when a padded line $edge", ({ time, length }) => {
        it("should mask the time", () => {
            expect(transcribed(logLine(report, time, length))).toEqual([
                `${report}<clock ${length}>`,
            ]);
        });
    });

    describe("when a line was too long to pad", () => {
        it("should mask the leading time", () => {
            const message = chance.string({ length: 1000, alpha: true });

            expect(transcribed(`[9:59:59 AM] ${message}`)).toEqual([
                `[<clock>] ${message}`,
            ]);
        });
    });

    describe.each([
        { place: "end", line: `${report}  10:15:00` },
        { place: "start", line: `[10:15:00] ${report}` },
    ])("when a short line has a time at the $place", ({ line }) => {
        it("should keep it", () => {
            expect(transcribed(line)).toEqual([line]);
        });
    });

    describe("when the run has no terminal", () => {
        it("should keep a padded clock", () => {
            const line = logLine(report, "9:59:59 AM");

            expect(transcribed(line, false)).toEqual([line]);
        });
    });
});
