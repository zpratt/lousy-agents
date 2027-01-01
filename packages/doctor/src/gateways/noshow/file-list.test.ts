import type { GitIgnoredPaths } from "@lousy-agents/core/gateways/git-ignored-paths.js";
import Chance from "chance";
import { describe, expect, it } from "vitest";
import { composeFileList } from "./file-list.js";

const chance = new Chance();
const ROOT_NAME = chance.word({ length: 8 });
const NOTHING: GitIgnoredPaths = { directories: new Set(), files: new Set() };
const ELEVEN = Array.from({ length: 11 }, (_, index) => `d${index}`).join("/");

function compose(
    listed: readonly string[],
    deep: readonly string[] = [],
    ignored: GitIgnoredPaths = NOTHING,
    rootDirectoryName = ROOT_NAME,
) {
    return composeFileList({ listed, deep, ignored, rootDirectoryName });
}

describe("doctor's file list from noshow's", () => {
    describe("#1788.6 when noshow lists files in its own order", () => {
        it("should give them as doctor's walk does, folder by folder in name order", () => {
            const files = compose(["b-x/a.md", "b/a.md", "a.md", "B.md"]);

            expect(files).toEqual(["B.md", "a.md", "b/a.md", "b-x/a.md"]);
        });
    });

    describe.each([
        "script.ts",
        "a\\b.md",
        "dist/CLAUDE.md",
        "node_modules/a/CLAUDE.md",
        "a/testdata/CLAUDE.md",
        "a/__fixtures__/CLAUDE.md",
        "a/tests/fixtures/CLAUDE.md",
        `${ELEVEN}/CLAUDE.md`,
    ])("#1788.6 when noshow lists %s", (path) => {
        it("should leave it out", () => {
            expect(compose([path])).toEqual([]);
        });
    });

    describe("#1788.6 when the scan root is a folder named tests", () => {
        it("should leave out its fixtures", () => {
            const files = compose(["fixtures/CLAUDE.md"], [], NOTHING, "tests");

            expect(files).toEqual([]);
        });
    });

    describe("#1788.3 when a name git ignores is written in another Unicode form", () => {
        it("should leave the file out", () => {
            const ignored: GitIgnoredPaths = {
                directories: new Set(["caf\u00e9"]),
                files: new Set(),
            };

            const files = compose(["cafe\u0301/CLAUDE.md"], [], ignored);

            expect(files).toEqual([]);
        });
    });

    describe("#1788.4 when the second run lists catalog files deeper than ten folders", () => {
        it("should add them after the first run's files, to each catalog's depth", () => {
            const rule = `.claude/rules/${ELEVEN.slice(0, -4)}/rule.md`;
            const agent = `.claude/agents/${ELEVEN}/agent.md`;
            const other = `${ELEVEN}/CLAUDE.md`;

            const files = compose(["z.md"], [agent, other, rule, "z.md"]);

            expect(files).toEqual(["z.md", rule, agent]);
        });
    });
});
