

export interface PruneReport {
    kept: number;
    bytesRemoved: number;
    removed: number;
    removedFiles: string[],
    dryRun: boolean
}