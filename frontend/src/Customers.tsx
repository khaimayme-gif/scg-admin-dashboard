import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, apiJson, jsonBody } from './api';

interface Pair {
  country: string;
  countryKey: string;
  senderKey: string;
  sender: string;
  recipientKey: string;
  recipient: string;
  orders: number;
  totalThb: number;
  firstOrder: string;
  lastOrder: string;
  phone: string;
  address1: string;
  address2: string;
  note: string;
  anniversary: string;
  senderBirthday: string;
  recipientBirthday: string;
  senderNameHistory: NameChange[];
  recipientNameHistory: NameChange[];
}

interface NameChange { from: string; to: string; date: string }

interface OrderRow {
  id: number;
  date: string;
  country: string;
  senderKey: string;
  sender: string;
  recipientKey: string;
  recipient: string;
  thb: number;
}

const fmt = (n: number) => Math.round(n).toLocaleString();
const formerNames = (p: Pair) =>
  [...p.senderNameHistory, ...p.recipientNameHistory].map((h) => h.from).join(' ');
const historyText = (h: NameChange[]) =>
  h.map((c) => `${c.from} → ${c.to} (${new Date(`${c.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })})`).join(', ');
const pairId = (p: Pair) => `${p.countryKey}|${p.senderKey}|${p.recipientKey}`;
const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};

interface Ranked { key: string; name: string; orders: number; thb: number }

// Counts rows by a person (sender or recipient), biggest first.
function rank(rows: OrderRow[], who: 'sender' | 'recipient'): Ranked[] {
  const map = new Map<string, Ranked>();
  for (const r of rows) {
    const name = who === 'sender' ? r.sender : r.recipient;
    const key = `${r.country.trim().toLowerCase()}|${who === 'sender' ? r.senderKey : r.recipientKey}`;
    if (!name) continue;
    const e = map.get(key) ?? { key, name, orders: 0, thb: 0 };
    e.orders += 1;
    e.thb += r.thb;
    map.set(key, e);
  }
  return [...map.values()];
}

function TopList({ title, items, show }: { title: string; items: Ranked[]; show: (r: Ranked) => string }) {
  return (
    <div className="calc-panel customers-top">
      <h2 className="panel-label">{title}</h2>
      {items.length === 0 ? (
        <p className="empty-state">Nothing yet.</p>
      ) : (
        <ol className="customers-rank">
          {items.slice(0, 5).map((r, i) => (
            <li key={r.key}>
              <span className="customers-rank-n">{i + 1}</span>
              <span className="customers-rank-name">{r.name}</span>
              <span className="customers-rank-val">{show(r)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function Customers({ onOpenOrder }: { onOpenOrder: (orderId: number) => void }) {
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [unconverted, setUnconverted] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<'monthly' | 'all'>('monthly');
  const [month, setMonth] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [annivDraft, setAnnivDraft] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [phoneDraft, setPhoneDraft] = useState('');
  const [addr1Draft, setAddr1Draft] = useState('');
  const [addr2Draft, setAddr2Draft] = useState('');
  const [senderNameDraft, setSenderNameDraft] = useState('');
  const [showAddr2, setShowAddr2] = useState(false);
  const [recipientBdayDraft, setRecipientBdayDraft] = useState('');
  const [mergeSender, setMergeSender] = useState('');
  const [mergeRecipient, setMergeRecipient] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await apiJson<{ pairs: Pair[]; orders: OrderRow[]; unconverted: number }>('/customers');
      setPairs(data.pairs);
      setRows(data.orders);
      setUnconverted(data.unconverted);
      setError('');
    } catch {
      setError('Could not load customers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const months = useMemo(() => [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort().reverse(), [rows]);
  const activeMonth = month && months.includes(month) ? month : months[0] ?? '';

  // First order date per sender, to tell new customers from returning ones.
  const firstBySender = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) {
      const k = `${r.country.trim().toLowerCase()}|${r.senderKey}`;
      if (!m.has(k) || r.date < m.get(k)!) m.set(k, r.date);
    }
    return m;
  }, [rows]);

  const scoped = useMemo(() => (view === 'all' ? rows : rows.filter((r) => r.date.startsWith(activeMonth))), [rows, view, activeMonth]);
  const senders = useMemo(() => rank(scoped, 'sender'), [scoped]);
  const recipients = useMemo(() => rank(scoped, 'recipient'), [scoped]);
  const byOrders = useMemo(() => [...senders].sort((a, b) => b.orders - a.orders || b.thb - a.thb), [senders]);
  const bySpend = useMemo(() => [...senders].sort((a, b) => b.thb - a.thb || b.orders - a.orders), [senders]);
  const topRecipients = useMemo(() => [...recipients].sort((a, b) => b.orders - a.orders || b.thb - a.thb), [recipients]);
  const newCustomers = senders.filter((s) => {
    const first = firstBySender.get(s.key) ?? '';
    return view === 'all' || first.startsWith(activeMonth);
  }).length;
  const repeatCustomers = senders.filter((s) => {
    if (view === 'all') return s.orders > 1;
    return (firstBySender.get(s.key) ?? '') < `${activeMonth}-01`;
  }).length;

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pairs
      .filter((p) => !q || `${p.sender} ${p.recipient} ${p.note} ${formerNames(p)}`.toLowerCase().includes(q))
      .sort((a, b) => (a.lastOrder < b.lastOrder ? 1 : a.lastOrder > b.lastOrder ? -1 : a.sender.localeCompare(b.sender)));
  }, [pairs, search]);

  const open = (p: Pair) => {
    if (openId === pairId(p)) { setOpenId(null); return; }
    setOpenId(pairId(p));
    setNoteDraft(p.note);
    setAnnivDraft(p.anniversary);
    setNameDraft(p.recipient);
    setPhoneDraft(p.phone);
    setAddr1Draft(p.address1);
    setAddr2Draft(p.address2);
    setSenderNameDraft(p.sender);
    setShowAddr2(!!p.address2);
    setRecipientBdayDraft(p.recipientBirthday);
    setMergeSender('');
    setMergeRecipient('');
  };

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

  // Has anything in the Details row been edited? 'note' = the fields saved on the pair itself.
  const changed = (p: Pair, part: 'note' | 'all') =>
    noteDraft.trim() !== p.note || annivDraft !== p.anniversary || phoneDraft.trim() !== p.phone || addr1Draft.trim() !== p.address1 || addr2Draft.trim() !== p.address2 ||
    (part === 'all' && (senderNameDraft.trim() !== '' && senderNameDraft.trim() !== p.sender || recipientBdayDraft !== p.recipientBirthday || (nameDraft.trim() !== '' && nameDraft.trim() !== p.recipient)));

  const saveDetails = async (p: Pair) => {
    let ok = true;
    if (changed(p, 'note')) {
      ok = await post('/customers/note', {
        country: p.country, senderKey: p.senderKey, recipientKey: p.recipientKey, note: noteDraft, anniversary: annivDraft || null,
        phone: phoneDraft, address1: addr1Draft, address2: addr2Draft,
      }, 'Could not save.');
    }
    if (ok && p.recipientKey && recipientBdayDraft !== p.recipientBirthday) {
      ok = await post('/customers/birthday', { country: p.country, kind: 'recipient', key: p.recipientKey, birthday: recipientBdayDraft || null }, 'Could not save the birthday.');
    }
    // Renaming goes last: it changes the person's key, and the things saved above follow it.
    if (ok && p.recipientKey && nameDraft.trim() && nameDraft.trim() !== p.recipient) {
      ok = await post('/customers/rename', { country: p.country, kind: 'recipient', fromKey: p.recipientKey, oldName: p.recipient, name: nameDraft }, 'Could not rename.');
    }
    // A pair with no recipient: the name typed here is written onto its orders.
    if (ok && !p.recipientKey && nameDraft.trim()) {
      const count = rows.filter((r) => r.country.trim().toLowerCase() === p.countryKey && r.senderKey === p.senderKey && r.recipientKey === '').length;
      if (!window.confirm(`Set the recipient to "${nameDraft.trim()}" on ${count} order${count === 1 ? '' : 's'} from ${p.sender}?`)) return;
      ok = await post('/customers/recipient', { country: p.country, senderKey: p.senderKey, name: nameDraft }, 'Could not set the recipient.');
    }
    if (ok && senderNameDraft.trim() && senderNameDraft.trim() !== p.sender) {
      ok = await post('/customers/rename', { country: p.country, kind: 'sender', fromKey: p.senderKey, oldName: p.sender, name: senderNameDraft }, 'Could not rename.');
    }
    if (ok && (senderNameDraft.trim() !== p.sender || nameDraft.trim() !== p.recipient)) setOpenId(null);
    if (ok) load();
  };

  // Birthdays and anniversaries coming up in the next 30 days (the year is ignored).
  const upcoming = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const list: { id: string; text: string; kind: string; date: Date; days: number }[] = [];
    const seen = new Set<string>();
    const add = (id: string, text: string, kind: string, iso: string) => {
      if (!iso || seen.has(id)) return;
      seen.add(id);
      const [, m, d] = iso.split('-').map(Number);
      let next = new Date(today.getFullYear(), m - 1, d);
      if (next < today) next = new Date(today.getFullYear() + 1, m - 1, d);
      const days = Math.round((next.getTime() - today.getTime()) / 86400000);
      if (days <= 30) list.push({ id, text, kind, date: next, days });
    };
    for (const p of pairs) {
      add(`s|${p.countryKey}|${p.senderKey}`, p.sender, 'Birthday', p.senderBirthday);
      if (p.recipientKey) add(`r|${p.countryKey}|${p.recipientKey}`, p.recipient, 'Birthday', p.recipientBirthday);
      add(`a|${pairId(p)}`, `${p.sender} & ${p.recipient || '?'}`, 'Anniversary', p.anniversary);
    }
    return list.sort((a, b) => a.days - b.days);
  }, [pairs]);

  const merge = async (p: Pair, kind: 'sender' | 'recipient', intoKey: string) => {
    const fromName = kind === 'sender' ? p.sender : p.recipient;
    const target = pairs.find((x) => x.countryKey === p.countryKey && (kind === 'sender' ? x.senderKey === intoKey : x.recipientKey === intoKey));
    const intoName = kind === 'sender' ? target?.sender : target?.recipient;
    if (!window.confirm(`Merge "${fromName}" into "${intoName}"? Their orders will be counted together. This cannot be undone here.`)) return;
    if (await post('/customers/merge', { country: p.country, kind, fromKey: kind === 'sender' ? p.senderKey : p.recipientKey, intoKey }, 'Could not merge.')) {
      setOpenId(null);
      load();
    }
  };

  const sameCountry = (p: Pair) => pairs.filter((x) => x.countryKey === p.countryKey);
  const otherSenders = (p: Pair) => {
    const m = new Map<string, string>();
    for (const x of sameCountry(p)) if (x.senderKey !== p.senderKey) m.set(x.senderKey, x.sender);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  };
  const otherRecipients = (p: Pair) => {
    const m = new Map<string, string>();
    for (const x of sameCountry(p)) if (x.recipientKey && x.recipientKey !== p.recipientKey) m.set(x.recipientKey, x.recipient);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h1>Customers</h1>
        <p className="page-subtitle">Every sender and the person they send to. Pairs are added automatically from your orders.</p>
      </header>

      {loading ? (
        <p className="empty-state">Loading…</p>
      ) : (
        <>
          {error && <p className="error-text">{error}</p>}
          {rows.length > 0 && (
            <>
              <div className="section-title-row">
                <div className="view-toggle">
                  <button className={`view-toggle-btn ${view === 'monthly' ? 'is-active' : ''}`} onClick={() => setView('monthly')}>Monthly</button>
                  <button className={`view-toggle-btn ${view === 'all' ? 'is-active' : ''}`} onClick={() => setView('all')}>All</button>
                </div>
                {view === 'monthly' && (
                  <select className="item-input month-select" value={activeMonth} onChange={(e) => setMonth(e.target.value)}>
                    {months.map((ym) => (<option key={ym} value={ym}>{monthLabel(ym)}</option>))}
                  </select>
                )}
              </div>
              <div className="stat-grid">
                <div className="stat-card">
                  <span className="stat-label">Orders</span>
                  <span className="stat-value">{scoped.length}</span>
                  <span className="stat-sub">{senders.length} customer(s) ordered</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">New customers</span>
                  <span className="stat-value">{newCustomers}</span>
                  <span className="stat-sub">{view === 'all' ? 'All time' : 'First order this month'}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Repeat customers</span>
                  <span className="stat-value">{repeatCustomers}</span>
                  <span className="stat-sub">{view === 'all' ? 'Ordered more than once' : 'Ordered before this month too'}</span>
                </div>
              </div>
              <div className="customers-tops">
                <TopList title="Most orders" items={byOrders} show={(r) => `${r.orders} order${r.orders === 1 ? '' : 's'}`} />
                <TopList title="Spent the most" items={bySpend} show={(r) => `${fmt(r.thb)} THB`} />
                <TopList title="Most popular recipients" items={topRecipients} show={(r) => `${r.orders} gift${r.orders === 1 ? '' : 's'}`} />
              </div>
              {unconverted > 0 && (
                <p className="error-text">{unconverted} order(s) are not counted in the money totals because an exchange rate is missing in Settings.</p>
              )}
            </>
          )}

          {upcoming.length > 0 && (
            <div className="calc-panel">
              <h2 className="panel-label">Coming up in the next 30 days</h2>
              <ul className="customers-upcoming">
                {upcoming.map((u) => (
                  <li key={u.id}>
                    <span className="customers-rank-name">{u.kind === 'Birthday' ? '🎂' : '💞'} {u.text}</span>
                    <span className="cell-sub">{u.kind} · {u.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                    <span className="customers-rank-val">{u.days === 0 ? 'Today' : u.days === 1 ? 'Tomorrow' : `in ${u.days} days`}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="calc-panel">
            <div className="dash-panel-head">
              <h2 className="panel-label">Sender → recipient pairs ({shown.length})</h2>
              <input
                type="search"
                className="item-input customers-search"
                placeholder="Search a name or note"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {shown.length === 0 ? (
              <p className="empty-state">{pairs.length === 0 ? 'No customers yet. They appear here when you save an order.' : 'No match.'}</p>
            ) : (
              <div className="orders-table-wrap">
                <table className="items-table orders-compact">
                  <thead>
                    <tr>
                      <th>Sender → Recipient</th>
                      <th className="num-col">Orders</th>
                      <th className="num-col">Spent (THB)</th>
                      <th>Last order</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => {
                      const id = pairId(p);
                      const isOpen = openId === id;
                      return (
                        <Fragment key={id}>
                          <tr>
                            <td>
                              <span className="cell-main">{p.sender} → {p.recipient || '(no recipient)'}</span>
                              <span className="cell-sub">{p.country}{formerNames(p) ? ` · formerly ${[...new Set([...p.senderNameHistory, ...p.recipientNameHistory].map((h) => h.from))].join(', ')}` : ''}{p.note ? ` · ${p.note}` : ''}</span>
                            </td>
                            <td className="num-col">{p.orders}</td>
                            <td className="num-col">{fmt(p.totalThb)}</td>
                            <td>{p.lastOrder}</td>
                            <td className="row-action-cell">
                              <button className={`details-btn ${isOpen ? 'is-open' : ''}`} onClick={() => open(p)} aria-expanded={isOpen}>
                                Details<span className="details-caret" aria-hidden="true">▾</span>
                              </button>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="detail-row">
                              <td colSpan={5}>
                                <div className="order-detail">
                                  <div className="order-form-grid">
                                    <div className="order-field">
                                      <label>Sender name</label>
                                      <input type="text" className="item-input" value={senderNameDraft} onChange={(e) => setSenderNameDraft(e.target.value)} />
                                      {p.senderNameHistory.length > 0 && <span className="cell-sub">Name history: {historyText(p.senderNameHistory)}</span>}
                                    </div>
                                    <div className="order-field">
                                      <label>Recipient name</label>
                                      <input
                                        type="text"
                                        className="item-input"
                                        value={nameDraft}
                                        placeholder={p.recipientKey ? '' : 'No recipient yet: type a name'}
                                        onChange={(e) => setNameDraft(e.target.value)}
                                      />
                                      {p.recipientNameHistory.length > 0 && <span className="cell-sub">Name history: {historyText(p.recipientNameHistory)}</span>}
                                    </div>
                                    <>
                                        <div className="order-field">
                                          <label>Recipient phone</label>
                                          <input type="tel" className="item-input" value={phoneDraft} onChange={(e) => setPhoneDraft(e.target.value)} />
                                        </div>
                                        <div className="order-field-wide customers-dates-row">
                                        <div className="order-field">
                                          <label>Recipient birthday</label>
                                          <input type="date" className="item-input" value={p.recipientKey ? recipientBdayDraft : ''} disabled={!p.recipientKey} onChange={(e) => setRecipientBdayDraft(e.target.value)} />
                                        </div>
                                        <div className="order-field">
                                          <label>Recipient anniversary</label>
                                          <input type="date" className="item-input" value={annivDraft} onChange={(e) => setAnnivDraft(e.target.value)} />
                                        </div>
                                        </div>
                                        <div className="order-field order-field-wide">
                                          <label>Recipient address (1)</label>
                                          <textarea className="item-input order-address-input" rows={3} value={addr1Draft} onChange={(e) => setAddr1Draft(e.target.value)} />
                                        </div>
                                        {showAddr2 ? (
                                          <div className="order-field order-field-wide">
                                            <label>Recipient address (2)</label>
                                            <textarea className="item-input order-address-input" rows={3} placeholder="Another address for this recipient" value={addr2Draft} onChange={(e) => setAddr2Draft(e.target.value)} />
                                          </div>
                                        ) : (
                                          <div className="order-field">
                                            <button type="button" className="add-item-btn" onClick={() => setShowAddr2(true)}>+ Add address (2)</button>
                                          </div>
                                        )}
                                    </>
                                  </div>
                                  <div className="order-field">
                                    <label>Note (only you see it)</label>
                                    <input
                                      type="text"
                                      className="item-input"
                                      placeholder="e.g. VIP, birthday in March"
                                      value={noteDraft}
                                      onChange={(e) => setNoteDraft(e.target.value)}
                                    />
                                  </div>
                                  <div className="detail-actions">
                                    <button
                                      className="save-btn"
                                      onClick={() => saveDetails(p)}
                                      disabled={!changed(p, 'all')}
                                    >
                                      Save
                                    </button>
                                  </div>
                                  <h3 className="order-subheading">Orders</h3>
                                  <table className="items-table customers-orders">
                                    <thead>
                                      <tr><th>No.</th><th>Ordered date</th><th className="num-col">Amount (THB)</th><th></th></tr>
                                    </thead>
                                    <tbody>
                                      {rows
                                        .filter((r) => r.country.trim().toLowerCase() === p.countryKey && r.senderKey === p.senderKey && r.recipientKey === p.recipientKey)
                                        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id))
                                        .map((r, i) => (
                                          <tr key={r.id}>
                                            <td>{i + 1}</td>
                                            <td>{r.date}</td>
                                            <td className="num-col">{fmt(r.thb)}</td>
                                            <td className="row-action-cell"><button className="add-item-btn" onClick={() => onOpenOrder(r.id)}>View order</button></td>
                                          </tr>
                                        ))}
                                    </tbody>
                                  </table>
                                  <h3 className="order-subheading">Same person spelled two ways?</h3>
                                  <div className="customers-merge-row">
                                  <div className="customers-merge">
                                    <select className="item-input" value={mergeSender} onChange={(e) => setMergeSender(e.target.value)}>
                                      <option value="">Merge sender “{p.sender}” into…</option>
                                      {otherSenders(p).map(([k, n]) => (<option key={k} value={k}>{n}</option>))}
                                    </select>
                                    <button className="add-item-btn" disabled={!mergeSender} onClick={() => merge(p, 'sender', mergeSender)}>Merge sender</button>
                                  </div>
                                  {p.recipientKey && (
                                    <div className="customers-merge">
                                      <select className="item-input" value={mergeRecipient} onChange={(e) => setMergeRecipient(e.target.value)}>
                                        <option value="">Merge recipient “{p.recipient}” into…</option>
                                        {otherRecipients(p).map(([k, n]) => (<option key={k} value={k}>{n}</option>))}
                                      </select>
                                      <button className="add-item-btn" disabled={!mergeRecipient} onClick={() => merge(p, 'recipient', mergeRecipient)}>Merge recipient</button>
                                    </div>
                                  )}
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
        </>
      )}
    </div>
  );
}
