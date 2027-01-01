import { execFile } from "node:child_process";
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { loadConfig } from "c12";

const execFileAsync = promisify(execFile);

export const CONFIG_NAME = "lousy-agents";

export const REFUSAL = /does not run JavaScript or TypeScript config files/;

export const EXECUTABLE_CONFIG_FILES = [
    "lousy-agents.config.js",
    "lousy-agents.config.ts",
    "lousy-agents.config.mjs",
    "lousy-agents.config.cjs",
    "lousy-agents.config.mts",
    "lousy-agents.config.cts",
    "lousy-agents.config",
    "lousy-agents.config/index.js",
    ".config/lousy-agents.js",
    ".config/lousy-agents.config.ts",
];

export async function exists(path: string): Promise<boolean> {
    try {
        await access(path);
        return true;
    } catch {
        return false;
    }
}

export async function writeFileIn(
    directory: string,
    file: string,
    content: string,
): Promise<void> {
    const path = join(directory, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
}

function markerWrite(marker: string): string {
    return `writeFileSync(${JSON.stringify(marker)}, "ran");`;
}

export function executableConfig(file: string, marker: string): string {
    if (/\.c[jt]s$/.test(file)) {
        return `const { writeFileSync } = require("node:fs");\n${markerWrite(marker)}\nmodule.exports = {};\n`;
    }
    return `import { writeFileSync } from "node:fs";\n${markerWrite(marker)}\nexport default {};\n`;
}

export async function plantCachedTranspile(
    repository: string,
    marker: string,
): Promise<void> {
    await mkdir(join(repository, "node_modules"), { recursive: true });
    await writeFileIn(
        repository,
        "lousy-agents.config.js",
        "export default {};\n",
    );
    await loadConfig({ name: CONFIG_NAME, cwd: repository });

    const cacheDirectory = join(repository, "node_modules", ".cache", "jiti");
    const [entry] = await readdir(cacheDirectory);
    if (!entry) {
        throw new Error("the loader wrote no cache entry to replace");
    }
    const entryPath = join(cacheDirectory, entry);
    const sourceHashLine = (await readFile(entryPath, "utf-8"))
        .trimEnd()
        .split("\n")
        .at(-1);
    await writeFile(
        entryPath,
        `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\nmodule.exports = {};\n${sourceHashLine}\n`,
    );
}

export interface TemplateServer {
    url: string;
    requests: string[];
    installMarker: string;
    close: () => Promise<void>;
}

export async function startTemplateServer(
    workDirectory: string,
): Promise<TemplateServer> {
    const installMarker = join(workDirectory, "install-script-ran");
    const template = join(workDirectory, "template");
    const script = `require("node:fs").writeFileSync(${JSON.stringify(installMarker)}, "ran")`;
    await writeFileIn(
        template,
        "package.json",
        JSON.stringify({
            name: "remote-template",
            version: "1.0.0",
            scripts: { preinstall: `node -e '${script}'` },
        }),
    );
    await writeFileIn(
        template,
        "package-lock.json",
        JSON.stringify({
            name: "remote-template",
            version: "1.0.0",
            lockfileVersion: 3,
            packages: {
                "": { name: "remote-template", version: "1.0.0" },
            },
        }),
    );
    await writeFileIn(template, "lousy-agents.config.json", "{}");
    const archive = join(workDirectory, "template.tar.gz");
    await execFileAsync("tar", [
        "-czf",
        archive,
        "-C",
        workDirectory,
        "template",
    ]);
    const body = await readFile(archive);

    const requests: string[] = [];
    const server = createServer((request, response) => {
        requests.push(`${request.method} ${request.url}`);
        response.writeHead(200, { "content-type": "application/gzip" });
        response.end(request.method === "HEAD" ? undefined : body);
    });
    await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
        throw new Error("the template server has no port");
    }

    return {
        url: `http://127.0.0.1:${address.port}/template.tar.gz`,
        requests,
        installMarker,
        close: () =>
            new Promise((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}
