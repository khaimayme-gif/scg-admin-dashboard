import { useEffect, useState } from 'react';

interface Info { name: string; mime: string; size: number }

// The public page behind a share link from Assets: the picture (or PDF) with a Download button.
// No login, no admin menu.
export default function ShareView() {
  const token = window.location.pathname.split('/').filter(Boolean)[1] ?? '';
  const [info, setInfo] = useState<Info | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'gone'>('loading');

  useEffect(() => {
    document.title = 'So Chic Gifts';
    fetch(`/api/public/asset/${encodeURIComponent(token)}?info=1`)
      .then(async (res) => {
        if (!res.ok) { setState('gone'); return; }
        setInfo(await res.json());
        setState('ok');
      })
      .catch(() => setState('gone'));
  }, [token]);

  const src = `/api/public/asset/${encodeURIComponent(token)}`;

  return (
    <div className="share-page">
      <div className="share-card">
        <div className="share-brand">So Chic Gifts</div>
        {state === 'loading' && <p className="share-note">Loading…</p>}
        {state === 'gone' && <p className="share-note">This link is not available anymore.</p>}
        {state === 'ok' && info && (
          <>
            {info.mime === 'application/pdf' ? (
              <iframe className="share-pdf" src={src} title={info.name} />
            ) : (
              <img className="share-image" src={src} alt={info.name} />
            )}
            <div className="share-name">{info.name}</div>
            <a className="share-download" href={`${src}?download=1`}>Download</a>
          </>
        )}
      </div>
    </div>
  );
}
