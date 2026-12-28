import { useState, useEffect, Fragment } from 'react';
import { apiFetch, jsonBody } from './api';
import { renderQuotationPng, downloadBlob } from './quotationImage';
import type { QuotationForOrder } from './Orders';
import { useRole, lockedCountryOf } from './role';

type PriceCurrency = 'THB' | 'JPY';
type PayCurrency = 'THB' | 'JPY' | 'MMK';

interface QuoteItem {
  name: string;
  sellingPrice: number; // in the quotation's price currency
  originalPrice: number;
}

interface Quotation {
  id: number;
  quote_no: string;
  customer_name: string;
  channel: string;
  quote_date: string;
  order_place: string;
  items: QuoteItem[];
  total_thb: number;
  original_thb: number;
  revenue_thb: number;
  total_mmk: number | null;
  total_jpy: number | null;
  price_currency: PriceCurrency; // what the prices were typed in
  pay_currency: PayCurrency; // what the customer is quoted and pays in
  total_pay: number | null; // total in pay_currency, as quoted
  rate_thb_to_jpy: number | null;
  rate_thb_to_mmk: number | null;
  order_id: number | null; // set once "Make Order" has turned this quotation into an order
  order_no: string | null;
}

interface CatalogItem {
  country: 'thailand' | 'japan';
  name: string;
  menu_price: number | null;
  original_cost: number | null;
}

interface FormItem {
  name: string;
  sellingPrice: string;
  originalPrice: string;
}

interface Rates {
  thbToMmk: number;
  thbToJpy: number;
}

const CHANNELS: Record<string, string> = { tiktok: 'TikTok', facebook: 'Facebook' };
const PLACES = ['Thailand', 'Japan'];

const fmt = (n: number) => Math.round(n).toLocaleString();
const money = (n: number, cur: string) => `${fmt(n)} ${cur}`;

// Quotations made before currencies existed were in baht from start to finish.
const priceCur = (q: Quotation): PriceCurrency => q.price_currency ?? 'THB';
const payCur = (q: Quotation): PayCurrency => q.pay_currency ?? 'THB';
// Lines and the total are in the price currency; the pay currency only adds the total in it.
const quoteTotal = (q: Quotation) => q.items.reduce((sum, it) => sum + it.sellingPrice, 0);
const payTotal = (q: Quotation) => q.total_pay ?? quoteTotal(q);
const alsoIn = (q: Quotation) => (payCur(q) !== priceCur(q) ? `≈ ${money(payTotal(q), payCur(q))}` : '');

const PAY_CURRENCIES: PayCurrency[] = ['THB', 'JPY', 'MMK'];
// Sensible defaults: Japan works in yen, everything else in baht.
const defaultsFor = (place: string): { price: PriceCurrency; pay: PayCurrency } =>
  place === 'Japan' ? { price: 'JPY', pay: 'JPY' } : { price: 'THB', pay: 'THB' };

// en-CA formats as YYYY-MM-DD in the local timezone.
const todayLocal = () => new Date().toLocaleDateString('en-CA');

const emptyItem = (): FormItem => ({ name: '', sellingPrice: '', originalPrice: '' });

interface QuotationProps {
  // Switches to the Orders page with the order form filled from this quotation
  // (or, if it already became an order, opens that order).
  onMakeOrder?: (q: QuotationForOrder) => void;
}

export default function Quotation({ onMakeOrder }: QuotationProps) {
  // The Japan admin can only quote for Japan; the server enforces it too.
  const lockedCountry = lockedCountryOf(useRole()); // 'Japan' | 'Thailand' | null
  const places = lockedCountry ? [lockedCountry] : PLACES;
  const [customerName, setCustomerName] = useState('');
  const [channel, setChannel] = useState('tiktok');
  const [quoteDate, setQuoteDate] = useState(todayLocal());
  const [orderPlace, setOrderPlace] = useState<string>(lockedCountry ?? 'Thailand');
  const [payCurrency, setPayCurrency] = useState<PayCurrency>(lockedCountry === 'Japan' ? 'JPY' : 'THB');
  const [items, setItems] = useState<FormItem[]>([emptyItem()]);

  const [rates, setRates] = useState<Rates | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [history, setHistory] = useState<Quotation[]>([]);
  // Senders already on the Customers page, so a returning customer can be picked from a list.
  const [customerPairs, setCustomerPairs] = useState<{ countryKey: string; sender: string }[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  // The saved quotation being edited in the form, or null when the form makes a new one.
  const [editing, setEditing] = useState<Quotation | null>(null);

  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const toggleExpanded = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Known sender names for the chosen country (Customers page spelling first), A to Z.
  const knownSenders = (() => {
    const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');
    const country = norm(orderPlace);
    const seen = new Map<string, string>();
    for (const p of customerPairs) {
      if (country && p.countryKey !== country) continue;
      if (p.sender && !seen.has(norm(p.sender))) seen.set(norm(p.sender), p.sender);
    }
    for (const q of history) {
      const name = q.customer_name.trim();
      if (name && !seen.has(norm(name))) seen.set(norm(name), name);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  })();

  // The newest saved quotation, shown as a card. history is sorted newest-first by the server.
  const lastQuotation = history[0] ?? null;

  const loadHistory = () => {
    apiFetch('/quotations')
      .then((res) => res.json())
      .then(setHistory)
      .catch(() => {});
  };

  useEffect(() => {
    loadHistory();
    apiFetch('/customers')
      .then((res) => (res.ok ? res.json() : { pairs: [] }))
      .then((data) => setCustomerPairs(Array.isArray(data.pairs) ? data.pairs : []))
      .catch(() => {});
    // The item catalogs (Items page), so a line can be picked from them and fill its prices.
    Promise.all((['thailand', 'japan'] as const).map((c) =>
      apiFetch(`/items?country=${c}`)
        .then((res) => (res.ok ? res.json() : []))
        .then((data) => (Array.isArray(data) ? data.map((i: CatalogItem) => ({ ...i, country: c })) : []))
    ))
      .then((lists) => setCatalog(lists.flat()))
      .catch(() => {});
    apiFetch('/settings')
      .then((res) => res.json())
      .then((data) => {
        if (data.rateThbToMmk && data.rateThbToJpy) {
          setRates({ thbToMmk: data.rateThbToMmk, thbToJpy: data.rateThbToJpy });
        }
      })
      .catch(() => {});
  }, []);

  const updateItem = (index: number, key: keyof FormItem, value: string) => {
    // Picking (or typing the exact name of) a catalog item fills its original and selling price.
    const country = priceCurrency === 'JPY' ? 'japan' : 'thailand';
    const hit = key === 'name' ? catalog.find((c) => c.country === country && c.name.toLowerCase() === value.trim().toLowerCase()) : undefined;
    setItems((prev) => prev.map((it, i) => {
      if (i !== index) return it;
      const next = { ...it, [key]: value };
      if (hit && hit.name.toLowerCase() !== it.name.trim().toLowerCase()) {
        next.originalPrice = hit.original_cost === null ? '' : String(hit.original_cost);
        next.sellingPrice = hit.menu_price === null ? '' : String(hit.menu_price);
      }
      return next;
    }));
  };

  const addItem = () => setItems((prev) => [...prev, emptyItem()]);

  const removeItem = (index: number) => {
    setItems((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  // Live numbers for the form. The server recalculates the same figures when the quotation is saved.
  const namedItems = items.filter((it) => it.name.trim());
  const totalEntry = namedItems.reduce((sum, it) => sum + (Number(it.sellingPrice) || 0), 0);
  const originalEntry = namedItems.reduce((sum, it) => sum + (Number(it.originalPrice) || 0), 0);
  const revenueEntry = totalEntry - originalEntry;
  const feePlace = lockedCountry ?? orderPlace;
  // Item prices are typed in yen for Japan and in baht for everywhere else.
  const priceCurrency: PriceCurrency = feePlace === 'Japan' ? 'JPY' : 'THB';

  // Everything goes through THB with the Settings rates, like the server does. A quotation being edited
  // keeps the rates it was made with (the server does the same), falling back to Settings for a missing one.
  const calcRates: Rates | null = editing
    ? (() => {
        const thbToJpy = editing.rate_thb_to_jpy || rates?.thbToJpy;
        const thbToMmk = editing.rate_thb_to_mmk || rates?.thbToMmk;
        return thbToJpy && thbToMmk ? { thbToJpy, thbToMmk } : rates;
      })()
    : rates;
  const needsRates = priceCurrency === 'JPY' || payCurrency !== 'THB' || feePlace === 'Japan';
  const ready = !needsRates || Boolean(calcRates);
  const toThb = (amount: number, cur: PriceCurrency) => (cur === 'JPY' && calcRates ? amount / calcRates.thbToJpy : amount);
  const fromThb = (thb: number, cur: PayCurrency) =>
    !calcRates ? thb : cur === 'JPY' ? thb * calcRates.thbToJpy : cur === 'MMK' ? thb * calcRates.thbToMmk : thb;
  const totalThb = toThb(totalEntry, priceCurrency);
  const totalPay = priceCurrency === payCurrency ? totalEntry : Math.round(fromThb(totalThb, payCurrency));

  const handleSubmit = async () => {
    if (!customerName.trim()) {
      setError('Enter the customer name.');
      return;
    }
    if (namedItems.length === 0) {
      setError('Add at least one item with a name.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const res = await apiFetch(editing ? '/quotations/update' : '/quotations/save', jsonBody({
        ...(editing ? { id: editing.id } : {}),
        customerName,
        channel,
        quoteDate,
        orderPlace: lockedCountry ?? orderPlace,
        payCurrency,
        items: namedItems.map((it) => ({
          name: it.name.trim(),
          sellingPrice: Number(it.sellingPrice) || 0,
          originalPrice: Number(it.originalPrice) || 0,
        })),
      }));
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Could not save the quotation.');
        return;
      }
      await res.json();
      setShowForm(false);
      setEditing(null);
      loadHistory();
    } catch {
      // a 401 has already sent us back to login
    } finally {
      setSaving(false);
    }
  };

  const closeForm = () => {
    setShowForm(false);
    setEditing(null);
  };

  // Opens the form with a saved quotation's details so any of them can be changed.
  const startEdit = (q: Quotation) => {
    setEditing(q);
    setShowForm(true);
    setCustomerName(q.customer_name);
    setChannel(q.channel);
    setQuoteDate(q.quote_date);
    setOrderPlace(q.order_place);
    setPayCurrency(payCur(q));
    setItems(q.items.map((it) => ({ name: it.name, sellingPrice: String(it.sellingPrice), originalPrice: String(it.originalPrice) })));
    setError('');
  };

  const startNew = () => {
    setEditing(null);
    setShowForm(true);
    setCustomerName('');
    setChannel('tiktok');
    setQuoteDate(todayLocal());
    setOrderPlace(lockedCountry ?? 'Thailand');
    setPayCurrency(lockedCountry === 'Japan' ? 'JPY' : 'THB');
    setItems([emptyItem()]);
    setError('');
  };

  // The currency shown under the total can also be switched on its own, without opening the form.
  const [switchingId, setSwitchingId] = useState<number | null>(null);
  const changePayCurrency = async (q: Quotation, currency: PayCurrency) => {
    if (currency === payCur(q)) return;
    setSwitchingId(q.id);
    setError('');
    try {
      const res = await apiFetch('/quotations/currency', jsonBody({ id: q.id, payCurrency: currency }));
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Could not change the currency.');
        return;
      }
      loadHistory();
    } catch {
      // a 401 has already sent us back to login
    } finally {
      setSwitchingId(null);
    }
  };

  const handleDelete = async (q: Quotation) => {
    if (!window.confirm(`Delete the quotation for ${q.customer_name}?`)) return;
    try {
      await apiFetch(`/quotations/delete/${q.id}`, { method: 'DELETE' });
    } catch {
      return;
    }
    loadHistory();
  };

  const handleDownload = async (q: Quotation) => {
    setDownloadingId(q.id);
    try {
      const blob = await renderQuotationPng({
        quoteNo: q.quote_no,
        quoteDate: q.quote_date,
        currency: priceCur(q),
        items: q.items.map((it) => ({ name: it.name, sellingPrice: it.sellingPrice })),
        equivalent: payCur(q) !== priceCur(q) ? { currency: payCur(q), amount: payTotal(q) } : null,
      });
      downloadBlob(blob, `SCG-Quotation-${q.quote_no}.png`);
    } catch {
      setError('Could not create the quotation image.');
    } finally {
      setDownloadingId(null);
    }
  };


  return (
    <div className="page">
      <header className="page-header page-header-row">
        <div>
          <h1>Quotation</h1>
          <p className="page-subtitle">Get a quotation for a customer, then turn it into an order.</p>
        </div>
        <button className="new-order-btn" onClick={startNew}>New Quotation</button>
      </header>

      {!showForm && error && <p className="error-text">{error}</p>}

      {lastQuotation && (
        <div className="calc-panel quote-latest">
          <h2 className="panel-label">Latest quotation</h2>
          <div className="quote-summary">
            <p><strong>{lastQuotation.customer_name}</strong></p>
            <p>Quotation ID: {lastQuotation.quote_no}</p>
            <p>Channel: {CHANNELS[lastQuotation.channel] ?? lastQuotation.channel}</p>
            <p>Date: {lastQuotation.quote_date}</p>
            <p>Order place: {lastQuotation.order_place}</p>
            <ol className="quote-lines">
              {lastQuotation.items.map((it, i) => (
                <li key={i}>{it.name}: {money(it.sellingPrice, priceCur(lastQuotation))}</li>
              ))}
            </ol>
            <p className="quote-total">
              Quotation is {money(quoteTotal(lastQuotation), priceCur(lastQuotation))} in total.
              {alsoIn(lastQuotation) && <><br /><span className="quote-converted">{alsoIn(lastQuotation)}</span></>}
            </p>
          </div>
          <p className="stat-sub">
            Revenue {fmt(lastQuotation.revenue_thb)} THB
            , for you only, never shown to the customer.
          </p>
          <div className="order-form-actions">
            <button
              className="save-btn"
              onClick={() => handleDownload(lastQuotation)}
              disabled={downloadingId === lastQuotation.id}
            >
              {downloadingId === lastQuotation.id ? 'Preparing…' : 'Download quotation'}
            </button>
            {onMakeOrder && (
              <button className="save-btn save-btn-secondary" onClick={() => onMakeOrder(lastQuotation)}>
                {lastQuotation.order_id ? `Open order ${lastQuotation.order_no ?? ''}` : 'Make Order'}
              </button>
            )}
            <button className="add-item-btn" onClick={() => startEdit(lastQuotation)}>Edit</button>
            <button className="order-edit-btn danger-link" onClick={() => handleDelete(lastQuotation)}>Delete</button>
          </div>
        </div>
      )}

      {showForm && (
        <div className="modal-backdrop">
        <div className="modal-card">
          <div className="modal-header">
            <h2 className="panel-label">{editing ? `Edit quotation ${editing.quote_no}` : 'New quotation'}</h2>
            <button className="item-remove" onClick={closeForm} aria-label="Close">×</button>
          </div>
          {editing?.order_id && (
            <p className="warn-text">
              Order {editing.order_no} was already made from this quotation. Changes here don't change that order, so edit the order too if it needs the same change.
            </p>
          )}

          <div className="order-form-grid">
            <div className="order-field">
              <label>Customer name</label>
              <input
                type="text"
                className="item-input"
                list="quotation-known-senders"
                placeholder={knownSenders.length ? 'Pick a customer or type a new one' : 'Customer name'}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
              <datalist id="quotation-known-senders">
                {knownSenders.map((n) => (<option key={n} value={n} />))}
              </datalist>
            </div>
            <div className="order-field">
              <label>Channel</label>
              <select className="item-input" value={channel} onChange={(e) => setChannel(e.target.value)}>
                {Object.entries(CHANNELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div className="order-field">
              <label>Date</label>
              <input
                type="date"
                className="item-input"
                value={quoteDate}
                onChange={(e) => setQuoteDate(e.target.value)}
              />
            </div>
            <div className="order-field">
              <label>Order place</label>
              <select className="item-input" value={lockedCountry ?? orderPlace} disabled={lockedCountry !== null} onChange={(e) => {
                const place = e.target.value;
                setOrderPlace(place);
                setPayCurrency(defaultsFor(place).pay);
              }}>
                {(editing && !places.includes(editing.order_place) ? [...places, editing.order_place] : places).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="order-form-grid">
            <div className="order-field">
              <label>Customer pays in (printed)</label>
              <div className="toggle-group">
                {PAY_CURRENCIES.map((c) => (
                  <button key={c} type="button" className={`toggle-btn ${payCurrency === c ? 'is-active' : ''}`} onClick={() => setPayCurrency(c)}>{c}</button>
                ))}
              </div>
            </div>
          </div>
          {!ready && <p className="warn-text">Set the exchange rates in Settings to use this currency.</p>}

          <h3 className="order-subheading">Items (prices in {priceCurrency})</h3>
          <datalist id="quote-catalog-items">
            {catalog.filter((c) => c.country === (priceCurrency === 'JPY' ? 'japan' : 'thailand')).map((c, i) => (
              <option key={i} value={c.name} />
            ))}
          </datalist>
          <div className="order-item-lines">
            {items.map((it, index) => (
              <div className="item-row" key={index}>
                <input
                  type="text"
                  className="item-input"
                  style={{ flex: 1 }}
                  list="quote-catalog-items"
                  placeholder={`Item ${index + 1} name (from catalog or your own)`}
                  value={it.name}
                  onChange={(e) => updateItem(index, 'name', e.target.value)}
                />
                <input
                  type="number"
                  className="item-input order-item-price"
                  min="0"
                  placeholder="Original price"
                  value={it.originalPrice}
                  onChange={(e) => updateItem(index, 'originalPrice', e.target.value)}
                  aria-label="Original price"
                />
                <input
                  type="number"
                  className="item-input order-item-price"
                  min="0"
                  placeholder="Selling price"
                  value={it.sellingPrice}
                  onChange={(e) => updateItem(index, 'sellingPrice', e.target.value)}
                  aria-label="Selling price"
                />
                <button
                  className="item-remove"
                  onClick={() => removeItem(index)}
                  disabled={items.length === 1}
                  aria-label="Remove item"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="order-form-actions">
            <button className="add-item-btn" onClick={addItem}>+ Add item</button>
          </div>

          <div className="order-form-grid" style={{ marginTop: 16 }}>
            <div className="order-field">
              <label>Revenue (selling minus original, auto)</label>
              <div className={`order-profit ${revenueEntry < 0 ? 'profit-negative' : ''}`}>{money(revenueEntry, priceCurrency)}</div>
            </div>
            <div className="order-field">
              <label>Total in {priceCurrency}</label>
              <div className="order-profit">{money(totalEntry, priceCurrency)}</div>
            </div>
            <div className="order-field">
              <label>Total also shown in {payCurrency}</label>
              <div className={`order-profit ${payCurrency !== priceCurrency && ready ? 'order-converted' : ''}`}>
                {payCurrency === priceCurrency ? 'Same as the total' : ready ? `≈ ${money(totalPay, payCurrency)}` : 'Set rates in Settings'}
              </div>
            </div>
          </div>

          {error && <p className="error-text">{error}</p>}

          <div className="order-form-actions">
            <button className="save-btn" onClick={handleSubmit} disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create quotation'}
            </button>
            <button className="add-item-btn" onClick={closeForm} disabled={saving}>
              Cancel
            </button>
          </div>
        </div>
        </div>
      )}

      <div className="calc-panel">
        <h2 className="panel-label">All quotations</h2>
        {history.length === 0 ? (
          <p className="empty-state">No quotations yet.</p>
        ) : (
          <div className="orders-table-wrap">
            <table className="items-table orders-compact quotations-compact">
              <thead>
                <tr>
                  <th>Quotation</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th className="num-col">Total</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {history.map((q) => {
                  const isOpen = expanded.has(q.id);
                  return (
                    <Fragment key={q.id}>
                      <tr className={isOpen ? 'is-open' : ''}>
                        <td>
                          <span className="cell-main">{q.quote_no}</span>
                          <span className="cell-sub">{q.quote_date}</span>
                        </td>
                        <td>
                          <span className="cell-main">{q.customer_name}</span>
                          <span className="cell-sub">{q.items.map((i) => i.name).join(', ')}</span>
                        </td>
                        <td>
                          <span className={`status-pill ${q.order_id ? 'status-paid' : ''}`}>
                            {q.order_id ? 'Ordered' : 'Quoted'}
                          </span>
                        </td>
                        <td className="items-price-cell num-col">
                          {money(quoteTotal(q), priceCur(q))}
                          {alsoIn(q) && <span className="quote-converted">{alsoIn(q)}</span>}
                        </td>
                        <td className="row-action-cell">
                          <button
                            className={`details-btn ${isOpen ? 'is-open' : ''}`}
                            onClick={() => toggleExpanded(q.id)}
                            aria-expanded={isOpen}
                          >
                            Details
                            <span className="details-caret" aria-hidden="true">▾</span>
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="detail-row">
                          <td colSpan={5}>
                            <div className="order-detail">
                              <dl className="detail-grid">
                                <div><dt>Order place</dt><dd>{q.order_place}</dd></div>
                                <div><dt>Channel</dt><dd>{CHANNELS[q.channel] ?? q.channel}</dd></div>
                                <div><dt>Prices and total in</dt><dd>{priceCur(q)}</dd></div>
                                <div className="detail-wide">
                                  <dt>Total also shown in (printed under the total)</dt>
                                  <dd>
                                    <div className="toggle-group">
                                      {PAY_CURRENCIES.map((c) => (
                                        <button
                                          key={c}
                                          type="button"
                                          className={`toggle-btn ${payCur(q) === c ? 'is-active' : ''}`}
                                          disabled={switchingId === q.id}
                                          onClick={() => changePayCurrency(q, c)}
                                        >
                                          {c === priceCur(q) ? `${c} only` : c}
                                        </button>
                                      ))}
                                    </div>
                                    {payCur(q) !== priceCur(q) && (
                                      <span className="quote-converted">≈ {money(payTotal(q), payCur(q))}</span>
                                    )}
                                  </dd>
                                </div>
                                <div><dt>In MMK</dt><dd className="items-price-cell">{q.total_mmk === null ? '—' : `${fmt(q.total_mmk)} MMK`}</dd></div>
                                <div><dt>In Yen</dt><dd className="items-price-cell">{q.total_jpy === null ? '—' : `${fmt(q.total_jpy)} Yen`}</dd></div>
                                <div><dt>Original cost</dt><dd className="items-price-cell">{fmt(q.original_thb)} THB</dd></div>
                                <div>
                                  <dt>Revenue</dt>
                                  <dd className={`items-price-cell ${q.revenue_thb < 0 ? 'profit-negative' : ''}`}>{fmt(q.revenue_thb)} THB</dd>
                                </div>
                              </dl>
                              <div className="detail-items">
                                <span className="detail-label">Items</span>
                                <ul>
                                  {q.items.map((it, i) => (
                                    <li key={i}><span>{it.name}: {money(it.sellingPrice, priceCur(q))}</span></li>
                                  ))}
                                </ul>
                              </div>
                              <div className="detail-actions">
                                {onMakeOrder && (
                                  <button className="save-btn" onClick={() => onMakeOrder(q)}>
                                    {q.order_id ? `Open order ${q.order_no ?? ''}` : 'Make Order'}
                                  </button>
                                )}
                                <button
                                  className="add-item-btn"
                                  onClick={() => handleDownload(q)}
                                  disabled={downloadingId === q.id}
                                >
                                  {downloadingId === q.id ? 'Preparing…' : 'Download'}
                                </button>
                                <button className="add-item-btn" onClick={() => startEdit(q)}>Edit</button>
                                <button className="order-edit-btn danger-link" onClick={() => handleDelete(q)}>Delete</button>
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
    </div>
  );
}
