import { useEffect, useState } from 'react';
import { getApiHealth } from '../api/client.js';

function getStatusLabel(state) {
  if (state === 'loading') return 'Checking connection';
  if (state === 'connected') return 'Backend connected';
  if (state === 'degraded') return 'Database unavailable';
  return 'Backend unreachable';
}

export default function ApiStatusCard() {
  const [state, setState] = useState('loading');
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');

  async function checkHealth() {
    setState('loading');
    setError('');

    try {
      const result = await getApiHealth();
      setHealth(result);
      setState(result.status === 'ok' ? 'connected' : 'degraded');
      if (result.status !== 'ok') {
        setError('The API is responding, but its database check is not ready.');
      }
    } catch (requestError) {
      const isDegraded = requestError.status === 503 && requestError.data?.status === 'degraded';
      setHealth(isDegraded ? requestError.data : null);
      setState(isDegraded ? 'degraded' : 'unreachable');
      setError(requestError.message);
    }
  }

  useEffect(() => {
    void checkHealth();
  }, []);

  return (
    <section className={`connection-card connection-card--${state}`} aria-live="polite" aria-labelledby="connection-title">
      <div className="connection-card__top">
        <div className="connection-card__icon" aria-hidden="true">
          {state === 'connected' ? '↗' : state === 'loading' ? '◌' : '!'}
        </div>
        <span className={`status-pill status-pill--${state}`}>
          <span className="status-dot" />
          {getStatusLabel(state)}
        </span>
      </div>
      <h2 id="connection-title">Backend connection</h2>
      <p className="connection-card__description">
        This status comes from a real request to the Syncora API health endpoint.
      </p>
      <div className="connection-details">
        <div><span>API</span><strong>{state === 'connected' || state === 'degraded' ? 'Reachable' : state === 'loading' ? 'Checking…' : 'Not reachable'}</strong></div>
        <div><span>Database</span><strong>{health?.database || (state === 'loading' ? 'Checking…' : 'Unknown')}</strong></div>
      </div>
      {error && <p className="connection-error" role="status">{error}</p>}
      <button className="retry-button" type="button" onClick={() => void checkHealth()} disabled={state === 'loading'}>
        {state === 'loading' ? 'Checking…' : 'Check connection'}
        <span aria-hidden="true">↻</span>
      </button>
    </section>
  );
}
