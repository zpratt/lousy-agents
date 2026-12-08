import type { Edge } from "../entities/edge-types.js";
import type { RawEdge } from "./edge-parser.js";

export interface LimitedEdges {
    readonly edges: RawEdge[];
    /** Whether hard imports past the limit were left out */
    readonly overLimit: boolean;
}

/**
 * Keeps the first `max` hard imports of a file, in the order written, with
 * every soft reference and glob binding. A token that is not clearly a path
 * (marked speculative, such as `ping @reviewer` in prose) is counted against
 * `maxSpeculative` instead, so prose mentions cannot crowd out real imports
 * and the file checks a file can cost stay bounded by the two limits, not by
 * its size.
 *
 * This relies on the parser giving such a token the `hard-import` type (and
 * marking it speculative) rather than dropping it: a token that never reached
 * this function would not count toward a limit.
 */
export function limitHardImports(
    edges: readonly RawEdge[],
    max: number,
    maxSpeculative: number,
): LimitedEdges {
    let hardImports = 0;
    let speculativeImports = 0;
    let overLimit = false;
    const kept = edges.filter((edge) => {
        if (edge.type !== "hard-import") {
            return true;
        }
        if (edge.speculative === true) {
            speculativeImports += 1;
            if (speculativeImports > maxSpeculative) {
                overLimit = true;
                return false;
            }
            return true;
        }
        hardImports += 1;
        if (hardImports > max) {
            overLimit = true;
            return false;
        }
        return true;
    });
    return { edges: kept, overLimit };
}

export interface LimitedResolvedEdges {
    readonly edges: Edge[];
    /** Whether resolved hard imports past the limit were left out */
    readonly overLimit: boolean;
}

/**
 * Keeps the first `max` hard-import edges left after resolution, in order,
 * with every other edge. A token that is not clearly a path is checked under
 * its own lookup limit, but once it resolves it is an import and counts
 * against `max` like any other, as it does in core import expansion, so lint
 * and doctor agree on how many imports a file has.
 */
export function limitResolvedHardImports(
    edges: readonly Edge[],
    max: number,
): LimitedResolvedEdges {
    let hardImports = 0;
    let overLimit = false;
    const kept = edges.filter((edge) => {
        if (edge.type !== "hard-import") {
            return true;
        }
        hardImports += 1;
        if (hardImports > max) {
            overLimit = true;
            return false;
        }
        return true;
    });
    return { edges: kept, overLimit };
}
