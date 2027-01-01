// biome-ignore-all lint/suspicious/noConsole: this is about console.warn itself
import { escapeControlCharacters } from "../entities/terminal-escape.js";

let activeLoads = 0;
let originalWarn = console.warn;

function safeWarn(...args: unknown[]): void {
    originalWarn(
        ...args.map((arg) =>
            typeof arg === "string" ? escapeControlCharacters(arg) : arg,
        ),
    );
}

/**
 * Escapes what a library writes through `console.warn` while `load` runs, for
 * libraries that quote file content there and accept no logger. The count keeps
 * overlapping loads from restoring the wrapper in place of the original.
 */
export async function withSafeConsoleWarnings<T>(
    load: () => Promise<T>,
): Promise<T> {
    if (activeLoads === 0) {
        originalWarn = console.warn;
        console.warn = safeWarn;
    }
    activeLoads += 1;
    try {
        return await load();
    } finally {
        activeLoads -= 1;
        if (activeLoads === 0) {
            console.warn = originalWarn;
        }
    }
}
