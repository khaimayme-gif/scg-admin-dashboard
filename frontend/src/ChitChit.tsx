import { useEffect, useRef, useState } from 'react';
import { apiFetch, jsonBody } from './api';
import { useRole, lockedCountryOf } from './role';

interface DraftItem {
  name: string;
  sellingPrice: number | string;
  originalPrice: number | string;
  matched?: boolean;
}

interface Draft {
  customerName: string;
  channel: string;
  orderPlace: string;
  payCurrency: string;
  items: DraftItem[];
  note: string;
}

interface Message {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  draft: Draft | null;
  quotationId: number | null;
  quoteNo: string | null;
}

const fmt = (n: number) => Math.round(n).toLocaleString();

// Chit Chit: type an order in plain words and get a draft quotation to check and confirm.
export default function ChitChit() {
  const lockedCountry = lockedCountryOf(useRole());
  const [messages, setMessages] = useState<Message[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({}); // edits to a draft before confirming
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    apiFetch('/chat')
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: Message[]) => setMessages(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, busy]);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/chat/send', jsonBody({ text: t }));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not send');
      setMessages((prev) => [...prev, ...(data as Message[])]);
      setText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send');
    } finally {
      setBusy(false);
    }
  };

  const draftOf = (m: Message): Draft => drafts[m.id] ?? (m.draft as Draft);
  const edit = (m: Message, patch: Partial<Draft>) => setDrafts((prev) => ({ ...prev, [m.id]: { ...draftOf(m), ...patch } }));
  const editItem = (m: Message, index: number, patch: Partial<DraftItem>) => {
    const d = draftOf(m);
    edit(m, { items: d.items.map((it, i) => (i === index ? { ...it, ...patch } : it)) });
  };

  const confirm = async (m: Message) => {
    const d = draftOf(m);
    if (!d.customerName.trim()) return setError('Add the customer name first.');
    if (!d.channel) return setError('Choose where the customer came from (TikTok or Facebook).');
    setSavingId(m.id);
    setError('');
    try {
      const res = await apiFetch('/quotations/save', jsonBody({
        customerName: d.customerName,
        channel: d.channel,
        orderPlace: lockedCountry ?? d.orderPlace,
        payCurrency: d.payCurrency,
        items: d.items.filter((i) => i.name.trim()).map((i) => ({
          name: i.name,
          sellingPrice: Number(i.sellingPrice) || 0,
          originalPrice: Number(i.originalPrice) || 0,
        })),
      }));
      const q = await res.json();
      if (!res.ok) throw new Error(q.error || 'Could not save the quotation');
      await apiFetch('/chat/linked', jsonBody({ messageId: m.id, quotationId: q.id, quoteNo: q.quote_no }));
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, quotationId: q.id, quoteNo: q.quote_no } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the quotation');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="page chit-page">
      <header className="page-header">
        <div>
          <h1 className="page-title">Chit Chit</h1>
          <p className="page-subtitle">Type a customer's order in your own words (customer, items, where, how they pay). Chit Chit drafts the quotation; you check it and confirm.</p>
        </div>
      </header>

      <div className="chit-thread">
        {messages.length === 0 && (
          <p className="chit-empty">
            Try: <em>Aye Aye, tiktok, Myanmar. Birthday Cake 1 lb and Rose Bouquet 10 roses. Pays in kyat.</em>
          </p>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`chit-msg chit-${m.role}`}>
            <div className="chit-bubble">{m.text}</div>
            {m.role === 'assistant' && m.draft && (
              m.quotationId ? (
                <div className="chit-draft is-done">Saved as quotation <strong>{m.quoteNo}</strong>. Find it on the Quotation page.</div>
              ) : (
                <div className="chit-draft">
                  <div className="chit-grid">
                    <label>Customer
                      <input className="item-input" value={draftOf(m).customerName} onChange={(e) => edit(m, { customerName: e.target.value })} />
                    </label>
                    <label>From
                      <select className="item-input" value={draftOf(m).channel} onChange={(e) => edit(m, { channel: e.target.value })}>
                        <option value="">Choose…</option>
                        <option value="tiktok">TikTok</option>
                        <option value="facebook">Facebook</option>
                      </select>
                    </label>
                    <label>Order place
                      <select className="item-input" disabled={!!lockedCountry} value={lockedCountry ?? draftOf(m).orderPlace} onChange={(e) => edit(m, { orderPlace: e.target.value })}>
                        <option>Thailand</option>
                        <option>Japan</option>
                        <option>Myanmar</option>
                      </select>
                    </label>
                    <label>Customer pays in
                      <select className="item-input" value={draftOf(m).payCurrency} onChange={(e) => edit(m, { payCurrency: e.target.value })}>
                        <option>THB</option>
                        <option>JPY</option>
                        <option>MMK</option>
                      </select>
                    </label>
                  </div>
                  <div className="order-item-head" aria-hidden="true">
                    <span style={{ flex: 1 }}>Item</span>
                    <span className="order-item-price">Original</span>
                    <span className="order-item-price">Selling</span>
                    <span className="order-item-head-spacer" />
                  </div>
                  {draftOf(m).items.map((it, i) => (
                    <div className="item-row" key={i}>
                      <input className="item-input" style={{ flex: 1 }} value={it.name} onChange={(e) => editItem(m, i, { name: e.target.value })} />
                      <input type="number" min="0" className="item-input order-item-price" value={it.originalPrice} onChange={(e) => editItem(m, i, { originalPrice: e.target.value })} aria-label="Original price" />
                      <input type="number" min="0" className="item-input order-item-price" value={it.sellingPrice} onChange={(e) => editItem(m, i, { sellingPrice: e.target.value })} aria-label="Selling price" />
                      <button className="item-remove" onClick={() => edit(m, { items: draftOf(m).items.filter((_, k) => k !== i) })} disabled={draftOf(m).items.length === 1} aria-label="Remove item">×</button>
                    </div>
                  ))}
                  {draftOf(m).items.some((it) => !it.matched && !Number(it.sellingPrice)) && (
                    <p className="chit-hint">Items without a price are not in the catalog yet. Type their prices here.</p>
                  )}
                  {draftOf(m).note && <p className="chit-hint">Note: {draftOf(m).note}</p>}
                  <div className="chit-draft-foot">
                    <strong>Total {fmt(draftOf(m).items.reduce((s, it) => s + (Number(it.sellingPrice) || 0), 0))}</strong>
                    <button type="button" className="save-btn chit-confirm" disabled={savingId === m.id} onClick={() => confirm(m)}>
                      {savingId === m.id ? 'Saving…' : 'Confirm quotation'}
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        ))}
        {busy && <div className="chit-msg chit-assistant"><div className="chit-bubble">Reading…</div></div>}
        <div ref={endRef} />
      </div>

      {error && <p className="warn-text">{error}</p>}
      <div className="chit-input">
        <textarea
          className="item-input"
          rows={3}
          placeholder="Customer, items, place, how they pay…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button type="button" className="save-btn chit-send" disabled={busy || !text.trim()} onClick={send}>Send</button>
      </div>
    </div>
  );
}
