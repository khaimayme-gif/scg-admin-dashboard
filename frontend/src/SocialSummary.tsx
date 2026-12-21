import { useEffect, useState } from 'react';
import { apiFetch } from './api';
import { changeOf, fmtDate, fmtNum, isDue, latestOf, likesChangeOf, likesOf, signed, totalChange, totalFollowers } from './socialData';
import type { SocialPlatform } from './socialData';

// The Social panel on the Dashboard: total followers and where each platform stands.
export function SocialSummary() {
  const [platforms, setPlatforms] = useState<SocialPlatform[] | null>(null);

  useEffect(() => {
    apiFetch('/social')
      .then((r) => (r.ok ? r.json() : { platforms: [] }))
      .then((d) => setPlatforms(Array.isArray(d.platforms) ? d.platforms : []))
      .catch(() => setPlatforms([]));
  }, []);

  if (!platforms || platforms.length === 0) return null;
  const total = totalFollowers(platforms);
  const change = totalChange(platforms);

  return (
    <section className="calc-panel dash-panel">
      <div className="dash-panel-head">
        <h2 className="panel-label">Social followers</h2>
        <span className="items-count">
          {fmtNum(total)} in total{platforms.some((p) => changeOf(p) !== null) ? ` · ${signed(change)} since the last update` : ''}
        </span>
      </div>
      <ul className="social-summary">
        {platforms.map((p) => {
          const last = latestOf(p);
          const diff = changeOf(p);
          return (
            <li key={p.id}>
              <span className="social-summary-name">{p.name}</span>
              <span className="social-summary-count">{last ? `${fmtNum(last.followers)} followers` : 'No count yet'}{likesOf(p) !== null && <span className="cell-sub"> · {fmtNum(likesOf(p)!)} likes{likesChangeOf(p) !== null ? ` (${signed(likesChangeOf(p)!)})` : ''}</span>}</span>
              <span className={`social-change ${diff === null ? '' : diff >= 0 ? 'is-up' : 'is-down'}`}>{diff === null ? '' : signed(diff)}</span>
              <span className="cell-sub">{last ? `Updated ${fmtDate(last.date)}` : ''}{isDue(p) ? <span className="social-due"> · Update due</span> : null}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
