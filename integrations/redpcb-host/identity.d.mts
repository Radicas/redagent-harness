/**
 * Derive a PCB companion's stable v1 Session id.
 * @param designPath - Decoded absolute Windows drive path of a saved .rpcb file.
 * @returns Case-insensitive id, case-preserving parent path, and filename.
 */
export function rededaDesignIdentity(designPath: string): Promise<{ id: string; cwd: string; filename: string }>
