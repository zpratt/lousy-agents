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

function asked(stdout: string) {
    return toEntry(
        { args: [], terminal: { prompt: "Is this intentional?", keys: "y" } },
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

describe("D1 parity terminal facts", () => {
    const question = `${chance.sentence()} Is this intentional?`;
    const report = chance.sentence();
    const prompt = `❯ ${question}\r\n○ Yes / ● No\r\n✔ ${question}\r\n`;

    describe("when a question is drawn and answered", () => {
        it("should keep the whole question once, where it was asked", () => {
            expect(asked(`${prompt}${report}`)).toEqual([
                `asked: ${question}`,
                report,
            ]);
        });
    });

    describe("when the question changes or moves", () => {
        it.each([
            {
                change: "other words",
                output: `❯ ${chance.sentence()} Is this intentional?\n${report}\n`,
            },
            { change: "the report first", output: `${report}\n${prompt}` },
        ])("should differ for $change", ({ output }) => {
            expect(asked(output)).not.toEqual(asked(`${prompt}${report}\n`));
        });
    });

    describe("when the report has blank lines", () => {
        it("should keep them", () => {
            expect(asked(`${prompt}${report}\r\n\r\n${report}\r\n`)).toEqual([
                `asked: ${question}`,
                report,
                "",
                report,
                "",
            ]);
        });
    });

    describe("when output is coloured", () => {
        it("should keep the colour codes", () => {
            const coloured = `${String.fromCharCode(27)}[31m${report}`;

            expect(asked(coloured)).toEqual([coloured]);
        });
    });

    describe("when a short line ends in a time", () => {
        it("should keep the time", () => {
            const timed = `${report}  10:15:00`;

            expect(asked(timed)).toEqual([timed]);
        });
    });

    describe("when a line starts with a check mark of its own", () => {
        it("should keep it", () => {
            expect(asked("✔ No findings.")).toEqual(["✔ No findings."]);
        });
    });
});
