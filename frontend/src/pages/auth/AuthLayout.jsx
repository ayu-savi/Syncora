import { Link, Outlet } from 'react-router-dom';
import BrandMark from '../../components/BrandMark.jsx';

export default function AuthLayout() {
  return (
    <main className="auth-page">
      <Link className="auth-brand" to="/" aria-label="Syncora home">
        <BrandMark />
      </Link>
      <section className="auth-card" aria-label="Account access">
        <Outlet />
      </section>
      <p className="auth-footer">A calmer way to work together.</p>
    </main>
  );
}
