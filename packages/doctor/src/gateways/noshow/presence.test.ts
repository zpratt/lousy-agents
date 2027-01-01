import Chance from "chance";
import { describe, expect, it } from "vitest";
import { presenceVerdicts } from "./presence.js";

const chance = new Chance();
const FOLDER = chance.word({ length: 8 });

function verdicts(code: string, path: string, incomplete = true) {
    return presenceVerdicts({
        files: [],
        brokenRules: new Set(),
        notices: [{ code, path, incomplete }],
    });
}

describe("#1795.2 where noshow could not look", () => {
    it.each([
        {
            case: "a nested .gitignore",
            code: "ignore-file-not-applied",
            path: `${FOLDER}/.gitignore`,
            undecided: ["missing-claude-md"],
        },
        {
            case: "the root .gitignore",
            code: "ignore-file-not-applied",
            path: ".gitignore",
            undecided: [
                "missing-claude-md",
                "missing-agents-md",
                "missing-copilot-instructions",
            ],
        },
        {
            case: "an unreadable file of another name",
            code: "unreadable-file",
            path: `${FOLDER}/notes.md`,
            undecided: [],
        },
        {
            case: "an unreadable CLAUDE.md in a folder",
            code: "unreadable-file",
            path: `${FOLDER}/CLAUDE.md`,
            undecided: ["missing-claude-md"],
        },
        {
            case: "a folder that cannot be read",
            code: "unreadable-directory",
            path: ".github",
            undecided: ["missing-claude-md", "missing-copilot-instructions"],
        },
    ])(
        "should leave the rules $case may hide to doctor",
        ({ code, path, undecided }) => {
            const found = [...verdicts(code, path)]
                .filter(([, verdict]) => verdict === "undecided")
                .map(([criterion]) => criterion);

            expect(found).toEqual(undecided);
        },
    );

    it("should decide every rule itself when the notice hides nothing", () => {
        const found = verdicts("special-file", `${FOLDER}/pipe`, false);

        expect(new Set(found.values())).toEqual(new Set(["not-in-use"]));
    });
});
