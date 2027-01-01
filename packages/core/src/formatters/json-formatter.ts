/**
 * JSON formatter for lint diagnostics.
 * Outputs structured JSON array of LintDiagnostic objects.
 */

import type { LintOutput } from "../entities/lint.js";
import { escapeJsonForTerminal } from "../entities/terminal-escape.js";
import type { LintFormatter } from "./types.js";

/**
 * Formats lint output as a JSON string.
 */
export class JsonFormatter implements LintFormatter {
    format(outputs: readonly LintOutput[]): string {
        const allDiagnostics = outputs.flatMap((o) => o.diagnostics);
        return escapeJsonForTerminal(JSON.stringify(allDiagnostics, null, 2));
    }
}
