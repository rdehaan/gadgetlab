// The lint pass (spec §3, "Lint rules"). It runs on every edit, before any
// solver call, and uses only the parsers of core. The conditions that need
// grounding (rule-derived facts in `parts`, `rules`, witness maps) are checked
// when those blocks are grounded: `parts` by parts.ts, `rules` by reduction.ts,
// and witness maps per witness by witnessmap.ts.
import { noteDiagnostics } from './notes';
import { domainValues, domainVars, EvalError, termVars, type Formula } from './formula';
import {
  diagAt,
  getBlock,
  isQuantified,
  type Block,
  type Gadget,
  type Problem,
  type Property,
  type Project,
  type ProjectDiagnostic,
  type SubBlock,
} from './model';
import {
  CLINGO_SUBS,
  REQUIRED_SUBS,
  RESERVED,
  RESERVED_PREFIX,
  SUB_BLOCKS,
  WITNESS_MAPS,
  type BlockShape,
} from './schema';
import { splitStatements, type Statement } from './statements';
import { containsString, showTerm, type Term } from './term';
import { viewOf } from './view';
import { boundNames } from './parameter';

export interface LintCode {
  code: string;
  rule: string;
  severity: 'error' | 'warning';
}

/** The lint codes of spec §3, for messages and the documentation. */
export const LINT_CODES: LintCode[] = [
  {
    code: 'L01',
    rule: 'A reserved name is defined outside the block that owns it',
    severity: 'error',
  },
  {
    code: 'L02',
    rule: '`#show`, `#minimize`, `#maximize` or a weak constraint in a user block',
    severity: 'error',
  },
  { code: 'L03', rule: 'A Lua script defines `main`', severity: 'error' },
  {
    code: 'L04',
    rule: 'Duplicate block name, duplicate sub-block, or unknown sub-block for the block kind',
    severity: 'error',
  },
  {
    code: 'L05',
    rule: 'A ground fact in `facts` uses an undeclared predicate, a wrong arity, or a value outside its declared sort',
    severity: 'error',
  },
  {
    code: 'L06',
    rule: 'Choice rule or disjunction in `rules`, `parts`, `forward` or `backward`',
    severity: 'error',
  },
  {
    code: 'L07',
    rule: 'Unknown gadget, instance or port in `place`, `glue`, `expose`, `param`, or `implement`',
    severity: 'error',
  },
  {
    code: 'L08',
    rule: 'A gadget placed in a composite or reduction belongs to a different problem than its host or target',
    severity: 'error',
  },
  {
    code: 'L09',
    rule: 'A composite contains itself, directly or through other composites',
    severity: 'error',
  },
  { code: 'L10', rule: 'A stub without exactly one `exact` contract', severity: 'error' },
  {
    code: 'L11',
    rule: 'Witness maps, abstract test mode, or `expect parsimonious`, `levin` or `pls` on a problem with quantified blocks',
    severity: 'error',
  },
  {
    code: 'L12',
    rule: 'A witness predicate has two or more `elem` arguments and no `observe` rules exist',
    severity: 'warning',
  },
  {
    code: 'L13',
    rule: 'The problem has no unary predicate for some element kind',
    severity: 'warning',
  },
  { code: 'L14', rule: 'A declared port occurs in no fact', severity: 'warning' },
  {
    code: 'L15',
    rule: 'A `depends` statement names a predicate that is not in the instance signature of its problem',
    severity: 'error',
  },
  {
    code: 'L16',
    rule: '`expect levin` without both concrete witness maps, `expect pls` without a backward map, or `expect parsimonious` or `levin` in mode abstract',
    severity: 'error',
  },
  {
    code: 'L17',
    rule: 'A test on a problem without a `reference`, with an option for reductions only (`mode`, `levin`, `pls`), or with `expect parsimonious` when the reference derives no witness predicate; `expect count` on an instance of a problem with quantified blocks',
    severity: 'error',
  },
  {
    code: 'L18',
    rule: 'A parameter that names no unary `int` instance predicate, is declared both ways, or whose `parameter` sub-block derives no `param/1`; a claim `parameter <= …` whose target has no parameter, or a bound that uses `k` when the source has none',
    severity: 'error',
  },
  {
    code: 'L19',
    rule: 'A synthesis block whose `use` names no instance predicate, with no property or contract on it, whose inner elements have no unary element predicate to be, or with a target the search cannot use (a `for` sweep, `qsat` or `count`)',
    severity: 'error',
  },
  {
    code: 'L20',
    rule: 'A malformed review note (a `%@` line, added in M19): an unknown keyword, a missing id or author, a reply to an unknown id, a duplicate id, or a sketch step that the sketch does not define',
    severity: 'warning',
  },
  {
    code: 'L21',
    rule: 'A test that names a generator wrongly: `std:<name>` or `with` naming something other than one generator block, a `with` constant the generator does not declare with `#const`, or `balance` or `up to renaming` on a test with instance blocks (added in M21)',
    severity: 'error',
  },
];

/** The statements of a clingo sub-block, split once and cached. */
export function statementsOf(sub: SubBlock): Statement[] {
  return (sub.statements ??= splitStatements(sub.body, sub.masked));
}

export function shapeOf(block: Block): BlockShape | undefined {
  if (block.kind === 'implement') return undefined;
  if (block.kind === 'gadget') return block.variant === 'concrete' ? 'gadget' : block.variant;
  return block.kind;
}

/** The problems whose names and sorts a block's clingo text is written against. */
export function problemsOf(project: Project, block: Block): Problem[] {
  const p = (name: string | undefined) => (name ? getBlock(project, name, 'problem') : undefined);
  const gadgetProblem = (g: string) => {
    const x = project.byName.get(g);
    return p(x?.kind === 'gadget' || x?.kind === 'synthesis' ? x.problem.name : undefined);
  };
  let out: (Problem | undefined)[] = [];
  switch (block.kind) {
    case 'problem':
      out = [block];
      break;
    case 'instance':
    case 'gadget':
    case 'synthesis':
      out = [p(block.problem.name)];
      break;
    case 'contract':
    case 'property':
      out = [gadgetProblem(block.gadget.name)];
      break;
    case 'implement':
      out = [gadgetProblem(block.stub.name)];
      break;
    case 'reduction':
      out = [p(block.source.name), p(block.target.name)];
      break;
    case 'test': {
      const r = getBlock(project, block.reduction.name, 'reduction');
      out = r ? [p(r.source.name), p(r.target.name)] : [p(block.reduction.name)];
      break;
    }
  }
  return out.filter((x): x is Problem => x !== undefined);
}

class Linter {
  readonly out: ProjectDiagnostic[] = [];
  constructor(private readonly project: Project) {}

  private at(
    block: Block,
    start: number,
    end: number,
    code: string | undefined,
    message: string,
    severity: 'error' | 'warning' = 'error',
  ) {
    this.out.push(
      diagAt(block.file, start, end, severity, message, {
        ...(code ? { code } : {}),
        block: block.name,
        source: 'lint',
      }),
    );
  }

  /** Reports at a statement (or a part of it) inside a sub-block. */
  private inSub(
    block: Block,
    sub: SubBlock,
    start: number,
    end: number,
    code: string,
    message: string,
  ) {
    this.at(block, sub.bodyStart + start, sub.bodyStart + end, code, message);
  }

  run(): ProjectDiagnostic[] {
    this.names();
    for (const b of this.project.blocks) {
      this.references(b);
      this.subBlocks(b);
      for (const sub of b.subs) if (CLINGO_SUBS.has(sub.name)) this.clingoBody(b, sub);
    }
    this.placement();
    this.stubs();
    for (const b of this.project.blocks) if (b.kind === 'property') this.property(b);
    this.quantified();
    this.reductionKinds();
    this.trust();
    this.parameters();
    this.synthesis();
    this.generators();
    for (const b of this.project.blocks) {
      if (b.kind === 'problem') {
        this.problemWarnings(b);
        // a view never affects semantics, so its mistakes are warnings (see view.ts)
        this.out.push(...viewOf(b).diagnostics);
      }
      if (b.kind === 'gadget') this.ports(b);
    }
    return this.out;
  }

  /** L04: block names are unique across the project. */
  private names() {
    const first = new Map<string, Block>();
    for (const b of this.project.blocks) {
      if (b.kind === 'implement') continue; // a statement about a stub, not a named block
      const prev = first.get(b.name);
      if (!prev) {
        first.set(b.name, b);
        continue;
      }
      const where = prev.file.position(prev.nameSpan.start);
      const file = prev.file === b.file ? '' : `${prev.file.name}:`;
      this.at(
        b,
        b.nameSpan.start,
        b.nameSpan.end,
        'L04',
        `duplicate block name \`${b.name}\`; also defined as a ${prev.kind} at ${file}${where.line}:${where.col}`,
      );
    }
  }

  /** Unresolved references are errors without a lint code. */
  private references(b: Block) {
    const want = (
      ref: { name: string; span: { start: number; end: number } },
      kind: Block['kind'],
    ) => {
      const target = this.project.byName.get(ref.name);
      if (!target)
        this.at(b, ref.span.start, ref.span.end, undefined, `unknown ${kind} \`${ref.name}\``);
      else if (target.kind !== kind) {
        this.at(
          b,
          ref.span.start,
          ref.span.end,
          undefined,
          `\`${ref.name}\` is a ${target.kind}, not a ${kind}`,
        );
      }
    };
    switch (b.kind) {
      case 'instance':
      case 'gadget':
        want(b.problem, 'problem');
        break;
      case 'contract':
      case 'property':
        // a property or contract on a synthesis block is its target (M17)
        if (this.project.byName.get(b.gadget.name)?.kind !== 'synthesis') want(b.gadget, 'gadget');
        break;
      case 'synthesis':
        want(b.problem, 'problem');
        break;
      case 'reduction':
        want(b.source, 'problem');
        want(b.target, 'problem');
        break;
      case 'test': {
        // a test is on a reduction, or (M14) on a problem
        const on = this.project.byName.get(b.reduction.name);
        if (on?.kind !== 'problem') want(b.reduction, 'reduction');
        // M21: one generator block, or instance blocks (L21 checks the generator's use)
        const refs = b.instancesFrom ?? [];
        const generator =
          refs.length === 1 && this.project.byName.get(refs[0]!.name)?.kind === 'generator';
        if (!generator && !b.generatorStd && !b.generatorConsts)
          for (const r of refs) want(r, 'instance');
        break;
      }
      case 'implement':
        break; // L07, below
    }
  }

  /** L04: unknown, duplicate and missing sub-blocks. */
  private subBlocks(b: Block) {
    const shape = shapeOf(b);
    if (!shape) return;
    const allowed = SUB_BLOCKS[shape];
    const seen = new Set<string>();
    const kindName =
      b.kind === 'gadget' && b.variant !== 'concrete' ? `${b.variant} gadget` : b.kind;
    for (const sub of b.subs) {
      const def = allowed.find((d) => d.name === sub.name);
      if (!def) {
        this.at(
          b,
          sub.nameSpan.start,
          sub.nameSpan.end,
          'L04',
          `unknown sub-block \`${sub.name}\` in a ${kindName}; allowed: ${allowed.map((d) => d.name).join(', ')}`,
        );
      } else if (seen.has(sub.name) && !def.repeatable) {
        this.at(
          b,
          sub.nameSpan.start,
          sub.nameSpan.end,
          'L04',
          `duplicate sub-block \`${sub.name}\``,
        );
      }
      seen.add(sub.name);
    }
    const missing = (what: string) =>
      this.at(
        b,
        b.nameSpan.start,
        b.nameSpan.end,
        'L04',
        `${kindName} \`${b.name}\` has no ${what}`,
      );
    for (const req of REQUIRED_SUBS[shape]) if (!seen.has(req)) missing(`\`${req}\` sub-block`);
    if (b.kind === 'problem') {
      const quantified = seen.has('exists') || seen.has('forall');
      if (seen.has('encoding') && (quantified || seen.has('check'))) {
        this.at(
          b,
          b.nameSpan.start,
          b.nameSpan.end,
          'L04',
          `problem \`${b.name}\` has both an \`encoding\` and quantified blocks; use one or the other`,
        );
      } else if (quantified && !seen.has('check'))
        missing('`check` sub-block after its quantified blocks');
      else if (!quantified && seen.has('check'))
        missing('`exists` or `forall` sub-block before its `check`');
      else if (!quantified && !seen.has('encoding'))
        missing('`encoding` (or quantified blocks with a `check`)');
      if (quantified && seen.has('check')) {
        const lastQ = Math.max(
          ...b.subs.map((s, k) => (s.name === 'exists' || s.name === 'forall' ? k : -1)),
        );
        const check = b.subs.findIndex((s) => s.name === 'check');
        if (check < lastQ) missing('`check` after its last quantified block');
      }
    }
    if (b.kind === 'contract' && (seen.has('spec') ? 1 : 0) + (seen.has('table') ? 1 : 0) !== 1) {
      this.at(
        b,
        b.nameSpan.start,
        b.nameSpan.end,
        'L04',
        `contract \`${b.name}\` needs exactly one of \`spec\` and \`table\``,
      );
    }
    if (b.kind === 'property' && !b.formula) {
      this.at(b, b.nameSpan.start, b.nameSpan.end, 'L04', `property \`${b.name}\` has no formula`);
    }
    if (b.kind === 'test') {
      if (seen.has('instances') && b.instancesFrom) {
        this.at(
          b,
          b.nameSpan.start,
          b.nameSpan.end,
          'L04',
          `test \`${b.name}\` has both \`instances { }\` and \`instances from\``,
        );
      } else if (!seen.has('instances') && !b.instancesFrom)
        missing('`instances { }` or `instances from`');
      if (b.options.some((o) => o.name === 'sample') && b.options.some((o) => o.name === 'limit')) {
        const o = b.options.find((x) => x.name === 'limit')!;
        this.at(
          b,
          o.span.start,
          o.span.end,
          'L04',
          '`sample` replaces `limit`; give only one of them',
        );
      }
    }
  }

  /** L01, L02, L03, L05, L06 on one clingo sub-block. */
  private clingoBody(b: Block, sub: SubBlock) {
    const problems = problemsOf(this.project, b);
    const sortNames = new Set(problems.flatMap((p) => [...p.sorts.keys()]));
    const deterministic = ['rules', 'parts', ...WITNESS_MAPS].includes(sub.name);
    for (const st of statementsOf(sub)) {
      const stEnd = st.start + st.text.length;
      if (st.kind === 'directive') {
        if (/^(show|minimi[sz]e|maximi[sz]e)$/.test(st.directive ?? '')) {
          this.inSub(
            b,
            sub,
            st.start,
            stEnd,
            'L02',
            `\`#${st.directive}\` is not allowed in user blocks; the tool controls projection and optimisation`,
          );
        }
        if (
          st.directive === 'script' &&
          /^#script\s*\(\s*lua\s*\)/.test(st.text) &&
          definesLuaMain(st.text)
        ) {
          this.inSub(
            b,
            sub,
            st.start,
            stEnd,
            'L03',
            'a script must not define `main`; the tool drives grounding and solving',
          );
        }
        continue;
      }
      if (st.kind === 'weak') {
        this.inSub(
          b,
          sub,
          st.start,
          stEnd,
          'L02',
          'weak constraints are not allowed in user blocks',
        );
        continue;
      }
      const before = this.out.length;
      for (const h of st.head) {
        const atomEnd = h.start + h.name.length;
        const reserved = RESERVED.find((r) => r.name === h.name && r.arity === h.arity);
        if (reserved && !reserved.owners.includes(sub.name)) {
          const where = reserved.owners.length
            ? `only ${reserved.owners.map((o) => `\`${o}\``).join(' and ')} may define it`
            : 'only the tool defines it';
          this.inSub(
            b,
            sub,
            h.start,
            atomEnd,
            'L01',
            `\`${h.name}/${h.arity}\` is reserved; ${where}`,
          );
        } else if (h.arity === 1 && sortNames.has(h.name)) {
          this.inSub(
            b,
            sub,
            h.start,
            atomEnd,
            'L01',
            `\`${h.name}/1\` is the sort \`${h.name}\`; its facts are injected by the tool`,
          );
        } else if (h.name.startsWith(RESERVED_PREFIX)) {
          this.inSub(
            b,
            sub,
            h.start,
            atomEnd,
            'L01',
            `names starting with \`${RESERVED_PREFIX}\` are reserved for the tool`,
          );
        }
      }
      if (deterministic && (st.choice || st.disjunction)) {
        this.inSub(
          b,
          sub,
          st.start,
          stEnd,
          'L06',
          `${st.choice ? 'a choice rule' : 'a disjunction'} is not allowed in \`${sub.name}\`, which must have exactly one answer set`,
        );
      }
      const reservedHead = this.out.length > before;
      if (
        (sub.name === 'facts' || sub.name === 'fixed') &&
        st.kind === 'fact' &&
        !reservedHead &&
        (b.kind === 'gadget' || b.kind === 'instance')
      ) {
        const problem = problems[0];
        if (problem) for (const atom of st.atoms!) this.factAtom(b, sub, st, atom, problem);
      }
    }
  }

  /** L05: a ground fact against the problem's instance signature. */
  private factAtom(b: Block, sub: SubBlock, st: Statement, atom: Term, problem: Problem) {
    if (atom.t !== 'fun') return;
    const err = (msg: string) =>
      this.inSub(b, sub, st.start, st.start + st.text.length, 'L05', msg);
    const shown = showTerm(atom);
    if (atom.neg) return err(`\`${shown}\`: classical negation is not allowed in instance facts`);
    const decls = problem.instanceSig.filter((d) => d.name === atom.name);
    const decl = decls.find((d) => d.args.length === atom.args.length);
    if (!decl) {
      if (decls.length) {
        return err(
          `\`${shown}\` has ${atom.args.length} argument(s), but \`${atom.name}\` is declared with ${decls.map((d) => d.args.length).join(' or ')} in problem \`${problem.name}\``,
        );
      }
      return err(
        `\`${atom.name}/${atom.args.length}\` is not in the instance signature of problem \`${problem.name}\``,
      );
    }
    decl.args.forEach((sort, k) => {
      const v = atom.args[k]!;
      if (sort === 'int') {
        // a parameter of the gadget stands for its integer value
        const param =
          b.kind === 'gadget' &&
          v.t === 'fun' &&
          v.args.length === 0 &&
          !v.neg &&
          b.params.some((q) => q.name === v.name);
        if (v.t !== 'num' && !param) err(`\`${shown}\`: argument ${k + 1} must be an integer`);
      } else if (sort === 'elem') {
        if (containsString(v)) err(`\`${shown}\`: element names cannot be strings`);
      } else {
        const values = problem.sorts.get(sort) ?? [];
        if (!values.some((x) => showTerm(x) === showTerm(v))) {
          err(
            `\`${shown}\`: \`${showTerm(v)}\` is not in sort \`${sort}\` = {${values.map(showTerm).join(', ')}}`,
          );
        }
      }
    });
  }

  /** L07, L08, L09: implement statements, and `place` heads with a constant gadget name. */
  private placement() {
    const contains = new Map<string, Set<string>>();
    for (const b of this.project.blocks) {
      if (b.kind === 'implement') this.implement(b);
      const host =
        b.kind === 'gadget' && b.variant === 'composite'
          ? { sub: 'parts', problem: b.problem.name }
          : b.kind === 'reduction'
            ? { sub: 'rules', problem: b.target.name }
            : undefined;
      if (!host) continue;
      const sub = b.subs.find((s) => s.name === host.sub);
      if (!sub) continue;
      const placed = new Map<string, Gadget>();
      let allPlacesGround = true;
      for (const st of statementsOf(sub)) {
        for (const h of st.head) {
          if (h.name !== 'place' || h.arity !== 2) continue;
          if (st.kind !== 'fact') allPlacesGround = false;
          const g = h.firstArg ?? '';
          if (!/^[a-z][A-Za-z0-9_]*$/.test(g)) continue;
          const gadget = getBlock(this.project, g, 'gadget');
          const end = st.start + st.text.length;
          if (!gadget) {
            this.inSub(b, sub, h.start, end, 'L07', `unknown gadget \`${g}\` in \`place\``);
            continue;
          }
          if (gadget.problem.name !== host.problem) {
            this.inSub(
              b,
              sub,
              h.start,
              end,
              'L08',
              `gadget \`${g}\` belongs to problem \`${gadget.problem.name}\`, but \`${b.name}\` builds \`${host.problem}\``,
            );
          }
          if (b.kind === 'gadget') {
            if (!contains.has(b.name)) contains.set(b.name, new Set());
            contains.get(b.name)!.add(g);
          }
        }
        if (st.kind === 'fact') {
          for (const a of st.atoms!) {
            if (a.t !== 'fun' || a.name !== 'place' || a.args.length !== 2) continue;
            const gname = a.args[0]!;
            if (gname.t !== 'fun' || gname.args.length !== 0) continue;
            const g = getBlock(this.project, gname.name, 'gadget');
            if (g) placed.set(showTerm(a.args[1]!), g);
          }
        }
      }
      if (allPlacesGround) this.groundWiring(b, sub, placed);
    }
    this.cycles(contains);
  }

  /** L07 on ground `glue`, `expose` and `param` facts, when every `place` is a ground fact. */
  private groundWiring(b: Block, sub: SubBlock, placed: Map<string, Gadget>) {
    for (const st of statementsOf(sub)) {
      if (st.kind !== 'fact') continue;
      const err = (msg: string) =>
        this.inSub(b, sub, st.start, st.start + st.text.length, 'L07', msg);
      const endpoint = (t: Term | undefined, what: string) => {
        if (!t || t.t !== 'fun' || t.name !== '' || t.args.length !== 2) return;
        const inst = showTerm(t.args[0]!);
        const g = placed.get(inst);
        if (!g)
          return err(`unknown instance \`${inst}\` in \`${what}\`; no \`place\` fact names it`);
        const port = showTerm(t.args[1]!);
        if (g.ports.length && !g.ports.some((p) => p.key === port)) {
          err(`gadget \`${g.name}\` has no port \`${port}\` (in \`${what}\`)`);
        }
      };
      for (const a of st.atoms!) {
        if (a.t !== 'fun') continue;
        if (a.name === 'glue' && a.args.length === 2) a.args.forEach((x) => endpoint(x, 'glue'));
        if (a.name === 'expose' && a.args.length === 2) endpoint(a.args[0], 'expose');
        if (a.name === 'param' && a.args.length === 3) {
          const inst = showTerm(a.args[0]!);
          const g = placed.get(inst);
          const key = showTerm(a.args[1]!);
          if (!g) err(`unknown instance \`${inst}\` in \`param\`; no \`place\` fact names it`);
          else if (!g.params.some((p) => p.name === key))
            err(`gadget \`${g.name}\` has no parameter \`${key}\``);
        }
      }
    }
  }

  private cycles(contains: Map<string, Set<string>>) {
    const reported = new Set<string>();
    for (const start of contains.keys()) {
      // depth-first search for a path back to `start`
      const stack: { node: string; path: string[] }[] = [{ node: start, path: [start] }];
      const visited = new Set<string>();
      while (stack.length) {
        const { node, path } = stack.pop()!;
        for (const next of contains.get(node) ?? []) {
          if (next === start) {
            if (!reported.has(start)) {
              reported.add(start);
              const b = this.project.byName.get(start)!;
              const cycle = [...path, start].join(' → ');
              this.at(
                b,
                b.nameSpan.start,
                b.nameSpan.end,
                'L09',
                `composite \`${start}\` contains itself: ${cycle}`,
              );
            }
            continue;
          }
          if (!visited.has(next)) {
            visited.add(next);
            stack.push({ node: next, path: [...path, next] });
          }
        }
      }
    }
  }

  private implement(b: Extract<Block, { kind: 'implement' }>) {
    const stub = this.project.byName.get(b.stub.name);
    const gadget = this.project.byName.get(b.gadget.name);
    const span = (s: { start: number; end: number }) => [s.start, s.end] as const;
    if (!stub || stub.kind !== 'gadget') {
      this.at(b, ...span(b.stub.span), 'L07', `unknown stub \`${b.stub.name}\``);
    } else if (stub.variant !== 'stub') {
      this.at(
        b,
        ...span(b.stub.span),
        'L07',
        `\`${b.stub.name}\` is a ${stub.variant} gadget, not a stub`,
      );
    }
    if (!gadget || gadget.kind !== 'gadget') {
      this.at(b, ...span(b.gadget.span), 'L07', `unknown gadget \`${b.gadget.name}\``);
    }
    if (stub?.kind !== 'gadget' || gadget?.kind !== 'gadget') return;
    if (stub.problem.name !== gadget.problem.name) {
      this.at(
        b,
        ...span(b.gadget.span),
        'L08',
        `gadget \`${gadget.name}\` belongs to problem \`${gadget.problem.name}\`, but stub \`${stub.name}\` to \`${stub.problem.name}\``,
      );
    }
    for (const r of b.renaming) {
      if (!stub.ports.some((p) => p.key === r.from)) {
        this.at(b, ...span(r.span), 'L07', `stub \`${stub.name}\` has no port \`${r.from}\``);
      }
      if (!gadget.ports.some((p) => p.key === r.to)) {
        this.at(b, ...span(r.span), 'L07', `gadget \`${gadget.name}\` has no port \`${r.to}\``);
      }
    }
  }

  /**
   * Static checks of a property (no lint code, like unresolved references):
   * the `for` clause names declared parameters over integer domains, every
   * variable is bound by a quantifier before use and bound only once, and
   * sort domains name sorts of the gadget's problem.
   */
  private property(b: Property) {
    const gadget = getBlock(this.project, b.gadget.name, 'gadget');
    const problem = gadget && getBlock(this.project, gadget.problem.name, 'problem');
    const err = (start: number, end: number, msg: string) => this.at(b, start, end, undefined, msg);
    const swept = new Set<string>();
    for (const s of b.sweeps) {
      if (swept.has(s.param))
        err(s.span.start, s.span.end, `parameter \`${s.param}\` is swept twice`);
      swept.add(s.param);
      if (gadget && !gadget.params.some((p) => p.name === s.param)) {
        err(
          s.span.start,
          s.span.end,
          `gadget \`${gadget.name}\` has no parameter \`${s.param}\`${gadget.params.length ? `; its parameters are ${gadget.params.map((p) => p.name).join(', ')}` : ''}`,
        );
      }
      if (!s.ast) continue;
      const vars = domainVars(s.ast);
      if (vars.length) {
        err(vars[0]!.start, vars[0]!.end, 'a parameter domain cannot contain variables');
        continue;
      }
      if (!problem) continue;
      try {
        const values = domainValues(s.ast, { vars: new Map(), params: new Map() }, problem.sorts);
        const bad = values.find((v) => v.t !== 'num');
        if (bad)
          err(
            s.ast.start,
            s.ast.end,
            `parameter \`${s.param}\` takes integers; its domain contains \`${showTerm(bad)}\``,
          );
      } catch (e) {
        if (!(e instanceof EvalError)) throw e;
        err(s.ast.start, s.ast.end, e.message);
      }
    }
    const ast = b.formula?.ast;
    if (!ast) return;
    const unbound = (v: { name: string; start: number; end: number }) =>
      err(
        v.start,
        v.end,
        v.name === '_'
          ? 'the anonymous variable `_` is only allowed inside the literals of a query'
          : `variable \`${v.name}\` is not bound by a quantifier`,
      );
    const walk = (f: Formula, bound: ReadonlySet<string>) => {
      switch (f.f) {
        case 'quant': {
          for (const v of domainVars(f.domain)) if (!bound.has(v.name)) unbound(v);
          if (f.domain.kind === 'sort' && problem && !problem.sorts.has(f.domain.name)) {
            err(
              f.domain.start,
              f.domain.end,
              `unknown sort \`${f.domain.name}\`; problem \`${problem.name}\` declares ${problem.sorts.size ? [...problem.sorts.keys()].join(', ') : 'no sorts'}`,
            );
          }
          const next = new Set(bound);
          for (const v of f.vars) {
            if (next.has(v.name)) err(v.start, v.end, `variable \`${v.name}\` is already bound`);
            next.add(v.name);
          }
          walk(f.body, next);
          break;
        }
        case 'bin':
          walk(f.l, bound);
          walk(f.r, bound);
          break;
        case 'not':
          walk(f.x, bound);
          break;
        case 'cmp':
          for (const v of [...termVars(f.l), ...termVars(f.r)]) if (!bound.has(v.name)) unbound(v);
          break;
        case 'query':
          for (const l of f.literals)
            for (const v of l.vars)
              if (v.name !== '_' && !v.inBraces && !bound.has(v.name)) unbound(v);
          break;
      }
    };
    walk(ast, new Set());
  }

  /** L10: each stub has exactly one exact contract. */
  private stubs() {
    for (const b of this.project.blocks) {
      if (b.kind !== 'gadget' || b.variant !== 'stub') continue;
      const n = this.project.blocks.filter(
        (c) => c.kind === 'contract' && c.gadget.name === b.name && c.mode === 'exact',
      ).length;
      if (n !== 1) {
        this.at(
          b,
          b.nameSpan.start,
          b.nameSpan.end,
          'L10',
          `stub \`${b.name}\` needs exactly one \`exact\` contract; it has ${n}`,
        );
      }
    }
  }

  /** L11: witness maps and abstract test mode are not available for quantified problems. */
  private quantified() {
    const q = (name: string) => {
      const p = getBlock(this.project, name, 'problem');
      return p !== undefined && isQuantified(p);
    };
    for (const b of this.project.blocks) {
      if (b.kind === 'reduction' && (q(b.source.name) || q(b.target.name))) {
        for (const sub of b.subs) {
          if (WITNESS_MAPS.includes(sub.name)) {
            this.at(
              b,
              sub.nameSpan.start,
              sub.nameSpan.end,
              'L11',
              `witness maps are not available when a problem has quantified blocks`,
            );
          }
        }
      }
      if (b.kind === 'test') {
        const r = getBlock(this.project, b.reduction.name, 'reduction');
        const mode = b.options.find((o) => o.name === 'mode');
        const strong = b.options
          .find((o) => o.name === 'expect')
          ?.args.find((v) => v === 'parsimonious' || v === 'levin' || v === 'pls');
        if (r && strong && (q(r.source.name) || q(r.target.name))) {
          const o = b.options.find((x) => x.name === 'expect')!;
          this.at(
            b,
            o.span.start,
            o.span.end,
            'L11',
            `\`expect ${strong}\` needs solutions of both problems, which are not available when a problem has quantified blocks`,
          );
        }
        if (r && mode && mode.args[0] !== 'concrete' && q(r.target.name)) {
          this.at(
            b,
            mode.span.start,
            mode.span.end,
            'L11',
            `target problem \`${r.target.name}\` has quantified blocks, so tests run in mode concrete only`,
          );
        }
      }
    }
  }

  /** L15 and L16: `depends` statements, and what `expect` needs of its reduction. */
  private reductionKinds() {
    for (const b of this.project.blocks) {
      if (b.kind === 'reduction') {
        for (const d of b.depends) {
          for (const [refs, problem] of [
            [d.targets, b.target.name],
            [d.sources, b.source.name],
          ] as const) {
            const p = getBlock(this.project, problem, 'problem');
            if (!p) continue;
            for (const ref of refs) {
              if (!p.instanceSig.some((x) => x.name === ref.name))
                this.at(
                  b,
                  ref.span.start,
                  ref.span.end,
                  'L15',
                  `\`${ref.name}\` is not an instance predicate of \`${problem}\``,
                );
            }
          }
        }
      }
      if (b.kind !== 'test') continue;
      const r = getBlock(this.project, b.reduction.name, 'reduction');
      const expect = b.options.find((o) => o.name === 'expect');
      if (!r || !expect) continue;
      const has = (name: string) => r.subs.some((s) => s.name === name);
      const flag = (message: string) =>
        this.at(b, expect.span.start, expect.span.end, 'L16', message);
      const mode = b.options.find((o) => o.name === 'mode')?.args[0];
      if (expect.args.includes('levin') && !(has('forward concrete') && has('backward concrete')))
        flag(
          `\`expect levin\` needs \`forward concrete\` and \`backward concrete\` in reduction \`${r.name}\``,
        );
      if (expect.args.includes('pls') && !has('backward concrete') && !has('backward abstract'))
        flag(
          `\`expect pls\` needs a backward map (\`backward concrete\` or \`backward abstract\`) in reduction \`${r.name}\``,
        );
      const concreteOnly = expect.args.find((v) => v === 'parsimonious' || v === 'levin');
      if (concreteOnly && mode === 'abstract')
        flag(
          `\`expect ${concreteOnly}\` is checked at the concrete level, so it needs mode concrete or both`,
        );
    }
  }

  /** L21: tests that take their instances from a generator (M21). */
  private generators() {
    for (const b of this.project.blocks) {
      if (b.kind !== 'test') continue;
      const refs = b.instancesFrom ?? [];
      const target = refs.length === 1 ? this.project.byName.get(refs[0]!.name) : undefined;
      const flag = (start: number, end: number, m: string) => this.at(b, start, end, 'L21', m);
      if ((b.generatorStd || b.generatorConsts) && target?.kind !== 'generator') {
        const r = refs[0]!;
        flag(
          r.span.start,
          r.span.end,
          target
            ? `\`${r.name}\` is a ${target.kind}, not a generator`
            : b.generatorStd
              ? `\`${b.generatorStd}\` has no generator named \`${r.name}\``
              : `unknown generator \`${r.name}\``,
        );
        continue;
      }
      if (target?.kind === 'generator') {
        const sub = target.subs.find((x) => x.name === 'instances');
        const declared = new Set(
          [...(sub?.masked ?? '').matchAll(/#const\s+([a-z][A-Za-z0-9_]*)\s*=/g)].map((m) => m[1]!),
        );
        for (const c of b.generatorConsts ?? [])
          if (!declared.has(c.name))
            flag(
              refs[0]!.span.start,
              refs[0]!.span.end,
              `generator \`${target.name}\` declares no constant \`${c.name}\`${declared.size ? ` (it has ${[...declared].join(', ')})` : ''}`,
            );
        continue;
      }
      if (refs.length)
        for (const o of b.options)
          if (o.name === 'balance' || o.name === 'renaming')
            flag(
              o.span.start,
              o.span.end,
              `\`${o.name === 'renaming' ? 'up to renaming' : 'balance'}\` needs a generated family; this test lists instance blocks`,
            );
    }
  }

  /** L19: synthesis blocks and their targets (M17). */
  private synthesis() {
    for (const b of this.project.blocks) {
      if (b.kind !== 'synthesis') continue;
      const problem = getBlock(this.project, b.problem.name, 'problem');
      const flag = (start: number, end: number, m: string) => this.at(b, start, end, 'L19', m);
      if (problem)
        for (const u of b.use)
          if (!problem.instanceSig.some((d) => d.name === u.name))
            flag(
              u.span.start,
              u.span.end,
              `\`${u.name}\` is not an instance predicate of \`${problem.name}\``,
            );
      if (problem && b.inner.max > 0) {
        const unary = problem.instanceSig.filter(
          (d) => d.args.length === 1 && d.args[0] === 'elem',
        );
        const chosen = unary.filter((d) => b.use.some((u) => u.name === d.name));
        if (unary.length !== 1 && chosen.length === 0)
          flag(
            b.nameSpan.start,
            b.nameSpan.end,
            `inner elements need a kind: \`${problem.name}\` has ${unary.length ? 'several unary element predicates' : 'no unary element predicate'}; list the kinds they may have in \`use\``,
          );
      }
      const targets = this.project.blocks.filter(
        (x) => (x.kind === 'property' || x.kind === 'contract') && x.gadget.name === b.name,
      );
      if (targets.length === 0)
        flag(
          b.nameSpan.start,
          b.nameSpan.end,
          `synthesis \`${b.name}\` has no target: write a property or contract \`on ${b.name}\``,
        );
      for (const t of targets) {
        if (t.kind !== 'property') continue;
        if (t.sweeps.length)
          this.at(
            t,
            t.nameSpan.start,
            t.nameSpan.end,
            'L19',
            'a target of a synthesis cannot sweep parameters',
          );
        const text = t.formula?.text ?? '';
        if (/\b(qsat|count)\s*\(/.test(text))
          this.at(
            t,
            t.nameSpan.start,
            t.nameSpan.end,
            'L19',
            'a target of a synthesis cannot use `qsat` or `count`',
          );
      }
    }
  }

  /** L18: parameters of problems and claims of reductions (M16). */
  private parameters() {
    for (const b of this.project.blocks) {
      if (b.kind === 'problem' && b.parameter) {
        const sub = b.subs.find((s) => s.name === 'parameter');
        const stmt = b.statements.find((s) => s.words[0] === 'parameter');
        if (sub && stmt)
          this.at(
            b,
            stmt.span.start,
            stmt.span.end,
            'L18',
            'the parameter is declared twice: as a statement and as a `parameter` sub-block',
          );
        if (b.parameter.kind === 'fact') {
          const pred = b.parameter.pred;
          const d = b.instanceSig.find((x) => x.name === pred);
          if (!d || d.args.length !== 1 || d.args[0] !== 'int')
            this.at(
              b,
              b.parameter.span.start,
              b.parameter.span.end,
              'L18',
              `\`parameter ${pred}.\` needs an instance predicate \`${pred}(int)\``,
            );
        } else if (
          sub &&
          !statementsOf(sub).some((st) => st.head.some((h) => h.name === 'param' && h.arity === 1))
        )
          this.at(
            b,
            sub.nameSpan.start,
            sub.nameSpan.end,
            'L18',
            'the `parameter` sub-block must derive `param(N)`',
          );
      }
      if (b.kind !== 'reduction') continue;
      const source = getBlock(this.project, b.source.name, 'problem');
      const target = getBlock(this.project, b.target.name, 'problem');
      for (const c of b.claims) {
        if (c.kind === 'parameter' && target && !target.parameter)
          this.at(
            b,
            c.span.start,
            c.span.end,
            'L18',
            `\`parameter <= …\` needs a parameter of the target \`${target.name}\`: declare one there`,
          );
        if (c.ast && boundNames(c.ast).has('k') && source && !source.parameter)
          this.at(
            b,
            c.span.start,
            c.span.end,
            'L18',
            `the bound uses k, but the source \`${source.name}\` declares no parameter`,
          );
      }
    }
  }

  /** L17: tests on problems and known answers (M14). */
  private trust() {
    for (const b of this.project.blocks) {
      if (b.kind === 'instance' && b.expect?.count !== undefined) {
        const p = getBlock(this.project, b.problem.name, 'problem');
        const span = b.statements.find(
          (s) => s.words[0] === 'expect' && s.words[1] === 'count',
        )?.span;
        if (p && isQuantified(p) && span)
          this.at(
            b,
            span.start,
            span.end,
            'L17',
            `\`expect count\` needs solutions of \`${p.name}\`, which has quantified blocks; use \`expect yes.\` or \`expect no.\``,
          );
      }
      if (b.kind !== 'test') continue;
      const p = getBlock(this.project, b.reduction.name, 'problem');
      if (!p) continue;
      const reference = p.subs.find((s) => s.name === 'reference');
      if (!reference)
        this.at(
          b,
          b.reduction.span.start,
          b.reduction.span.end,
          'L17',
          `problem \`${p.name}\` has no \`reference\`; a test on a problem compares its encoding with its reference`,
        );
      for (const o of b.options) {
        if (o.name === 'mode')
          this.at(b, o.span.start, o.span.end, 'L17', '`mode` applies to tests on reductions only');
        if (o.name === 'expect') {
          const bad = o.args.find((v) => v === 'levin' || v === 'pls');
          if (bad)
            this.at(
              b,
              o.span.start,
              o.span.end,
              'L17',
              `\`expect ${bad}\` applies to tests on reductions only`,
            );
          if (o.args.includes('parsimonious') && isQuantified(p))
            this.at(
              b,
              o.span.start,
              o.span.end,
              'L11',
              `\`expect parsimonious\` needs solutions of \`${p.name}\`, which has quantified blocks`,
            );
          else if (o.args.includes('parsimonious') && reference) {
            const witness = new Set(p.witnessSig.map((w) => `${w.name}/${w.args.length}`));
            const derives = statementsOf(reference).some((st) =>
              st.head.some((h) => witness.has(`${h.name}/${h.arity}`)),
            );
            if (!derives)
              this.at(
                b,
                o.span.start,
                o.span.end,
                'L17',
                `\`expect parsimonious\` compares solutions on the witness signature, but the reference of \`${p.name}\` derives no witness predicate`,
              );
          }
        }
      }
    }
  }

  /** L12 and L13. */
  private problemWarnings(p: Problem) {
    if (!p.subs.some((s) => s.name === 'observe')) {
      for (const w of p.witnessSig) {
        if (w.args.filter((a) => a === 'elem').length >= 2) {
          this.at(
            p,
            w.span.start,
            w.span.end,
            'L12',
            `witness \`${w.name}/${w.args.length}\` has two or more elem arguments, so it has no default observe rule; write \`observe\` rules`,
            'warning',
          );
        }
      }
    }
    if (
      p.instanceSig.length &&
      !p.instanceSig.some((d) => d.args.length === 1 && d.args[0] === 'elem')
    ) {
      this.at(
        p,
        p.nameSpan.start,
        p.nameSpan.end,
        'L13',
        `problem \`${p.name}\` declares no unary elem predicate, so isolated elements cannot exist`,
        'warning',
      );
    }
  }

  /** L14: a port of a concrete gadget that occurs in no fact (checked when `facts` is all ground facts). */
  private ports(g: Gadget) {
    if (g.variant !== 'concrete') return;
    const facts = g.subs.find((s) => s.name === 'facts');
    if (!facts) return;
    const stmts = statementsOf(facts);
    if (!stmts.every((s) => s.kind === 'fact')) return;
    const seen = new Set<string>();
    const walk = (t: Term) => {
      seen.add(showTerm(t));
      if (t.t === 'fun') t.args.forEach(walk);
    };
    for (const s of stmts) for (const a of s.atoms!) if (a.t === 'fun') a.args.forEach(walk);
    for (const p of g.ports) {
      if (!seen.has(p.key)) {
        this.at(
          g,
          p.span.start,
          p.span.end,
          'L14',
          `port \`${p.key}\` occurs in no fact`,
          'warning',
        );
      }
    }
  }
}

function definesLuaMain(script: string): boolean {
  return /\bfunction\s+main\s*\(/.test(script) || /\bmain\s*=\s*function\b/.test(script);
}

/** Runs the lint pass over a project. Returns lint diagnostics only. */
export function lint(project: Project): ProjectDiagnostic[] {
  return [...new Linter(project).run(), ...noteDiagnostics(project)];
}
