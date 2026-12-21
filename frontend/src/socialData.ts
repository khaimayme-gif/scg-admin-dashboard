export interface SocialEntry { id: number; followers: number; date: string }
export interface SocialPlatform { id: number; name: string; history: SocialEntry[] }

// 21/12/2026
export const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

export const fmtNum = (n: number) => n.toLocaleString('en-US');
export const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${fmtNum(Math.abs(n))}`;

export const todayIso = () => new Date().toLocaleDateString('en-CA');

export const latestOf = (p: SocialPlatform) => p.history[p.history.length - 1] ?? null;
export const changeOf = (p: SocialPlatform) => (p.history.length >= 2 ? p.history[p.history.length - 1].followers - p.history[p.history.length - 2].followers : null);

// A platform is "due" when it has no count yet, or the latest one is a week old or older.
export const isDue = (p: SocialPlatform) => {
  const last = latestOf(p);
  if (!last) return true;
  const days = (new Date(`${todayIso()}T00:00:00`).getTime() - new Date(`${last.date}T00:00:00`).getTime()) / 86400000;
  return days >= 7;
};

export const totalFollowers = (platforms: SocialPlatform[]) => platforms.reduce((sum, p) => sum + (latestOf(p)?.followers ?? 0), 0);
export const totalChange = (platforms: SocialPlatform[]) => platforms.reduce((sum, p) => sum + (changeOf(p) ?? 0), 0);
