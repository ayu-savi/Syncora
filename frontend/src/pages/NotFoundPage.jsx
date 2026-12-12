import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <section className="not-found">
      <p className="eyebrow">404 · WRONG TURN</p>
      <h1>This page isn’t here yet.</h1>
      <p>The Phase 1 foundation is ready. Other areas will arrive in later phases.</p>
      <Link className="primary-link" to="/">Back to overview <span aria-hidden="true">↗</span></Link>
    </section>
  );
}
