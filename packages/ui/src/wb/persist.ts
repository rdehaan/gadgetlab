// Persistence (spec §10): projects are autosaved to IndexedDB on every edit,
// with a list of recent projects; check results are cached by fingerprint in
// a separate store and are never part of the project file.
import type { ObjectReport, ResultCache, SynthResult } from '@gadgetlab/core';
import { idbAll, idbDelete, idbGet, idbPut } from '../idb';

export interface StoredProject {
  id: string;
  /** File name, such as `sat3_to_col3.gdg`. */
  name: string;
  text: string;
  updatedAt: number;
  /** The URL the project was loaded from; relative includes resolve against it. */
  origin?: string;
}

export function newProjectId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export const saveProject = (p: StoredProject) => idbPut('projects', p.id, p);
export const loadStoredProject = (id: string) => idbGet<StoredProject>('projects', id);
export const deleteStoredProject = async (id: string) => {
  await idbDelete('projects', id);
  await idbDelete('handles', id);
  await idbDelete('handles', `dir:${id}`);
};

export async function recentProjects(limit = 12): Promise<StoredProject[]> {
  const all = await idbAll<StoredProject>('projects');
  return all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}

/** The project open when the page was last left, restored on reload. */
export const getLastProjectId = () => idbGet<string>('meta', 'lastProject');
export const setLastProjectId = (id: string | null) =>
  id === null ? idbDelete('meta', 'lastProject') : idbPut('meta', 'lastProject', id);

/** File handles of opened files (File System Access API), so Save writes back. */
export const getHandle = (id: string) => idbGet<FileSystemFileHandle>('handles', id);
export const setHandle = (id: string, h: FileSystemFileHandle) =>
  idbPut('handles', id, h).catch(() => {});

/** The folder chosen for a project's relative includes. */
export const getFolder = (id: string) => idbGet<FileSystemDirectoryHandle>('handles', `dir:${id}`);
export const setFolder = (id: string, h: FileSystemDirectoryHandle) =>
  idbPut('handles', `dir:${id}`, h).catch(() => {});

/**
 * Check results by fingerprint, in memory and in IndexedDB. Stored reports
 * keep the program text of their solver calls (for "Show program" and
 * export) but drop the per-line source maps, which hold whole source files.
 */
export class IdbResultCache implements ResultCache<ObjectReport> {
  private readonly memory = new Map<string, ObjectReport>();

  async get(fp: string): Promise<ObjectReport | undefined> {
    const m = this.memory.get(fp);
    if (m) return m;
    const stored = await idbGet<ObjectReport>('results', fp);
    if (stored) this.memory.set(fp, stored);
    return stored;
  }

  async set(fp: string, report: ObjectReport): Promise<void> {
    this.memory.set(fp, report);
    const slim: ObjectReport = {
      ...report,
      ...(report.calls
        ? { calls: report.calls.map((c) => ({ ...c, program: { ...c.program, origins: [] } })) }
        : {}),
    };
    await idbPut('results', fp, slim);
  }
}

/**
 * The text a project had when it was last handed off to an AI (M22), so that
 * the Notes tab can show a line diff of the AI's new version against it.
 */
export const getReviewBase = (id: string) =>
  idbGet<{ text: string; round: number; at: number }>('meta', `review:${id}`);
export const setReviewBase = (id: string, base: { text: string; round: number; at: number }) =>
  idbPut('meta', `review:${id}`, base).catch(() => {});

/** Synthesis results by fingerprint (M24), kept across sessions like check results. */
export const getStoredSynthesis = (fp: string) =>
  idbGet<SynthResult>('results', `synth:${fp}`).catch(() => undefined);
export const storeSynthesis = (fp: string, r: SynthResult) =>
  idbPut('results', `synth:${fp}`, r).catch(() => {});
