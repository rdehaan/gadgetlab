// Automatic layout (spec §9: elkjs in a worker). ELK is loaded on first use,
// so it stays out of the main bundle. `placeNear` is the quick placement of a
// few new elements beside what is already drawn.
import type { Point, Scene } from '@gadgetlab/core';
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url';
import { GRID } from './state';

interface ElkNode {
  id: string;
  x?: number;
  y?: number;
  width: number;
  height: number;
}
interface ElkApi {
  layout(graph: {
    id: string;
    layoutOptions: Record<string, string>;
    children: ElkNode[];
    edges: { id: string; sources: string[]; targets: string[] }[];
  }): Promise<{ children?: ElkNode[] }>;
}

let elk: Promise<ElkApi> | undefined;

function getElk(): Promise<ElkApi> {
  elk ??= import('elkjs/lib/elk-api').then((m) => {
    const Elk = (m as unknown as { default: new (o: unknown) => ElkApi }).default;
    return new Elk({ workerFactory: () => new Worker(elkWorkerUrl) });
  });
  return elk;
}

const snap = (v: number) => Math.round(v / GRID) * GRID;

/** The edges of a scene between elements: links, and hyperedges as a star of their members. */
function edgesOf(scene: Scene): [string, string][] {
  const out: [string, string][] = [];
  for (const l of scene.links) if (l.from !== l.to) out.push([l.from, l.to]);
  for (const h of scene.hypers)
    for (let k = 1; k < h.members.length; k++) out.push([h.members[0]!, h.members[k]!]);
  return out;
}

/** A layout of the whole scene: ELK's stress layout for graphs, layered when links are directed. */
export async function autoLayout(scene: Scene): Promise<Record<string, Point>> {
  const directed = scene.links.length > 0 && scene.links.every((l) => l.directed);
  const api = await getElk();
  const result = await api.layout({
    id: 'root',
    layoutOptions: directed
      ? {
          'elk.algorithm': 'layered',
          'elk.direction': 'RIGHT',
          'elk.spacing.nodeNode': '50',
          'elk.layered.spacing.nodeNodeBetweenLayers': '70',
        }
      : {
          'elk.algorithm': 'stress',
          'elk.stress.desiredEdgeLength': '90',
          'elk.spacing.nodeNode': '50',
        },
    children: scene.elements.map((e) => ({ id: e.id, width: 30, height: 30 })),
    edges: edgesOf(scene).map(([a, b], k) => ({ id: `e${k}`, sources: [a], targets: [b] })),
  });
  const out: Record<string, Point> = {};
  for (const n of result.children ?? []) out[n.id] = { x: snap(n.x ?? 0), y: snap(n.y ?? 0) };
  return out;
}

/** Positions on a circle: what is shown until ELK answers. */
export function circleLayout(ids: string[]): Record<string, Point> {
  const out: Record<string, Point> = {};
  const r = Math.max(60, (ids.length * 60) / (2 * Math.PI));
  ids.forEach((id, k) => {
    const a = (2 * Math.PI * k) / Math.max(1, ids.length) - Math.PI / 2;
    out[id] = { x: snap(r + r * Math.cos(a)), y: snap(r + r * Math.sin(a)) };
  });
  return out;
}

/** A free grid position near `near`, not on top of any taken position. */
export function freeSpot(taken: Point[], near: Point): Point {
  const used = new Set(taken.map((p) => `${snap(p.x)},${snap(p.y)}`));
  const base = { x: snap(near.x), y: snap(near.y) };
  for (let ring = 0; ring < 40; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const p = { x: base.x + dx * 3 * GRID, y: base.y + dy * 3 * GRID };
        if (!used.has(`${p.x},${p.y}`)) return p;
      }
    }
  }
  return base;
}

/** Places elements without a position beside their placed neighbours. */
export function placeNear(
  scene: Scene,
  known: Record<string, Point>,
  missing: string[],
): Record<string, Point> {
  const out: Record<string, Point> = {};
  const all = { ...known };
  const edges = edgesOf(scene);
  for (const id of missing) {
    const around = edges
      .flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : []))
      .map((n) => all[n])
      .filter((p): p is Point => p !== undefined);
    const points = Object.values(all);
    const near = around.length
      ? {
          x: around.reduce((s, p) => s + p.x, 0) / around.length + 3 * GRID,
          y: around.reduce((s, p) => s + p.y, 0) / around.length + 2 * GRID,
        }
      : points.length
        ? {
            x: Math.max(...points.map((p) => p.x)) + 3 * GRID,
            y: Math.min(...points.map((p) => p.y)),
          }
        : { x: 60, y: 60 };
    out[id] = all[id] = freeSpot(points, near);
  }
  return out;
}
