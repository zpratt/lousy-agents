import Chance from "chance";
import { describe, expect, it } from "vitest";
import { outsideImports } from "./imports.js";

const chance = new Chance();
const FILE = `${chance.word({ length: 8 })}.md`;

describe("#1796.4 outside imports a notice places", () => {
    it("should read a file once however many notices name it", async () => {
        const count = 500;
        let reads = 0;
        const text = Array.from({ length: count }, (_, i) => `@~/h${i}`).join(
            "\n",
        );

        const found = await outsideImports(
            Array.from({ length: count }, (_, i) => ({
                code: "import-outside-root",
                path: FILE,
                incomplete: true,
                detail: { line: i + 1, column: 1 },
            })),
            {
                rootReal: "/root",
                ignored: { directories: new Set(), files: new Set() },
                read: async () => {
                    reads += 1;
                    return text;
                },
            },
        );

        expect(reads).toBe(1);
        expect(found.map((item) => item.subject)).toEqual(
            Array.from({ length: count }, (_, i) => `~/h${i}`),
        );
    });
});
