import { execFileSync, spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cliBin = resolve(here, "../../../../cli/dist/index.js");
const terminalRunner = resolve(here, "pty-run.py");
const RUN_TIMEOUT_MS = 60_000;

export interface TerminalScript {
    readonly prompt: string;
    readonly keys: string;
}

export interface Invocation {
    readonly args: readonly string[];
    readonly environment?: Readonly<Record<string, string>>;
    readonly terminal?: TerminalScript;
}

export interface EngineRun extends Invocation {
    readonly cwd: string;
    readonly baseEnvironment: NodeJS.ProcessEnv;
}

export interface EngineResult {
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
}

export interface DoctorEngine {
    readonly name: string;
    run(input: EngineRun): Promise<EngineResult>;
}

export type Program = "node" | "python";

const liveGroups = new Map<number, NodeJS.Signals>();

function killGroup(pid: number, signal: NodeJS.Signals): void {
    try {
        process.kill(-pid, signal);
    } catch (error: unknown) {
        if (!(error instanceof Error && "code" in error)) {
            throw error;
        }
        if (error.code !== "ESRCH") {
            throw error;
        }
    }
}

export function stopLiveRuns(): void {
    for (const [pid, stopSignal] of liveGroups) {
        killGroup(pid, stopSignal);
    }
}

process.on("exit", stopLiveRuns);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
        stopLiveRuns();
        process.kill(process.pid, signal);
    });
}

let interpreter: string | undefined;

function pythonPath(): string {
    interpreter ??= execFileSync(
        "python3",
        ["-I", "-c", "import sys; print(sys.executable)"],
        { encoding: "utf8" },
    ).trim();
    return interpreter;
}

export function runProgram(
    program: Program,
    args: readonly string[],
    input: EngineRun,
    timeoutMs: number = RUN_TIMEOUT_MS,
): Promise<EngineResult> {
    const { terminal } = input;
    const executable = program === "node" ? process.execPath : pythonPath();
    const options = {
        cwd: input.cwd,
        env: { ...input.baseEnvironment, ...input.environment },
        detached: true,
    };
    const child =
        terminal === undefined
            ? spawn(executable, args, options)
            : spawn(
                  pythonPath(),
                  [
                      "-I",
                      terminalRunner,
                      terminal.prompt,
                      terminal.keys,
                      executable,
                      ...args,
                  ],
                  options,
              );
    const { pid } = child;
    const stopSignal = terminal ? "SIGTERM" : "SIGKILL";
    if (pid !== undefined) {
        liveGroups.set(pid, stopSignal);
    }
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
    });
    child.stdin.end();
    let timedOut = false;
    const deadline = setTimeout(() => {
        timedOut = true;
        if (pid !== undefined) {
            killGroup(pid, stopSignal);
        }
    }, timeoutMs);
    return new Promise((resolveResult, reject) => {
        child.on("error", reject);
        child.on("close", (exitCode, signal) => {
            clearTimeout(deadline);
            if (pid !== undefined) {
                liveGroups.delete(pid);
            }
            if (timedOut || exitCode === null) {
                reject(
                    new Error(
                        `${[program, ...args].join(" ")} ${timedOut ? "timed out" : `was stopped by ${signal}`}\nstdout: ${stdout}\nstderr: ${stderr}`,
                    ),
                );
                return;
            }
            resolveResult({ exitCode, stdout, stderr });
        });
    });
}

export const currentEngine: DoctorEngine = {
    name: "typescript",
    run: (input) =>
        runProgram("node", [cliBin, "doctor", ...input.args], input),
};

/** The same command with the hidden switch set, so noshow finds the files. */
export function switchedEngine(binaryPath: string): DoctorEngine {
    return {
        name: "noshow",
        run: (input) =>
            currentEngine.run({
                ...input,
                environment: {
                    ...input.environment,
                    // biome-ignore lint/style/useNamingConvention: env var
                    LOUSY_AGENTS_DOCTOR_NOSHOW_ENGINE: binaryPath,
                },
            }),
    };
}
