import { useState, useEffect } from 'react';
import { apiFetch, jsonBody } from './api';
import UsersSection from './UsersSection';
import { useRole } from './role';

export default function Settings() {
  // The Japan admin can only change the yen rate; the baht rates and the sign-in list are the super admin's.
  const japanOnly = useRole() === 'japan';
  const [rateThbToMmk, setRateThbToMmk] = useState('');
  const [rateJpyToMmk, setRateJpyToMmk] = useState('');
  const [rateThbSellMmk, setRateThbSellMmk] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'saving' | 'saved' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    apiFetch('/settings')
      .then((res) => res.json())
      .then((data) => {
        if (data.rateThbToMmk !== null) setRateThbToMmk(String(data.rateThbToMmk));
        if (data.rateJpyToMmk !== null) setRateJpyToMmk(String(data.rateJpyToMmk));
        if (data.rateThbSellMmk !== null) setRateThbSellMmk(String(data.rateThbSellMmk));
        setStatus('idle');
      })
      .catch(() => {
        setErrorMsg('Could not load current rates.');
        setStatus('error');
      });
  }, []);

  const thbToJpy = Number(rateJpyToMmk) > 0 ? Number(rateThbSellMmk) / Number(rateJpyToMmk) : 0;

  const handleSave = async () => {
    setStatus('saving');
    setErrorMsg('');
    try {
      const res = japanOnly
        ? await apiFetch('/settings/jpy', jsonBody({ rateJpyToMmk: Number(rateJpyToMmk) || 0 }))
        : await apiFetch('/settings/save', jsonBody({
            rateThbToMmk: Number(rateThbToMmk) || 0,
            rateJpyToMmk: Number(rateJpyToMmk) || 0,
            rateThbSellMmk: Number(rateThbSellMmk) || 0,
          }));
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '');
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 2000);
    } catch (e) {
      setErrorMsg(e instanceof Error && e.message ? e.message : 'Could not save the rates.');
      setStatus('error');
    }
  };

  return (
    <div className="page">
      <header className="page-header">
        <h1>Settings</h1>
        <p className="page-subtitle">{japanOnly ? 'The yen exchange rate used on quotations and orders.' : 'Exchange rates used to show quotes in all three currencies, and the people who can sign in.'}</p>
      </header>

      <div className="calc-panel" style={{ maxWidth: 420 }}>
        <h2 className="panel-label">Exchange rates</h2>

        {!japanOnly && (<>
        <div className="delivery-row">
          <label htmlFor="rate-thb-mmk">1 THB =</label>
          <div className="item-input-cost-wrap">
            <input
              id="rate-thb-mmk"
              type="number"
              step="0.01"
              placeholder="0"
              value={rateThbToMmk}
              onChange={(e) => setRateThbToMmk(e.target.value)}
              className="item-input item-input-cost"
              min="0"
            />
            <span className="currency-prefix">MMK</span>
          </div>
          <small className="rate-note">Buying rate</small>
        </div>

        <div className="delivery-row">
          <label htmlFor="rate-thb-sell">1 THB =</label>
          <div className="item-input-cost-wrap">
            <input
              id="rate-thb-sell"
              type="number"
              step="0.01"
              placeholder="0"
              value={rateThbSellMmk}
              onChange={(e) => setRateThbSellMmk(e.target.value)}
              className="item-input item-input-cost"
              min="0"
            />
            <span className="currency-prefix">MMK</span>
          </div>
          <small className="rate-note">Selling rate</small>
        </div>
        </>)}

        <div className="delivery-row">
          <label htmlFor="rate-jpy-mmk">1 JPY =</label>
          <div className="item-input-cost-wrap">
            <input
              id="rate-jpy-mmk"
              type="number"
              step="0.01"
              placeholder="0"
              value={rateJpyToMmk}
              onChange={(e) => setRateJpyToMmk(e.target.value)}
              className="item-input item-input-cost"
              min="0"
            />
            <span className="currency-prefix">MMK</span>
          </div>
        </div>

        {thbToJpy > 0 && (
          <p className="stat-sub" style={{ margin: '4px 0 14px' }}>
            Yen and baht are converted through kyat (JPY → MMK, then MMK → THB at the baht selling rate), so
            1 THB = {thbToJpy.toFixed(4)} JPY, or 1 JPY = {(1 / thbToJpy).toFixed(4)} THB.
          </p>
        )}

        <button
          className="calculate-btn"
          onClick={handleSave}
          disabled={status === 'loading' || status === 'saving'}
        >
          {status === 'saved' ? 'Saved ✓' : status === 'saving' ? 'Saving…' : 'Save rates'}
        </button>

        {status === 'error' && <p className="error-text">{errorMsg}</p>}
      </div>

      {!japanOnly && <UsersSection />}
    </div>
  );
}