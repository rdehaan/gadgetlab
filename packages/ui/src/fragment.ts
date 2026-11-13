// The URL fragment holds `key=value` pairs separated by `&` (spec §8,
// "Deep links"): `p` carries a shared project (milestone 8), `help` opens a
// help page, and the bare key `playground` opens the milestone-0 playground.

export function readFragment(hash = location.hash): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of hash.replace(/^#/, '').split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = decodeURIComponent(eq < 0 ? part : part.slice(0, eq));
    const value = eq < 0 ? '' : decodeURIComponent(part.slice(eq + 1));
    out.set(key, value);
  }
  return out;
}

export function writeFragment(map: Map<string, string>): string {
  const parts = [...map].map(([k, v]) =>
    v === ''
      ? encodeURIComponent(k)
      : `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%2F/g, '/')}`,
  );
  return parts.length ? `#${parts.join('&')}` : '';
}

/** Sets or removes one key of the fragment without adding a history entry. */
export function setFragmentKey(key: string, value: string | undefined): void {
  const map = readFragment();
  if (value === undefined) map.delete(key);
  else map.set(key, value);
  const hash = writeFragment(map);
  history.replaceState(null, '', hash || location.pathname + location.search);
}
