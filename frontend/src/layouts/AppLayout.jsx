import { Link, Outlet, useLocation } from 'react-router-dom';
import Sidebar from '../components/Sidebar.jsx';

export default function AppLayout() {
  const { pathname } = useLocation();
  const isWorkspacePath = pathname.startsWith('/workspaces');
  const pageName = isWorkspacePath ? 'Workspaces' : 'Overview';

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        <header className="topbar">
          <div className="breadcrumb">
            <Link to="/dashboard">Syncora</Link>
            <span aria-hidden="true">/</span>
            <strong>{pageName}</strong>
          </div>
          <div className="topbar-actions">
            <span className="phase-label"><span /> PHASE 01 · FOUNDATION</span>
            <button className="avatar-button" type="button" aria-label="Syncora profile">S</button>
          </div>
        </header>
        <main className="page-content"><Outlet /></main>
      </div>
    </div>
  );
}
