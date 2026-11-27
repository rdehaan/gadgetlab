// The Share dialog (spec §10, "Sharing"): a link that carries the project in
// its fragment. The codec and the length limits are core's.
import { useEffect, useState } from 'react';
import {
  encodeShare,
  SHARE_REFUSE_LENGTH,
  SHARE_WARN_LENGTH,
  shareVerdict,
  type ShareVerdict,
} from '@gadgetlab/core';
import { Dialog } from './Dialog';
import { log, openHelp, setDialog, useWb } from './store';

export function ShareDialog() {
  const text = useWb((s) => s.text);
  const includes = useWb((s) => s.includes);
  const origin = useWb((s) => s.origin);
  const [link, setLink] = useState<{ url: string; length: number; verdict: ShareVerdict } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    void encodeShare(text).then((data) => {
      if (!live) return;
      const base = new URL('./', location.href);
      setLink({
        url: `${base.origin}${base.pathname}#p=${data}`,
        length: data.length,
        verdict: shareVerdict(data.length),
      });
    });
    return () => {
      live = false;
    };
  }, [text]);

  // includes that the receiver's copy cannot resolve by itself
  const local = includes.filter((i) => !/^https:\/\//i.test(i.path) && i.source !== 'bundled');
  const n = (k: number) => k.toLocaleString('en-GB');
  return (
    <Dialog label="Share" onClose={() => setDialog(null)}>
      <h2>Share a link</h2>
      <p className="muted small">
        The link holds the whole project text, compressed. Nothing is uploaded: whoever opens the
        link gets a copy of their own.{' '}
        <button className="wb-link" onClick={() => openHelp('guide/sharing')}>
          More about sharing
        </button>
      </p>
      {link === null ? (
        <p className="muted small">Preparing the link…</p>
      ) : link.verdict === 'refuse' ? (
        <p className="wb-alert" role="alert" data-testid="share-refused">
          This project is too large for a link: {n(link.length)} characters, and the limit is{' '}
          {n(SHARE_REFUSE_LENGTH)}. Save the file and host it instead, then share{' '}
          <code>?src=&lt;its https URL&gt;</code>.
        </p>
      ) : (
        <>
          <textarea
            className="wb-share-link"
            readOnly
            rows={Math.min(4, Math.max(1, Math.ceil(link.url.length / 70)))}
            aria-label="Share link"
            data-testid="share-link"
            value={link.url}
            onFocus={(e) => e.target.select()}
          />
          <p className="small" data-testid="share-length">
            {n(link.length)} characters.
            {link.verdict === 'warn' && (
              <span className="wb-warn" role="status">
                {' '}
                Links above {n(SHARE_WARN_LENGTH)} characters are cut off by some mail and chat
                programs. Consider hosting the file and sharing <code>?src=&lt;url&gt;</code>.
              </span>
            )}
          </p>
          <div className="row">
            <button
              className="primary"
              data-autofocus
              data-testid="share-copy"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(link.url)
                  .then(() => {
                    setCopied(true);
                    log('Copied the share link');
                  })
                  .catch(() =>
                    log('The browser did not allow copying; select the link and copy it', 'error'),
                  );
              }}
            >
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <button onClick={() => setDialog(null)}>Close</button>
          </div>
        </>
      )}
      {local.length > 0 && (
        <p className="small wb-warn" data-testid="share-includes">
          The link does not carry the included file{local.length === 1 ? '' : 's'}{' '}
          {local.map((i, k) => (
            <span key={i.path}>
              {k > 0 ? ', ' : ''}
              <code>{i.path}</code>
            </span>
          ))}
          . Include {local.length === 1 ? 'it' : 'them'} by https URL, or share the hosted file
          {origin ? (
            <>
              : <code>?src={origin}</code>
            </>
          ) : (
            ''
          )}
          .
        </p>
      )}
    </Dialog>
  );
}
