import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { formatDateTime, formatNAD } from '../lib/format';
import { Empty, ErrorBanner, Pager } from '../components/ui.jsx';

const TEMPLATE = 'sku,name,category,price,in_stock\nWB-0001,Brown Bread 700g,Bakery,17.99,yes\nWB-0002,Coca-Cola 2L,Beverages,27.50,yes\n';
const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;

export default function CataloguePage() {
  const [categories, setCategories] = useState([]);
  const [data, setData] = useState({ products: [], total: 0, page: 0, pageSize: 25 });
  const [page, setPage] = useState(0);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [importResult, setImportResult] = useState(null);
  const [importErrors, setImportErrors] = useState(null);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => { api.categories().then((r) => setCategories(r.categories)).catch(setError); }, []);

  const load = useCallback(async () => {
    try {
      setData(await api.products({ page, category, q: query }));
      setError(null);
    } catch (e) { setError(e); } finally { setLoading(false); }
  }, [page, category, query]);
  useEffect(() => { load(); }, [load]);

  const categoryName = (slug) => categories.find((c) => c.slug === slug)?.name ?? slug;

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true); setImportErrors(null); setImportResult(null); setError(null);
    try {
      setImportResult((await api.importProducts(file)).result);
      await load();
    } catch (err) {
      if (err.code === 'IMPORT_INVALID') setImportErrors({ message: err.message, rows: err.details ?? [] });
      else setError(err);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async (product, patch) => {
    try {
      const { product: updated } = await api.updateProduct(product.id, patch);
      setData((d) => ({ ...d, products: d.products.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)) }));
    } catch (e) { setError(e); }
  };

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Catalogue</h1>
          <p className="muted">Prices shown to customers are estimates. Update them whenever Woermann Brock changes shelf prices. Every change is logged.</p>
        </div>
      </header>

      <div className="card import-box">
        <div>
          <strong>Upload price list (CSV)</strong>
          <p className="muted small">
            Columns: sku, name, category, price, in_stock (yes/no). Products are matched by SKU: existing ones are updated, new ones added.
            If any row has a problem, nothing is changed. <a href={TEMPLATE_HREF} download="osona-price-list-template.csv">Download template</a>
          </p>
        </div>
        <label className="btn btn-primary file-btn">
          {importing ? 'Uploading…' : 'Choose CSV file'}
          <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={upload} disabled={importing} hidden />
        </label>
      </div>

      {importResult && (
        <div className="banner banner-ok">
          Price list imported: {importResult.inserted} new, {importResult.updated} updated, {importResult.price_changes} price change(s).
          <button className="link" onClick={() => setImportResult(null)}>Dismiss</button>
        </div>
      )}
      {importErrors && (
        <div className="banner banner-error column">
          <strong>{importErrors.message}</strong>
          <table className="table compact">
            <thead><tr><th>Row</th><th>SKU</th><th>Problem</th></tr></thead>
            <tbody>
              {importErrors.rows.slice(0, 50).map((r, i) => <tr key={i}><td>{r.row}</td><td>{r.sku || '—'}</td><td>{r.error}</td></tr>)}
            </tbody>
          </table>
          {importErrors.rows.length > 50 && <p className="small">…and {importErrors.rows.length - 50} more.</p>}
        </div>
      )}
      <ErrorBanner error={error} onClose={() => setError(null)} />

      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setPage(0); setQuery(search.trim()); }}>
        <input placeholder="Search name or SKU" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={category} onChange={(e) => { setPage(0); setCategory(e.target.value); }}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        <button className="btn btn-ghost">Search</button>
      </form>

      {loading ? <Empty>Loading…</Empty> : data.products.length === 0 ? <Empty>No products yet. Upload a price list to begin.</Empty> : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr><th>SKU</th><th>Name</th><th>Category</th><th className="num">Price</th><th>In stock</th><th>Last updated</th></tr>
            </thead>
            <tbody>
              {data.products.map((p) => (
                <tr key={p.id}>
                  <td className="mono">{p.sku}</td>
                  <td>{p.name}</td>
                  <td>{categoryName(p.category)}</td>
                  <td className="num"><PriceCell product={p} onSave={(price) => save(p, { price })} /></td>
                  <td>
                    <label className="switch">
                      <input type="checkbox" checked={p.in_stock} onChange={(e) => save(p, { in_stock: e.target.checked })} />
                      <span>{p.in_stock ? 'Yes' : 'No'}</span>
                    </label>
                  </td>
                  <td className="muted small">{formatDateTime(p.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </section>
  );
}

function PriceCell({ product, onSave }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(product.price));
  if (!editing) {
    return <button className="link" title="Click to change price" onClick={() => { setValue(String(product.price)); setEditing(true); }}>{formatNAD(product.price)}</button>;
  }
  const commit = () => {
    const n = Number(value.replace(',', '.'));
    setEditing(false);
    if (Number.isFinite(n) && n >= 0 && n !== Number(product.price)) onSave(Math.round(n * 100) / 100);
  };
  return (
    <input className="price-input" value={value} autoFocus inputMode="decimal"
      onChange={(e) => setValue(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }} />
  );
}
