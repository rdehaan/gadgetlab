import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  decodeShare,
  encodeShare,
  SHARE_REFUSE_LENGTH,
  SHARE_WARN_LENGTH,
  shareVerdict,
} from '../src/index';

const example = readFileSync(
  new URL('../../../examples/sat3_to_col3.gdg', import.meta.url),
  'utf8',
);

describe('share links', () => {
  it('round-trips a project, including non-ASCII text', async () => {
    for (const text of ['', 'gadgetlab 1\n', example, 'gadgetlab 1\n% ∀∃ — é\n']) {
      const data = await encodeShare(text);
      expect(data).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(await decodeShare(data)).toBe(text);
    }
  });

  it('compresses the worked example below the warning length', async () => {
    const data = await encodeShare(example);
    expect(data.length).toBeLessThan(example.length);
    expect(shareVerdict(data.length)).toBe('ok');
  });

  it('warns above 8,000 characters and refuses above 100,000', () => {
    expect(SHARE_WARN_LENGTH).toBe(8000);
    expect(SHARE_REFUSE_LENGTH).toBe(100000);
    expect(shareVerdict(8000)).toBe('ok');
    expect(shareVerdict(8001)).toBe('warn');
    expect(shareVerdict(100000)).toBe('warn');
    expect(shareVerdict(100001)).toBe('refuse');
  });

  it('rejects data that is not a shared project', async () => {
    await expect(decodeShare('not base64!')).rejects.toThrow(/share link/);
    await expect(decodeShare('AAAA')).rejects.toThrow(/share link/);
  });

  it('refuses to inflate a link above the length limit', async () => {
    await expect(decodeShare('A'.repeat(SHARE_REFUSE_LENGTH + 1))).rejects.toThrow(/too long/);
  });
});
