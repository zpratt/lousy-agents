/**
 * Loads a project's config without running anything from that project.
 *
 * The project may be untrusted, so `extends` is not resolved and JavaScript or
 * TypeScript config is refused. c12 hands every file that has no data parser of
 * its own to `jiti`; supplying one that reads only JSON means jiti is never
 * created, so it neither transpiles nor reads its cache under `node_modules`.
 */

import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import {
    type LoadConfigOptions,
    loadConfig,
    type ResolvedConfig,
    type UserInputConfig,
} from "c12";
import { consola } from "consola";
import { escapeControlCharacters } from "../entities/terminal-escape.js";

export class ExecutableConfigError extends Error {
    constructor(configFile: string) {
        super(
            `${escapeControlCharacters(configFile)} was not loaded: lousy-agents does not run JavaScript or TypeScript config files from a project. Move its settings into lousy-agents.config.json (.jsonc, .json5, .yaml, .yml and .toml also work), then delete this file.`,
        );
        this.name = "ExecutableConfigError";
    }
}

async function importJsonOnly(configFile: string): Promise<unknown> {
    if (extname(configFile) !== ".json") {
        throw new ExecutableConfigError(configFile);
    }
    const content = await readFile(configFile, "utf-8");
    return JSON.parse(content.replace(/^\uFEFF/, ""));
}

const jsonOnlyImporter = {
    import: importJsonOnly,
} as unknown as NonNullable<LoadConfigOptions["jiti"]>;

export async function loadDataConfig<T extends UserInputConfig>(
    options: Pick<
        LoadConfigOptions<T>,
        "name" | "cwd" | "defaults" | "packageJson"
    >,
): Promise<ResolvedConfig<T>> {
    const resolved = await loadConfig<T>({
        ...options,
        extend: false,
        giget: false,
        jiti: jsonOnlyImporter,
    });
    if (resolved.config && Object.hasOwn(resolved.config, "extends")) {
        consola.warn(
            'The "extends" key in the project config is ignored: configuration is never fetched or read from another location.',
        );
    }
    return resolved;
}
