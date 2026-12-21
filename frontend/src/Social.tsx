import { Fragment, useCallback, useEffect, useState } from 'react';
import { apiFetch, apiJson, jsonBody } from './api';
import {
  changeOf, fmtDate, fmtNum, isDue, latestOf, likesChangeOf, likesOf, signed, todayIso, totalChange, totalFollowers,
} from './socialData';
import type { SocialPlatform } from './socialData';

interface EditState { platformId: number; entryId: number | null; followers: string; likes: string; date: string }

// A simple line chart of one platform's follower count over time.
function Chart({ platform, metric }: { platform: SocialPlatform; metric: 'followers' | 'likes' }) {
  const pts = (metric === 'likes'
    ? platform.history.filter((e) => e.likes !== null).map((e) => ({ ...e, followers: e.likes as number }))
    : platform.history);
  if (pts.length < 2) return <p className="empty-state">Add at least two updates to see the chart.</p>;
  const W = 640, H = 220, PX = 46, PY = 24;
  const values = pts.map((p) => p.followers);
  const lo = Math.min(...values), hi = Math.max(...values);
  const span = hi - lo || 1;
  const t0 = new Date(`${pts[0].date}T00:00:00`).getTime();
  const t1 = new Date(`${pts[pts.length - 1].date}T00:00:00`).getTime();
  const x = (d: string) => PX + ((new Date(`${d}T00:00:00`).getTime() - t0) / (t1 - t0 || 1)) * (W - PX * 2);
  const y = (v: number) => H - PY - ((v - lo) / span) * (H - PY * 2);
  const path = pts.map((p) => `${x(p.date)},${y(p.followers)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="social-chart" role="img" aria-label={`${platform.name} ${metric} over time`}>
      <line x1={PX} y1={H - PY} x2={W - PX} y2={H - PY} stroke="#EADDE0" />
      <polyline points={path} fill="none" stroke="#D9577B" strokeWidth="2.5" strokeLinejoin="round" />
      {pts.map((p) => <circle key={p.id} cx={x(p.date)} cy={y(p.followers)} r="3.5" fill="#D9577B" />)}
      <text x={PX} y={H - 6} fontSize="12" fill="#8F7880">{fmtDate(pts[0].date)}</text>
      <text x={W - PX} y={H - 6} fontSize="12" fill="#8F7880" textAnchor="end">{fmtDate(pts[pts.length - 1].date)}</text>
      <text x={PX - 8} y={y(hi) + 4} fontSize="12" fill="#8F7880" textAnchor="end">{fmtNum(hi)}</text>
      <text x={PX - 8} y={y(lo) + 4} fontSize="12" fill="#8F7880" textAnchor="end">{fmtNum(lo)}</text>
    </svg>
  );
}

export default function Social() {
  const [platforms, setPlatforms] = useState<SocialPlatform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<EditState | null>(null);
  const [saving, setSaving] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [chartId, setChartId] = useState<number | null>(null);
  const [metric, setMetric] = useState<'followers' | 'likes'>('followers');

  const load = useCallback(async () => {
    try {
      const data = await apiJson<{ platforms: SocialPlatform[] }>('/social');
      setPlatforms(data.platforms);
      setError('');
    } catch {
      setError('Could not load Social.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const post = async (path: string, body: unknown, failMsg: string) => {
    try {
      const res = await apiFetch(path, jsonBody(body));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || failMsg); return false; }
      setError('');
      return true;
    } catch {
      return false;
    }
  };

  const addPlatform = async () => {
    const name = window.prompt('Name of the social media (e.g. YouTube, LINE)');
    if (!name?.trim()) return;
    if (await post('/social/platform', { name }, 'Could not add it.')) load();
  };

  const removePlatform = async (p: SocialPlatform) => {
    if (!window.confirm(`Remove ${p.name} and all of its saved follower counts? This cannot be undone.`)) return;
    if (await post('/social/platform/delete', { id: p.id }, 'Could not remove it.')) {
      setOpenId(null);
      load();
    }
  };

  const saveEdit = async () => {
    if (!edit) return;
    const followers = Number(edit.followers);
    if (edit.followers.trim() === '' || !Number.isInteger(followers) || followers < 0) {
      setError('Type the number of followers (a whole number).');
      return;
    }
    setSaving(true);
    const likes = edit.likes.trim() === '' ? null : Number(edit.likes);
    if (likes !== null && (!Number.isInteger(likes) || likes < 0)) {
      setError('Type the number of likes (a whole number).');
      setSaving(false);
      return;
    }
    const ok = await post('/social/entry', { platformId: edit.platformId, followers, likes, date: edit.date, id: edit.entryId ?? undefined }, 'Could not save.');
    setSaving(false);
    if (ok) { setEdit(null); load(); }
  };

  const deleteEntry = async (id: number) => {
    if (!window.confirm('Delete this count?')) return;
    if (await post('/social/entry/delete', { id }, 'Could not delete.')) load();
  };

  const chartPlatform = platforms.find((p) => p.id === chartId) ?? platforms[0] ?? null;
  const anyChange = platforms.some((p) => changeOf(p) !== null);

  return (
    <div className="page">
      <header className="page-header page-header-row">
        <div>
          <h1>Social</h1>
          <p className="page-subtitle">So Chic Gifts followers on each social media, recorded every week.</p>
        </div>
        <div className="orders-head-actions">
          <button className="add-item-btn" onClick={addPlatform}>Add platform</button>
        </div>
      </header>

      {error && <p className="error-text">{error}</p>}

      {loading ? (
        <p className="empty-state">Loading…</p>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-label">Total followers</span>
              <span className="stat-value">{fmtNum(totalFollowers(platforms))}</span>
              <span className="stat-sub">Across {platforms.length} platform{platforms.length === 1 ? '' : 's'}</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Since the last update</span>
              <span className={`stat-value ${anyChange ? (totalChange(platforms) >= 0 ? 'social-up' : 'profit-negative') : ''}`}>{anyChange ? signed(totalChange(platforms)) : '—'}</span>
              <span className="stat-sub">Added up over all platforms</span>
            </div>
          </div>

          <div className="calc-panel">
            {platforms.length === 0 ? (
              <p className="empty-state">No platforms yet. Use Add platform.</p>
            ) : (
              <div className="orders-table-wrap">
                <table className="items-table orders-compact">
                  <thead>
                    <tr>
                      <th>Social media</th>
                      <th className="num-col">Current followers</th>
                      <th className="num-col">Change</th>
                      <th>Updated at</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {platforms.map((p) => {
                      const last = latestOf(p);
                      const diff = changeOf(p);
                      const isOpen = openId === p.id;
                      return (
                        <Fragment key={p.id}>
                          <tr>
                            <td><span className="cell-main">{p.name}</span></td>
                            <td className="num-col">
                              {last ? `${fmtNum(last.followers)} followers` : '—'}
                              {likesOf(p) !== null && (
                                <span className="cell-sub">{fmtNum(likesOf(p)!)} likes{likesChangeOf(p) !== null ? ` (${signed(likesChangeOf(p)!)})` : ''}</span>
                              )}
                            </td>
                            <td className={`num-col social-change ${diff === null ? '' : diff >= 0 ? 'is-up' : 'is-down'}`}>{diff === null ? '—' : signed(diff)}</td>
                            <td>
                              {last ? fmtDate(last.date) : 'Not recorded yet'}
                              {isDue(p) && <span className="social-due-tag">Update due</span>}
                            </td>
                            <td className="row-action-cell social-actions">
                              <button className="save-btn" onClick={() => setEdit({ platformId: p.id, entryId: null, followers: last ? String(last.followers) : '', likes: last?.likes != null ? String(last.likes) : '', date: todayIso() })}>Update</button>
                              <button className={`details-btn ${isOpen ? 'is-open' : ''}`} onClick={() => setOpenId(isOpen ? null : p.id)} aria-expanded={isOpen}>
                                History<span className="details-caret" aria-hidden="true">▾</span>
                              </button>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="detail-row">
                              <td colSpan={5}>
                                <div className="order-detail">
                                  {p.history.length === 0 ? (
                                    <p className="empty-state">No counts yet.</p>
                                  ) : (
                                    <table className="items-table social-history">
                                      <thead><tr><th>Date</th><th className="num-col">Followers</th><th className="num-col">Change</th>{p.tracksLikes && <th className="num-col">Likes</th>}<th></th></tr></thead>
                                      <tbody>
                                        {[...p.history].reverse().map((e, i, arr) => {
                                          const before = arr[i + 1];
                                          const d = before ? e.followers - before.followers : null;
                                          return (
                                            <tr key={e.id}>
                                              <td>{fmtDate(e.date)}</td>
                                              <td className="num-col">{fmtNum(e.followers)}</td>
                                              <td className={`num-col social-change ${d === null ? '' : d >= 0 ? 'is-up' : 'is-down'}`}>{d === null ? '—' : signed(d)}</td>
                                              {p.tracksLikes && <td className="num-col">{e.likes === null ? '—' : fmtNum(e.likes)}</td>}
                                              <td className="row-action-cell">
                                                <button className="assets-link" onClick={() => setEdit({ platformId: p.id, entryId: e.id, followers: String(e.followers), likes: e.likes === null ? '' : String(e.likes), date: e.date })}>Edit</button>
                                                <button className="assets-link danger-link" onClick={() => deleteEntry(e.id)}>Delete</button>
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  )}
                                  <div className="detail-actions">
                                    <button className="assets-link danger-link" onClick={() => removePlatform(p)}>Remove {p.name}</button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {chartPlatform && (
            <div className="calc-panel">
              <div className="dash-panel-head">
                <h2 className="panel-label">Followers over time</h2>
                {chartPlatform.tracksLikes && (
                  <div className="view-toggle">
                    <button className={`view-toggle-btn ${metric === 'followers' ? 'is-active' : ''}`} onClick={() => setMetric('followers')}>Followers</button>
                    <button className={`view-toggle-btn ${metric === 'likes' ? 'is-active' : ''}`} onClick={() => setMetric('likes')}>Likes</button>
                  </div>
                )}
                <select className="item-input month-select" value={chartPlatform.id} onChange={(e) => { setChartId(Number(e.target.value)); setMetric('followers'); }} aria-label="Platform">
                  {platforms.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                </select>
              </div>
              <Chart platform={chartPlatform} metric={chartPlatform.tracksLikes ? metric : 'followers'} />
            </div>
          )}
        </>
      )}

      {edit && (
        <div className="modal-backdrop">
          <div className="modal-card social-modal">
            <div className="modal-header">
              <h2 className="panel-label">
                {edit.entryId ? 'Edit' : 'Update'} {platforms.find((p) => p.id === edit.platformId)?.name} followers
              </h2>
              <button className="item-remove" onClick={() => setEdit(null)} aria-label="Close">×</button>
            </div>
            <div className="order-form-grid">
              <div className="order-field">
                <label>Current followers</label>
                <input type="number" min="0" className="item-input" autoFocus value={edit.followers} onChange={(e) => setEdit({ ...edit, followers: e.target.value })} />
              </div>
              {platforms.find((p) => p.id === edit.platformId)?.tracksLikes && (
                <div className="order-field">
                  <label>Total likes (optional)</label>
                  <input type="number" min="0" className="item-input" value={edit.likes} onChange={(e) => setEdit({ ...edit, likes: e.target.value })} />
                </div>
              )}
              <div className="order-field">
                <label>Updated at</label>
                <input type="date" className="item-input" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} />
                <span className="cell-sub">{edit.date ? fmtDate(edit.date) : ''}</span>
              </div>
            </div>
            {error && <p className="error-text">{error}</p>}
            <div className="order-form-actions">
              <button className="save-btn" onClick={saveEdit} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              <button className="add-item-btn" onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
