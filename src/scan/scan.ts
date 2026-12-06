import { nodeFileTrace } from "@vercel/nft";
import path from "node:path";
import crypto from "node:crypto";
import { symlink, mkdir, writeFile } from "node:fs/promises"
import os from "node:os";
import { readFile } from "node:fs/promises";


export async function getCacheFilePath(root: string): Promise<string> {
    const hash = crypto.createHash("sha256");
    const resolvedRoot = path.resolve(root);
    hash.update(resolvedRoot);

    // 1. Invalidate if dependencies change (package.json or lockfiles)
    const manifestFiles = ["package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"];
    for (const file of manifestFiles) {
        try {
            const content = await readFile(path.join(resolvedRoot, file));
            hash.update(file).update(content)
        } catch {}
    }

    return hash.digest("hex").slice(0, 16);

}


export async function traceModuleImports(
    root: string, 
    files: string[],
    forceRefresh = false
): Promise<Set<string>> {
    const key = await getCacheFilePath(root);
    const cacheFile = path.join(os.tmpdir(), "depclean-cache", `trace-${key}.json`);

    if (forceRefresh) {
        try {
            const cached = await readFile(cacheFile, "utf-8");
            return new Set(JSON.parse(cached) as string[]);
        } catch {}
    }


    const { fileList, warnings } = await nodeFileTrace(files, {
        base: path.resolve(root),
        processCwd: path.resolve(root)
    });

    

    for (const w of warnings) console.warn(`[static] ${w.message}`);
    const resolvedFiles = new Set([...fileList].map((f) => path.resolve(root, f)));

    // 3. save to OS temp directory for later
    await mkdir(path.dirname(cacheFile), { recursive: true });
    await writeFile(cacheFile, JSON.stringify([...resolvedFiles], null, 2), "utf-8");

    return resolvedFiles
 
} 

