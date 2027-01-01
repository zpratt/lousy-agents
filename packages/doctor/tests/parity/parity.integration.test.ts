import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CRITERIA } from "../../src/use-cases/criteria.js";
import { currentEngine, type DoctorEngine } from "./__tests__/engine.js";
import {
    compareTranscripts,
    ExceptionsSchema,
} from "./__tests__/exceptions.js";
import { record } from "./__tests__/record.js";
import {
    describeInvocation,
    type Transcript,
    TranscriptSchema,
    toEntry,
} from "./__tests__/transcript.js";
import { stageTree } from "./__tests__/tree.js";
import { PARITY_TREES, type ParityTree } from "./__tests__/trees.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDirectory = resolve(here, "..", "fixtures");
const expectedDirectory = resolve(here, "expected");
const updating = process.env.UPDATE_PARITY === "1";

async function transcribe(
    engine: DoctorEngine,
    tree: ParityTree,
): Promise<Transcript> {
    const staged = await stageTree(tree, fixturesDirectory);
    try {
        const entries: Transcript = [];
        for (const invocation of tree.invocations) {
            const result = await engine.run({
                ...invocation,
                cwd: staged.root,
                baseEnvironment: staged.environment,
            });
            entries.push(toEntry(invocation, result, staged.base));
        }
        return entries;
    } finally {
        await staged.remove();
    }
}

function describeParity(engine: DoctorEngine): void {
    describe(`D1 doctor parity, ${engine.name} engine`, () => {
        it.concurrent.each(PARITY_TREES)(
            "D1 $criterion: should match the recorded output when doctor runs on $name",
            async (tree) => {
                const path = resolve(expectedDirectory, `${tree.name}.json`);
                const exceptions = ExceptionsSchema.parse(
                    JSON.parse(
                        await readFile(
                            resolve(here, "exceptions.json"),
                            "utf8",
                        ),
                    ),
                );

                const actual = await transcribe(engine, tree);

                if (updating && engine === currentEngine) {
                    await record(path, actual);
                }
                const expected = TranscriptSchema.parse(
                    JSON.parse(await readFile(path, "utf8")),
                );
                const comparison = compareTranscripts(
                    engine.name,
                    tree.name,
                    expected,
                    actual,
                    exceptions,
                );
                expect(comparison.differences, JSON.stringify(actual)).toEqual(
                    [],
                );
                expect(comparison.unused).toEqual([]);
            },
        );

        it("D1: should fail when the run is recording new output", () => {
            expect(updating, "unset UPDATE_PARITY to compare").toBe(false);
        });

        it("D1: should fail when a recorded output belongs to no tree", async () => {
            const names = PARITY_TREES.map((tree) => `${tree.name}.json`);

            const recorded = await readdir(expectedDirectory);

            expect(recorded.sort()).toEqual(names.sort());
        });

        it.each([
            ...CRITERIA.map((criterion) => `${criterion.id}:`),
            "malformed-mcp-config",
            "discovery-limit-reached",
            "discovery-symlink-skipped",
            "import-limit-reached",
            "instruction-file-unread",
        ])(
            "D1: should hold %s when the recorded outputs are read",
            async (finding) => {
                const recorded = await Promise.all(
                    PARITY_TREES.map((tree) =>
                        readFile(
                            resolve(expectedDirectory, `${tree.name}.json`),
                            "utf8",
                        ),
                    ),
                );

                expect(recorded.join("")).toContain(finding);
            },
        );

        it("D1: should fail when a listed exception names no run", async () => {
            const runs = PARITY_TREES.flatMap((tree) =>
                tree.invocations.map(
                    (invocation) =>
                        `${tree.name}: ${describeInvocation(invocation)}`,
                ),
            );

            const exceptions = ExceptionsSchema.parse(
                JSON.parse(
                    await readFile(resolve(here, "exceptions.json"), "utf8"),
                ),
            );

            expect(runs).toEqual(
                expect.arrayContaining(
                    exceptions.map(
                        (item) => `${item.tree}: ${item.invocation}`,
                    ),
                ),
            );
        });
    });
}

describeParity(currentEngine);
