import { readFile } from "node:fs/promises";
import { runProgram } from "./engine.js";

const [pidFile = "", stop = ""] = process.argv.slice(2);
const engine = [
    "import os, signal, sys, time",
    "signal.signal(signal.SIGHUP, signal.SIG_IGN)",
    "open(sys.argv[1] + '.part', 'w').write(str(os.getpid()))",
    "os.rename(sys.argv[1] + '.part', sys.argv[1])",
    "time.sleep(30)",
].join("\n");

runProgram("python", ["-I", "-c", engine, pidFile], {
    args: [],
    cwd: process.cwd(),
    baseEnvironment: process.env,
}).catch(() => undefined);

if (stop === "exit") {
    setInterval(() => {
        readFile(pidFile).then(
            () => process.exit(0),
            () => undefined,
        );
    }, 50);
}
