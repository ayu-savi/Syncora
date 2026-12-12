import { useState, useRef } from 'react';

/**
 * Accessible password input component with independent show/hide visibility toggle.
 * Preserves input value, cursor position, and focus state when toggling.
 */
export default function PasswordInput({
  id,
  name,
  value,
  onChange,
  autoComplete,
  required = false,
  hasError = false,
  placeholder,
  showLabel = 'Show password',
  hideLabel = 'Hide password',
  testId,
  toggleTestId,
}) {
  const [showPassword, setShowPassword] = useState(false);
  const inputRef = useRef(null);

  const handleToggle = (e) => {
    e.preventDefault();
    const input = inputRef.current;
    const start = input ? input.selectionStart : null;
    const end = input ? input.selectionEnd : null;
    const hadFocus = typeof document !== 'undefined' && document.activeElement === input;

    setShowPassword((prev) => !prev);

    // Maintain focus and cursor selection range after type toggles
    setTimeout(() => {
      if (input && hadFocus) {
        input.focus();
        if (start !== null && end !== null) {
          try {
            input.setSelectionRange(start, end);
          } catch {}
        }
      }
    }, 0);
  };

  return (
    <div className="password-input-wrapper">
      <input
        ref={inputRef}
        autoComplete={autoComplete}
        id={id}
        name={name}
        onChange={onChange}
        required={required}
        type={showPassword ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        className={hasError ? 'input--error' : ''}
        data-testid={testId}
      />
      <button
        type="button"
        className="password-toggle-btn"
        onClick={handleToggle}
        aria-label={showPassword ? hideLabel : showLabel}
        aria-controls={id}
        data-testid={toggleTestId}
        tabIndex={0}
      >
        {showPassword ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
            <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
            <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
            <line x1="2" y1="2" x2="22" y2="22" />
          </svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
}

