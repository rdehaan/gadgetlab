// The block parser (spec §3, parser 1). It reads the block layer of one file:
// the version line, includes, block headers, sub-blocks and layer statements.
// Sub-block bodies are kept verbatim; their content is clingo's business,
// except for the few declaration sub-blocks parsed here (sorts, signatures,
// params, ports).
import {
  BLOCK_KINDS,
  diagAt,
  EXPECT_VALUES,
  expectProblem,
  type Block,
  type BlockKind,
  type Gadget,
  type LayerStatement,
  type PredDecl,
  type Problem,
  type ProjectDiagnostic,
  type Ref,
  type SubBlock,
  type TestOption,
  SYNTHESIS_DEFAULTS,
} from './model';
import { FormulaError, parseDomain, parseFormula, type Domain } from './formula';
import { BoundError, parseBound, type Bound } from './parameter';
import { BUILTIN_SORTS, SUPPORTED_VERSIONS } from './schema';
import { matchBrace, splitTopLevel, type SourceFile } from './source';
import { splitStatements } from './statements';
import {
  compareTerms,
  containsString,
  parseTerm,
  parseTermPool,
  showTerm,
  TermError,
  type Term,
} from './term';

export interface ParsedFile {
  file: SourceFile;
  version?: number;
  includes: { target: string; span: { file: string; start: number; end: number } }[];
  blocks: Block[];
  diagnostics: ProjectDiagnostic[];
}

type Tok =
  | { k: 'id' | 'int' | 'str' | 'p'; v: string; start: number; end: number }
  | { k: 'end'; v: ''; start: number; end: number };

const NAME = /^[a-z][A-Za-z0-9_]*$/;
const KEYWORDS = new Set<string>(BLOCK_KINDS);

class ParseError extends Error {
  constructor(
    readonly start: number,
    readonly end: number,
    message: string,
  ) {
    super(message);
  }
}

/** A cursor over the masked text of a file, producing block-layer tokens. */
class Lexer {
  constructor(
    private readonly file: SourceFile,
    public pos: number,
    public limit: number,
  ) {}

  peek(ahead = 0): Tok {
    const save = this.pos;
    let t = this.next();
    for (let k = 0; k < ahead; k++) t = this.next();
    this.pos = save;
    return t;
  }

  next(): Tok {
    const m = this.file.masked;
    while (this.pos < this.limit && /\s/.test(m[this.pos]!)) this.pos++;
    const s = this.pos;
    if (s >= this.limit) return { k: 'end', v: '', start: this.limit, end: this.limit };
    const c = m[s]!;
    const word = /[A-Za-z_][A-Za-z0-9_']*/y;
    word.lastIndex = s;
    let r = word.exec(m);
    if (r && r.index === s) return this.tok('id', s, s + r[0].length);
    const int = /[0-9]+/y;
    int.lastIndex = s;
    r = int.exec(m);
    if (r) return this.tok('int', s, s + r[0].length);
    if (c === '"') {
      const close = m.indexOf('"', s + 1);
      const end = close < 0 || close > this.limit ? this.limit : close + 1;
      this.pos = end;
      return { k: 'str', v: this.file.text.slice(s + 1, Math.max(s + 1, end - 1)), start: s, end };
    }
    for (const p of ['->', '..']) if (m.startsWith(p, s)) return this.tok('p', s, s + 2);
    return this.tok('p', s, s + 1);
  }

  private tok(k: 'id' | 'int' | 'p', start: number, end: number): Tok {
    this.pos = end;
    return { k, v: this.file.masked.slice(start, end), start, end };
  }
}

const is = (t: Tok, k: Tok['k'], v?: string) => t.k === k && (v === undefined || t.v === v);

export function parseFile(file: SourceFile): ParsedFile {
  return new FileParser(file).run();
}

class FileParser {
  private readonly diags: ProjectDiagnostic[] = [];
  private readonly lx: Lexer;
  private readonly out: ParsedFile;

  constructor(private readonly file: SourceFile) {
    this.lx = new Lexer(file, 0, file.text.length);
    this.out = { file, includes: [], blocks: [], diagnostics: this.diags };
  }

  private error(start: number, end: number, message: string, block?: string) {
    this.diags.push(diagAt(this.file, start, end, 'error', message, block ? { block } : {}));
  }

  run(): ParsedFile {
    for (const p of this.file.scanProblems) this.error(p.offset, p.offset + 1, p.message);
    this.version();
    while (is(this.lx.peek(), 'id', 'include')) this.include(true);
    for (;;) {
      const t = this.lx.peek();
      if (t.k === 'end') break;
      if (t.k === 'id' && t.v === 'include') {
        this.include(false);
        continue;
      }
      if (t.k === 'id' && KEYWORDS.has(t.v)) {
        try {
          this.block(t.v as BlockKind);
        } catch (e) {
          if (!(e instanceof ParseError)) throw e;
          this.error(e.start, e.end, e.message);
          this.recover();
        }
        continue;
      }
      this.error(
        t.start,
        t.end,
        `expected a block keyword (${BLOCK_KINDS.join(', ')}), found \`${t.v}\``,
      );
      this.lx.next();
      this.recover();
    }
    return this.out;
  }

  private version() {
    const t = this.lx.peek();
    if (!is(t, 'id', 'gadgetlab')) {
      this.error(t.start, t.end, 'the file must start with the format version line `gadgetlab 1`');
      return;
    }
    this.lx.next();
    const v = this.lx.peek();
    if (v.k !== 'int') {
      this.error(t.start, v.end, 'expected a format version number after `gadgetlab`');
      return;
    }
    this.lx.next();
    this.out.version = Number(v.v);
    if (!(SUPPORTED_VERSIONS as readonly number[]).includes(this.out.version)) {
      this.error(
        v.start,
        v.end,
        `unknown format version ${v.v}; this build reads version ${SUPPORTED_VERSIONS.join(', ')}`,
      );
    }
  }

  private include(allowed: boolean) {
    const kw = this.lx.next();
    const s = this.lx.next();
    if (s.k !== 'str') {
      this.error(kw.start, s.end, 'expected a quoted path or URL after `include`');
      this.recover();
      return;
    }
    const dot = this.lx.peek();
    if (is(dot, 'p', '.')) this.lx.next();
    else this.error(s.end, s.end, 'expected `.` after the include');
    if (!allowed) {
      this.error(kw.start, s.end, '`include` statements must come directly after the version line');
      return;
    }
    this.out.includes.push({ target: s.v, span: this.file.span(s.start, s.end) });
  }

  /** Skips to the next block keyword at the start of a line, jumping over braces. */
  private recover() {
    const m = this.file.masked;
    for (;;) {
      const t = this.lx.peek();
      if (t.k === 'end') return;
      if (t.k === 'id' && (KEYWORDS.has(t.v) || t.v === 'include')) {
        const lineStart = m.lastIndexOf('\n', t.start - 1) + 1;
        if (m.slice(lineStart, t.start).trim() === '') return;
      }
      this.lx.next();
      if (is(t, 'p', '{')) {
        const close = matchBrace(m, t.start);
        this.lx.pos = close < 0 ? m.length : close + 1;
      }
    }
  }

  private expect(k: Tok['k'], v: string | undefined, what: string): Tok {
    const t = this.lx.next();
    if (!is(t, k, v))
      throw new ParseError(t.start, t.end, `expected ${what}, found ${describe(t)}`);
    return t;
  }

  private name(what: string): Ref {
    const t = this.lx.next();
    if (t.k !== 'id')
      throw new ParseError(t.start, t.end, `expected ${what}, found ${describe(t)}`);
    if (!NAME.test(t.v)) {
      throw new ParseError(
        t.start,
        t.end,
        `invalid name \`${t.v}\`: names match [a-z][A-Za-z0-9_]*`,
      );
    }
    return { name: t.v, span: this.file.span(t.start, t.end) };
  }

  private block(kind: BlockKind) {
    const kw = this.lx.next();
    const name = this.name(`a ${kind} name`);
    const base = {
      name: name.name,
      nameSpan: name.span,
      file: this.file,
      readOnly: this.file.included,
      subs: [] as SubBlock[],
      statements: [] as LayerStatement[],
    };
    let block: Block;
    switch (kind) {
      case 'problem':
        block = {
          ...base,
          kind,
          span: name.span,
          sorts: new Map(),
          instanceSig: [],
          witnessSig: [],
        };
        break;
      case 'instance':
        this.expect('p', ':', '`:` and a problem name');
        block = { ...base, kind, span: name.span, problem: this.name('a problem name') };
        break;
      case 'gadget': {
        this.expect('p', ':', '`:` and a problem name');
        const problem = this.name('a problem name');
        let variant: Gadget['variant'] = 'concrete';
        const v = this.lx.peek();
        if (is(v, 'id', 'composite') || is(v, 'id', 'stub')) {
          this.lx.next();
          variant = v.v as Gadget['variant'];
        }
        block = {
          ...base,
          kind,
          span: name.span,
          problem,
          variant,
          params: [],
          ports: [],
          mode: 'both',
        };
        break;
      }
      case 'contract': {
        this.expect('id', 'on', '`on` and a gadget name');
        const gadget = this.name('a gadget name');
        const m = this.lx.next();
        if (!(m.k === 'id' && ['exact', 'sound', 'complete'].includes(m.v))) {
          throw new ParseError(
            m.start,
            m.end,
            `expected a contract mode (exact, sound or complete), found ${describe(m)}`,
          );
        }
        block = {
          ...base,
          kind,
          span: name.span,
          gadget,
          mode: m.v as 'exact' | 'sound' | 'complete',
        };
        break;
      }
      case 'property': {
        this.expect('id', 'on', '`on` and a gadget name');
        const gadget = this.name('a gadget name');
        block = { ...base, kind, span: name.span, gadget, sweeps: this.sweeps() };
        break;
      }
      case 'implement': {
        this.expect('id', 'by', '`by` and a gadget name');
        const gadget = this.name('a gadget name');
        const renaming = this.renaming();
        const dot = this.expect('p', '.', '`.` at the end of the implement statement');
        this.out.blocks.push({
          ...base,
          // the statement has no name of its own; reports and tabs call it `<stub> by <gadget>`
          name: implementName(name.name, gadget.name),
          kind,
          span: this.file.span(kw.start, dot.end),
          stub: name,
          gadget,
          renaming,
        });
        return;
      }
      case 'reduction': {
        this.expect('p', ':', '`:` and the source problem');
        const source = this.name('the source problem');
        this.expect('p', '->', '`->` and the target problem');
        block = {
          ...base,
          kind,
          span: name.span,
          source,
          target: this.name('the target problem'),
          depends: [],
          claims: [],
        };
        break;
      }
      case 'synthesis':
        this.expect('p', ':', '`:` and a problem name');
        block = {
          ...base,
          kind,
          span: name.span,
          problem: this.name('a problem name'),
          ports: [],
          inner: { ...SYNTHESIS_DEFAULTS.inner },
          use: [],
          ints: { ...SYNTHESIS_DEFAULTS.ints },
          maxFacts: SYNTHESIS_DEFAULTS.maxFacts,
          order: [...SYNTHESIS_DEFAULTS.order],
        };
        break;
      case 'generator':
        block = { ...base, kind, span: name.span };
        break;
      case 'test':
        this.expect('id', 'on', '`on` and a reduction name');
        block = {
          ...base,
          kind,
          span: name.span,
          reduction: this.name('a reduction name'),
          options: [],
        };
        break;
    }
    const open = this.expect('p', '{', '`{`');
    let close = matchBrace(this.file.masked, open.start);
    if (close < 0) {
      this.error(
        open.start,
        open.end,
        `\`{\` of ${kind} \`${block.name}\` is never closed`,
        block.name,
      );
      close = this.file.text.length;
    }
    block.span = this.file.span(kw.start, Math.min(close + 1, this.file.text.length));
    this.body(block, open.end, close);
    this.lx.pos = close + 1;
    this.out.blocks.push(block);
  }

  /** `for P in D, …` on a property. */
  private sweeps(): {
    param: string;
    domain: string;
    span: { file: string; start: number; end: number };
    ast?: Domain;
  }[] {
    const out: {
      param: string;
      domain: string;
      span: { file: string; start: number; end: number };
      ast?: Domain;
    }[] = [];
    if (!is(this.lx.peek(), 'id', 'for')) return out;
    this.lx.next();
    for (;;) {
      const p = this.name('a parameter name');
      this.expect('id', 'in', '`in` and a domain');
      const first = this.lx.peek();
      let end: number;
      if (is(first, 'p', '{')) {
        const close = matchBrace(this.file.masked, first.start);
        if (close < 0) throw new ParseError(first.start, first.end, 'unclosed `{` in a domain');
        end = close + 1;
        this.lx.pos = end;
      } else {
        end = first.start;
        for (;;) {
          const t = this.lx.peek();
          if (t.k === 'end' || is(t, 'p', ',') || is(t, 'p', '{')) break;
          end = this.lx.next().end;
        }
        if (end === first.start)
          throw new ParseError(first.start, first.end, 'expected a domain after `in`');
      }
      let ast: Domain | undefined;
      try {
        ast = parseDomain(this.file, first.start, end);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        this.error(e.start, e.end, e.message);
      }
      out.push({
        param: p.name,
        domain: this.file.text.slice(first.start, end),
        span: this.file.span(p.span.start, end),
        ...(ast ? { ast } : {}),
      });
      if (!is(this.lx.peek(), 'p', ',')) return out;
      this.lx.next();
    }
  }

  /** `with A -> B, …` on an implement statement. */
  private renaming(): {
    from: string;
    to: string;
    span: { file: string; start: number; end: number };
  }[] {
    const out: { from: string; to: string; span: { file: string; start: number; end: number } }[] =
      [];
    if (!is(this.lx.peek(), 'id', 'with')) return out;
    this.lx.next();
    for (;;) {
      const [from, s] = this.termUntil(['->']);
      this.expect('p', '->', '`->`');
      const [to, , e] = this.termUntil([',', '.']);
      out.push({ from, to, span: this.file.span(s, e) });
      if (!is(this.lx.peek(), 'p', ',')) return out;
      this.lx.next();
    }
  }

  /** Reads a ground term up to one of the stop tokens at parenthesis depth 0. */
  private termUntil(stops: string[]): [string, number, number] {
    const first = this.lx.peek();
    let depth = 0;
    let end = first.start;
    for (;;) {
      const t = this.lx.peek();
      if (t.k === 'end') break;
      if (depth === 0 && t.k === 'p' && stops.includes(t.v)) break;
      if (is(t, 'p', '(')) depth++;
      if (is(t, 'p', ')')) depth--;
      end = this.lx.next().end;
    }
    const text = this.file.text.slice(first.start, end);
    try {
      return [showTerm(parseTerm(text)), first.start, end];
    } catch (e) {
      if (!(e instanceof TermError)) throw e;
      throw new ParseError(
        first.start,
        Math.max(end, first.end),
        `expected a ground term: ${e.message}`,
      );
    }
  }

  /** Parses a block body: sub-blocks, layer statements, and a property's formula. */
  private body(block: Block, from: number, to: number) {
    const lx = new Lexer(this.file, from, to);
    const m = this.file.masked;
    for (;;) {
      const t = lx.peek();
      if (t.k === 'end') break;
      if (block.kind === 'property' && !(is(t, 'id', 'assuming') && is(lx.peek(1), 'p', '{'))) {
        this.formula(block, t.start, to);
        break;
      }
      if (t.k !== 'id') {
        this.error(
          t.start,
          t.end,
          `unexpected ${describe(t)}; expected a sub-block such as \`facts { … }\``,
          block.name,
        );
        lx.next();
        continue;
      }
      let name = t.v;
      let open = lx.peek(1);
      if (
        (t.v === 'forward' || t.v === 'backward') &&
        (is(open, 'id', 'concrete') || is(open, 'id', 'abstract'))
      ) {
        name = `${t.v} ${open.v}`;
        open = lx.peek(2);
      }
      if (is(open, 'p', '{')) {
        let close = matchBrace(m, open.start, to);
        if (close < 0) {
          this.error(
            open.start,
            open.end,
            `\`{\` of sub-block \`${name}\` is never closed`,
            block.name,
          );
          close = to;
        }
        block.subs.push({
          name,
          nameSpan: this.file.span(t.start, open.start),
          body: this.file.text.slice(open.end, close),
          masked: m.slice(open.end, close),
          bodyStart: open.end,
          file: this.file,
        });
        lx.pos = close + 1;
        continue;
      }
      // a layer statement, up to its full stop
      let dot = -1;
      let depth = 0;
      for (let k = t.start; k < to; k++) {
        const c = m[k];
        if (c === '{' || c === '(') depth++;
        else if (c === '}' || c === ')') depth--;
        else if (c === '.' && depth === 0 && m[k + 1] !== '.' && m[k - 1] !== '.') {
          dot = k;
          break;
        }
      }
      const end = dot < 0 ? to : dot;
      if (dot < 0) this.error(t.start, to, 'expected `.` at the end of the statement', block.name);
      const words: string[] = [];
      const toks: Tok[] = [];
      const sl = new Lexer(this.file, t.start, end);
      for (let w = sl.next(); w.k !== 'end'; w = sl.next()) {
        words.push(w.v);
        toks.push(w);
      }
      const stmt = {
        words,
        text: this.file.text.slice(t.start, end).trim(),
        span: this.file.span(t.start, end),
      };
      block.statements.push(stmt);
      this.layerStatement(block, stmt, toks);
      lx.pos = dot < 0 ? to : dot + 1;
    }
    this.declarations(block);
  }

  private formula(block: Extract<Block, { kind: 'property' }>, start: number, to: number) {
    const m = this.file.masked;
    let end = to;
    while (end > start && /\s/.test(m[end - 1]!)) end--;
    if (m[end - 1] !== '.') {
      this.error(start, end, 'the formula must end with a full stop', block.name);
      block.formula = { text: this.file.text.slice(start, end), span: this.file.span(start, end) };
      return;
    }
    let textEnd = end - 1;
    while (textEnd > start && /\s/.test(m[textEnd - 1]!)) textEnd--;
    block.formula = {
      text: this.file.text.slice(start, textEnd),
      span: this.file.span(start, textEnd),
    };
    try {
      block.formula.ast = parseFormula(this.file, start, textEnd);
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      this.error(e.start, e.end, e.message, block.name);
    }
  }

  private layerStatement(block: Block, stmt: LayerStatement, toks: Tok[]) {
    const err = (msg: string) => this.error(stmt.span.start, stmt.span.end, msg, block.name);
    const [w0, ...rest] = stmt.words;
    if (block.kind === 'gadget' && w0 === 'mode') {
      if (block.variant !== 'composite') return err('`mode` is only allowed in a composite gadget');
      if (rest.length !== 1 || !['both', 'abstract', 'concrete'].includes(rest[0]!)) {
        return err('expected `mode both.`, `mode abstract.` or `mode concrete.`');
      }
      if (block.statements.filter((s) => s.words[0] === 'mode').length > 1)
        return err('`mode` is given twice');
      block.mode = rest[0] as Gadget['mode'];
      return;
    }
    if (block.kind === 'test') {
      if (w0 === 'instances' && rest[0] === 'from') {
        if (block.instancesFrom) return err('`instances from` is given twice');
        const refs: Ref[] = [];
        let names = toks.slice(2);
        // M21: `instances from <generator> with c = v, … .`
        const withAt = names.findIndex((t) => is(t, 'id', 'with'));
        const withToks = withAt >= 0 ? names.slice(withAt + 1) : undefined;
        if (withAt >= 0) names = names.slice(0, withAt);
        // M21: `std:<name>`, a library generator, loaded without an include line
        if (names.length === 3 && is(names[0]!, 'id', 'std') && is(names[1]!, 'p', ':')) {
          const n = names[2]!;
          if (n.k !== 'id' || !NAME.test(n.v))
            return err(`expected a library generator after \`std:\`, found ${describe(n)}`);
          block.generatorStd = `std:${n.v}`;
          this.out.includes.push({
            target: `std:${n.v}`,
            span: this.file.span(names[0]!.start, n.end),
          });
          names = [n];
        }
        for (let k = 0; k < names.length; k++) {
          const n = names[k]!;
          if (k % 2 === 1) {
            if (!is(n, 'p', ',')) return err('expected `,` between instance names');
            continue;
          }
          if (n.k !== 'id' || !NAME.test(n.v))
            return err(`expected an instance or generator name, found ${describe(n)}`);
          refs.push({ name: n.v, span: this.file.span(n.start, n.end) });
        }
        if (refs.length === 0 || names.length % 2 === 0)
          return err('expected instance names or a generator after `instances from`');
        if (withToks) {
          if (refs.length !== 1) return err('`with` gives the constants of one generator');
          const consts: { name: string; value: number }[] = [];
          // c = v , c = v …  (a value may be negative)
          let k = 0;
          while (k < withToks.length) {
            const c = withToks[k];
            const eq = withToks[k + 1];
            let v = withToks[k + 2];
            let sign = 1;
            if (v && is(v, 'p', '-')) {
              sign = -1;
              v = withToks[k + 3];
              k++;
            }
            if (!c || c.k !== 'id' || !eq || !is(eq, 'p', '=') || !v || !/^[0-9]+$/.test(v.v))
              return err(
                'expected `with name = value, …` after the generator, with integer values',
              );
            if (consts.some((x) => x.name === c.v))
              return err(`the constant \`${c.v}\` is given twice`);
            consts.push({ name: c.v, value: sign * Number(v.v) });
            k += 3;
            if (k < withToks.length) {
              if (!is(withToks[k]!, 'p', ',')) return err('expected `,` between constants');
              k++;
              if (k >= withToks.length) return err('expected a constant after `,`');
            }
          }
          if (consts.length === 0) return err('expected constants after `with`');
          block.generatorConsts = consts;
        }
        block.instancesFrom = refs;
        return;
      }
      return this.testOption(block, stmt, err);
    }
    if (block.kind === 'reduction' && w0 === 'depends') return this.depends(block, stmt, toks, err);
    if (block.kind === 'reduction' && (w0 === 'parameter' || w0 === 'size'))
      return this.claim(block, stmt, err);
    if (block.kind === 'problem' && w0 === 'parameter') {
      if (block.parameter) return err('the parameter is declared twice');
      if (rest.length !== 1 || !/^[a-z][A-Za-z0-9_]*$/.test(rest[0]!))
        return err(
          'expected `parameter <predicate>.`, such as `parameter k.`, or a `parameter { … }` sub-block',
        );
      block.parameter = { kind: 'fact', pred: rest[0]!, span: stmt.span };
      return;
    }
    if (block.kind === 'instance' && w0 === 'expect') return this.knownAnswer(block, stmt, err);
    if (block.kind === 'synthesis') return this.synthesisStatement(block, stmt, toks, err);
    err(`unexpected statement \`${stmt.text}\`; expected a sub-block such as \`facts { … }\``);
  }

  /** The statements of a synthesis block (M17): `inner`, `use`, `ints`, `facts`, `minimise`. */
  private synthesisStatement(
    block: Extract<Block, { kind: 'synthesis' }>,
    stmt: LayerStatement,
    toks: Tok[],
    err: (m: string) => void,
  ) {
    const w = stmt.words;
    const given = block.statements.filter((s) => s.words[0] === w[0]).length > 1;
    if (given) return err(`\`${w[0]}\` is given twice`);
    const range = (from: number): { lo: number; hi: number } | undefined => {
      const rest = w.slice(from);
      if (rest.length === 1 && /^[0-9]+$/.test(rest[0]!))
        return { lo: Number(rest[0]), hi: Number(rest[0]) };
      if (
        rest.length === 3 &&
        /^[0-9]+$/.test(rest[0]!) &&
        rest[1] === '..' &&
        /^[0-9]+$/.test(rest[2]!)
      )
        return { lo: Number(rest[0]), hi: Number(rest[2]) };
      return undefined;
    };
    switch (w[0]) {
      case 'inner': {
        const r = range(1);
        if (!r || r.lo > r.hi) return err('expected `inner N.` or `inner A..B.` with A <= B');
        block.inner = { min: r.lo, max: r.hi };
        return;
      }
      case 'ints': {
        const neg = /^ints\s+(-?\d+)\s*\.\.\s*(-?\d+)$/.exec(stmt.text);
        if (!neg || Number(neg[1]) > Number(neg[2]))
          return err('expected `ints A..B.` with A <= B');
        block.ints = { lo: Number(neg[1]), hi: Number(neg[2]) };
        return;
      }
      case 'facts': {
        const r = range(1);
        if (!r || r.lo !== r.hi) return err('expected `facts N.`: at most N facts are added');
        block.maxFacts = r.hi;
        return;
      }
      case 'use': {
        const refs: Ref[] = [];
        const names = toks.slice(1);
        for (let k = 0; k < names.length; k++) {
          const n = names[k]!;
          if (k % 2 === 1) {
            if (!is(n, 'p', ',')) return err('expected `,` between predicate names');
            continue;
          }
          if (n.k !== 'id' || !NAME.test(n.v))
            return err(`expected a predicate name, found ${describe(n)}`);
          refs.push({ name: n.v, span: this.file.span(n.start, n.end) });
        }
        if (refs.length === 0 || names.length % 2 === 0)
          return err('expected predicate names after `use`');
        block.use = refs;
        return;
      }
      case 'minimise':
      case 'minimize': {
        const values = w.slice(1).filter((_, k) => k % 2 === 0);
        const ok =
          w
            .slice(1)
            .every((x, k) => (k % 2 === 1 ? x === ',' : x === 'elements' || x === 'facts')) &&
          values.length >= 1 &&
          new Set(values).size === values.length;
        if (!ok) return err('expected `minimise elements, facts.` or `minimise facts, elements.`');
        const order = values as ('elements' | 'facts')[];
        for (const m of ['elements', 'facts'] as const) if (!order.includes(m)) order.push(m);
        block.order = order;
        return;
      }
      default:
        return err(
          `unexpected statement \`${stmt.text}\` in a synthesis block; expected inner, use, ints, facts or minimise`,
        );
    }
  }

  /** `parameter <= <bound>.` or `size [facts|elements] <= <bound>.` in a reduction (M16). */
  private claim(
    block: Extract<Block, { kind: 'reduction' }>,
    stmt: LayerStatement,
    err: (m: string) => void,
  ) {
    const m = /^(parameter|size)(?:\s+(facts|elements))?\s*<=\s*([\s\S]*)$/.exec(stmt.text);
    if (!m)
      return err(
        'expected `parameter <= <bound>.` or `size <= <bound>.` (optionally `size facts` or `size elements`)',
      );
    const kind = m[1] as 'parameter' | 'size';
    if (kind === 'parameter' && m[2])
      return err('`parameter` takes no measure: write `parameter <= <bound>.`');
    const measure = (m[2] ?? 'facts') as 'facts' | 'elements';
    if (block.claims.some((c) => c.kind === kind && c.measure === measure))
      return err(`\`${kind}${kind === 'size' ? ` ${measure}` : ''} <= …\` is given twice`);
    const bound = m[3]!.trim();
    let ast: Bound | undefined;
    try {
      ast = parseBound(bound);
    } catch (e) {
      if (!(e instanceof BoundError)) throw e;
      err(e.message);
    }
    block.claims.push({
      kind,
      measure,
      bound,
      ...(ast ? { ast } : {}),
      text: stmt.text,
      span: stmt.span,
    });
  }

  /** `expect yes.`, `expect no.` or `expect count N.` in an instance (M14). */
  private knownAnswer(
    block: Extract<Block, { kind: 'instance' }>,
    stmt: LayerStatement,
    err: (m: string) => void,
  ) {
    const w = stmt.words;
    const known = block.expect ?? { spans: [] };
    if (w.length === 2 && (w[1] === 'yes' || w[1] === 'no')) {
      if (known.answer)
        return err('the answer is given twice; write one `expect yes.` or `expect no.`');
      if (w[1] === 'no' && known.count !== undefined && known.count > 0)
        return err(`\`expect no.\` contradicts \`expect count ${known.count}.\``);
      if (w[1] === 'yes' && known.count === 0)
        return err('`expect yes.` contradicts `expect count 0.`');
      known.answer = w[1];
      known.spans.push(stmt.span);
      block.expect = known;
      return;
    }
    if (w.length === 3 && w[1] === 'count' && /^[0-9]+$/.test(w[2]!)) {
      if (known.count !== undefined) return err('`expect count` is given twice');
      const n = Number(w[2]);
      if (known.answer === 'no' && n > 0)
        return err(`\`expect count ${n}.\` contradicts \`expect no.\``);
      if (known.answer === 'yes' && n === 0)
        return err('`expect count 0.` contradicts `expect yes.`');
      known.count = n;
      known.spans.push(stmt.span);
      block.expect = known;
      return;
    }
    err('expected `expect yes.`, `expect no.` or `expect count N.` with a number N');
  }

  /** `depends p, q on r, s.` or `depends p on nothing.` in a reduction. */
  private depends(
    block: Extract<Block, { kind: 'reduction' }>,
    stmt: LayerStatement,
    toks: Tok[],
    err: (m: string) => void,
  ) {
    const on = toks.findIndex((t, k) => k > 0 && is(t, 'id', 'on'));
    if (on < 0) return err('expected `depends <target predicates> on <source predicates>.`');
    const list = (ts: Tok[], what: string, allowNothing: boolean): Ref[] | undefined => {
      if (allowNothing && ts.length === 1 && is(ts[0]!, 'id', 'nothing')) return [];
      const refs: Ref[] = [];
      for (let k = 0; k < ts.length; k++) {
        const t = ts[k]!;
        if (k % 2 === 1) {
          if (!is(t, 'p', ',')) {
            err(`expected \`,\` between ${what}`);
            return undefined;
          }
          continue;
        }
        if (t.k !== 'id' || !/^[a-z][A-Za-z0-9_]*$/.test(t.v)) {
          err(`expected a predicate name among the ${what}, found ${describe(t)}`);
          return undefined;
        }
        refs.push({ name: t.v, span: this.file.span(t.start, t.end) });
      }
      if (refs.length === 0 || ts.length % 2 === 0) {
        err(
          `expected ${what}${allowNothing ? ', or `nothing`,' : ''} ${allowNothing ? 'after `on`' : 'after `depends`'}`,
        );
        return undefined;
      }
      return refs;
    };
    const targets = list(toks.slice(1, on), 'target predicates', false);
    if (!targets) return;
    const sources = list(toks.slice(on + 1), 'source predicates', true);
    if (!sources) return;
    block.depends.push({ targets, sources, text: stmt.text, span: stmt.span });
  }

  private testOption(
    block: Extract<Block, { kind: 'test' }>,
    stmt: LayerStatement,
    err: (m: string) => void,
  ) {
    const w = stmt.words;
    const int = (s: string | undefined) => s !== undefined && /^[0-9]+$/.test(s);
    const name = w[0]!;
    const ok = (() => {
      switch (name) {
        case 'limit':
        case 'timeout':
          return w.length === 2 && int(w[1]);
        case 'witnesses':
          return w.length === 2 && (int(w[1]) || w[1] === 'all');
        case 'sample':
          return w.length === 4 && int(w[1]) && w[2] === 'seed' && int(w[3]);
        case 'expect': {
          // `expect E, E, ….`: values separated by commas
          if (w.length < 2 || w.length % 2 === 1) return false;
          const values = w.filter((_, k) => k % 2 === 1);
          if (w.some((x, k) => k > 0 && k % 2 === 0 && x !== ',')) return false;
          if (!values.every((v) => (EXPECT_VALUES as readonly string[]).includes(v))) return false;
          const problem = expectProblem(values);
          if (problem) {
            err(problem);
            return null;
          }
          return true;
        }
        case 'mode':
          return w.length === 2 && ['concrete', 'abstract', 'both'].includes(w[1]!);
        case 'balance':
          return w.length === 1;
        case 'up':
          return w.length === 3 && w[1] === 'to' && w[2] === 'renaming';
        default:
          return undefined;
      }
    })();
    if (ok === undefined) {
      return err(
        `unknown test option \`${name}\`; expected instances, limit, sample, timeout, expect, mode, witnesses, balance or up to renaming`,
      );
    }
    if (ok === null) return;
    if (!ok) return err(`malformed option \`${stmt.text}.\``);
    const key = name === 'up' ? 'renaming' : name;
    if (block.options.some((o) => o.name === key))
      return err(`option \`${stmt.text}\` is given twice`);
    const option: TestOption = {
      // `up to renaming.` is stored as the option `renaming`
      name: name === 'up' ? 'renaming' : name,
      args:
        name === 'up'
          ? []
          : name === 'sample'
            ? [w[1]!, w[3]!]
            : name === 'expect'
              ? w.filter((_, k) => k % 2 === 1)
              : w.slice(1),
      span: stmt.span,
    };
    block.options.push(option);
  }

  /** Parses the declaration sub-blocks: sorts, signatures, params, ports and tables. */
  private declarations(block: Block) {
    if (block.kind === 'problem') this.problemDecls(block);
    if (block.kind === 'contract') {
      const table = block.subs.find((s) => s.name === 'table');
      if (table) block.table = this.table(block, table);
    }
    if (block.kind === 'synthesis') this.ports(block);
    if (block.kind === 'gadget') {
      const params = block.subs.find((s) => s.name === 'params');
      if (params) {
        for (const st of this.statements(block, params)) {
          const m = /^([a-z][A-Za-z0-9_]*)\s*=\s*(-?[0-9]+)$/.exec(st.masked);
          if (!m) {
            st.error('expected a parameter with an integer default, such as `w = 3.`');
            continue;
          }
          if (block.params.some((p) => p.name === m[1]))
            st.error(`parameter \`${m[1]}\` is declared twice`);
          else block.params.push({ name: m[1]!, value: Number(m[2]), span: st.span });
        }
      }
      this.ports(block);
    }
  }

  /** The `ports` sub-block of a gadget or a synthesis block. */
  private ports(block: Gadget | Extract<Block, { kind: 'synthesis' }>) {
    const ports = block.subs.find((s) => s.name === 'ports');
    if (ports) {
      for (const st of this.statements(block, ports)) {
        let terms: Term[];
        try {
          terms = parseTermPool(st.text);
        } catch (e) {
          if (!(e instanceof TermError)) throw e;
          st.error(`a port must be a ground term: ${e.message}`);
          continue;
        }
        for (const term of terms) {
          if (containsString(term)) {
            st.error('port names cannot contain strings');
            continue;
          }
          const key = showTerm(term);
          if (block.ports.some((p) => p.key === key)) st.error(`port \`${key}\` is declared twice`);
          else block.ports.push({ term, key, span: st.span });
        }
      }
    }
  }

  private problemDecls(block: Problem) {
    const param = block.subs.find((s) => s.name === 'parameter');
    if (param && !block.parameter) block.parameter = { kind: 'rules', span: param.nameSpan };
    const sorts = block.subs.find((s) => s.name === 'sorts');
    if (sorts) {
      for (const st of this.statements(block, sorts)) {
        if (st.masked.includes('"')) {
          st.error('sort values cannot be strings');
          continue;
        }
        const m = /^([a-z][A-Za-z0-9_]*)\s*=\s*\{([\s\S]*)\}$/.exec(st.masked);
        if (!m) {
          st.error('expected a sort declaration such as `color = {r, g, b}.`');
          continue;
        }
        const name = m[1]!;
        if ((BUILTIN_SORTS as readonly string[]).includes(name)) {
          st.error(`\`${name}\` is a built-in sort and cannot be redeclared`);
          continue;
        }
        if (block.sorts.has(name)) {
          st.error(`sort \`${name}\` is declared twice`);
          continue;
        }
        const values: Term[] = [];
        const inner = m[2]!;
        if (inner.trim() !== '') {
          for (const [a, b] of splitTopLevel(inner, ',')) {
            try {
              const v = parseTerm(inner.slice(a, b));
              if (values.some((x) => showTerm(x) === showTerm(v)))
                st.error(`value \`${showTerm(v)}\` is listed twice`);
              else values.push(v);
            } catch (e) {
              if (!(e instanceof TermError)) throw e;
              st.error(`a sort value must be a ground term: ${e.message}`);
            }
          }
        }
        block.sorts.set(name, values);
      }
    }
    for (const [subName, target] of [
      ['instance', block.instanceSig],
      ['witness', block.witnessSig],
    ] as const) {
      const sub = block.subs.find((s) => s.name === subName);
      if (!sub) continue;
      for (const st of this.statements(block, sub)) {
        let t: Term;
        try {
          t = parseTerm(st.text);
        } catch (e) {
          if (!(e instanceof TermError)) throw e;
          st.error(`expected a predicate declaration such as \`edge(elem, elem).\`: ${e.message}`);
          continue;
        }
        if (
          t.t !== 'fun' ||
          t.name === '' ||
          t.neg ||
          !t.args.every((a) => a.t === 'fun' && a.args.length === 0)
        ) {
          st.error('expected a predicate declaration such as `edge(elem, elem).`');
          continue;
        }
        const args = t.args.map((a) => (a as { name: string }).name);
        const unknown = args.find(
          (a) => !(BUILTIN_SORTS as readonly string[]).includes(a) && !block.sorts.has(a),
        );
        if (unknown) {
          st.error(`unknown sort \`${unknown}\`; use elem, int or a sort declared in \`sorts\``);
          continue;
        }
        const all = [...block.instanceSig, ...block.witnessSig];
        if (all.some((p) => p.name === t.name && p.args.length === args.length)) {
          st.error(`predicate \`${t.name}/${args.length}\` is declared twice`);
          continue;
        }
        const decl: PredDecl = { name: t.name, args, span: st.span };
        target.push(decl);
      }
    }
  }

  /**
   * A `table` body (spec §3): one interface state per statement, as a
   * whitespace-separated list of ground `state/2` and `summary/2` atoms;
   * `empty.` is the state with no atoms.
   */
  private table(block: Block, sub: SubBlock): string[][] {
    const rows: string[][] = [];
    const seen = new Set<string>();
    for (const st of this.statements(block, sub)) {
      if (st.masked === 'empty') {
        if (seen.has('')) st.error('the state `empty` is listed twice');
        seen.add('');
        rows.push([]);
        continue;
      }
      // split at top-level whitespace
      const atoms: Term[] = [];
      let ok = true;
      for (const [a, b] of splitTopLevel(st.masked.replace(/\s/g, ' '), ' ')) {
        const text = st.text.slice(a, b).trim();
        if (text === '') continue;
        let t: Term;
        try {
          t = parseTerm(text);
        } catch (e) {
          if (!(e instanceof TermError)) throw e;
          st.error(`expected ground interface atoms such as \`state(a,tt)\`: ${e.message}`);
          ok = false;
          break;
        }
        if (
          t.t !== 'fun' ||
          t.neg ||
          t.args.length !== 2 ||
          (t.name !== 'state' && t.name !== 'summary')
        ) {
          st.error(
            `\`${showTerm(t)}\` is not an interface atom; a table row lists \`state/2\` and \`summary/2\` atoms, or is \`empty.\``,
          );
          ok = false;
          break;
        }
        if (containsString(t)) {
          st.error('interface atoms in a table cannot contain strings');
          ok = false;
          break;
        }
        atoms.push(t);
      }
      if (!ok) continue;
      atoms.sort(compareTerms);
      const row = atoms.map(showTerm).filter((x, k, all) => k === 0 || all[k - 1] !== x);
      const key = row.join(' ');
      if (seen.has(key)) {
        st.error(`this state is listed twice`);
        continue;
      }
      seen.add(key);
      rows.push(row);
    }
    return rows;
  }

  /** The statements of a declaration sub-block, with an error reporter each. */
  private statements(block: Block, sub: SubBlock) {
    const stmts = splitStatements(sub.body, sub.masked);
    sub.statements = stmts;
    return stmts.map((st) => {
      const start = sub.bodyStart + st.start;
      const end = sub.bodyStart + st.start + st.text.length;
      if (!st.terminated)
        this.error(start, end, 'expected `.` at the end of the statement', block.name);
      return {
        text: st.text.trim(),
        masked: sub.masked.slice(st.start, st.start + st.text.length).trim(),
        span: this.file.span(start, end),
        error: (msg: string) => this.error(start, end, msg, block.name),
      };
    });
  }
}

function describe(t: Tok): string {
  return t.k === 'end' ? 'the end of the input' : `\`${t.v}\``;
}

/** The name of an `implement` statement in reports and tabs: `<stub> by <gadget>`. */
export function implementName(stub: string, gadget: string): string {
  return `${stub} by ${gadget}`;
}
