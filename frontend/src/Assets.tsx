import { useCallback, useEffect, useState } from 'react';
import { apiFetch, apiJson, jsonBody } from './api';
import { lockedCountryOf, useRole } from './role';

interface Folder { id: number; name: string; visibility: string }
interface FileItem { id: number; name: string; mime: string; size: number; visibility: string; created: string; share_token: string | null; has_preview: boolean }
interface Listing { folder: Folder | null; path: { id: number; name: string }[]; folders: Folder[]; files: FileItem[] }

const MAX_UPLOAD = 2_800_000; // bytes before the browser starts shrinking a picture
const VIS_LABEL: Record<string, string> = { all: 'Everyone', thailand: 'Thailand only', japan: 'Japan only' };

const sizeText = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

const readDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(blob);
  });

// A picture over the size limit is shrunk (and saved as JPEG) until it fits. Anything under the
// limit is uploaded exactly as it is, so logos keep their quality and transparency.
async function prepare(file: File): Promise<{ name: string; dataUrl: string } | { error: string }> {
  if (file.type === 'application/pdf') {
    return file.size > MAX_UPLOAD ? { error: `${file.name}: PDFs can be about 3 MB at most.` } : { name: file.name, dataUrl: await readDataUrl(file) };
  }
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return { error: `${file.name}: only pictures and PDFs can be uploaded.` };
  if (file.size <= MAX_UPLOAD) return { name: file.name, dataUrl: await readDataUrl(file) };
  if (file.type === 'image/gif') return { error: `${file.name}: that GIF is too big (about 3 MB at most).` };
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('bad image'));
    i.src = URL.createObjectURL(file);
  }).catch(() => null);
  if (!img) return { error: `${file.name}: could not read that picture.` };
  for (const side of [2400, 1800, 1400, 1000]) {
    const scale = Math.min(1, side / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
    if (blob && blob.size <= MAX_UPLOAD) return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', dataUrl: await readDataUrl(blob) };
  }
  return { error: `${file.name}: could not shrink that picture enough.` };
}

// A small JPEG copy of a picture (about 250 KB at most), used for the preview picture when its
// share link is pasted into a chat. Chat apps skip preview pictures that are too big.
async function makePreview(source: Blob): Promise<string | null> {
  const url = URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('bad image'));
      i.src = url;
    });
    for (const side of [1200, 900, 700]) {
      const scale = Math.min(1, side / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const q of [0.82, 0.7, 0.55]) {
        const out = canvas.toDataURL('image/jpeg', q);
        if (out.length <= 380_000) return out;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function Assets() {
  const locked = lockedCountryOf(useRole());
  const visOptions = locked ? ['all', locked.toLowerCase()] : ['all', 'thailand', 'japan'];
  const [folderId, setFolderId] = useState<number | null>(null);
  const [data, setData] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [newVis, setNewVis] = useState('all');

  const load = useCallback(async (id: number | null) => {
    try {
      setData(await apiJson<Listing>(id ? `/assets?folder=${id}` : '/assets'));
      setError('');
    } catch {
      setError('Could not load Assets.');
      if (id !== null) setFolderId(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(folderId); }, [load, folderId]);

  // New things start with the folder's own visibility, if the person may use it.
  useEffect(() => {
    const v = data?.folder?.visibility;
    setNewVis(v && visOptions.includes(v) ? v : 'all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.folder?.id]);

  const call = async (path: string, init: RequestInit, failMsg: string) => {
    try {
      const res = await apiFetch(path, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || failMsg); return false; }
      setError('');
      return true;
    } catch {
      return false;
    }
  };

  const newFolder = async () => {
    const name = window.prompt('Folder name');
    if (!name?.trim()) return;
    if (await call('/assets/folder', jsonBody({ name, parentId: folderId, visibility: newVis }), 'Could not create the folder.')) load(folderId);
  };

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const problems: string[] = [];
    for (const file of Array.from(files)) {
      setBusy(`Uploading ${file.name}…`);
      const prepared = await prepare(file).catch(() => ({ error: `${file.name}: could not read the file.` }));
      if ('error' in prepared) { problems.push(prepared.error); continue; }
      try {
        const previewUrl = file.type.startsWith('image/') ? await makePreview(file) : null;
        const res = await apiFetch('/assets/upload', jsonBody({ folderId, name: prepared.name, dataUrl: prepared.dataUrl, visibility: newVis, previewUrl }));
        if (!res.ok) problems.push(`${file.name}: ${(await res.json().catch(() => ({}))).error || 'upload failed.'}`);
      } catch {
        problems.push(`${file.name}: upload failed.`);
      }
    }
    setBusy('');
    setError(problems.join(' '));
    load(folderId);
  };

  const rename = async (kind: 'folder' | 'file', id: number, current: string) => {
    const name = window.prompt('New name', current);
    if (!name?.trim() || name.trim() === current) return;
    if (await call('/assets/update', jsonBody({ kind, id, name }), 'Could not rename.')) load(folderId);
  };

  const setVisibility = async (kind: 'folder' | 'file', id: number, visibility: string) => {
    if (await call('/assets/update', jsonBody({ kind, id, visibility }), 'Could not change who sees it.')) load(folderId);
  };

  const remove = async (kind: 'folder' | 'file', id: number, name: string) => {
    if (!window.confirm(`Delete "${name}"? This cannot be undone.`)) return;
    if (await call(`/assets/delete/${kind}/${id}`, { method: 'DELETE' }, 'Could not delete.')) load(folderId);
  };

  const linkFor = (token: string) => `${window.location.origin}/s/${token}`;

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Link copied. Anyone with it can open and download this file.');
    } catch {
      window.prompt('Copy this link', text);
    }
  };

  // Turns the public link on (and copies it) or off. Off makes the old link stop working.
  const share = async (f: FileItem, enabled: boolean) => {
    if (!enabled && !window.confirm(`Stop sharing "${f.name}"? The link will stop working.`)) return;
    try {
      // Pictures uploaded before link previews existed get their small preview copy now.
      if (enabled && f.mime.startsWith('image/') && !f.has_preview) {
        const original = await apiFetch(`/assets/file/${f.id}`);
        const dataUrl = original.ok ? await makePreview(await original.blob()) : null;
        if (dataUrl) await apiFetch('/assets/preview', jsonBody({ id: f.id, dataUrl }));
      }
      const res = await apiFetch('/assets/share', jsonBody({ id: f.id, enabled }));
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || 'Could not change sharing.'); return; }
      setError('');
      if (enabled && body.shareToken) await copy(linkFor(body.shareToken));
      else setNotice('Sharing is off. The old link no longer works.');
      load(folderId);
    } catch {
      // a 401 has already sent us back to login
    }
  };

  const VisPicker = ({ kind, id, value }: { kind: 'folder' | 'file'; id: number; value: string }) => (
    <select className="item-input assets-vis" value={value} onChange={(e) => setVisibility(kind, id, e.target.value)} aria-label="Who can see this">
      {(visOptions.includes(value) ? visOptions : [value, ...visOptions]).map((v) => (<option key={v} value={v} disabled={!visOptions.includes(v)}>{VIS_LABEL[v]}</option>))}
    </select>
  );

  return (
    <div className="page">
      <header className="page-header page-header-row">
        <div>
          <h1>Assets</h1>
          <p className="page-subtitle">Logos, notes for customers, payment details and other pictures or PDFs, ready to download.</p>
        </div>
        <div className="orders-head-actions">
          <select className="item-input assets-vis" value={newVis} onChange={(e) => setNewVis(e.target.value)} aria-label="New items are visible to">
            {visOptions.map((v) => (<option key={v} value={v}>New items: {VIS_LABEL[v]}</option>))}
          </select>
          <button className="add-item-btn" onClick={newFolder}>New folder</button>
          <label className="new-order-btn assets-upload">
            Upload
            <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} hidden />
          </label>
        </div>
      </header>

      <nav className="assets-crumbs" aria-label="Folder path">
        <button className="assets-crumb" onClick={() => setFolderId(null)} disabled={folderId === null}>Assets</button>
        {data?.path.map((p) => (
          <span key={p.id}>
            <span className="assets-sep">/</span>
            <button className="assets-crumb" onClick={() => setFolderId(p.id)} disabled={p.id === folderId}>{p.name}</button>
          </span>
        ))}
      </nav>

      {busy && <p className="stat-sub">{busy}</p>}
      {notice && <p className="stat-sub">{notice}</p>}
      {error && <p className="error-text">{error}</p>}

      {loading ? (
        <p className="empty-state">Loading…</p>
      ) : !data || (data.folders.length === 0 && data.files.length === 0) ? (
        <p className="empty-state">Nothing here yet. Use Upload to add pictures or PDFs, or New folder to organise them.</p>
      ) : (
        <div className="assets-grid">
          {data.folders.map((f) => (
            <div className="assets-card" key={`d${f.id}`}>
              <button className="assets-thumb assets-folder" onClick={() => setFolderId(f.id)} aria-label={`Open ${f.name}`}>📁</button>
              <div className="assets-name" title={f.name}>{f.name}</div>
              <div className="assets-actions">
                <VisPicker kind="folder" id={f.id} value={f.visibility} />
                <button className="assets-link" onClick={() => rename('folder', f.id, f.name)}>Rename</button>
                <button className="assets-link danger-link" onClick={() => remove('folder', f.id, f.name)}>Delete</button>
              </div>
            </div>
          ))}
          {data.files.map((f) => (
            <div className="assets-card" key={`f${f.id}`}>
              <a className="assets-thumb" href={`/api/assets/file/${f.id}`} target="_blank" rel="noreferrer" aria-label={`Open ${f.name}`}>
                {f.mime === 'application/pdf' ? <span className="assets-pdf">PDF</span> : <img src={`/api/assets/file/${f.id}`} alt={f.name} loading="lazy" />}
              </a>
              <div className="assets-name" title={f.name}>{f.name}</div>
              <div className="cell-sub">{sizeText(f.size)} · {f.created}{f.share_token ? ' · 🔗 shared' : ''}</div>
              <div className="assets-actions">
                <a className="add-item-btn assets-download" href={`/api/assets/file/${f.id}?download=1`}>Download</a>
                {f.share_token ? (
                  <>
                    <button className="add-item-btn" onClick={() => copy(linkFor(f.share_token!))}>Copy link</button>
                    <button className="assets-link" onClick={() => share(f, false)}>Stop sharing</button>
                  </>
                ) : (
                  <button className="add-item-btn" onClick={() => share(f, true)}>Share link</button>
                )}
                <VisPicker kind="file" id={f.id} value={f.visibility} />
                <button className="assets-link" onClick={() => rename('file', f.id, f.name)}>Rename</button>
                <button className="assets-link danger-link" onClick={() => remove('file', f.id, f.name)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
