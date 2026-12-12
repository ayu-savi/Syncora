import { Link } from 'react-router-dom';
import ApiStatusCard from '../../components/ApiStatusCard.jsx';
import FeaturePreview from '../../components/FeaturePreview.jsx';

export default function DashboardPage() {
  return (
    <div className="dashboard">
      <section className="welcome-section">
        <div className="welcome-copy">
          <p className="eyebrow"><span className="eyebrow-dot" /> YOUR SPACE TO THINK TOGETHER</p>
          <h1>Make space<br />for <em>good work.</em></h1>
          <p className="welcome-description">
            A more connected place for your team to make progress. Your Syncora foundation is ready.
          </p>
          <div className="welcome-meta">
            <span className="meta-icon" aria-hidden="true">✳</span>
            <span><strong>Workspace first.</strong> Everything else grows from here.</span>
          </div>
          <Link className="primary-link dashboard-workspaces-link" to="/workspaces">
            Open your workspaces <span aria-hidden="true">↗</span>
          </Link>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="art-orbit art-orbit--one" />
          <div className="art-orbit art-orbit--two" />
          <div className="art-core"><span>S</span></div>
          <span className="art-spark art-spark--one">✳</span>
          <span className="art-spark art-spark--two">✦</span>
          <span className="art-label">A LITTLE MORE IN SYNC</span>
        </div>
      </section>

      <section className="foundation-section">
        <div className="section-heading">
          <div><p className="eyebrow">THE BEGINNING</p><h2>Your foundation is in place.</h2></div>
          <span className="foundation-badge"><span /> READY TO BUILD</span>
        </div>
        <div className="foundation-grid">
          <FeaturePreview />
          <ApiStatusCard />
        </div>
      </section>

      <footer className="page-footer">
        <span><strong>syncora</strong> · Workspace-first collaboration</span>
        <span>Built one thoughtful phase at a time <span aria-hidden="true">✳</span></span>
      </footer>
    </div>
  );
}
