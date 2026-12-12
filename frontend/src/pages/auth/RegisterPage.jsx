import { useState, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../state/AuthContext.jsx';
import PasswordInput from '../../components/auth/PasswordInput.jsx';

export function validateRegistration(form) {
  const errors = {};
  let general = '';

  const name = form.name.trim();
  const email = form.email.trim();
  const password = form.password;
  const confirmPassword = form.confirmPassword;

  // 1. Missing required fields check
  const missing = [];
  if (!name) missing.push('name');
  if (!email) missing.push('email');
  if (!password) missing.push('password');
  if (!confirmPassword) missing.push('confirmPassword');

  if (missing.length > 0) {
    general = 'Please fill in all required fields.';
    missing.forEach((field) => {
      errors[field] = 'Please fill in all required fields.';
    });
    return { valid: false, errors, general };
  }

  // 2. Email format validation
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Please enter a valid email address.';
    return { valid: false, errors, general: 'Please enter a valid email address.' };
  }

  // 3. Password length and UTF-8 byte size (aligned with backend passwordSchema)
  if (password.length < 12) {
    errors.password = 'Password must be at least 12 characters long.';
    return { valid: false, errors, general: 'Password must be at least 12 characters long.' };
  }
  if (new TextEncoder().encode(password).length > 72) {
    errors.password = 'Password must not exceed 72 UTF-8 bytes.';
    return { valid: false, errors, general: 'Password must not exceed 72 UTF-8 bytes.' };
  }

  // 4. Password mismatch check
  if (password !== confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
    return { valid: false, errors, general: 'Passwords do not match.' };
  }

  return { valid: true, errors: {}, general: '' };
}

export function mapRegistrationApiError(error) {
  // A. Email already registered (409 Conflict)
  if (error?.code === 'EMAIL_IN_USE' || error?.status === 409) {
    return {
      fieldErrors: {
        email: 'An account with this email already exists. Please sign in instead.',
      },
      general: 'An account with this email already exists. Please sign in instead.',
      isDuplicate: true,
    };
  }

  // B. Network or connection failure
  if (
    error?.status === 0 ||
    error?.code === 'NETWORK_ERROR' ||
    error?.name === 'TypeError' ||
    /network|failed to fetch|could not be reached|unable to connect/i.test(error?.message || '')
  ) {
    return {
      fieldErrors: {},
      general: 'Unable to connect to Syncora. Please check your internet connection and try again.',
      isDuplicate: false,
    };
  }

  // D. Backend validation error (400 Bad Request)
  if (error?.code === 'VALIDATION_ERROR' || error?.status === 400) {
    const fieldErrors = {};
    let firstMsg = '';
    if (Array.isArray(error?.details)) {
      error.details.forEach((issue) => {
        const pathField = issue.path?.[issue.path.length - 1];
        if (pathField && ['name', 'email', 'password'].includes(pathField)) {
          fieldErrors[pathField] = issue.message;
          if (!firstMsg) firstMsg = issue.message;
        }
      });
    }
    return {
      fieldErrors,
      general: firstMsg || 'Check your details and password, then try again.',
      isDuplicate: false,
    };
  }

  // C. Backend / Server error (500 or fallback)
  return {
    fieldErrors: {},
    general: "We couldn't create your account right now. Please try again.",
    isDuplicate: false,
  };
}

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirmPassword: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [generalError, setGeneralError] = useState('');
  const [isDuplicateAccount, setIsDuplicateAccount] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  function update(field) {
    return (event) => {
      const val = event.target.value;
      setForm((current) => {
        const next = { ...current, [field]: val };
        return next;
      });

      // Clear field-level error on change
      setFieldErrors((current) => {
        if (!current[field] && (field !== 'password' && field !== 'confirmPassword')) {
          return current;
        }
        const next = { ...current };
        delete next[field];
        // If password was edited and now matches confirmPassword, clear mismatch
        if ((field === 'password' || field === 'confirmPassword') && next.confirmPassword === 'Passwords do not match.') {
          const other = field === 'password' ? form.confirmPassword : form.password;
          if (val === other) {
            delete next.confirmPassword;
          }
        }
        return next;
      });

      // Clear general error if user corrected input
      setGeneralError((prev) => {
        if (isDuplicateAccount && field === 'email') {
          setIsDuplicateAccount(false);
          return '';
        }
        if (prev === 'Please fill in all required fields.' || prev === 'Passwords do not match.') {
          return '';
        }
        return prev;
      });
    };
  }

  async function handleSubmit(event) {
    event.preventDefault();

    // Prevent duplicate submissions
    if (submittingRef.current || isSubmitting) return;

    const validation = validateRegistration(form);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setGeneralError(validation.general);
      setIsDuplicateAccount(false);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setGeneralError('');
    setFieldErrors({});
    setIsDuplicateAccount(false);

    try {
      await register({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
      });
      navigate('/dashboard', { replace: true });
    } catch (requestError) {
      const mapped = mapRegistrationApiError(requestError);
      setFieldErrors(mapped.fieldErrors);
      setGeneralError(mapped.general);
      setIsDuplicateAccount(mapped.isDuplicate);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <p className="eyebrow"><span className="eyebrow-dot" /> YOUR SPACE STARTS HERE</p>
      <h1 className="auth-title">Make room for good work.</h1>
      <p className="auth-description">Create your account and get started with Syncora.</p>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <label htmlFor="register-name">Name</label>
        <input
          autoComplete="name"
          id="register-name"
          name="name"
          onChange={update('name')}
          required
          value={form.name}
          className={fieldErrors.name ? 'input--error' : ''}
          data-testid="register-name-input"
        />
        {fieldErrors.name && (
          <p className="field-error" aria-live="polite" data-testid="field-error-name">
            {fieldErrors.name}
          </p>
        )}

        <label htmlFor="register-email">Email</label>
        <input
          autoComplete="email"
          id="register-email"
          name="email"
          onChange={update('email')}
          required
          type="email"
          value={form.email}
          className={fieldErrors.email ? 'input--error' : ''}
          data-testid="register-email-input"
        />
        {fieldErrors.email && (
          <p className="field-error" aria-live="polite" data-testid="field-error-email">
            {fieldErrors.email}
          </p>
        )}

        <label htmlFor="register-password">Password</label>
        <PasswordInput
          id="register-password"
          name="password"
          autoComplete="new-password"
          value={form.password}
          onChange={update('password')}
          required
          hasError={Boolean(fieldErrors.password)}
          showLabel="Show password"
          hideLabel="Hide password"
          testId="register-password-input"
          toggleTestId="toggle-password-visibility"
        />
        {fieldErrors.password && (
          <p className="field-error" aria-live="polite" data-testid="field-error-password">
            {fieldErrors.password}
          </p>
        )}

        <label htmlFor="register-confirm-password">Confirm password</label>
        <PasswordInput
          id="register-confirm-password"
          name="confirmPassword"
          autoComplete="new-password"
          value={form.confirmPassword}
          onChange={update('confirmPassword')}
          required
          hasError={Boolean(fieldErrors.confirmPassword)}
          showLabel="Show confirm password"
          hideLabel="Hide confirm password"
          testId="register-confirm-password-input"
          toggleTestId="toggle-confirm-password-visibility"
        />
        {fieldErrors.confirmPassword && (
          <p className="field-error" aria-live="polite" data-testid="field-error-confirm-password">
            {fieldErrors.confirmPassword}
          </p>
        )}

        {generalError && (
          <div className="auth-error" role="alert" data-testid="auth-error-alert">
            <span>{generalError}</span>
            {isDuplicateAccount && (
              <Link to="/login" className="auth-error-link" data-testid="error-signin-link">
                Sign in
              </Link>
            )}
          </div>
        )}

        <button className="auth-submit" disabled={isSubmitting} type="submit" data-testid="register-submit-btn">
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <p className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></p>
    </>
  );
}