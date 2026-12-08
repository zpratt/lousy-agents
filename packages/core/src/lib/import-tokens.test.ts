import Chance from "chance";
import { describe, expect, it } from "vitest";
import { findImportTokens } from "./import-tokens.js";

const chance = new Chance();

function rawTargets(content: string): string[] {
    return findImportTokens(content).map((token) => token.rawTarget);
}

describe("findImportTokens", () => {
    describe("when a line starts with @ and a path", () => {
        it.each(["./a.md", "../a.md", "/abs/a.md", "~/a.md", "docs/guide.md"])(
            "should return %s as a token that looks like a path",
            (target) => {
                const tokens = findImportTokens(`@${target}\n`);

                expect(tokens).toEqual([
                    {
                        start: 0,
                        end: target.length + 1,
                        rawTarget: target,
                        looksLikePath: true,
                        midLine: false,
                    },
                ]);
            },
        );

        it("should return a bare file name such as @AGENTS.md, which has no slash", () => {
            const content = "intro\n@AGENTS.md\n";

            const tokens = findImportTokens(content);

            expect(tokens).toEqual([
                {
                    start: 6,
                    end: 16,
                    rawTarget: "AGENTS.md",
                    looksLikePath: true,
                    midLine: false,
                },
            ]);
        });

        it.each(["types/node", "no-such-thing", chance.word()])(
            "should return %s as a token that does not look like a path",
            (target) => {
                const tokens = findImportTokens(`@${target}\n`);

                expect(tokens.map((t) => t.looksLikePath)).toEqual([false]);
            },
        );
    });

    describe("when the path contains spaces", () => {
        it("should keep a backslash-escaped space in the path", () => {
            const tokens = findImportTokens("@./has\\ space.md\n");

            expect(tokens).toEqual([
                {
                    start: 0,
                    end: 16,
                    rawTarget: "./has space.md",
                    looksLikePath: true,
                    midLine: false,
                },
            ]);
        });

        it("should end the path at the first unescaped space", () => {
            const targets = rawTargets("@./has space.md\n");

            expect(targets).toEqual(["./has"]);
        });
    });

    describe("when the text is not an import", () => {
        it.each([
            ['@"./q.md"', "double-quoted"],
            ["@'./q.md'", "single-quoted"],
            ["@`./q.md`", "backticked"],
        ])("should skip a %s path", (content) => {
            expect(rawTargets(`${content}\n`)).toEqual([]);
        });

        it.each([
            ["a code span", "Use `@./q.md` here.\n"],
            ["a fenced block", "```\n@./q.md\n```\n"],
            ["a tilde fence", "~~~\n@./q.md\n~~~\n"],
        ])("should skip an @path inside %s", (_label, content) => {
            expect(rawTargets(content)).toEqual([]);
        });

        it.each([
            ["an email address", "contact a@b.com\n"],
            [
                "@ after an opening parenthesis",
                "Shared rules (@AGENTS.md) apply.\n",
            ],
            ["@ directly after a letter", "handle@AGENTS.md\n"],
            ["a lone @", "@\n"],
            ["a doubled @", "@@x.md\n"],
            ["@ followed by a space", "@ ./a.md\n"],
        ])("should skip %s", (_label, content) => {
            expect(rawTargets(content)).toEqual([]);
        });
    });

    describe("when @ follows whitespace in the middle of a line", () => {
        it.each([
            [
                "a space",
                "Follow the shared rules in @AGENTS.md before editing.\n",
            ],
            [
                "a tab",
                "Follow the shared rules in\t@AGENTS.md before editing.\n",
            ],
            [
                "a no-break space",
                "Follow the shared rules in\u00A0@AGENTS.md before editing.\n",
            ],
        ])("should return one token after %s", (_label, content) => {
            expect(rawTargets(content)).toEqual(["AGENTS.md"]);
        });

        it.each([
            ["an ideographic space", "x\u3000@a.md\n"],
            ["an em space", "x\u2003@a.md\n"],
            ["a byte-order mark on line 1", "\uFEFF@a.md\n"],
        ])(
            "should return a token after %s, which JavaScript's \\s matches (inferred, not observed)",
            (_label, content) => {
                expect(rawTargets(content)).toEqual(["a.md"]);
            },
        );

        it("should end the path at the next whitespace without stripping punctuation", () => {
            expect(rawTargets("Read @AGENTS.md, then edit.\n")).toEqual([
                "AGENTS.md,",
            ]);
        });

        it("should give the exact span of the token", () => {
            const content = "see @./guide.md here\n";

            const [token] = findImportTokens(content);

            expect(token).toEqual({
                start: content.indexOf("@"),
                end: content.indexOf(" here"),
                rawTarget: "./guide.md",
                looksLikePath: true,
                midLine: true,
            });
        });

        it("should treat a mid-line token as a path only when it starts with a path prefix", () => {
            const tokens = findImportTokens(
                "see @./a.md, @../b.md, @/c, @~/d.md, @AGENTS.md and @john.doe\n",
            );

            expect(
                tokens.map((token) => [token.rawTarget, token.looksLikePath]),
            ).toEqual([
                ["./a.md,", true],
                ["../b.md,", true],
                ["/c,", false],
                ["~/d.md,", true],
                ["AGENTS.md", false],
                ["john.doe", false],
            ]);
        });

        it("should treat a mid-line token with a leading slash as a path only when it has an extension", () => {
            const tokens = findImportTokens(
                "the @/components alias and @/etc/rules.md\n",
            );

            expect(
                tokens.map((token) => [token.rawTarget, token.looksLikePath]),
            ).toEqual([
                ["/components", false],
                ["/etc/rules.md", true],
            ]);
        });

        it("should still treat a line-start token with an extension as a path", () => {
            const [token] = findImportTokens("@AGENTS.md\n");

            expect(token?.looksLikePath).toBe(true);
        });

        it("should treat a token right after a byte-order mark as a line-start token", () => {
            const [token] = findImportTokens("\uFEFF@AGENTS.md\n");

            expect(token?.looksLikePath).toBe(true);
        });

        it("should skip a mid-line @ inside a code span", () => {
            expect(rawTargets("Use `x @./q.md` here.\n")).toEqual([]);
        });
    });

    describe("when the content has several imports and Windows line endings", () => {
        it("should return each import with exact offsets and without the carriage return", () => {
            const content = "@./a.md\r\ntext\r\n@./b.md\r\n";

            const tokens = findImportTokens(content);

            expect(tokens.map((t) => [t.start, t.end, t.rawTarget])).toEqual([
                [0, 7, "./a.md"],
                [15, 22, "./b.md"],
            ]);
        });
    });
});
