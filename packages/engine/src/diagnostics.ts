import type { Diagnostic } from './api';

// `-:2:7-9: error: …`, `-:2:7-3:4: info: …`, or `<string>:2:7-9: …`
const POSITIONED = /^[^\n]*?:(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?: (error|warning|info): ([\s\S]*)$/;
// `*** ERROR: (clingo): parsing failed`, `*** Info : …`, `*** Warn : …`
const GLOBAL = /^\*\*\* (ERROR|Warn|Info)\s*:\s*(?:\([^)]*\):\s*)?([\s\S]*)$/;

/**
 * Parses clingo's stderr text into diagnostics. Messages are separated by
 * blank lines; a message's continuation lines are kept in its text.
 * `fallback` is the severity of a message whose kind cannot be recognised.
 */
export function parseDiagnostics(text: string, fallback: Diagnostic['severity']): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const msg = block.trim();
    if (!msg) continue;
    const p = POSITIONED.exec(msg);
    if (p) {
      const line = Number(p[1]);
      out.push({
        severity: p[5] as Diagnostic['severity'],
        message: p[6]!.replace(/\n\s+/g, ' ').trim(),
        line,
        col: Number(p[2]),
        endLine: p[3] ? Number(p[3]) : line,
        endCol: p[4] ? Number(p[4]) : Number(p[2]),
      });
      continue;
    }
    const g = GLOBAL.exec(msg);
    if (g) {
      const severity = g[1] === 'ERROR' ? 'error' : g[1] === 'Warn' ? 'warning' : 'info';
      out.push({ severity, message: g[2]!.trim() });
      continue;
    }
    out.push({ severity: fallback, message: msg });
  }
  // clingo ends a failed parse with a summary line; drop it when positions exist
  const positioned = out.some((d) => d.severity === 'error' && d.line !== undefined);
  return positioned ? out.filter((d) => d.line !== undefined || d.message !== 'parsing failed') : out;
}
