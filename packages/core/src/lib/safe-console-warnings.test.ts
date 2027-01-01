// biome-ignore-all lint/suspicious/noConsole: this is about console.warn itself
import { afterEach, describe, expect, it, vi } from "vitest";
import { withSafeConsoleWarnings } from "./safe-console-warnings.js";

describe("withSafeConsoleWarnings", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe("when two loads overlap", () => {
        it("should escape until the last one ends and then restore console.warn", async () => {
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            const spied = console.warn;
            let release = (): void => {};
            const held = new Promise<void>((resolve) => {
                release = resolve;
            });

            const first = withSafeConsoleWarnings(() => held);
            await withSafeConsoleWarnings(async () => {});
            console.warn("a\u001b");
            release();
            await first;

            expect(warn).toHaveBeenCalledWith("a\\u001b");
            expect(console.warn).toBe(spied);
        });
    });

    describe("when the load fails", () => {
        it("should restore console.warn", async () => {
            const original = console.warn;

            await expect(
                withSafeConsoleWarnings(() => Promise.reject(new Error("no"))),
            ).rejects.toThrow("no");

            expect(console.warn).toBe(original);
        });
    });
});
