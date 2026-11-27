// The canvas for composites (spec §8): child instances are boxes with their
// ports as pins; dragging between pins adds glue; dragging a pin onto a port
// of the frame, or onto empty space, exposes it; double-click (or Enter)
// opens a child. A selected box shows its parameters, which are written as
// `param/3` facts; boxes are copied and pasted with their parameter values;
// a port of the frame is renamed with F2. Every action becomes one text edit through core's
// `editParts`, so the canvas shares the editor's undo history. Atoms written
// by rules are drawn locked and cannot be edited here.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  freshName,
  kindPrefix,
  type CompositeBox,
  type CompositeView,
  type Gadget,
  type PartsOp,
  type Point,
} from '@gadgetlab/core';
import { openHelp, revealBlock } from '../store';
import {
  applyPartsOps,
  openBox,
  redo,
  setBoxClipboard,
  setMessage,
  undo,
  useCanvas,
} from './state';

const BOX_W = 150;
const PIN_GAP = 22;
const HEAD = 34;
const MARGIN = 110;
const GRID = 20;

/** A pin: a child port `inst.port`, a composite port `:Q`, or a shared element of the self box. */
interface Pin {
  id: string;
  kind: 'child' | 'port' | 'self';
  inst?: string;
  port: string;
  at: Point;
  /** Which side the wire leaves from: -1 left, 1 right. */
  side: number;
}

interface Layout {
  boxes: { box: CompositeBox; at: Point; w: number; h: number }[];
  self?: { at: Point; w: number; h: number };
  frame: { x: number; y: number; w: number; h: number };
  pins: Map<string, Pin>;
}

const childPin = (inst: string, port: string) => `${inst}.${port}`;
const portPin = (q: string) => `:${q}`;
const selfPin = (e: string) => `self.${e}`;

function boxHeight(n: number): number {
  return HEAD + Math.max(1, Math.ceil(n / 2)) * PIN_GAP + 8;
}

/** Positions of boxes (from `layout`, else a grid), pins and the frame. */
export function layoutComposite(view: CompositeView, moved: Record<string, Point>): Layout {
  const pins = new Map<string, Pin>();
  const placedAt = (inst: string) => moved[inst] ?? view.positions.get(inst);
  // boxes without a position go to the first free cell of a grid, clear of the placed ones
  const taken = view.boxes.flatMap((b) => {
    const at = placedAt(b.inst);
    return at ? [{ x: at.x, y: at.y, w: BOX_W, h: boxHeight(b.ports.length) }] : [];
  });
  const selfAt = view.self ? (moved.self ?? view.positions.get('self')) : undefined;
  if (view.self && selfAt)
    taken.push({ ...selfAt, w: BOX_W, h: boxHeight(view.self.ports.length * 2) });
  const free = (h: number): Point => {
    for (let k = 0; ; k++) {
      const at = { x: (k % 3) * (BOX_W + 90), y: Math.floor(k / 3) * 190 };
      const clash = taken.some(
        (r) =>
          at.x < r.x + r.w + 40 &&
          r.x < at.x + BOX_W + 40 &&
          at.y < r.y + r.h + 30 &&
          r.y < at.y + h + 30,
      );
      if (!clash) {
        taken.push({ ...at, w: BOX_W, h });
        return at;
      }
    }
  };
  const boxes = view.boxes.map((box) => {
    const h = boxHeight(box.ports.length);
    const at = placedAt(box.inst) ?? free(h);
    const half = Math.ceil(box.ports.length / 2);
    box.ports.forEach((p, k) => {
      const left = k < half;
      const j = left ? k : k - half;
      pins.set(childPin(box.inst, p), {
        id: childPin(box.inst, p),
        kind: 'child',
        inst: box.inst,
        port: p,
        at: { x: at.x + (left ? 0 : BOX_W), y: at.y + HEAD + j * PIN_GAP + 6 },
        side: left ? -1 : 1,
      });
    });
    return { box, at, w: BOX_W, h };
  });
  let self: Layout['self'];
  if (view.self) {
    const h = boxHeight(view.self.ports.length * 2);
    const at = selfAt ?? free(h);
    self = { at, w: BOX_W, h };
    view.self.ports.forEach((e, k) => {
      pins.set(selfPin(e), {
        id: selfPin(e),
        kind: 'self',
        port: e,
        at: { x: at.x + BOX_W, y: at.y + HEAD + k * PIN_GAP + 6 },
        side: 1,
      });
    });
  }
  const all = [...boxes.map((b) => ({ at: b.at, w: b.w, h: b.h })), ...(self ? [self] : [])];
  const x0 = Math.min(0, ...all.map((b) => b.at.x)) - MARGIN;
  const y0 = Math.min(0, ...all.map((b) => b.at.y)) - 50;
  const x1 = Math.max(BOX_W, ...all.map((b) => b.at.x + b.w)) + MARGIN;
  const nPorts = view.ports.length;
  const halfPorts = Math.ceil(nPorts / 2);
  const y1 = Math.max(
    y0 + 120,
    ...all.map((b) => b.at.y + b.h + 40),
    y0 + 50 + Math.max(halfPorts, 1) * (PIN_GAP + 6) + 20,
  );
  view.ports.forEach((q, k) => {
    const left = k < halfPorts;
    const j = left ? k : k - halfPorts;
    pins.set(portPin(q), {
      id: portPin(q),
      kind: 'port',
      port: q,
      at: { x: left ? x0 : x1, y: y0 + 50 + j * (PIN_GAP + 6) },
      side: left ? 1 : -1,
    });
  });
  return {
    boxes,
    ...(self ? { self } : {}),
    frame: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
    pins,
  };
}

/** A wire between two pins, as a smooth curve leaving each pin on its side. */
function wirePath(a: Pin, b: Pin | Point): string {
  const bp = 'at' in b ? b.at : b;
  const bs = 'side' in b ? b.side : a.at.x < bp.x ? -1 : 1;
  const d = Math.max(30, Math.abs(bp.x - a.at.x) / 2);
  return `M${a.at.x},${a.at.y} C${a.at.x + a.side * d},${a.at.y} ${bp.x + bs * d},${bp.y} ${bp.x},${bp.y}`;
}

type Drag =
  | { kind: 'box'; inst: string; from: Point; dx: number; dy: number }
  | { kind: 'wire'; pin: string; to: Point }
  | { kind: 'pan'; from: Point; t0: { x: number; y: number } };

type Sel =
  | { kind: 'box'; inst: string }
  | { kind: 'glue'; k: number }
  | { kind: 'expose'; k: number }
  | { kind: 'port'; port: string };

/** The parameters of the selected box: one number field each, written as `param/3` facts. */
function ParamForm({
  box,
  editable,
  setParam,
}: {
  box: CompositeBox;
  editable: boolean;
  setParam: (name: string, value: number | undefined) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const names = Object.keys(box.defaults);
  const commit = (name: string) => {
    const text = draft[name];
    if (text === undefined) return;
    setDraft(({ [name]: _done, ...rest }) => rest);
    const value = Number(text);
    const now = box.params[name] ?? box.defaults[name]!;
    if (text.trim() === '' || !Number.isInteger(value))
      return setMessage(`The value of \`${name}\` must be an integer.`);
    if (value === now) return;
    // the default value needs no fact
    setParam(name, value === box.defaults[name] ? undefined : value);
  };
  return (
    <form
      className="cc-params small"
      data-testid="box-params"
      aria-label={`Parameters of ${box.inst}`}
      onSubmit={(e) => {
        e.preventDefault();
        names.forEach(commit);
      }}
    >
      <strong>{box.inst}</strong> <span className="muted">{box.gadget}</span>
      {names.map((name) => {
        const locked = box.locked || box.lockedParams.includes(name);
        const set = name in box.params;
        return (
          <label key={name} title={locked ? 'Set by a rule; edit the text instead' : undefined}>
            {name}{' '}
            <input
              type="number"
              step={1}
              value={draft[name] ?? String(box.params[name] ?? box.defaults[name])}
              disabled={!editable || locked}
              data-testid={`param-${name}`}
              onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
              onBlur={() => commit(name)}
            />
            {locked ? ' 🔒' : ''}
            {set && !locked && (
              <button
                type="button"
                className="link"
                disabled={!editable}
                onClick={() => setParam(name, undefined)}
                data-testid={`param-reset-${name}`}
                title={`Back to the default, ${box.defaults[name]}`}
              >
                reset
              </button>
            )}
          </label>
        );
      })}
    </form>
  );
}

export function CompositeCanvas({
  g,
  view,
  editable,
  gadgets,
}: {
  g: Gadget;
  view: CompositeView;
  editable: boolean;
  /** Gadgets that can be placed here: same problem, not this one. */
  gadgets: string[];
}) {
  // positions dragged here, until the view from the edited text replaces them
  const [movedFor, setMovedFor] = useState<{ view: CompositeView; at: Record<string, Point> }>({
    view,
    at: {},
  });
  const moved = useMemo(() => (movedFor.view === view ? movedFor.at : {}), [movedFor, view]);
  const setMoved = (at: Record<string, Point>) => setMovedFor({ view, at });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [renaming, setRenaming] = useState<{
    kind: 'inst' | 'port';
    name: string;
    value: string;
  } | null>(null);
  const boxClipboard = useCanvas((s) => s.boxClipboard);
  const [t, setT] = useState({ x: 140, y: 70, k: 1 });
  const [place, setPlace] = useState('');
  const [glueA, setGlueA] = useState('');
  const [glueB, setGlueB] = useState('');
  const svgRef = useRef<SVGSVGElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);

  const lay = useMemo(() => layoutComposite(view, moved), [view, moved]);
  const dragOffset = (inst: string) =>
    drag?.kind === 'box' && drag.inst === inst ? { x: drag.dx, y: drag.dy } : { x: 0, y: 0 };
  const pinAt = (id: string): Pin | undefined => {
    const p = lay.pins.get(id);
    if (!p || p.kind !== 'child' || !p.inst) return p;
    const o = dragOffset(p.inst);
    return { ...p, at: { x: p.at.x + o.x, y: p.at.y + o.y } };
  };

  const toWorld = (clientX: number, clientY: number): Point => {
    const box = svgRef.current!.getBoundingClientRect();
    return { x: (clientX - box.left - t.x) / t.k, y: (clientY - box.top - t.y) / t.k };
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = svg.getBoundingClientRect();
      setT((tr) => {
        const k = Math.min(3, Math.max(0.25, tr.k * Math.exp(-e.deltaY * 0.0015)));
        const mx = e.clientX - box.left;
        const my = e.clientY - box.top;
        return { k, x: mx - ((mx - tr.x) / tr.k) * k, y: my - ((my - tr.y) / tr.k) * k };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  /** Zoom by a factor about the centre of the canvas. */
  const zoom = (f: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    const cx = box.width / 2;
    const cy = box.height / 2;
    setT((tr) => {
      const k = Math.min(3, Math.max(0.25, tr.k * f));
      return { k, x: cx - ((cx - tr.x) / tr.k) * k, y: cy - ((cy - tr.y) / tr.k) * k };
    });
  };
  const fit = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    // room for the labels of the frame's ports, which stand outside it
    const pad = 70;
    const f = { x: lay.frame.x - pad, y: lay.frame.y, w: lay.frame.w + 2 * pad, h: lay.frame.h };
    const k = Math.min(1.4, (box.width - 20) / f.w, (box.height - 20) / f.h);
    setT({ k, x: (box.width - f.w * k) / 2 - f.x * k, y: (box.height - f.h * k) / 2 - f.y * k });
  };
  // fit when the composite opens, and again when boxes or ports come or go
  const shape = `${g.name}:${view.boxes.length}:${view.ports.length}:${view.self ? 1 : 0}`;
  const fittedFor = useRef<string | null>(null);
  useEffect(() => {
    if (fittedFor.current === shape) return;
    fittedFor.current = shape;
    fit();
  });

  const guard = (): boolean => {
    if (!editable) setMessage('This composite cannot be edited on the canvas now.');
    return editable;
  };
  const apply = (ops: PartsOp[]) => (guard() ? applyPartsOps(ops) : false);

  /** The pin under a client point. */
  const pinUnder = (clientX: number, clientY: number): string | undefined => {
    const el = document.elementFromPoint(clientX, clientY)?.closest('[data-pin]');
    return el?.getAttribute('data-pin') ?? undefined;
  };

  const connect = (fromId: string, clientX: number, clientY: number) => {
    const from = lay.pins.get(fromId);
    if (!from || from.kind === 'self') return;
    const toId = pinUnder(clientX, clientY);
    const to = toId ? lay.pins.get(toId) : undefined;
    const [child, other] = from.kind === 'child' ? [from, to] : [to, from];
    if (!child || child.kind !== 'child') return;
    if (other?.kind === 'child') {
      if (other.id === child.id) return;
      apply([{ op: 'glue', a: [child.inst!, child.port], b: [other.inst!, other.port] }]);
    } else if (other?.kind === 'port') {
      apply([{ op: 'expose', from: [child.inst!, child.port], to: other.port }]);
    } else if (!to && from.kind === 'child') {
      // dropped on empty space: a new port of the composite
      const taken = new Set(view.ports);
      const name = taken.has(child.port)
        ? freshName(child.port.replace(/\W/g, '') || 'p', taken)
        : child.port;
      apply([{ op: 'expose', from: [child.inst!, child.port], to: name }]);
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    hostRef.current?.focus();
    const target = e.target as Element;
    const pin = target.closest('[data-pin]')?.getAttribute('data-pin');
    const box = target.closest('[data-box]')?.getAttribute('data-box');
    const wire = target.closest('[data-wire]')?.getAttribute('data-wire');
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (pin) {
      const p = lay.pins.get(pin);
      if (!p || p.kind === 'self') return;
      // a port of the frame is also selected, so that F2 can rename it
      if (p.kind === 'port') setSel({ kind: 'port', port: p.port });
      setDrag({ kind: 'wire', pin, to: toWorld(e.clientX, e.clientY) });
    } else if (box) {
      setSel({ kind: 'box', inst: box });
      setDrag({ kind: 'box', inst: box, from: toWorld(e.clientX, e.clientY), dx: 0, dy: 0 });
    } else if (wire) {
      const [kind, k] = wire.split(':') as ['glue' | 'expose', string];
      setSel({ kind, k: Number(k) });
    } else {
      setSel(null);
      setDrag({ kind: 'pan', from: { x: e.clientX, y: e.clientY }, t0: { x: t.x, y: t.y } });
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.kind === 'wire') setDrag({ ...drag, to: toWorld(e.clientX, e.clientY) });
    else if (drag.kind === 'box') {
      const p = toWorld(e.clientX, e.clientY);
      setDrag({ ...drag, dx: p.x - drag.from.x, dy: p.y - drag.from.y });
    } else
      setT({
        ...t,
        x: drag.t0.x + e.clientX - drag.from.x,
        y: drag.t0.y + e.clientY - drag.from.y,
      });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag;
    setDrag(null);
    svgRef.current?.releasePointerCapture(e.pointerId);
    if (!d) return;
    if (d.kind === 'wire') connect(d.pin, e.clientX, e.clientY);
    else if (d.kind === 'box' && (Math.abs(d.dx) > 2 || Math.abs(d.dy) > 2)) {
      const b = lay.boxes.find((x) => x.box.inst === d.inst);
      if (!b) return;
      const at = {
        x: Math.round((b.at.x + d.dx) / GRID) * GRID,
        y: Math.round((b.at.y + d.dy) / GRID) * GRID,
      };
      setMoved({ ...moved, [d.inst]: at });
      apply([{ op: 'move', positions: [{ element: d.inst, ...at }] }]);
    }
  };

  const copyBox = (): boolean => {
    if (sel?.kind !== 'box') return false;
    const b = lay.boxes.find((x) => x.box.inst === sel.inst);
    if (!b) return false;
    setBoxClipboard({
      problem: g.problem.name,
      gadget: b.box.gadget,
      params: b.box.params,
      from: { composite: g.name, at: b.at },
    });
    setMessage(null);
    return true;
  };

  const pasteBox = () => {
    const c = useCanvas.getState().boxClipboard;
    if (!c) return;
    if (c.problem !== g.problem.name)
      return setMessage(`\`${c.gadget}\` is a gadget of ${c.problem}, not of ${g.problem.name}.`);
    if (!gadgets.includes(c.gadget))
      return setMessage(`\`${c.gadget}\` cannot be placed in \`${g.name}\`.`);
    const taken = new Set(view.boxes.map((b) => b.inst));
    const inst = freshName(kindPrefix(c.gadget), taken);
    // beside the original, moved on while that spot is taken
    let at: Point | undefined;
    if (c.from.composite === g.name) {
      at = { x: c.from.at.x + 2 * GRID, y: c.from.at.y + 2 * GRID };
      const spot = at;
      while (lay.boxes.some((b) => b.at.x === spot.x && b.at.y === spot.y)) {
        spot.x += 2 * GRID;
        spot.y += 2 * GRID;
      }
    }
    if (apply([{ op: 'place', gadget: c.gadget, inst, params: c.params, ...(at ? { at } : {}) }]))
      setSel({ kind: 'box', inst });
  };

  const removeSelection = () => {
    if (!sel || sel.kind === 'port') return;
    if (sel.kind === 'box') {
      const b = view.boxes.find((x) => x.inst === sel.inst);
      if (b?.locked) return setMessage(`\`${b.inst}\` is placed by a rule; edit the text instead.`);
      if (apply([{ op: 'removeInstance', inst: sel.inst }])) setSel(null);
    } else if (sel.kind === 'glue') {
      const w = view.glue[sel.k];
      if (!w) return;
      if (w.locked) return setMessage('This glue comes from a rule; edit the text instead.');
      if (apply([{ op: 'unglue', a: [w.a.inst, w.a.port], b: [w.b.inst, w.b.port] }])) setSel(null);
    } else {
      const x = view.expose[sel.k];
      if (!x) return;
      if (x.locked) return setMessage('This exposure comes from a rule; edit the text instead.');
      if (apply([{ op: 'unexpose', from: [x.from.inst, x.from.port], to: x.to }])) setSel(null);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renaming || (e.target as Element).closest('input, select')) return;
    const insts = view.boxes.map((b) => b.inst);
    const current = sel?.kind === 'box' ? insts.indexOf(sel.inst) : -1;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) {
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.key === 'y') redo();
    else if (mod && e.key === 'c') {
      if (!copyBox()) return;
    } else if (mod && e.key === 'v') pasteBox();
    else if (mod && e.key === 'd') {
      if (copyBox()) pasteBox();
    } else if (e.key === 'Delete' || e.key === 'Backspace') removeSelection();
    else if (e.key === ']' || e.key === '[') {
      if (!insts.length) return;
      const k =
        e.key === ']' ? (current + 1) % insts.length : (current - 1 + insts.length) % insts.length;
      setSel({ kind: 'box', inst: insts[k]! });
    } else if (e.key === 'Enter' && sel?.kind === 'box') openBox(sel.inst);
    else if (e.key === 'F2' && sel?.kind === 'box') {
      if (guard()) setRenaming({ kind: 'inst', name: sel.inst, value: sel.inst });
    } else if (e.key === 'F2' && sel?.kind === 'port') {
      if (guard()) setRenaming({ kind: 'port', name: sel.port, value: sel.port });
    } else if (e.key.startsWith('Arrow') && sel?.kind === 'box') {
      const b = lay.boxes.find((x) => x.box.inst === sel.inst);
      if (!b) return;
      const dx = e.key === 'ArrowLeft' ? -GRID : e.key === 'ArrowRight' ? GRID : 0;
      const dy = e.key === 'ArrowUp' ? -GRID : e.key === 'ArrowDown' ? GRID : 0;
      const at = { x: b.at.x + dx, y: b.at.y + dy };
      setMoved({ ...moved, [sel.inst]: at });
      apply([{ op: 'move', positions: [{ element: sel.inst, ...at }] }]);
    } else if (e.key === 'Escape') setSel(null);
    else if (!mod && (e.key === '+' || e.key === '=')) zoom(1.25);
    else if (!mod && e.key === '-') zoom(0.8);
    else if (!mod && (e.key === 'f' || e.key === 'F')) fit();
    else return;
    e.preventDefault();
  };

  const placeAt = (gadget: string, at?: Point) => {
    if (!gadget) return;
    apply([
      {
        op: 'place',
        gadget,
        ...(at
          ? { at: { x: Math.round(at.x / GRID) * GRID, y: Math.round(at.y / GRID) * GRID } }
          : {}),
      },
    ]);
  };

  const selBox = sel?.kind === 'box' ? view.boxes.find((b) => b.inst === sel.inst) : undefined;
  const childPins = [...lay.pins.values()].filter((p) => p.kind === 'child');
  const portPins = [...lay.pins.values()].filter((p) => p.kind === 'port');
  const wireTarget = (a: string, b: string) => {
    const pa = lay.pins.get(a);
    const pb = lay.pins.get(b);
    if (!pa || !pb) return;
    if (pa.kind === 'child' && pb.kind === 'child')
      apply([{ op: 'glue', a: [pa.inst!, pa.port], b: [pb.inst!, pb.port] }]);
    else if (pa.kind === 'child' && pb.kind === 'port')
      apply([{ op: 'expose', from: [pa.inst!, pa.port], to: pb.port }]);
  };

  return (
    <div
      className="cc"
      ref={hostRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label="Composite canvas"
      data-testid="composite-canvas"
    >
      <div className="cv-tools" role="toolbar" aria-label="Composite tools">
        <label className="small">
          Place{' '}
          <select
            value={place}
            onChange={(e) => setPlace(e.target.value)}
            disabled={!editable}
            data-testid="place-select"
            aria-label="Gadget to place"
          >
            <option value="">gadget…</option>
            {gadgets.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={!editable || !place}
          onClick={() => placeAt(place)}
          data-testid="place"
          title="Place an instance of the chosen gadget (or drag a gadget from the project tree)"
        >
          Place
        </button>
        <span className="wb-sep" />
        <label className="small">
          Wire{' '}
          <select
            value={glueA}
            onChange={(e) => setGlueA(e.target.value)}
            aria-label="From pin"
            data-testid="wire-from"
          >
            <option value="">pin…</option>
            {childPins.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
              </option>
            ))}
          </select>
        </label>
        <label className="small">
          to{' '}
          <select
            value={glueB}
            onChange={(e) => setGlueB(e.target.value)}
            aria-label="To pin or port"
            data-testid="wire-to"
          >
            <option value="">pin or port…</option>
            {childPins.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
              </option>
            ))}
            {portPins.map((p) => (
              <option key={p.id} value={p.id}>
                port {p.port}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={!editable || !glueA || !glueB}
          onClick={() => wireTarget(glueA, glueB)}
          data-testid="wire"
          title="Glue two pins, or expose a pin as a port of the composite"
        >
          Connect
        </button>
        <span className="wb-sep" />
        <button onClick={fit} title="Fit the drawing to the canvas (F)">
          Fit
        </button>
        <button onClick={() => zoom(1.25)} title="Zoom in (+)" aria-label="Zoom in">
          +
        </button>
        <button onClick={() => zoom(0.8)} title="Zoom out (-)" aria-label="Zoom out">
          −
        </button>
        <button
          onClick={copyBox}
          disabled={sel?.kind !== 'box'}
          title="Copy the selected box with its parameter values (Ctrl+C)"
          data-testid="copy-box"
        >
          Copy
        </button>
        <button
          onClick={pasteBox}
          disabled={!editable || !boxClipboard}
          title="Paste the copied box as a new instance (Ctrl+V)"
          data-testid="paste-box"
        >
          Paste
        </button>
        <button
          onClick={() =>
            sel?.kind === 'port' &&
            guard() &&
            setRenaming({ kind: 'port', name: sel.port, value: sel.port })
          }
          disabled={!editable || sel?.kind !== 'port'}
          title="Rename the selected port of the composite (F2)"
          data-testid="rename-port-button"
        >
          Rename port
        </button>
        <button
          onClick={removeSelection}
          disabled={!editable || !sel || sel.kind === 'port'}
          title="Delete the selected box or wire (Delete)"
          data-testid="delete-selection"
        >
          Delete
        </button>
        <button
          className="link"
          onClick={() => openHelp('guide/compose')}
          title="Help on composing gadgets"
          aria-label="Help on composing gadgets"
        >
          ?
        </button>
      </div>
      <svg
        ref={svgRef}
        className="cc-svg"
        data-testid="composite-svg"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={(e) => {
          // pointer capture sends clicks to the svg: find the box under the pointer
          const hit = document.elementFromPoint(e.clientX, e.clientY);
          const inst = hit?.closest('[data-box]')?.getAttribute('data-box');
          if (inst) openBox(inst);
          else if (hit?.closest('[data-self]')) revealBlock(g.name);
        }}
        onDragOver={(e) => {
          if (editable && e.dataTransfer.types.includes('application/x-gadgetlab-gadget'))
            e.preventDefault();
        }}
        onDrop={(e) => {
          const gadget = e.dataTransfer.getData('application/x-gadgetlab-gadget');
          if (!gadget) return;
          e.preventDefault();
          placeAt(gadget, toWorld(e.clientX, e.clientY));
        }}
      >
        <g transform={`translate(${t.x},${t.y}) scale(${t.k})`}>
          <rect
            className="cc-frame"
            x={lay.frame.x}
            y={lay.frame.y}
            width={lay.frame.w}
            height={lay.frame.h}
            rx={10}
          />
          <text className="cc-frame-name" x={lay.frame.x + 12} y={lay.frame.y + 20}>
            {g.name}
          </text>
          {view.expose.map((x, k) => {
            const a = pinAt(childPin(x.from.inst, x.from.port));
            const b = pinAt(portPin(x.to));
            if (!a || !b) return null;
            const on = sel?.kind === 'expose' && sel.k === k;
            return (
              <g
                key={`x${k}`}
                data-wire={`expose:${k}`}
                data-testid={`expose-${x.from.inst}.${x.from.port}-${x.to}`}
                className={`cc-wire expose${x.locked ? ' locked' : ''}${on ? ' selected' : ''}`}
              >
                <path className="hit" d={wirePath(a, b)} />
                <path d={wirePath(a, b)} />
              </g>
            );
          })}
          {view.glue.map((w, k) => {
            const a = pinAt(childPin(w.a.inst, w.a.port));
            const b = pinAt(childPin(w.b.inst, w.b.port));
            if (!a || !b) return null;
            const on = sel?.kind === 'glue' && sel.k === k;
            return (
              <g
                key={`g${k}`}
                data-wire={`glue:${k}`}
                data-testid={`glue-${w.a.inst}.${w.a.port}-${w.b.inst}.${w.b.port}`}
                className={`cc-wire glue${w.locked ? ' locked' : ''}${on ? ' selected' : ''}`}
              >
                <path className="hit" d={wirePath(a, b)} />
                <path d={wirePath(a, b)} />
              </g>
            );
          })}
          {lay.self &&
            view.self!.ports.map((e) => {
              const a = lay.pins.get(selfPin(e))!;
              const m = /^at\((.+),(.+)\)$/.exec(e);
              const b = m ? pinAt(childPin(m[1]!, m[2]!)) : pinAt(portPin(e));
              return b ? <path key={e} className="cc-wire self" d={wirePath(a, b)} /> : null;
            })}
          {lay.boxes.map(({ box, at, w, h }) => {
            const o = dragOffset(box.inst);
            const on = sel?.kind === 'box' && sel.inst === box.inst;
            const params = Object.entries(box.params)
              .map(([k, v]) => `${k}=${v}`)
              .join(' ');
            return (
              <g
                key={box.inst}
                data-box={box.inst}
                data-testid={`box-${box.inst}`}
                className={`cc-box ${box.variant}${on ? ' selected' : ''}${box.locked ? ' locked' : ''}`}
                transform={`translate(${at.x + o.x},${at.y + o.y})`}
              >
                <rect width={w} height={h} rx={6} />
                <text className="cc-inst" x={8} y={15}>
                  {box.inst}
                  {box.locked ? ' 🔒' : ''}
                </text>
                <text className="cc-gadget" x={8} y={28}>
                  {box.gadget}
                  {box.variant === 'stub'
                    ? box.implementedBy
                      ? ` → ${box.implementedBy}`
                      : ' (stub)'
                    : box.variant === 'composite'
                      ? ' ▣'
                      : ''}
                  {params ? ` ${params}` : ''}
                </text>
              </g>
            );
          })}
          {lay.self && (
            <g
              className="cc-box self"
              data-testid="box-self"
              transform={`translate(${lay.self.at.x},${lay.self.at.y})`}
              data-self="true"
            >
              <rect width={lay.self.w} height={lay.self.h} rx={6} />
              <text className="cc-inst" x={8} y={15}>
                self
              </text>
              <text className="cc-gadget" x={8} y={28}>
                {view.self!.facts} own fact{view.self!.facts === 1 ? '' : 's'}
              </text>
            </g>
          )}
          {[...lay.pins.values()].map((p) => {
            const at = pinAt(p.id)!.at;
            const label = p.kind === 'self' ? p.port : p.port;
            const anchor =
              p.kind === 'port'
                ? p.side === 1
                  ? 'end'
                  : 'start'
                : p.side === -1
                  ? 'start'
                  : 'end';
            const dx = p.kind === 'port' ? -p.side * 10 : -p.side * 9;
            return (
              <g
                key={p.id}
                data-pin={p.id}
                data-testid={`pin-${p.id}`}
                className={`cc-pin ${p.kind}${
                  p.kind === 'port' && sel?.kind === 'port' && sel.port === p.port
                    ? ' selected'
                    : ''
                }`}
                transform={`translate(${at.x},${at.y})`}
              >
                <circle className="hit" r={10} />
                {p.kind === 'port' ? (
                  <rect x={-6} y={-6} width={12} height={12} />
                ) : (
                  <circle r={5} />
                )}
                <text x={dx} y={4} textAnchor={anchor}>
                  {label}
                </text>
              </g>
            );
          })}
          {drag?.kind === 'wire' && lay.pins.get(drag.pin) && (
            <path className="cc-wire draft" d={wirePath(pinAt(drag.pin)!, drag.to)} />
          )}
        </g>
      </svg>
      {renaming && (
        <form
          className="cc-rename"
          onSubmit={(e) => {
            e.preventDefault();
            const r = renaming;
            setRenaming(null);
            if (r.value && r.value !== r.name) {
              if (r.kind === 'inst') {
                if (apply([{ op: 'renameInstance', from: r.name, to: r.value }]))
                  setSel({ kind: 'box', inst: r.value });
              } else if (apply([{ op: 'renamePort', from: r.name, to: r.value }]))
                setSel({ kind: 'port', port: r.value.replace(/\s+/g, '') });
            }
            hostRef.current?.focus();
          }}
        >
          <label className="small">
            Rename {renaming.kind === 'port' ? 'port ' : ''}
            <code>{renaming.name}</code> to{' '}
            <input
              autoFocus
              value={renaming.value}
              data-testid={renaming.kind === 'port' ? 'rename-port' : 'rename-instance'}
              onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setRenaming(null);
                  hostRef.current?.focus();
                }
              }}
            />
          </label>
        </form>
      )}
      {selBox && Object.keys(selBox.defaults).length > 0 && (
        <ParamForm
          key={selBox.inst}
          box={selBox}
          editable={editable}
          setParam={(name, value) =>
            apply([
              {
                op: 'setParam',
                inst: selBox.inst,
                name,
                ...(value !== undefined ? { value } : {}),
              },
            ])
          }
        />
      )}
      <p className="cc-hint muted small">
        Drag between pins to glue; drag a pin onto a port of the frame, or onto empty space, to
        expose it. Double-click a box to open it. Select a box to set its parameters, or a port of
        the frame to rename it (F2).
      </p>
    </div>
  );
}

/** A stub drawn as a dashed box with its ports. */
export function StubBox({ g, implementedBy }: { g: Gadget; implementedBy?: string }) {
  const h = boxHeight(g.ports.length);
  const half = Math.ceil(g.ports.length / 2);
  return (
    <div className="cc" data-testid="stub-canvas">
      <svg className="cc-svg" viewBox={`-80 -30 ${BOX_W + 160} ${h + 60}`}>
        <g className="cc-box stub">
          <rect width={BOX_W} height={h} rx={6} />
          <text className="cc-inst" x={8} y={15}>
            {g.name}
          </text>
          <text className="cc-gadget" x={8} y={28}>
            {implementedBy ? `stub → ${implementedBy}` : 'stub'}
          </text>
        </g>
        {g.ports.map((p, k) => {
          const left = k < half;
          const j = left ? k : k - half;
          return (
            <g
              key={p.key}
              className="cc-pin child"
              transform={`translate(${left ? 0 : BOX_W},${HEAD + j * PIN_GAP + 6})`}
            >
              <circle r={5} />
              <text x={left ? 9 : -9} y={4} textAnchor={left ? 'start' : 'end'}>
                {p.key}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="cc-hint muted small">
        A stub has ports and an exact contract, but no body. Its relation is the contract’s.
      </p>
    </div>
  );
}
