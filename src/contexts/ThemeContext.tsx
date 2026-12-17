import React, { createContext, useContext, useEffect, useState } from 'react';
import i18n from '../i18n';

type ThemeMode = 'light' | 'dark';
type Lang = 'ar' | 'en';

interface ThemeContextValue {
  theme: ThemeMode;
  lang: Lang;
  toggleTheme: () => void;
  toggleLang: () => void;
  setTheme: (mode: ThemeMode) => void;
  setLang: (lang: Lang) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('nile_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [lang, setLangState] = useState<Lang>(() => {
    try {
      return localStorage.getItem('nile_lang') === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('nile_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    i18n.changeLanguage(lang);
    try {
      localStorage.setItem('nile_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  const setTheme = (mode: ThemeMode) => setThemeState(mode);
  const setLang = (nextLang: Lang) => setLangState(nextLang);
  const toggleTheme = () => setThemeState((t) => (t === 'dark' ? 'light' : 'dark'));
  const toggleLang = () => setLangState((l) => (l === 'ar' ? 'en' : 'ar'));

  return (
    <ThemeContext.Provider value={{ theme, lang, toggleTheme, toggleLang, setTheme, setLang }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
