// Interface language (English or Urdu).
//
// Text is translated where it is drawn: the shared UI components (buttons, headings, form labels,
// badges, dialogs, toasts, navigation) pass their text through tr(), which looks the English
// string up in the Urdu dictionary and falls back to English when there is no entry. Pages keep
// their English source text, so adding a translation never means touching a page.
// Text typed by people (requests, messages, reviews) is never translated.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { storage } from './storage.js';

export const LANGUAGES = [
  { code: 'en', label: 'English', dir: 'ltr' },
  { code: 'ur', label: 'اردو', dir: 'rtl' },
];

let dictionary = null;

/** Translates one interface string. Anything that is not a plain string is returned untouched. */
export function tr(text) {
  if (!dictionary || typeof text !== 'string') return text;
  return dictionary[text] ?? dictionary[text.trim()] ?? text;
}

async function loadDictionary(code) {
  if (code !== 'ur') return null;
  const mod = await import('../locales/ur.js');
  return mod.default;
}

function applyToDocument(code) {
  const lang = LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
  document.documentElement.lang = lang.code;
  document.documentElement.dir = lang.dir;
}

const LanguageContext = createContext({ locale: 'en', setLocale: () => {} });

export function LanguageProvider({ children }) {
  const [locale, setLocaleState] = useState('en');
  // `ready` is the locale whose dictionary is loaded; the app re-mounts when it changes so every
  // component draws its text again in the new language.
  const [ready, setReady] = useState('en');

  const setLocale = useCallback((code) => {
    const next = LANGUAGES.some((l) => l.code === code) ? code : 'en';
    storage.set('locale', next);
    setLocaleState(next);
  }, []);

  const { user } = useAuth();
  useEffect(() => {
    const saved = storage.get('locale', null);
    if (saved) setLocaleState(saved);
    else if (user?.locale) setLocaleState(user.locale);
  }, [user?.locale]);

  useEffect(() => {
    let cancelled = false;
    loadDictionary(locale)
      .then((dict) => {
        if (cancelled) return;
        dictionary = dict;
        applyToDocument(locale);
        setReady(locale);
      })
      .catch(() => {
        if (cancelled) return;
        dictionary = null;
        applyToDocument('en');
        setReady('en');
      });
    return () => {
      cancelled = true;
    };
  }, [locale]);

  const value = useMemo(() => ({ locale: ready, setLocale }), [ready, setLocale]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

/** For the few places that write text as plain children: <T>Some text</T>. */
export function T({ children }) {
  return tr(children);
}
