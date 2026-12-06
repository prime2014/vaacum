#!/usr/bin/env node
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import path from "node:path";
import { existsSync } from "node:fs";
import { traceModuleImports, getCacheFilePath } from "./scan/scan.js";
import { prunePackages } from "./prune/prune.js";
import { readFile } from "node:fs/promises";
import os from "node:os";

function printHelp(): void {
    console.log(`
    Usage:
       vaacum [options] [entry-files...]
       
    Description:
      Trace reachable imports, verify candidate removals,
      and improve unimported modules from node_modules.

    Options:
      -h, --help      Show this help message and exit
      --trace          Scan entry files and list unimported modules
      --verify        Verify candidate removals before pruning
      --prune         Remove unimported modules (requires --verify or confirmation)
      --root          Specifies the current working directory where the vaacum command will be run

    Examples:
      vaacum --trace src/index.ts
      vaacum --trace --verify src/index.ts src/cli.ts
      vaacum --verify --prune
    `)
}


const options: ParseArgsOptionsConfig = {
    root: { type: "string", default: process.cwd() },
    help: { type: "boolean", short: "h", default: false },
    verify: { type: "boolean", default: false },
    prune: { type: "boolean", default: false },
    trace: { type: "boolean", default: false }
};

const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options,
    allowPositionals: true
})


function resolveEntryPoint(rootDir: string, files: string[]): string[] {
    const baseDir = path.resolve(rootDir);
    const resolved: string[] = [];

    for (const file of files) {
        const fullPath = path.resolve(baseDir, file);
        if (!existsSync(fullPath)) {
            console.error(`Error: Entry file not found: ${fullPath}`);
            process.exitCode = 1;
            return [];
        }
        resolved.push(fullPath);
    }

    return resolved
}


async function main() {
    if (values.help) {
        printHelp();
        process.exit(0);
    }

    let rootDir = path.resolve(String(values.root))

    if (!existsSync(rootDir)) {
        throw new Error("unable to resolve --root")
    }
    
    const entryFiles = resolveEntryPoint(rootDir, positionals);
    if (values.trace) {
        let result = await traceModuleImports(rootDir, entryFiles)

        for (const data of result) {
            console.log(data);
        }
    } else if (values.prune) {
        const key = await getCacheFilePath(rootDir)
        const cacheFile = path.join(os.tmpdir(), "depclean-cache", `trace-${key}.json`);
        let importList: Set<string>;
        try {
            const cached = await readFile(cacheFile, "utf-8");
            importList =  new Set(JSON.parse(cached) as string[]);

            let result = await prunePackages(rootDir, importList, true)
            console.log("Total bytes to be removed: ", result.bytesRemoved);
            console.log("Number of files retained: ", result.kept);
            console.log("Number of files to be removed: ", result.removed)
        } catch(error) {
            throw error
        }

    } 

}

await main();