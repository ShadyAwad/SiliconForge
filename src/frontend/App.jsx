import { useEffect, useMemo, useState } from 'react';
import SiliconBackground from './components/SiliconBackground.jsx';

const formatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD'
});

function formatPrice(cents) {
  return formatter.format((Number(cents) || 0) / 100);
}

function getAvailability(product) {
  return Math.max(0, product.stock_on_hand - product.reserved_stock);
}

export default function App() {
  const [health, setHealth] = useState({ ok: false, database: 'checking' });
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function loadDashboard() {
      try {
        const [healthResponse, productsResponse] = await Promise.all([
          fetch('/api/health'),
          fetch('/api/products')
        ]);

        if (!healthResponse.ok || !productsResponse.ok) {
          throw new Error('The inventory API did not return a healthy response.');
        }

        const [healthPayload, productsPayload] = await Promise.all([
          healthResponse.json(),
          productsResponse.json()
        ]);

        if (!cancelled) {
          setHealth(healthPayload);
          setProducts(productsPayload.products ?? []);
          setError('');
        }
      } catch (requestError) {
        if (!cancelled) {
          setError(requestError.message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadDashboard();

    return () => {
      cancelled = true;
    };
  }, []);

  const metrics = useMemo(() => {
    const totalProducts = products.length;
    const availableUnits = products.reduce((total, product) => total + getAvailability(product), 0);
    const reservedUnits = products.reduce((total, product) => total + Number(product.reserved_stock || 0), 0);
    const inventoryValue = products.reduce(
      (total, product) => total + getAvailability(product) * Number(product.price_cents || 0),
      0
    );

    return { totalProducts, availableUnits, reservedUnits, inventoryValue };
  }, [products]);

  return (
    <main className="app-shell">
      <SiliconBackground />

      <section className="dashboard-header" aria-labelledby="page-title">
        <div>
          <p className="eyebrow">Bare Metal Exchange</p>
          <h1 id="page-title">SiliconForge Inventory</h1>
          <p className="summary">
            Live component inventory, reservation pressure, and backend health in one development view.
          </p>
        </div>
        <div className="status-panel" aria-label="Backend status">
          <span className={health.ok ? 'status-light online' : 'status-light'} />
          <div>
            <strong>{health.ok ? 'Backend online' : 'Backend unavailable'}</strong>
            <span>Database: {health.database}</span>
          </div>
        </div>
      </section>

      <section className="metrics-grid" aria-label="Inventory metrics">
        <article>
          <span>Products</span>
          <strong>{metrics.totalProducts}</strong>
        </article>
        <article>
          <span>Available units</span>
          <strong>{metrics.availableUnits}</strong>
        </article>
        <article>
          <span>Reserved units</span>
          <strong>{metrics.reservedUnits}</strong>
        </article>
        <article>
          <span>Available value</span>
          <strong>{formatPrice(metrics.inventoryValue)}</strong>
        </article>
      </section>

      <section className="inventory-panel" aria-labelledby="inventory-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Catalog</p>
            <h2 id="inventory-title">Component Inventory</h2>
          </div>
          <span>{loading ? 'Loading' : `${products.length} SKUs`}</span>
        </div>

        {error ? <p className="notice error">{error}</p> : null}

        {!error && !loading && products.length === 0 ? (
          <p className="notice">No products yet. Add rows to the products table and refresh this view.</p>
        ) : null}

        {products.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Available</th>
                  <th>Reserved</th>
                  <th>Price</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id}>
                    <td>{product.sku}</td>
                    <td>{product.name}</td>
                    <td>{product.component_type}</td>
                    <td>{getAvailability(product)}</td>
                    <td>{product.reserved_stock}</td>
                    <td>{formatPrice(product.price_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </main>
  );
}