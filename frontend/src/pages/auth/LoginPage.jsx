import { useState, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../state/AuthContext.jsx';
import PasswordInput from '../../components/auth/PasswordInput.jsx';

export function mapLoginApiError(error) {
  if (
    error?.status === 0 ||
    error?.code === 'NETWORK_ERROR' ||
    error?.name === 'TypeError' ||
    /network|failed to fetch|could not be reached|unable to connect/i.test(error?.message || '')
  ) {
    return 'Unable to connect to Syncora. Please check your internet connection and try again.';
  }
  if (error?.code === 'INVALID_CREDENTIALS' || error?.status === 401 || error?.status === 400) {
    return 'Email or password is incorrect.';
  }
  if (error?.status >= 500) {
    return "We couldn't sign you in right now. Please try again.";
  }
  return 'We could not sign you in. Please try again.';
}

export default function LoginPage() {
  const { login, authError } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  async function handleSubmit(event) {
    event.preventDefault();

    // Prevent duplicate submissions
    if (submittingRef.current || isSubmitting) return;

    setError('');
    const trimmedEmail = email.trim();

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please fill in all required fields.');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      await login({ email: trimmedEmail, password });
      navigate(location.state?.from?.pathname || '/dashboard', { replace: true });
    } catch (requestError) {
      setError(mapLoginApiError(requestError));
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <p className="eyebrow"><span className="eyebrow-dot" /> WELCOME BACK</p>
      <h1 className="auth-title">Good to see you.</h1>
      <p className="auth-description">Sign in to return to your Syncora space.</p>
      {authError && <p className="auth-error" role="status">{authError}</p>}
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <label htmlFor="login-email">Email</label>
        <input
          autoComplete="email"
          id="login-email"
          name="email"
          onChange={(event) => {
            setEmail(event.target.value);
            if (error) setError('');
          }}
          required
          type="email"
          value={email}
          data-testid="login-email-input"
        />

        <label htmlFor="login-password">Password</label>
        <PasswordInput
          id="login-password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (error) setError('');
          }}
          required
          showLabel="Show password"
          hideLabel="Hide password"
          testId="login-password-input"
          toggleTestId="toggle-login-password-visibility"
        />

        {error && <p className="auth-error" role="alert" data-testid="login-error-alert">{error}</p>}

        <button className="auth-submit" disabled={isSubmitting} type="submit" data-testid="login-submit-btn">
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="auth-switch">New to Syncora? <Link to="/register">Create an account</Link></p>
    </>
  );
}