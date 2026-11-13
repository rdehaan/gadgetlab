import { describe, expect, it } from 'vitest';
import { byteColToCharCol, matchBrace, maskTrivia, SourceFile, splitTopLevel } from '../src/index';

describe('maskTrivia', () => {
  it('blanks comments, string contents and scripts, keeping offsets and newlines', () => {
    const text =
      'a { % } comment\nb("}{.") %* x\n} *% c }\n#script (lua)\nfunction f() return "}" end\n#end.\n}';
    const { masked, problems } = maskTrivia(text);
    expect(problems).toEqual([]);
    expect(masked).toHaveLength(text.length);
    expect(masked.split('\n').length).toBe(text.split('\n').length);
    expect(masked).not.toMatch(/comment|x|function/);
    expect(masked).toContain('b("   ")');
    expect(masked).toContain('#script (lua)');
    expect(masked).toContain('#end.');
    // only the real braces remain: `{` matches the `}` after the block comment
    expect(masked.match(/[{}]/g)).toEqual(['{', '}', '}']);
    expect(matchBrace(masked, masked.indexOf('{'))).toBe(text.indexOf(' c }') + 3);
  });

  it('handles escaped quotes in strings', () => {
    const { masked } = maskTrivia('p("a\\"}"). }');
    expect(masked).toBe('p("    "). }');
  });

  it('reports unterminated comments, strings and scripts', () => {
    expect(maskTrivia('a %* b').problems[0]!.message).toMatch(/block comment/);
    expect(maskTrivia('p("ab').problems[0]!.message).toMatch(/string/);
    expect(maskTrivia('#script (lua) x').problems[0]!.message).toMatch(/#end/);
  });
});

describe('SourceFile', () => {
  it('maps offsets to 1-based lines and columns, after normalising newlines', () => {
    const f = new SourceFile('x.gdg', 'ab\r\ncd\nef');
    expect(f.text).toBe('ab\ncd\nef');
    expect(f.position(0)).toEqual({ line: 1, col: 1 });
    expect(f.position(4)).toEqual({ line: 2, col: 2 });
    expect(f.position(6)).toEqual({ line: 3, col: 1 });
  });
});

describe('helpers', () => {
  it('converts clingo byte columns to character columns', () => {
    expect(byteColToCharCol('abc', 3)).toBe(3);
    expect(byteColToCharCol('é x', 4)).toBe(3); // é is two bytes
  });

  it('splits at top-level separators only', () => {
    const s = 'a(b;c);d{e;f};g';
    expect(splitTopLevel(s, ';').map(([a, b]) => s.slice(a, b))).toEqual(['a(b;c)', 'd{e;f}', 'g']);
  });
});
