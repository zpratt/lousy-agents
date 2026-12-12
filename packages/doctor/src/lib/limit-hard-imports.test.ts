import { describe, expect, it } from "vitest";
import type { Edge } from "../entities/edge-types.js";
import type { RawEdge } from "./edge-parser.js";
import {
    limitHardImports,
    limitResolvedHardImports,
} from "./limit-hard-imports.js";

function hardImports(count: number): RawEdge[] {
    return Array.from({ length: count }, (_, index) => ({
        type: "hard-import",
        rawTarget: `./f${index}.md`,
    }));
}

const SOFT_REFERENCE: RawEdge = {
    type: "soft-reference",
    rawTarget: "docs/guide.md",
};
const GLOB_BINDING: RawEdge = { type: "glob-binding", rawTarget: "**/*.ts" };

describe("limitHardImports", () => {
    it("should keep every edge when the hard imports are fewer than the limit", () => {
        const edges = [...hardImports(2), SOFT_REFERENCE];

        expect(limitHardImports(edges, 3, 0)).toEqual({
            edges,
            overLimit: false,
        });
    });

    it("should keep every edge when the hard imports are exactly at the limit", () => {
        const edges = hardImports(3);

        expect(limitHardImports(edges, 3, 0)).toEqual({
            edges,
            overLimit: false,
        });
    });

    it("should keep the first imports up to the limit, in order, and say it went over", () => {
        const edges = hardImports(5);

        expect(limitHardImports(edges, 3, 0)).toEqual({
            edges: edges.slice(0, 3),
            overLimit: true,
        });
    });

    it("should neither count nor drop soft references and glob bindings", () => {
        const imports = hardImports(4);
        const edges = [
            SOFT_REFERENCE,
            imports[0],
            GLOB_BINDING,
            imports[1],
            imports[2],
            imports[3],
            SOFT_REFERENCE,
        ];

        expect(limitHardImports(edges, 2, 0)).toEqual({
            edges: [
                SOFT_REFERENCE,
                imports[0],
                GLOB_BINDING,
                imports[1],
                SOFT_REFERENCE,
            ],
            overLimit: true,
        });
    });

    describe("when some tokens are not clearly paths", () => {
        const speculative = (count: number): RawEdge[] =>
            Array.from({ length: count }, (_, index) => ({
                type: "hard-import",
                rawTarget: `reviewer${index}`,
                speculative: true,
            }));

        it("should count them against their own limit, so prose mentions do not crowd out imports", () => {
            const mentions = speculative(5);
            const imports = hardImports(2);
            const edges = [...mentions, ...imports];

            expect(limitHardImports(edges, 2, 10)).toEqual({
                edges,
                overLimit: false,
            });
        });

        it("should keep the first ones up to their limit and say it went over", () => {
            const mentions = speculative(5);
            const imports = hardImports(1);

            expect(limitHardImports([...mentions, ...imports], 2, 3)).toEqual({
                edges: [...mentions.slice(0, 3), ...imports],
                overLimit: true,
            });
        });
    });
});

describe("limitResolvedHardImports", () => {
    function resolvedImports(count: number): Edge[] {
        return Array.from({ length: count }, (_, index) => ({
            type: "hard-import",
            direction: { from: "CLAUDE.md", to: `f${index}.md` },
            target: `f${index}.md`,
            malformed: false,
        }));
    }

    const softReference: Edge = {
        type: "soft-reference",
        direction: { from: "CLAUDE.md", to: "docs/guide.md" },
        target: "docs/guide.md",
        malformed: false,
    };

    it("should keep every edge when the resolved imports are at the limit", () => {
        const edges = [...resolvedImports(2), softReference];

        expect(limitResolvedHardImports(edges, 2)).toEqual({
            edges,
            overLimit: false,
        });
    });

    it("should keep the first resolved imports up to the limit and every other edge", () => {
        const imports = resolvedImports(4);

        expect(
            limitResolvedHardImports([...imports, softReference], 3),
        ).toEqual({
            edges: [...imports.slice(0, 3), softReference],
            overLimit: true,
        });
    });
});
