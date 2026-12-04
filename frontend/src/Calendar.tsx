import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, apiJson, jsonBody } from './api';
import { specialDaysForYear } from './specialDays';
import type { SpecialTag } from './specialDays';

interface Delivery {
  id: number;
  orderNo: string | null;
  customerName: string;
  recipient: string;
  country: string;
  delivered: boolean;
  date: string;
}

interface CalEvent {
  id: number;
  title: string;
  kind: 'reminder' | 'special';
  note: string;
  repeatYearly: boolean;
  date: string;
  endDate: string;
}

interface Chip {
  key: string;
  type: 'delivery' | 'special' | 'reminder';
  text: string;
  tag?: SpecialTag;
  faded?: boolean;
  title?: string;
  delivery?: Delivery;
  event?: CalEvent;
}

interface FormState {
  id?: number;
  title: string;
  kind: 'reminder' | 'special';
  date: string;
  endDate: string;
  note: string;
  repeatYearly: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
// Weeks start on Monday.
const weekStart = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const emptyForm = (date: string): FormState => ({ title: '', kind: 'reminder', date, endDate: '', note: '', repeatYearly: false });

export default function Calendar({ onOpenOrder }: { onOpenOrder: (orderId: number) => void }) {
  const [view, setView] = useState<'week' | 'month'>('week');
  const [anchor, setAnchor] = useState(() => new Date());
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // The days on screen: one week, or the six weeks that cover a month.
  const days = useMemo(() => {
    if (view === 'week') {
      const start = weekStart(anchor);
      return Array.from({ length: 7 }, (_, i) => addDays(start, i));
    }
    const start = weekStart(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [view, anchor]);

  const from = iso(days[0]);
  const to = iso(days[days.length - 1]);

  const load = useCallback(async () => {
    try {
      const data = await apiJson<{ deliveries: Delivery[]; events: CalEvent[] }>(`/calendar?from=${from}&to=${to}`);
      setDeliveries(data.deliveries);
      setEvents(data.events);
      setError('');
    } catch {
      setError('Could not load the calendar. Please try again.');
    }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  // Everything that falls on each day of the range.
  const byDay = useMemo(() => {
    const map = new Map<string, Chip[]>();
    const push = (date: string, chip: Chip) => {
      if (date < from || date > to) return;
      map.set(date, [...(map.get(date) ?? []), chip]);
    };
    const years = new Set(days.map((d) => d.getFullYear()));
    years.forEach((y) => specialDaysForYear(y).forEach((s, i) => push(s.date, { key: `s${s.date}${i}`, type: 'special', text: s.title, tag: s.tag })));
    for (const e of events) {
      for (let d = parse(from); iso(d) <= to; d = addDays(d, 1)) {
        const day = iso(d);
        const start = e.date;
        const end = e.endDate || e.date;
        const hit = e.repeatYearly
          ? day.slice(5) >= start.slice(5) && day.slice(5) <= end.slice(5) && day.slice(0, 4) >= start.slice(0, 4)
          : day >= start && day <= end;
        if (hit) push(day, { key: `e${e.id}${day}`, type: e.kind, text: e.title, event: e, title: e.note || undefined });
      }
    }
    for (const dl of deliveries) {
      push(dl.date, {
        key: `d${dl.id}`,
        type: 'delivery',
        text: `${dl.orderNo ?? `#${dl.id}`} · ${dl.recipient || dl.customerName}`,
        faded: dl.delivered,
        delivery: dl,
        title: dl.delivered ? 'Already delivered' : 'To deliver',
      });
    }
    // Deliveries first, then special days, then reminders.
    const rank = { delivery: 0, special: 1, reminder: 2 };
    map.forEach((list) => list.sort((a, b) => rank[a.type] - rank[b.type]));
    return map;
  }, [days, events, deliveries, from, to]);

  const todayIso = iso(new Date());

  const step = (dir: -1 | 1) => {
    setAnchor((a) => (view === 'week' ? addDays(a, dir * 7) : new Date(a.getFullYear(), a.getMonth() + dir, 1)));
  };

  const title = view === 'week'
    ? (() => {
        const a = days[0];
        const b = days[6];
        return a.getMonth() === b.getMonth()
          ? `${a.getDate()}–${b.getDate()} ${MONTH_NAMES[a.getMonth()]} ${a.getFullYear()}`
          : `${a.getDate()} ${MONTH_NAMES[a.getMonth()].slice(0, 3)} – ${b.getDate()} ${MONTH_NAMES[b.getMonth()].slice(0, 3)} ${b.getFullYear()}`;
      })()
    : `${MONTH_NAMES[anchor.getMonth()]} ${anchor.getFullYear()}`;

  const clickChip = (c: Chip) => {
    if (c.delivery) onOpenOrder(c.delivery.id);
    else if (c.event) {
      const e = c.event;
      setFormError('');
      setForm({ id: e.id, title: e.title, kind: e.kind, date: e.date, endDate: e.endDate, note: e.note, repeatYearly: e.repeatYearly });
    }
  };

  const openNew = (date: string) => {
    setFormError('');
    setForm(emptyForm(date));
  };

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setFormError('');
    try {
      const res = await apiFetch('/calendar/event', jsonBody(form));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data.error || 'Could not save. Please try again.');
        return;
      }
      setForm(null);
      await load();
    } catch {
      setFormError('Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!form || form.id === undefined) return;
    if (!window.confirm(`Delete "${form.title}"?`)) return;
    setSaving(true);
    try {
      const res = await apiFetch('/calendar/event/delete', jsonBody({ id: form.id }));
      if (!res.ok) {
        setFormError('Could not delete. Please try again.');
        return;
      }
      setForm(null);
      await load();
    } catch {
      setFormError('Could not delete. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const renderChip = (c: Chip) => {
    const clickable = Boolean(c.delivery || c.event);
    const cls = `cal-chip cal-${c.type}${c.faded ? ' is-faded' : ''}${clickable ? ' is-clickable' : ''}`;
    const inner = (
      <>
        {c.tag && c.tag !== 'All' && <span className="cal-tag">{c.tag}</span>}
        {c.text}
      </>
    );
    return clickable ? (
      <button key={c.key} type="button" className={cls} title={c.title} onClick={() => clickChip(c)}>{inner}</button>
    ) : (
      <div key={c.key} className={cls} title={c.title}>{inner}</div>
    );
  };

  return (
    <div className="page cal-page">
      <header className="page-header">
        <h1>Calendar</h1>
        <p className="page-subtitle">
          Orders to deliver, special days, and your own reminders. Click an order to open it, a day's + to add a reminder.
        </p>
      </header>

      <div className="cal-tools">
        <div className="cal-nav">
          <button type="button" className="add-item-btn" onClick={() => step(-1)} aria-label="Previous">‹</button>
          <button type="button" className="add-item-btn" onClick={() => setAnchor(new Date())}>Today</button>
          <button type="button" className="add-item-btn" onClick={() => step(1)} aria-label="Next">›</button>
          <h2 className="cal-title">{title}</h2>
        </div>
        <div className="cal-nav">
          <div className="cal-switch" role="group" aria-label="View">
            <button type="button" className={view === 'week' ? 'is-on' : ''} onClick={() => setView('week')}>Week</button>
            <button type="button" className={view === 'month' ? 'is-on' : ''} onClick={() => setView('month')}>Month</button>
          </div>
          <button type="button" className="save-btn cal-add" onClick={() => openNew(todayIso)}>+ Add</button>
        </div>
      </div>

      <div className="cal-legend">
        <span className="cal-chip cal-delivery">To deliver</span>
        <span className="cal-chip cal-special">Special day</span>
        <span className="cal-chip cal-reminder">Reminder</span>
        <span className="cal-legend-note">TH = Thailand · MM = Myanmar</span>
      </div>

      {error && <p className="order-error">{error}</p>}

      <div className={`cal-grid cal-${view}`}>
        {view === 'month' && DAY_NAMES.map((n) => <div key={n} className="cal-dow">{n}</div>)}
        {days.map((d) => {
          const key = iso(d);
          const chips = byDay.get(key) ?? [];
          const muted = view === 'month' && d.getMonth() !== anchor.getMonth();
          const shown = view === 'month' ? chips.slice(0, 3) : chips;
          return (
            <div key={key} className={`cal-day${key === todayIso ? ' is-today' : ''}${muted ? ' is-muted' : ''}`}>
              <div className="cal-day-head">
                <button
                  type="button"
                  className="cal-day-num"
                  onClick={() => { setView('week'); setAnchor(d); }}
                  title="Open this week"
                >
                  {view === 'week' && <span className="cal-dow-inline">{DAY_NAMES[(d.getDay() + 6) % 7]} </span>}
                  {d.getDate()}
                </button>
                <button type="button" className="cal-plus" onClick={() => openNew(key)} aria-label={`Add on ${key}`}>+</button>
              </div>
              <div className="cal-chips">
                {shown.map(renderChip)}
                {view === 'month' && chips.length > 3 && (
                  <button type="button" className="cal-more" onClick={() => { setView('week'); setAnchor(d); }}>+{chips.length - 3} more</button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {form && (
        <div className="modal-backdrop">
          <div className="modal-card cal-form">
            <div className="modal-header">
              <h2 className="panel-label">{form.id ? 'Edit event' : 'New event'}</h2>
              <button className="item-remove" onClick={() => setForm(null)} aria-label="Close">×</button>
            </div>
            <div className="order-form-grid">
              <div className="order-field order-field-wide">
                <label className="detail-label" htmlFor="cal-title">Title</label>
                <input id="cal-title" className="item-input" value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
              </div>
              <div className="order-field">
                <label className="detail-label" htmlFor="cal-kind">Type</label>
                <select id="cal-kind" className="item-input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as FormState['kind'] })}>
                  <option value="reminder">Reminder</option>
                  <option value="special">Special day</option>
                </select>
              </div>
              <div className="order-field">
                <label className="detail-label" htmlFor="cal-date">Date</label>
                <input id="cal-date" type="date" className="item-input" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="order-field">
                <label className="detail-label" htmlFor="cal-end">Until (optional)</label>
                <input id="cal-end" type="date" className="item-input" value={form.endDate} min={form.date} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
              </div>
              <div className="order-field order-field-wide">
                <label className="detail-label" htmlFor="cal-note">Note (optional)</label>
                <textarea id="cal-note" className="item-input" rows={3} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              </div>
              <label className="req-check order-field-wide">
                <input type="checkbox" checked={form.repeatYearly} onChange={(e) => setForm({ ...form, repeatYearly: e.target.checked })} />
                <span>Repeat every year</span>
              </label>
            </div>
            {formError && <p className="order-error">{formError}</p>}
            <div className="order-form-actions">
              <button type="button" className="save-btn" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              {form.id !== undefined && (
                <button type="button" className="add-item-btn" onClick={remove} disabled={saving}>Delete</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
