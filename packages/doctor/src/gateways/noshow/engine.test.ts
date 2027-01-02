// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import {
    chmod,
    mkdir,
    mkdtemp,
    realpath,
    rm,
    symlink,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Chance from "chance";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runNoshowScan } from "./engine.js";
import { buildScanRequest } from "./request.js";

const chance = new Chance();
const FILE = `${chance.word()}.md`;
const CAUSE = chance.sentence();
const REPORT = {
    spec_version: "0.19.0",
    notices: [],
    findings: [],
    facts: { files: [FILE] },
};

describe.skipIf(process.platform === "win32")("noshow engine gateway", () => {
    let directory = "";
    const request = buildScanRequest({
        root: "/scanned",
        ignored: { directories: new Set(), files: new Set() },
        run: "file-list",
        deadline: new Date(),
    });

    async function engine(body: string): Promise<string> {
        const path = join(directory, "noshow-scan");
        await writeFile(path, `#!${process.execPath}\n${body}\n`);
        await chmod(path, 0o755);
        return path;
    }

    const answering = (answer: unknown) =>
        engine(
            `process.stdout.write(${JSON.stringify(JSON.stringify(answer))})`,
        );

    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), "noshow-engine-"));
    });

    afterEach(async () => {
        await rm(directory, { recursive: true, force: true });
    });

    describe("#1788.4 when the engine answers with version 1", () => {
        it("should give its report", async () => {
            const path = await answering({
                schema_version: "1",
                report: REPORT,
            });

            const outcome = await runNoshowScan(path, request);

            expect(outcome).toMatchObject({
                status: "ok",
                report: { facts: { files: [FILE] } },
            });
        });
    });

    describe("#1788.4 when the request is sent", () => {
        it("should arrive on stdin, with no argument and none of the caller's environment", async () => {
            const path = await engine(`
let body = "";
process.stdin.on("data", (chunk) => { body += chunk; });
process.stdin.on("end", () => {
    const seen = JSON.stringify([JSON.parse(body).root, process.argv.length, process.env.HOME ?? ""]);
    process.stdout.write(JSON.stringify({ schema_version: "1", report: { spec_version: "0.19.0", notices: [], findings: [], facts: { files: [seen] } } }));
});`);

            const outcome = await runNoshowScan(path, request);

            expect(outcome).toMatchObject({
                report: {
                    facts: { files: [JSON.stringify(["/scanned", 2, ""])] },
                },
            });
        });
    });

    describe.each([
        {
            case: "another schema version",
            body: `process.stdout.write(${JSON.stringify(JSON.stringify({ schema_version: "2", report: REPORT }))})`,
            cause: "could not be read",
        },
        {
            case: "output that is not JSON",
            body: `process.stdout.write("{")`,
            cause: "could not be read",
        },
        {
            case: "a failing exit",
            body: `process.stderr.write(${JSON.stringify(CAUSE)}); process.exit(1)`,
            cause: CAUSE,
        },
        {
            case: "no answer in time",
            body: "setTimeout(() => {}, 60000)",
            cause: "did not finish",
        },
        {
            case: "more output than is read",
            body: `process.stdout.write("x".repeat(4096))`,
            cause: "more than 1024 bytes",
        },
    ])("#1788.5 when the engine gives $case", ({ body, cause }) => {
        it("should fail with the cause and a next step", async () => {
            const path = await engine(body);

            const outcome = await runNoshowScan(path, request, {
                timeoutMs: 2_000,
                maxOutputBytes: 1024,
            });

            expect(outcome).toMatchObject({
                status: "failed",
                cause: expect.stringContaining(cause),
                nextStep: expect.stringMatching(/\S/),
            });
        });
    });

    describe("#1788.5 when there is no engine", () => {
        it("should say that it is missing", async () => {
            const outcome = await runNoshowScan(
                join(directory, "absent"),
                request,
            );

            expect(outcome).toMatchObject({
                status: "failed",
                cause: expect.stringContaining("not there"),
            });
        });
    });

    describe("#1789.6 when the engine path is not absolute", () => {
        it("should run nothing and ask for an absolute path", async () => {
            const outcome = await runNoshowScan("bin/noshow-scan", request);

            expect(outcome).toMatchObject({
                status: "failed",
                cause: expect.stringContaining("not absolute"),
            });
        });
    });

    describe.each([
        { case: "a program in the scanned folder", name: "noshow-scan" },
        { case: "a link in the scanned folder to one outside", name: "out" },
        { case: "a link outside to one in the scanned folder", name: "../in" },
    ])("#1789.6 when the engine path is $case", ({ name }) => {
        it("should run nothing and say why", async () => {
            const root = join(await realpath(directory), "scanned");
            await mkdir(root);
            const inside = join(root, "noshow-scan");
            const outside = await engine("process.exit(0)");
            await writeFile(inside, `#!${process.execPath}\n`);
            await chmod(inside, 0o755);
            await symlink(outside, join(root, "out"));
            await symlink(inside, join(directory, "in"));

            const outcome = await runNoshowScan(join(root, name), {
                ...request,
                root,
            });

            expect(outcome).toMatchObject({
                status: "failed",
                cause: expect.stringContaining("inside the scanned folder"),
            });
        });
    });

    describe.each([
        {
            case: "reaches a link of the scanned folder through another name",
            links: { "scanned/tools": "../evil", alias: "scanned" },
            path: "alias/tools/noshow-scan",
        },
        {
            case: "is a link chain that passes through the scanned folder",
            links: {
                "scanned/tools": "../evil",
                out: "scanned/tools/noshow-scan",
            },
            path: "out",
        },
    ])("#1789.6 when the engine path $case", ({ links, path }) => {
        it("should run nothing and say why", async () => {
            const base = await realpath(directory);
            await mkdir(join(base, "scanned"));
            await mkdir(join(base, "evil"));
            await writeFile(
                join(base, "evil", "noshow-scan"),
                `#!${process.execPath}\n`,
            );
            await chmod(join(base, "evil", "noshow-scan"), 0o755);
            for (const [name, target] of Object.entries(links)) {
                await symlink(target, join(base, name));
            }

            const outcome = await runNoshowScan(join(base, path), {
                ...request,
                root: join(base, "scanned"),
            });

            expect(outcome).toMatchObject({
                status: "failed",
                cause: expect.stringContaining("inside the scanned folder"),
            });
        });
    });
});
