// The graph canvas for concrete gadgets and instances (spec §8): an SVG
// layer driven by the problem's view. It draws the scene core builds from the
// ground facts, and turns every interaction into edit operations of core
// (`applyOps`), so it holds no semantics and never writes text itself.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildOverlay,
  buildScene,
  factsOfElement,
  freshName,
  kindPrefix,
  layoutOf,
  noteMarkers,
  parseNotes,
  viewOf,
  type NoteThread,
  type EditOp,
  type FactBlock,
  type GroundFact,
  type Overlay,
  type Point,
  type PredDecl,
  type Problem,
  type Provenance,
  type Scene,
  type SceneElement,
  type Shape,
  type ViewRule,
} from '@gadgetlab/core';
import { focusNote, log, openHelp, useWb } from '../store';
import { FactForm, type PendingFact } from './FactForm';
import { autoLayout, circleLayout, freeSpot, placeNear } from './layout';
import {
  applyOps,
  clearPainted,
  clearPins,
  GRID,
  paintInstance,
  redo,
  select,
  setAuto,
  setClipboard,
  setExploring,
  setMessage,
  setSnap,
  setTool,
  stepWitness,
  togglePin,
  undo,
  useCanvas,
  type ExploreRunner,
} from './state';

const R = 13;

interface Transform {
  x: number;
  y: number;
  k: number;
}

type Drag =
  | { kind: 'move'; start: Point; ids: string[]; dx: number; dy: number; moved: boolean }
  | { kind: 'pan'; sx: number; sy: number; t0: Transform }
  | { kind: 'marquee'; a: Point; b: Point; add: boolean }
  | { kind: 'link'; from: string; to: Point; moved: boolean };

const sigOf = (r: { pred: string; arity: number }) => `${r.pred}/${r.arity}`;

function declOf(problem: Problem, pred: string, arity: number): PredDecl | undefined {
  return problem.instanceSig.find((d) => d.name === pred && d.args.length === arity);
}

function shapePath(shape: Shape, r: number): string {
  switch (shape) {
    case 'square':
      return `M${-r},${-r}H${r}V${r}H${-r}Z`;
    case 'diamond':
      return `M0,${-r * 1.25}L${r * 1.25},0L0,${r * 1.25}L${-r * 1.25},0Z`;
    case 'triangle':
      return `M0,${-r * 1.25}L${r * 1.2},${r * 0.9}L${-r * 1.2},${r * 0.9}Z`;
    case 'hexagon': {
      const pts = [0, 1, 2, 3, 4, 5].map((k) => {
        const a = (Math.PI / 3) * k;
        return `${(r * 1.15 * Math.cos(a)).toFixed(1)},${(r * 1.15 * Math.sin(a)).toFixed(1)}`;
      });
      return `M${pts.join('L')}Z`;
    }
    default:
      return `M${-r},0A${r},${r} 0 1 0 ${r},0A${r},${r} 0 1 0 ${-r},0Z`;
  }
}

/** A hue per instance name, for the groups of the flattened view. */
function groupHue(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 9973;
  // the golden angle spreads similar names (o1, o2, …) far apart
  return `${Math.round((h * 137.508) % 360)}`;
}

const snapTo = (v: number, on: boolean) => (on ? Math.round(v / GRID) * GRID : Math.round(v));

/** The colours explore mode shows on an element: what its value may still be. */
function possibleFills(view: ReturnType<typeof viewOf>, atoms: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const a of atoms) {
    const o = buildOverlay(view, [a]);
    for (const [id, v] of Object.entries(o.vertices))
      if (v.fill && !(out[id] ??= []).includes(v.fill)) out[id]!.push(v.fill);
  }
  return out;
}

export function GraphCanvas({
  block,
  problem,
  facts,
  editable,
  groups,
  viewKey,
  overlay: overlayAtoms,
  explore: exploreRun,
  marks,
}: {
  block: FactBlock;
  problem: Problem;
  facts: GroundFact[];
  editable: boolean;
  /** For the flattened view of a composite: each element's instance path, drawn as a group colour. */
  groups?: Map<string, Provenance>;
  /**
   * For the reduction viewer, which shows two read-only canvases at once:
   * the key of this canvas's automatic layout, instead of the block's name.
   * Such a canvas has no Solve; its overlay comes from `overlay`, and it has
   * Explore only when `explore` is given.
   */
  viewKey?: string;
  /** Witness atoms to paint, instead of the shared painted witness. */
  overlay?: string[];
  /** With `viewKey`: what explore mode solves for the facts this canvas shows. */
  explore?: ExploreRunner;
  /** M25: the note markers of a canvas that is no block of its own (the reduction viewer). */
  marks?: Map<string, NoteThread[]>;
}) {
  const tool = useCanvas((s) => s.tool);
  const selection = useCanvas((s) => s.selection);
  const selectedFacts = useCanvas((s) => s.selectedFacts);
  const slot = viewKey ?? block.name;
  const auto = useCanvas((s) => s.auto[slot]);
  const painted = useCanvas((s) =>
    !viewKey && s.painted?.block === block.name ? s.painted : null,
  );
  const exploring = useCanvas((s) => s.exploring === slot);
  const explored = useCanvas((s) => s.explored);
  const pins = useCanvas((s) => s.pins);
  const snap = useCanvas((s) => s.snap);
  const busy = useCanvas((s) => s.busy);

  const view = useMemo(() => viewOf(problem), [problem]);
  const ports = useMemo(
    () => (block.kind === 'gadget' ? block.ports.map((p) => p.key) : []),
    [block],
  );
  const scene: Scene = useMemo(
    () => buildScene(problem, view, facts, ports, layoutOf(block)),
    [problem, view, facts, ports, block],
  );
  const byId = useMemo(() => new Map(scene.elements.map((e) => [e.id, e])), [scene]);
  // M22: review notes that point at lines of this block mark the elements of those lines
  const project = useWb((s) => s.project);
  const noteMarks = useMemo(
    () =>
      viewKey
        ? (marks ?? new Map<string, NoteThread[]>())
        : noteMarkers(project, parseNotes(project), block.name, facts),
    [project, block.name, facts, viewKey, marks],
  );

  // ------------------------------------------------------------- positions
  /** False until the view has been fitted to the drawing; set back to refit. */
  const fitted = useRef(false);
  const positions = useMemo(() => {
    const out: Record<string, Point> = {};
    for (const e of scene.elements) {
      const p = e.pos ?? auto?.[e.id];
      if (p) out[e.id] = p;
    }
    return out;
  }, [scene, auto]);

  useEffect(() => {
    const missing = scene.elements.filter((e) => !positions[e.id]).map((e) => e.id);
    if (!missing.length) return;
    if (Object.keys(positions).length === 0 && missing.length > 1) {
      // nothing is placed: a circle now, and ELK's layout when it arrives
      setAuto(slot, circleLayout(missing));
      let live = true;
      autoLayout(scene)
        .then((p) => {
          if (live) {
            setAuto(slot, p);
            fitted.current = false;
          }
        })
        .catch((e: unknown) => log(`Automatic layout failed: ${(e as Error).message}`, 'error'));
      return () => {
        live = false;
      };
    }
    setAuto(slot, placeNear(scene, positions, missing));
    return undefined;
  }, [scene, positions, slot]);

  // ------------------------------------------------------------- view transform
  const svgRef = useRef<SVGSVGElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [t, setT] = useState<Transform>({ x: 40, y: 40, k: 1 });
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const fit = useCallback(() => {
    const svg = svgRef.current;
    const pts = Object.values(positions);
    if (!svg || !pts.length) return;
    const box = svg.getBoundingClientRect();
    if (box.width < 10 || box.height < 10) return;
    const x0 = Math.min(...pts.map((p) => p.x)) - 40;
    const x1 = Math.max(...pts.map((p) => p.x)) + 40;
    const y0 = Math.min(...pts.map((p) => p.y)) - 40;
    const y1 = Math.max(...pts.map((p) => p.y)) + 50;
    const k = Math.min(1.5, Math.min(box.width / (x1 - x0), box.height / (y1 - y0)));
    setT({
      k,
      x: (box.width - (x1 - x0) * k) / 2 - x0 * k,
      y: (box.height - (y1 - y0) * k) / 2 - y0 * k,
    });
  }, [positions]);

  // fit once per block, when its positions are first known
  useEffect(() => {
    // an empty canvas is not fitted: the first elements appear where they are drawn
    if (scene.elements.length === 0) fitted.current = true;
    const complete = scene.elements.length > 0 && scene.elements.every((e) => positions[e.id]);
    if (complete && !fitted.current) {
      fitted.current = true;
      fit();
    }
  }, [scene, positions, fit]);

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const box = svgRef.current!.getBoundingClientRect();
    const tr = tRef.current;
    return { x: (clientX - box.left - tr.x) / tr.k, y: (clientY - box.top - tr.y) / tr.k };
  }, []);
  const toHost = (p: Point): Point => ({ x: p.x * t.k + t.x, y: p.y * t.k + t.y });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = svg.getBoundingClientRect();
      const tr = tRef.current;
      const k = Math.min(4, Math.max(0.2, tr.k * Math.exp(-e.deltaY * 0.0015)));
      const mx = e.clientX - box.left;
      const my = e.clientY - box.top;
      setT({ k, x: mx - ((mx - tr.x) / tr.k) * k, y: my - ((my - tr.y) / tr.k) * k });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const zoom = (f: number) => {
    const box = svgRef.current!.getBoundingClientRect();
    const k = Math.min(4, Math.max(0.2, t.k * f));
    const mx = box.width / 2;
    const my = box.height / 2;
    setT({ k, x: mx - ((mx - t.x) / t.k) * k, y: my - ((my - t.y) / t.k) * k });
  };

  // ------------------------------------------------------------- tools
  const tools = useMemo(() => {
    const out: { id: string; label: string; rule: ViewRule }[] = [];
    for (const d of problem.instanceSig) {
      const rule = view.rules.get(`${d.name}/${d.args.length}`);
      if (!rule || rule.witness) continue;
      if (rule.kind === 'vertex' || rule.kind === 'link' || rule.kind === 'hyper')
        out.push({ id: `${rule.kind}:${sigOf(rule)}`, label: d.name, rule });
    }
    return out;
  }, [problem, view]);
  const toolRule = tools.find((x) => x.id === tool)?.rule;

  // ------------------------------------------------------------- transient UI
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDragBoth = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };
  const [armed, setArmed] = useState<string | null>(null);
  const [members, setMembers] = useState<string[]>([]);
  const [pending, setPending] = useState<PendingFact | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pinAt, setPinAt] = useState<string | null>(null);

  // the component is keyed by block, so this state starts fresh for every block
  const chooseTool = (id: string) => {
    setArmed(null);
    setMembers([]);
    setPending(null);
    setTool(id);
  };

  const allIds = useMemo(() => new Set(scene.elements.map((e) => e.id)), [scene]);
  const guard = () => {
    if (!editable) setMessage('This block cannot be edited here.');
    return editable;
  };

  // ------------------------------------------------------------- operations
  /** Adds a fact, asking for its value arguments first when it has any. */
  const propose = (decl: PredDecl, args: (string | null)[], at: Point, extra: EditOp[] = []) => {
    if (!guard()) return;
    if (args.some((a) => a === null)) {
      setPending({ decl, args, at: toHost(at), extra });
      return;
    }
    applyOps([{ op: 'add', facts: [`${decl.name}(${args.join(',')})`] }, ...extra]);
  };

  const addVertex = (rule: ViewRule, at: Point) => {
    if (rule.kind !== 'vertex') return;
    const decl = declOf(problem, rule.pred, rule.arity);
    if (!decl) return;
    const name = freshName(kindPrefix(rule.pred), allIds);
    const p = { x: snapTo(at.x, snap), y: snapTo(at.y, snap) };
    const args = decl.args.map((_, k) => (k === rule.elem ? name : null));
    propose(decl, args, p, [{ op: 'move', positions: [{ element: name, ...p }] }]);
    select([name]);
  };

  const addLink = (rule: ViewRule, from: string, to: string) => {
    if (rule.kind !== 'link') return;
    const decl = declOf(problem, rule.pred, rule.arity);
    if (!decl) return;
    const args = decl.args.map((_, k) => (k === rule.from ? from : k === rule.to ? to : null));
    const a = positions[from] ?? { x: 0, y: 0 };
    const b = positions[to] ?? a;
    propose(decl, args, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  };

  const addHyper = (rule: ViewRule, ids: string[]) => {
    if (rule.kind !== 'hyper') return;
    const decl = declOf(problem, rule.pred, rule.arity);
    if (!decl) return;
    if (ids.length !== rule.elems.length) {
      setMessage(`\`${rule.pred}\` joins ${rule.elems.length} elements; ${ids.length} chosen.`);
      return;
    }
    const args = decl.args.map((_, k) => {
      const j = rule.elems.indexOf(k);
      return j >= 0 ? ids[j]! : null;
    });
    propose(decl, args, positions[ids[0]!] ?? { x: 0, y: 0 });
    setMembers([]);
  };

  const movedPositions = (ids: string[], f: (p: Point) => Point) =>
    ids.flatMap((id) => {
      const p = positions[id];
      if (!p) return [];
      const q = f(p);
      return [{ element: id, x: snapTo(q.x, snap), y: snapTo(q.y, snap) }];
    });

  const moveSelection = (f: (p: Point) => Point, ids = selection) => {
    if (!guard() || !ids.length) return;
    applyOps([{ op: 'move', positions: movedPositions(ids, f) }]);
  };

  const removeSelection = () => {
    if (!guard()) return;
    const factByKey = new Map(facts.map((f) => [f.key, f]));
    const locked = [
      ...selectedFacts.filter((k) => factByKey.get(k)?.derived),
      ...selection.flatMap((id) =>
        factsOfElement(problem, facts, id)
          .filter((f) => f.derived)
          .map((f) => f.key),
      ),
    ];
    if (locked.length) {
      setMessage(
        `${locked[0]} comes from a rule and cannot be edited here. Use Materialise to turn the rules into facts.`,
      );
      return;
    }
    const ops: EditOp[] = [];
    if (selectedFacts.length) ops.push({ op: 'remove', facts: selectedFacts });
    if (selection.length) ops.push({ op: 'removeElements', elements: selection });
    if (ops.length && applyOps(ops)) select([]);
  };

  const togglePorts = (ids = selection) => {
    if (!guard()) return;
    if (block.kind !== 'gadget') return void setMessage('Only gadgets have ports.');
    applyOps(ids.map((id) => ({ op: 'port', element: id, on: !byId.get(id)?.port })));
  };

  /** The facts among a set of elements, renamed, with positions: for duplicate and paste. */
  const copyOf = (ids: string[]) => {
    const inside = new Set(ids);
    const induced = facts.filter((f) => {
      const decl = declOf(problem, f.pred, f.args.length);
      const elems = decl?.args.flatMap((s, k) => (s === 'elem' ? [f.args[k]!] : [])) ?? [];
      return elems.length > 0 && elems.every((e) => inside.has(e));
    });
    return {
      problem: problem.name,
      elements: ids,
      facts: induced.map((f) => ({ pred: f.pred, args: f.args })),
      ports: ids.filter((id) => byId.get(id)?.port),
      positions: Object.fromEntries(
        ids.flatMap((id) => (positions[id] ? [[id, positions[id]]] : [])),
      ),
    };
  };

  const pasteCopy = (clip: ReturnType<typeof copyOf>, offset: Point) => {
    if (!guard()) return;
    if (clip.problem !== problem.name) {
      setMessage(`The copied elements belong to problem \`${clip.problem}\`.`);
      return;
    }
    const taken = new Set(allIds);
    const rename = new Map<string, string>();
    for (const id of clip.elements) {
      const prefix = /^[a-z_]+/.exec(id)?.[0].replace(/_+$/, '') || 'n';
      const fresh = taken.has(id) ? freshName(prefix, taken) : id;
      taken.add(fresh);
      rename.set(id, fresh);
    }
    const newFacts = clip.facts.map((f) => {
      const decl = declOf(problem, f.pred, f.args.length);
      const args = f.args.map((a, k) => (decl?.args[k] === 'elem' ? (rename.get(a) ?? a) : a));
      return `${f.pred}(${args.join(',')})`;
    });
    const ops: EditOp[] = [
      { op: 'add', facts: newFacts },
      {
        op: 'move',
        positions: clip.elements.flatMap((id) => {
          const p = clip.positions[id];
          return p ? [{ element: rename.get(id)!, x: p.x + offset.x, y: p.y + offset.y }] : [];
        }),
      },
    ];
    if (applyOps(ops)) select([...rename.values()]);
  };

  const duplicate = () => {
    if (selection.length) pasteCopy(copyOf(selection), { x: 2 * GRID, y: 2 * GRID });
  };
  const copy = () => {
    if (!selection.length) return;
    setClipboard(copyOf(selection));
    setMessage(`Copied ${selection.length} element${selection.length === 1 ? '' : 's'}.`);
  };
  const paste = () => {
    const clip = useCanvas.getState().clipboard;
    if (clip) pasteCopy(clip, { x: 2 * GRID, y: 2 * GRID });
  };

  const commitRename = () => {
    if (!renaming) return;
    const { id, value } = renaming;
    setRenaming(null);
    const to = value.trim();
    if (!to || to === id || !guard()) return;
    const p = positions[id];
    if (applyOps([{ op: 'rename', from: id, to }])) {
      if (p) setAuto(block.name, { [to]: p });
      select([to]);
    }
  };

  const runAutoLayout = () => {
    if (!guard()) return;
    autoLayout(scene)
      .then((p) =>
        applyOps([
          {
            op: 'move',
            positions: Object.entries(p).map(([element, q]) => ({ element, x: q.x, y: q.y })),
          },
        ]),
      )
      .then(() => {
        fitted.current = false;
      })
      .catch((e: unknown) => log(`Automatic layout failed: ${(e as Error).message}`, 'error'));
  };

  const arrange = (how: string) => {
    const pts = selection.map((id) => positions[id]).filter((p): p is Point => !!p);
    if (pts.length < 2) return;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const f: Record<string, (p: Point) => Point> = {
      left: (p) => ({ x: Math.min(...xs), y: p.y }),
      right: (p) => ({ x: Math.max(...xs), y: p.y }),
      top: (p) => ({ x: p.x, y: Math.min(...ys) }),
      bottom: (p) => ({ x: p.x, y: Math.max(...ys) }),
      mirrorH: (p) => ({ x: 2 * cx - p.x, y: p.y }),
      mirrorV: (p) => ({ x: p.x, y: 2 * cy - p.y }),
      rotate: (p) => ({ x: cx - (p.y - cy), y: cy + (p.x - cx) }),
    };
    if (f[how]) moveSelection(f[how]);
  };

  const materialise = () => {
    if (!guard()) return;
    applyOps([{ op: 'materialise', facts: facts.filter((f) => f.derived).map((f) => f.key) }]);
  };

  // ------------------------------------------------------------- pointer
  const idAt = (target: EventTarget | null) =>
    (target as Element | null)?.closest?.('[data-el]')?.getAttribute('data-el') ?? null;
  const factAt = (target: EventTarget | null) =>
    (target as Element | null)?.closest?.('[data-fact]')?.getAttribute('data-fact') ?? null;

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) return;
    hostRef.current?.focus();
    setMenu(null);
    setPending(null);
    const id = idAt(e.target);
    const fact = id ? null : factAt(e.target);
    const w = toWorld(e.clientX, e.clientY);
    const capture = () => svgRef.current?.setPointerCapture(e.pointerId);
    if (e.button === 1 || tool === 'pan') {
      capture();
      return setDragBoth({ kind: 'pan', sx: e.clientX, sy: e.clientY, t0: t });
    }
    if (exploring) {
      setPinAt(id);
      if (id) select([id]);
      return;
    }
    if (id && toolRule?.kind === 'link') {
      if (armed && armed !== id) {
        addLink(toolRule, armed, id);
        setArmed(null);
        return;
      }
      capture();
      return setDragBoth({ kind: 'link', from: id, to: w, moved: false });
    }
    if (id && toolRule?.kind === 'hyper') {
      setMembers((m) => [...m, id]);
      return;
    }
    if (id) {
      const ids = e.shiftKey
        ? selection.includes(id)
          ? selection.filter((x) => x !== id)
          : [...selection, id]
        : selection.includes(id)
          ? selection
          : [id];
      select(ids, e.shiftKey ? selectedFacts : []);
      if (editable && ids.includes(id)) {
        capture();
        setDragBoth({ kind: 'move', start: w, ids, dx: 0, dy: 0, moved: false });
      }
      return;
    }
    if (fact) {
      select(
        e.shiftKey ? selection : [],
        e.shiftKey ? [...new Set([...selectedFacts, fact])] : [fact],
      );
      return;
    }
    if (toolRule?.kind === 'vertex') return addVertex(toolRule, w);
    if (!e.shiftKey) select([]);
    setArmed(null);
    capture();
    setDragBoth({ kind: 'marquee', a: w, b: w, add: e.shiftKey });
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const w = toWorld(e.clientX, e.clientY);
    if (d.kind === 'pan')
      setT({ ...d.t0, x: d.t0.x + e.clientX - d.sx, y: d.t0.y + e.clientY - d.sy });
    else if (d.kind === 'move') {
      const dx = w.x - d.start.x;
      const dy = w.y - d.start.y;
      setDragBoth({ ...d, dx, dy, moved: d.moved || Math.hypot(dx, dy) * tRef.current.k > 3 });
    } else if (d.kind === 'marquee') setDragBoth({ ...d, b: w });
    else setDragBoth({ ...d, to: w, moved: d.moved || true });
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setDragBoth(null);
    svgRef.current?.releasePointerCapture(e.pointerId);
    if (d.kind === 'move' && d.moved) {
      moveSelection((p) => ({ x: p.x + d.dx, y: p.y + d.dy }), d.ids);
    } else if (d.kind === 'marquee') {
      const [x0, x1] = [Math.min(d.a.x, d.b.x), Math.max(d.a.x, d.b.x)];
      const [y0, y1] = [Math.min(d.a.y, d.b.y), Math.max(d.a.y, d.b.y)];
      if (x1 - x0 < 3 && y1 - y0 < 3) return;
      const inside = scene.elements
        .filter((el) => {
          const p = positions[el.id];
          return p && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
        })
        .map((el) => el.id);
      select(d.add ? [...new Set([...selection, ...inside])] : inside);
    } else if (d.kind === 'link') {
      const under = idAt(document.elementFromPoint(e.clientX, e.clientY));
      if (under && under !== d.from && toolRule) addLink(toolRule, d.from, under);
      else if (under === d.from) setArmed(d.from); // a click: the next element clicked ends the link
    }
  };

  // ------------------------------------------------------------- keyboard
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea, .cv-form')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (mod && key === 'z') return (done(), e.shiftKey ? redo() : undo());
    if (mod && key === 'y') return (done(), redo());
    if (mod && key === 'a') return (done(), select(scene.elements.map((x) => x.id)));
    if (mod && key === 'd') return (done(), duplicate());
    if (mod && key === 'c') return (done(), copy());
    if (mod && key === 'v') return (done(), paste());
    if (mod) return;
    if (painted?.list && (key === 'ArrowRight' || key === 'ArrowLeft'))
      return (done(), stepWitness(key === 'ArrowRight' ? 1 : -1));
    switch (key) {
      case 'Delete':
      case 'Backspace':
        return (done(), removeSelection());
      case 'F2':
        if (selection.length === 1 && guard())
          setRenaming({ id: selection[0]!, value: selection[0]! });
        return done();
      case 'p':
        return (done(), togglePorts());
      case 'Escape':
        setArmed(null);
        setMembers([]);
        setPending(null);
        setMenu(null);
        setPinAt(null);
        if (tool !== 'select') chooseTool('select');
        else select([]);
        return done();
      case 'Enter':
        if (toolRule?.kind === 'hyper')
          return (done(), addHyper(toolRule, members.length ? members : selection));
        if (toolRule?.kind === 'vertex') {
          const pts = Object.values(positions);
          const near =
            selection.length && positions[selection[0]!]
              ? { x: positions[selection[0]!]!.x + 3 * GRID, y: positions[selection[0]!]!.y }
              : { x: 60, y: 60 };
          return (done(), addVertex(toolRule, freeSpot(pts, near)));
        }
        return;
      case 'l': {
        const rule =
          toolRule?.kind === 'link' ? toolRule : tools.find((x) => x.rule.kind === 'link')?.rule;
        if (rule && selection.length === 2) addLink(rule, selection[0]!, selection[1]!);
        else setMessage('Select two elements, in order, then press L to link them.');
        return done();
      }
      case 'v':
        return (done(), chooseTool('select'));
      case 'f':
        return (done(), fit());
      case '+':
      case '=':
        return (done(), zoom(1.25));
      case '-':
        return (done(), zoom(0.8));
      case ']':
      case '[': {
        const ids = scene.elements.map((x) => x.id);
        if (!ids.length) return;
        const k = selection.length ? ids.indexOf(selection[selection.length - 1]!) : -1;
        const next =
          ids[
            (k + (key === ']' ? 1 : ids.length - 1) + (k < 0 && key === '[' ? 1 : 0)) % ids.length
          ]!;
        select(e.shiftKey ? [...selection.filter((x) => x !== next), next] : [next]);
        return done();
      }
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        if (!selection.length) return;
        const step = e.shiftKey ? 1 : GRID;
        const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
        const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
        if (!guard()) return done();
        applyOps([
          {
            op: 'move',
            positions: selection.flatMap((id) =>
              positions[id]
                ? [{ element: id, x: positions[id].x + dx, y: positions[id].y + dy }]
                : [],
            ),
          },
        ]);
        return done();
      }
      default: {
        // digits pick a drawing tool
        const n = Number(key);
        if (Number.isInteger(n) && n >= 1 && n <= tools.length)
          return (done(), chooseTool(tools[n - 1]!.id));
      }
    }
  };

  // ------------------------------------------------------------- overlay
  const overlay: Overlay | null = useMemo(() => {
    if (exploring) return explored?.status === 'ok' ? buildOverlay(view, explored.forced) : null;
    if (overlayAtoms) return overlayAtoms.length ? buildOverlay(view, overlayAtoms) : null;
    if (painted) return buildOverlay(view, painted.atoms);
    return null;
  }, [overlayAtoms, painted, exploring, explored, view]);
  const maybe = useMemo(
    () =>
      exploring && explored?.status === 'ok'
        ? possibleFills(
            view,
            explored.possible.filter((a) => !explored.forced.includes(a)),
          )
        : {},
    [exploring, explored, view],
  );

  const pos = (id: string): Point => {
    const p = positions[id] ?? { x: 0, y: 0 };
    return drag?.kind === 'move' && drag.ids.includes(id)
      ? { x: p.x + drag.dx, y: p.y + drag.dy }
      : p;
  };
  const selected = new Set(selection);
  const selFacts = new Set(selectedFacts);
  const linkKinds = tools.filter((x) => x.rule.kind === 'link').map((x) => sigOf(x.rule));
  const hasDerived = facts.some((f) => f.derived);

  const renderElement = (el: SceneElement) => {
    const p = pos(el.id);
    const paint = scene.paint.vertices[el.id];
    const ov = overlay?.vertices[el.id];
    const fill = ov?.fill ?? paint?.fill;
    const dots = maybe[el.id] ?? [];
    const locked = el.kinds.length > 0 && el.kinds.every((k) => k.locked);
    const labels = [
      ...el.kinds.map((k) => k.label).filter(Boolean),
      ...el.attrs.map((a) => a.text),
      ...(paint?.labels ?? []),
      ...(ov?.labels ?? []),
    ];
    const inside = el.id.length <= 4;
    const prov = groups?.get(el.id);
    const group = prov?.path[0];
    return (
      <g
        key={el.id}
        data-el={el.id}
        data-group={group}
        style={
          group !== undefined ? ({ '--group': groupHue(group) } as React.CSSProperties) : undefined
        }
        data-testid={`el-${el.id}`}
        data-port={el.port ? 'true' : undefined}
        data-fill={fill}
        transform={`translate(${p.x},${p.y})`}
        className={[
          'cv-el',
          selected.has(el.id) ? 'selected' : '',
          el.port ? 'port' : '',
          el.kinds.length === 0 ? 'implicit' : '',
          armed === el.id || members.includes(el.id) ? 'armed' : '',
        ].join(' ')}
        onDoubleClick={() => {
          if (!exploring && guard()) setRenaming({ id: el.id, value: el.id });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const box = hostRef.current!.getBoundingClientRect();
          if (!selected.has(el.id)) select([el.id]);
          setMenu({ id: el.id, x: e.clientX - box.left, y: e.clientY - box.top });
        }}
      >
        {prov && (
          <title>
            {prov.path.length
              ? `${prov.path.join(' › ')} › ${prov.local}`
              : `${el.id} (own element)`}
          </title>
        )}
        {group !== undefined && <path className="cv-group" d={shapePath(el.shape, R + 7)} />}
        {el.port && <path className="cv-port" d={shapePath(el.shape, R + 4)} />}
        <path className="cv-shape" d={shapePath(el.shape, R)} style={fill ? { fill } : undefined} />
        {(ov?.ring || paint?.ring) && <circle className="cv-ring" r={R - 4} />}
        {(ov?.bold || paint?.bold) && <path className="cv-bold" d={shapePath(el.shape, R)} />}
        {dots.map((c, k) => (
          <circle
            key={c}
            className="cv-dot"
            cx={-R + 5 + k * 8}
            cy={-R - 6}
            r={3.5}
            style={{ fill: c }}
          />
        ))}
        <text className={inside ? 'cv-name in' : 'cv-name'} y={inside ? 4 : R + 13}>
          {el.id}
        </text>
        {labels.map((text, k) => (
          <text key={k} className="cv-attr" y={R + (inside ? 13 : 26) + k * 12}>
            {text}
          </text>
        ))}
        {locked && (
          <text className="cv-lock" x={R - 2} y={-R + 2}>
            🔒
          </text>
        )}
        {members.includes(el.id) && (
          <text className="cv-order" x={-R - 4} y={-R}>
            {members.indexOf(el.id) + 1}
          </text>
        )}
        {noteMarks.has(el.id) && (
          <g
            className="cv-note"
            transform={`translate(${R - 2},${-R - 2})`}
            data-testid={`note-mark-${el.id}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              focusNote(noteMarks.get(el.id)![0]!.id);
            }}
          >
            <title>
              {noteMarks
                .get(el.id)!
                .map((t) => `#${t.id} ${t.kind}: ${t.text}`)
                .join('\n')}
            </title>
            <circle r={8} />
            <text y={4}>✎</text>
          </g>
        )}
      </g>
    );
  };

  const line = (a: Point, b: Point, pad: number) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / d;
    const uy = (b.y - a.y) / d;
    return {
      x1: a.x + ux * Math.min(pad, d / 2),
      y1: a.y + uy * Math.min(pad, d / 2),
      x2: b.x - ux * Math.min(pad, d / 2),
      y2: b.y - uy * Math.min(pad, d / 2),
    };
  };

  const explorePins =
    pinAt && explored?.status === 'ok' ? atomsAbout(pinAt, explored.possible, pins) : [];
  const single = selection.length === 1 ? byId.get(selection[0]!) : undefined;

  return (
    <div className="cv" ref={hostRef} tabIndex={0} onKeyDown={onKeyDown} aria-label="Graph canvas">
      <div className="cv-tools" role="toolbar" aria-label="Canvas tools">
        <button
          className={tool === 'select' ? 'on' : ''}
          onClick={() => chooseTool('select')}
          title="Select and move (V)"
          data-testid="tool-select"
        >
          Select
        </button>
        <button
          className={tool === 'pan' ? 'on' : ''}
          onClick={() => chooseTool('pan')}
          title="Pan the view"
        >
          Pan
        </button>
        {(viewKey ? [] : tools).map((x, k) => (
          <button
            key={x.id}
            className={tool === x.id ? 'on' : ''}
            onClick={() => chooseTool(x.id)}
            disabled={!editable}
            data-testid={`tool-${x.label}`}
            title={
              (x.rule.kind === 'vertex'
                ? `Add ${x.label}: click empty space, or press Enter`
                : x.rule.kind === 'link'
                  ? `Add ${x.label}: drag between two elements, or click one and then the other`
                  : `Add ${x.label}: click its members in order, then press Enter`) + ` (${k + 1})`
            }
          >
            {x.rule.kind === 'vertex' ? '● ' : x.rule.kind === 'link' ? '— ' : '⋔ '}
            {x.label}
          </button>
        ))}
        <span className="wb-sep" />
        <button onClick={fit} title="Fit the drawing (F)">
          Fit
        </button>
        <button onClick={() => zoom(1.25)} title="Zoom in (+)" aria-label="Zoom in">
          +
        </button>
        <button onClick={() => zoom(0.8)} title="Zoom out (-)" aria-label="Zoom out">
          −
        </button>
        {!viewKey && (
          <>
            <label className="wb-chip" title="Snap positions to the grid">
              <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />{' '}
              snap
            </label>
            <button
              onClick={runAutoLayout}
              disabled={!editable}
              title="Lay out every element and write the positions to the layout block"
            >
              Auto layout
            </button>
          </>
        )}
        {selection.length > 1 && (
          <>
            <span className="wb-sep" />
            {(
              [
                ['left', '⇤', 'Align left'],
                ['right', '⇥', 'Align right'],
                ['top', '⤒', 'Align top'],
                ['bottom', '⤓', 'Align bottom'],
                ['mirrorH', '⇋', 'Mirror left to right'],
                ['mirrorV', '⥮', 'Mirror top to bottom'],
                ['rotate', '↻', 'Rotate a quarter turn'],
              ] as const
            ).map(([how, glyph, title]) => (
              <button
                key={how}
                onClick={() => arrange(how)}
                title={title}
                aria-label={title}
                disabled={!editable}
              >
                {glyph}
              </button>
            ))}
          </>
        )}
        <span className="wb-spacer" />
        {hasDerived && (
          <button
            onClick={materialise}
            disabled={!editable}
            data-testid="materialise"
            title="Replace the rules of the facts block by their ground facts"
          >
            Materialise
          </button>
        )}
        {block.kind === 'instance' && !viewKey && (
          <button
            onClick={() => void paintInstance()}
            data-testid="solve-instance"
            title="Solve the instance and paint a solution"
          >
            Solve
          </button>
        )}
        {(!viewKey || exploreRun) && (
          <button
            className={exploring ? 'on' : ''}
            aria-pressed={exploring}
            onClick={() => setExploring(!exploring, slot, exploreRun)}
            data-testid="explore"
            title="Explore: pin values and see what stays possible and what is forced"
          >
            Explore
          </button>
        )}
        {!viewKey && (
          <button
            className="link"
            onClick={() => openHelp('guide/canvas')}
            title="Help on the canvas"
            aria-label="Help on the canvas"
          >
            ?
          </button>
        )}
      </div>

      <svg
        ref={svgRef}
        className={`cv-svg tool-${tool.split(':')[0]}`}
        data-testid="canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <marker
            id="cv-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0L10,5L0,10Z" className="cv-arrowhead" />
          </marker>
          <pattern
            id="cv-grid"
            width={GRID * t.k}
            height={GRID * t.k}
            patternUnits="userSpaceOnUse"
            x={t.x}
            y={t.y}
          >
            <circle cx="0.6" cy="0.6" r="0.6" className="cv-griddot" />
          </pattern>
        </defs>
        {snap && t.k > 0.6 && <rect width="100%" height="100%" fill="url(#cv-grid)" />}
        <g transform={`translate(${t.x},${t.y}) scale(${t.k})`}>
          {scene.hypers.map((h) => {
            const pts = h.members.map(pos);
            const c = {
              x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
              y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
            };
            return (
              <g
                key={h.fact}
                data-fact={h.fact}
                data-testid={`hyper-${h.fact}`}
                className={`cv-hyper ${selFacts.has(h.fact) ? 'selected' : ''}`}
              >
                {pts.map((p, k) => (
                  <g key={k}>
                    <line {...line(c, p, 0)} x2={line(c, p, R).x2} y2={line(c, p, R).y2} />
                    <text className="cv-order" x={(c.x + p.x) / 2} y={(c.y + p.y) / 2 - 3}>
                      {k + 1}
                    </text>
                  </g>
                ))}
                <rect x={c.x - 5} y={c.y - 5} width={10} height={10} />
                <text className="cv-attr" x={c.x} y={c.y + 18}>
                  {h.label}
                  {h.locked ? ' 🔒' : ''}
                </text>
              </g>
            );
          })}
          {scene.links.map((l) => {
            const a = pos(l.from);
            const b = pos(l.to);
            const kind = linkKinds.indexOf(
              `${l.pred}/${facts.find((f) => f.key === l.fact)?.args.length ?? 2}`,
            );
            const cls = `cv-link kind${Math.max(0, kind) % 3} ${selFacts.has(l.fact) ? 'selected' : ''} ${l.locked ? 'locked' : ''}`;
            if (l.from === l.to) {
              return (
                <g key={l.fact} data-fact={l.fact} data-testid={`link-${l.fact}`} className={cls}>
                  <path
                    d={`M${a.x - 6},${a.y - R + 2}C${a.x - 26},${a.y - 46} ${a.x + 26},${a.y - 46} ${a.x + 6},${a.y - R + 2}`}
                    markerEnd={l.directed ? 'url(#cv-arrow)' : undefined}
                  />
                </g>
              );
            }
            const seg = line(a, b, R + 2);
            return (
              <g key={l.fact} data-fact={l.fact} data-testid={`link-${l.fact}`} className={cls}>
                <line className="cv-hit" {...seg} />
                <line {...seg} markerEnd={l.directed ? 'url(#cv-arrow)' : undefined} />
                {(l.label || l.locked) && (
                  <text className="cv-attr" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 5}>
                    {l.label}
                    {l.locked ? ' 🔒' : ''}
                  </text>
                )}
              </g>
            );
          })}
          {[...scene.paint.links, ...(overlay?.links ?? [])].map((l, k) =>
            positions[l.from] && positions[l.to] ? (
              <g key={k} className="cv-paintlink">
                <line
                  {...line(pos(l.from), pos(l.to), R + 2)}
                  style={l.colour ? { stroke: l.colour } : undefined}
                />
                {l.label && (
                  <text
                    className="cv-attr"
                    x={(pos(l.from).x + pos(l.to).x) / 2}
                    y={(pos(l.from).y + pos(l.to).y) / 2 + 12}
                  >
                    {l.label}
                  </text>
                )}
              </g>
            ) : null,
          )}
          {drag?.kind === 'link' && (
            <line className="cv-pending" {...line(pos(drag.from), drag.to, 0)} />
          )}
          {scene.elements.map(renderElement)}
          {drag?.kind === 'marquee' && (
            <rect
              className="cv-marquee"
              x={Math.min(drag.a.x, drag.b.x)}
              y={Math.min(drag.a.y, drag.b.y)}
              width={Math.abs(drag.a.x - drag.b.x)}
              height={Math.abs(drag.a.y - drag.b.y)}
            />
          )}
        </g>
      </svg>

      {scene.elements.length === 0 && (
        <p className="cv-empty muted">
          {editable
            ? tools.some((x) => x.rule.kind === 'vertex')
              ? 'Nothing here yet. Pick a vertex tool above and click to add an element.'
              : 'Nothing here yet. This problem has no vertex kind to draw; use the fact table.'
            : 'No facts.'}
        </p>
      )}

      {renaming && positions[renaming.id] && (
        <input
          className="cv-rename"
          data-testid="rename-input"
          aria-label={`New name for ${renaming.id}`}
          style={{ left: toHost(pos(renaming.id)).x - 45, top: toHost(pos(renaming.id)).y - 12 }}
          value={renaming.value}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitRename();
              hostRef.current?.focus();
            } else if (e.key === 'Escape') {
              setRenaming(null);
              hostRef.current?.focus();
            }
            e.stopPropagation();
          }}
        />
      )}

      {pending && (
        <FactForm
          problem={problem}
          pending={pending}
          onCancel={() => {
            setPending(null);
            hostRef.current?.focus();
          }}
          onSubmit={(args) => {
            const text = `${pending.decl.name}(${args.join(',')})`;
            applyOps(
              pending.replace
                ? [{ op: 'replace', fact: pending.replace, by: text }]
                : [{ op: 'add', facts: [text] }, ...(pending.extra ?? [])],
            );
            setPending(null);
            hostRef.current?.focus();
          }}
        />
      )}

      {menu && (
        <div
          className="cv-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          data-testid="canvas-menu"
        >
          <button
            role="menuitem"
            onClick={() => (setMenu(null), setRenaming({ id: menu.id, value: menu.id }))}
            disabled={!editable}
          >
            Rename (F2)
          </button>
          {block.kind === 'gadget' && (
            <button
              role="menuitem"
              onClick={() => (setMenu(null), togglePorts(selection.length ? selection : [menu.id]))}
              disabled={!editable}
            >
              {byId.get(menu.id)?.port ? 'Remove port (P)' : 'Make port (P)'}
            </button>
          )}
          <button role="menuitem" onClick={() => (setMenu(null), duplicate())} disabled={!editable}>
            Duplicate (Ctrl+D)
          </button>
          <button role="menuitem" onClick={() => (setMenu(null), copy())}>
            Copy (Ctrl+C)
          </button>
          <button
            role="menuitem"
            onClick={() => (setMenu(null), removeSelection())}
            disabled={!editable}
          >
            Delete (Del)
          </button>
        </div>
      )}

      {exploring && pinAt && positions[pinAt] && (
        <div
          className="cv-menu cv-pins"
          data-testid="pin-menu"
          style={{ left: toHost(pos(pinAt)).x + 18, top: toHost(pos(pinAt)).y - 10 }}
        >
          <strong className="small">{pinAt}</strong>
          {explorePins.length === 0 && <span className="muted small">No value to pin.</span>}
          {explorePins.map((a) => {
            const pin = pins.find((p) => p.atom === a);
            const forced = explored?.forced.includes(a);
            return (
              <div key={a} className="cv-pinrow">
                <code>{a}</code>
                <span className="muted small">{forced ? 'forced' : 'possible'}</span>
                <button
                  className={pin && !pin.negated ? 'on' : ''}
                  onClick={() => (togglePin(a, false), setPinAt(null))}
                  data-testid={`pin-${a}`}
                  title="Pin this value"
                >
                  pin
                </button>
                <button
                  className={pin?.negated ? 'on' : ''}
                  onClick={() => (togglePin(a, true), setPinAt(null))}
                  title="Exclude this value"
                >
                  exclude
                </button>
              </div>
            );
          })}
          <button className="link" onClick={() => setPinAt(null)}>
            Close
          </button>
        </div>
      )}

      <div className="cv-status small" aria-live="polite">
        {painted && (
          <span className="cv-painted" data-testid="painted">
            Witness of{' '}
            <code className="cv-title" title={painted.title}>
              {painted.title}
            </code>
            {painted.list && (
              <>
                {' '}
                · {painted.index! + 1} of {painted.list.length}
                {painted.complete ? '' : '+'}{' '}
                <button
                  onClick={() => stepWitness(-1)}
                  aria-label="Previous witness"
                  disabled={painted.list.length < 2}
                >
                  ◀
                </button>
                <button
                  onClick={() => stepWitness(1)}
                  aria-label="Next witness"
                  data-testid="next-witness"
                  disabled={painted.list.length < 2}
                >
                  ▶
                </button>
              </>
            )}{' '}
            <button onClick={clearPainted}>Clear</button>
          </span>
        )}
        {exploring && (
          <span data-testid="explore-status">
            Explore:{' '}
            {explored?.status === 'unsat'
              ? pins.length
                ? 'no solution satisfies the pins'
                : 'there is no solution, so nothing to pin'
              : explored?.status === 'ok'
                ? `${pins.length} pin${pins.length === 1 ? '' : 's'}; click an element to pin a value`
                : busy
                  ? 'solving…'
                  : (explored?.message ?? '')}{' '}
            <button onClick={clearPins} disabled={!pins.length} data-testid="clear-pins">
              Clear pins
            </button>
          </span>
        )}
        {toolRule?.kind === 'hyper' && (
          <span>
            {members.length} of {toolRule.elems.length} members chosen; Enter to finish, Esc to
            cancel
          </span>
        )}
        {armed && <span>Link from {armed}: click the other end</span>}
      </div>
      <div className="cv-status cv-inspect small">
        {!single && (
          <span className="muted">
            {selection.length + selectedFacts.length > 0
              ? `${selection.length} element${selection.length === 1 ? '' : 's'}${selectedFacts.length ? ` and ${selectedFacts.length} link${selectedFacts.length === 1 ? '' : 's'}` : ''} selected`
              : 'Nothing selected'}
          </span>
        )}
        {single && (
          <Inspector
            el={single}
            block={block}
            problem={problem}
            facts={facts}
            view={view}
            editable={editable && !exploring}
            onEdit={(decl, args, replace) =>
              setPending({
                decl,
                args,
                at: toHost(pos(single.id)),
                ...(replace ? { replace } : {}),
              })
            }
          />
        )}
      </div>
    </div>
  );
}

/** The atoms explore mode can pin on an element: those that mention it. */
function atomsAbout(id: string, possible: string[], pins: { atom: string }[]): string[] {
  const about = (a: string) => {
    const inner = /^[^()]+\((.*)\)$/.exec(a)?.[1];
    if (inner === undefined) return false;
    return (
      inner === id ||
      inner.startsWith(`${id},`) ||
      inner.endsWith(`,${id}`) ||
      inner.includes(`,${id},`)
    );
  };
  return [...new Set([...possible, ...pins.map((p) => p.atom)])].filter(about);
}

function Inspector({
  el,
  block,
  problem,
  facts,
  view,
  editable,
  onEdit,
}: {
  el: SceneElement;
  block: FactBlock;
  problem: Problem;
  facts: GroundFact[];
  view: ReturnType<typeof viewOf>;
  editable: boolean;
  onEdit: (decl: PredDecl, args: (string | null)[], replace?: string) => void;
}) {
  const mine = factsOfElement(problem, facts, el.id);
  // predicates about one element that could still be added: further kinds and attributes
  const addable = problem.instanceSig.filter((d) => {
    const rule = view.rules.get(`${d.name}/${d.args.length}`);
    if (!rule || (rule.kind !== 'vertex' && rule.kind !== 'attr')) return false;
    return (
      rule.kind === 'attr' ||
      !mine.some((f) => f.pred === d.name && f.args.length === d.args.length)
    );
  });
  return (
    <span className="cv-inspector" data-testid="inspector">
      <strong>{el.id}</strong>
      {block.kind === 'gadget' && (
        <label className="wb-chip">
          <input
            type="checkbox"
            checked={el.port}
            disabled={!editable}
            onChange={() => applyOps([{ op: 'port', element: el.id, on: !el.port }])}
          />{' '}
          port
        </label>
      )}
      {mine
        .filter(
          (f) =>
            f.args.length > 1 &&
            declOf(problem, f.pred, f.args.length)?.args.filter((s) => s === 'elem').length === 1,
        )
        .map((f) => (
          <button
            key={f.key}
            className="wb-chip"
            disabled={!editable || f.derived}
            title={f.derived ? 'Comes from a rule' : 'Edit the values'}
            onClick={() => {
              const decl = declOf(problem, f.pred, f.args.length)!;
              onEdit(
                decl,
                f.args.map((a, k) => (decl.args[k] === 'elem' ? a : null)),
                f.key,
              );
            }}
          >
            {f.key}
          </button>
        ))}
      {editable &&
        addable.map((d) => (
          <button
            key={`${d.name}/${d.args.length}`}
            className="wb-chip"
            title={`Add ${d.name} for ${el.id}`}
            onClick={() => {
              const args = d.args.map((s) => (s === 'elem' ? el.id : null));
              if (args.some((a) => a === null)) onEdit(d, args);
              else applyOps([{ op: 'add', facts: [`${d.name}(${args.join(',')})`] }]);
            }}
          >
            + {d.name}
          </button>
        ))}
    </span>
  );
}
