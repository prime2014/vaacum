import fs from "node:fs";
import fsp from "node:fs/promises"
import path from "node:path";
import { stat, readdir } from "node:fs/promises";
import type { PruneReport } from "./report.js";
import { mkdir, symlink } from "node:fs/promises";
import picomatch from "picomatch";

interface VaacumConfig {
    ignoreFiles?: string[];
}


async function* walkNodeModules(modulePath: string): AsyncGenerator<string> {

    for await(const entry of await fs.promises.opendir(modulePath)) {
        if (entry.name.startsWith(".") && entry.name != ".bin") continue;

        const full = path.join(entry.parentPath, entry.name)
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) yield* walkNodeModules(full);

        else if(entry.isFile()) yield full;
    }
}


function normalizeGlobPatterns(pattern: string) {

    const trimmed = pattern.trim().replaceAll("\\", "/");
    if (!trimmed) return trimmed;

    if(trimmed.startsWith("**") && !trimmed.startsWith("**/") && !trimmed.includes("/")) {
        const suffix = trimmed.slice(2);
        return suffix ? `**/${suffix}/**` : "**";
    }

    return trimmed;
}


async function loadIgnoreMatcher(projectRootDir: string) {
    const configPath = path.join(projectRootDir, ".vaacumrc.json");

    try {
        const raw = await fsp.readFile(configPath, "utf8");
        const parsed = JSON.parse(raw) as VaacumConfig;
        const rawPatterns: string[] = parsed.ignoreFiles ?? [];

        if (rawPatterns.length == 0) return () => false;

        const patterns = rawPatterns
            .map(normalizeGlobPatterns)
            .filter((p): p is string => Boolean(p));

        console.log("The pattern: \n", patterns);

        const isMatch = picomatch(patterns, { dot: true });
        const nmDir = path.resolve(projectRootDir, "node_modules");

        return (fullPath: string) => {
            const relFromRoot = path.relative(projectRootDir, fullPath).split(path.sep).join("/");

            const relFromNm = path.relative(nmDir, fullPath).split(path.sep).join("/");
            console.log("The relfromNm is: \n", relFromNm)
            return isMatch(relFromRoot) || isMatch(relFromNm);
        }
    } catch(err: unknown) {
        if((err as NodeJS.ErrnoException).code === "ENOENT") {
            return () => false;
        }
        throw err;
    }
}

async function buildImportedNodeModules(projectRootDir: string, importList: Set<string>) {
    if(!importList.size) return new Set();

    const realDir = path.resolve(projectRootDir, "node_modules")
    const stagingDir = path.join(projectRootDir, ".depclean-stage")

    //start from a cleam staging directory so stale hard kinks from prior runs do not linger
    if (stagingDir) {
        await fsp.rm(stagingDir, { recursive: true, force: true });
    }

    await mkdir(stagingDir, { recursive: true })

    for (const p of importList) {
        const resolvedFile = path.resolve(p);
        const relativeFilePath = path.relative(realDir, resolvedFile);

        if (
            relativeFilePath === ""|| 
            relativeFilePath.startsWith("..") ||
            path.isAbsolute(relativeFilePath)
        ) {
            continue;
        }

        const stageFilePath = path.join(stagingDir, relativeFilePath);

        await mkdir(path.dirname(stageFilePath), { recursive: true });

        await fsp.link(resolvedFile, stageFilePath)
    }
}

async function removeEmptyDirs(dir: string): Promise<boolean> {
  let empty = true;

  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory() && (await removeEmptyDirs(p))) await fsp.rmdir(p);
    else empty = false;
  }
  return empty;
}

export async function prunePackages(
    projectRootDir: string,
    importList: Set<string>,
    dryRun: boolean
): Promise<PruneReport> {
    
    if (!importList.size) {
        throw new Error("The importList was not provided, please do run 'vaacum --trace <project-entrypoint>' to generate the import list")
    }
    const nm = path.resolve(projectRootDir, "node_modules");
    const isIgnored = await loadIgnoreMatcher(projectRootDir)

    let report: PruneReport = {
        bytesRemoved: 0,
        kept: 0,
        removedFiles: [],
        removed: 0,
        dryRun
    };

    await buildImportedNodeModules(projectRootDir, importList);

    for await(const entry of walkNodeModules(nm)) {
        
        if (importList.has(entry) || isIgnored(entry)) {
            report.kept++;
            continue;
        } else if (!importList.has(entry)) {
            const file_stat = await stat(entry)
            report.bytesRemoved += file_stat.size;
            report.removed++;
            report.removedFiles.push(path.relative(projectRootDir, entry))
        }

        if (!dryRun) await fs.promises.rm(entry);

    }

    if (!dryRun) await removeEmptyDirs(nm)
    return report;
}