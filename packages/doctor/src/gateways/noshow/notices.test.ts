// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import Chance from "chance";
import { describe, expect, it } from "vitest";
import { decideNotice, USED_RULE_IDS } from "./notices.js";

const chance = new Chance();
const USED = chance.pickone([...USED_RULE_IDS]);
const UNUSED = "noshow/broken-reference";

function notice(
    code: string,
    detail: Record<string, unknown> = {},
    incomplete = true,
) {
    return { code, path: chance.word(), incomplete, detail };
}

describe("noshow notice table", () => {
    describe.each([
        notice("limit-reached", { limit: "max_depth" }),
        notice("limit-reached", { limit: "max_entries" }),
        notice("limit-reached", { limit: "max_link_copies" }),
        notice("limit-reached", { limit: "max_edges" }),
        notice("limit-reached", { limit: "max_ignore_steps" }),
        notice("limit-reached", { limit: "max_ignore_bytes" }),
        notice("limit-reached", {
            limit: "max_findings_per_rule",
            rule_id: USED,
        }),
        notice("check-failed", { rule_id: USED }),
        notice("check-failed", { reason: "unsupported_pattern" }),
        notice("harness-behavior-unverified"),
        notice("cancelled"),
    ])("#1788.5 when $code with $detail can hide a result", (given) => {
        it("should stop with exit 3, naming the limit or code and a next step", () => {
            const decision = decideNotice(given);

            expect(decision).toMatchObject({
                action: "exit",
                exitCode: 3,
                cause: expect.stringContaining(
                    String(given.detail.limit ?? given.code),
                ),
                nextStep: expect.stringMatching(/\S/),
            });
        });
    });

    describe.each([
        chance.word({ length: 12 }),
        "path-not-checked",
        "scope-undecided",
    ])(
        "#1788.5 when the code is %s, which a full run does not give",
        (code) => {
            it("should stop with exit 3", () => {
                expect(decideNotice(notice(code))).toMatchObject({
                    action: "exit",
                });
            });
        },
    );

    describe("#1788.5 when the limit is not one the table knows", () => {
        it("should stop with exit 3", () => {
            const given = notice("limit-reached", { limit: chance.word() });

            expect(decideNotice(given)).toMatchObject({ action: "exit" });
        });
    });

    describe.each([
        notice("limit-reached", { limit: "max_apply_to_bytes" }),
        notice("limit-reached", { limit: "max_rule_paths_bytes" }),
        notice("limit-reached", { limit: "max_references" }),
        notice("limit-reached", {
            limit: "max_findings_per_rule",
            rule_id: UNUSED,
        }),
        notice("check-failed", { rule_id: UNUSED }),
        notice("harness-behavior-unverified", {}, false),
    ])("#1788.5 when $code with $detail cannot hide a result", (given) => {
        it("should ignore it", () => {
            expect(decideNotice(given)).toEqual({ action: "ignore" });
        });
    });

    describe.each([
        {
            given: notice("excluded-agent-file"),
            advisory: "excluded-agent-file",
        },
        {
            given: notice("import-outside-root"),
            advisory: "external-claude-import",
        },
        {
            given: notice("unreadable-file"),
            advisory: "instruction-file-unread",
        },
        {
            given: notice("limit-reached", { limit: "max_file_bytes" }),
            advisory: "instruction-file-unread",
        },
        {
            given: notice("symlink-outside-root"),
            advisory: "discovery-symlink-skipped",
        },
    ])("#1788.5 when $given.code is given", ({ given, advisory }) => {
        it(`should become the ${advisory} advisory`, () => {
            expect(decideNotice(given)).toEqual({
                action: "advisory",
                advisory,
                path: given.path,
                presenceFallback: false,
            });
        });
    });

    describe.each(["unreadable-directory", "symlink-unresolved"])(
        "#1788.5 when %s is given",
        (code) => {
            it("should become an advisory that has doctor check presence itself", () => {
                expect(decideNotice(notice(code))).toMatchObject({
                    action: "advisory",
                    presenceFallback: true,
                });
            });
        },
    );

    describe("#1788.5 when a notice stops the run", () => {
        it("should keep the path it was given for", () => {
            const given = notice("limit-reached", { limit: "max_depth" });

            expect(decideNotice(given)).toMatchObject({ path: given.path });
        });
    });

    describe("#1788.5 when the settings file leaves exclusions in doubt", () => {
        it("should say to fix that file", () => {
            const given = notice("harness-behavior-unverified", {
                assumption: "claude_settings_file_accepted",
            });

            expect(decideNotice(given)).toMatchObject({
                action: "exit",
                nextStep: expect.stringContaining(".claude/settings.json"),
            });
        });
    });

    describe("#1788.5 when an exclusion pattern depends on the repository's folder", () => {
        it("should say to fix the settings file", () => {
            const given = notice("harness-behavior-unverified", {
                assumption: "claude_excludes_repository_folder",
            });

            expect(decideNotice(given)).toMatchObject({
                nextStep: expect.stringContaining(".claude/settings.json"),
            });
        });
    });

    describe("#1788.5 when two imports in one file lie outside the repository", () => {
        it("should tell the advisories apart by line and column", () => {
            const line = chance.natural({ min: 1, max: 99 });
            const given = notice("import-outside-root", { line, column: 1 });

            expect(decideNotice(given)).toMatchObject({ line, column: 1 });
        });
    });

    describe.each([
        { code: "check-failed", detail: { rule_id: USED } },
        {
            code: "limit-reached",
            detail: { limit: "max_findings_per_rule", rule_id: USED },
        },
        { code: "check-failed", detail: { reason: "unsupported_pattern" } },
    ])("#1788.5 when $code stops the run", ({ code, detail }) => {
        it("should name the rule or reason in its cause", () => {
            const decision = decideNotice(notice(code, detail));

            expect(decision).toMatchObject({
                cause: expect.stringContaining(
                    detail.rule_id ?? String(detail.reason),
                ),
            });
        });
    });
});

describe("notes carried over from the review of slice 5", () => {
    describe("#1789.10 when the run cannot tell the order rules load in", () => {
        it("should say to shorten the import chains of the rules", () => {
            const given = notice("harness-behavior-unverified", {
                assumption: "claude_rule_order",
            });

            expect(decideNotice(given)).toMatchObject({
                nextStep: expect.stringContaining("@ import chains"),
            });
        });
    });

    describe("#1789.10 when a notice says what to do", () => {
        it("should give that as the next step", () => {
            const fix = chance.sentence();
            const given = notice("harness-behavior-unverified", { fix });

            expect(decideNotice(given)).toMatchObject({ nextStep: fix });
        });
    });

    describe("#1789.3 when a stop concerns a check and not the file list", () => {
        it.each([
            notice("limit-reached", { limit: "max_edges" }),
            notice("check-failed", { rule_id: USED }),
            notice("harness-behavior-unverified"),
        ])("should mark $code as one of the checks", (given) => {
            expect(decideNotice(given)).toMatchObject({ affects: "checks" });
        });
    });
});
