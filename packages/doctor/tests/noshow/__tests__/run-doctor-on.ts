// biome-ignore-all lint/style/useNamingConvention: env var
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createConsola } from "consola";
import { vi } from "vitest";
import { processDoctorEnvironment } from "../../../src/cli/process-environment.js";
import { runDoctorCommand } from "../../../src/cli/run-doctor-command.js";
import { stageTree, type Tree } from "../../parity/__tests__/tree.js";

const fixturesDirectory = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../..",
    "fixtures",
);

export interface Run {
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
}

/** Runs doctor on a staged tree, with the switch set to `engine` or left unset. */
export async function runDoctorOn(
    tree: Omit<Tree, "criterion" | "name">,
    engine: string | undefined,
    args: Record<string, unknown> = {
        format: "json",
        summary: false,
        ci: false,
    },
): Promise<Run> {
    const staged = await stageTree(
        { name: "adapter", criterion: "#1789", ...tree },
        fixturesDirectory,
    );
    let stdout = "";
    let stderr = "";
    try {
        for (const [name, value] of Object.entries(staged.environment)) {
            vi.stubEnv(name, value);
        }
        const exitCode = await runDoctorCommand(args, {
            ...processDoctorEnvironment({
                cwd: () => staged.root,
                stdin: {},
                stdout: process.stdout,
                stderr: process.stderr,
                env:
                    engine === undefined
                        ? {}
                        : Object.fromEntries([
                              ["LOUSY_AGENTS_DOCTOR_NOSHOW_ENGINE", engine],
                          ]),
            }),
            createLogger: () =>
                createConsola({
                    reporters: [
                        {
                            log: (entry) => {
                                stderr += `${entry.args.join(" ")}\n`;
                            },
                        },
                    ],
                }),
            writeStdout: (text) => {
                stdout += text;
            },
        });
        const withoutBase = (text: string) =>
            text.replaceAll(staged.base, "<tmp>");
        return {
            exitCode,
            stdout: withoutBase(stdout),
            stderr: withoutBase(stderr),
        };
    } finally {
        vi.unstubAllEnvs();
        await staged.remove();
    }
}
