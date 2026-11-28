import { TranslateIcon } from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../lib/api.js';
import { LANGUAGES, useLanguage } from '../../lib/i18n.jsx';

/**
 * Switches the interface between English and Urdu. The choice is kept on this device and, for a
 * signed-in user, saved to the account so emails and other devices can follow it.
 */
export function LanguageSwitch({ variant = 'icon', className = '' }) {
  const { locale, setLocale } = useLanguage();
  const { user } = useAuth();
  const other = LANGUAGES.find((l) => l.code !== locale) || LANGUAGES[0];

  const change = () => {
    setLocale(other.code);
    if (user) api.patch('/users/me/preferences', { locale: other.code }).catch(() => {});
  };

  if (variant === 'text') {
    return (
      <button
        type="button"
        onClick={change}
        lang={other.code}
        className={`inline-flex min-h-9 items-center gap-2 rounded-md border border-line px-3.5 text-sm font-semibold text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink ${className}`}
      >
        <TranslateIcon size={16} aria-hidden="true" />
        {other.label}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={change}
      lang={other.code}
      aria-label={other.code === 'ur' ? 'اردو میں دیکھیں' : 'Switch to English'}
      title={other.label}
      className={`inline-flex h-11 min-w-11 items-center justify-center rounded-md px-2.5 text-sm font-bold text-ink-2 transition-colors duration-200 hover:bg-surface-3 hover:text-ink ${className}`}
    >
      {other.code === 'ur' ? 'اردو' : 'EN'}
    </button>
  );
}
