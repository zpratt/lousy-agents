// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import type { GitIgnoredPaths } from "@lousy-agents/core/gateways/git-ignored-paths.js";
import Chance from "chance";
import { describe, expect, it } from "vitest";
import { buildScanRequest } from "./request.js";

const chance = new Chance();
const ROOT = `/${chance.word()}`;
const FOLDER = chance.word();
const FILE = `${chance.word()}.md`;
const DEADLINE = new Date("2027-01-01T00:00:00Z");
const NOTHING: GitIgnoredPaths = { directories: new Set(), files: new Set() };

function ignoring(
    directories: readonly string[],
    files: readonly string[],
): GitIgnoredPaths {
    return { directories: new Set(directories), files: new Set(files) };
}

describe("noshow scan request", () => {
    describe("#1788.2 when git ignores paths", () => {
        it("should send folders with a trailing slash and files without one", () => {
            const ignored = ignoring([FOLDER], [FILE]);

            const request = buildScanRequest({
                root: ROOT,
                ignored,
                run: "file-list",
                deadline: DEADLINE,
            });

            expect(request).toMatchObject({
                schema_version: "1",
                root: ROOT,
                ignored: [`${FOLDER}/`, FILE],
                deadline: "2027-01-01T00:00:00.000Z",
            });
            expect(request).not.toHaveProperty("disable_ignore");
        });
    });

    describe.each([
        { case: "doctor has no list from git", ignored: NOTHING },
        { case: "git ignores the root itself", ignored: ignoring(["."], []) },
    ])("#1788.2 when $case", ({ ignored }) => {
        it("should turn ignoring off and send no list", () => {
            const request = buildScanRequest({
                root: ROOT,
                ignored,
                run: "file-list",
                deadline: DEADLINE,
            });

            expect(request).toMatchObject({ disable_ignore: true });
            expect(request).not.toHaveProperty("ignored");
        });
    });

    describe.each([
        {
            run: "file-list" as const,
            limits: {
                max_depth: 10,
                max_entries: 200_000,
                max_link_copies: 200_000,
            },
        },
        {
            run: "checks" as const,
            limits: {
                max_depth: 10_000,
                max_entries: 2_000_000,
                max_link_copies: 200_000,
                max_edges: 1_000_000,
                max_findings_per_rule: 1_000_000,
            },
        },
    ])("#1788.4 when the $run run is built", ({ run, limits }) => {
        it("should carry that run's limits", () => {
            const request = buildScanRequest({
                root: ROOT,
                ignored: NOTHING,
                run,
                deadline: DEADLINE,
            });

            expect(request.limits).toEqual(limits);
        });
    });
});
