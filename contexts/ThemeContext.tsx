import React, { createContext, useState, useContext, useEffect, useMemo, useRef } from 'react';

type Theme = 'light' | 'dark';

interface ThemeContextType {
  theme: Theme;
  themeSaveIssue: boolean;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const savedTheme = localStorage.getItem('theme');
      if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme;
    } catch {
      // The device preference is still available when browser storage is blocked.
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [themeSaveIssue, setThemeSaveIssue] = useState(false);
  const explicitThemeChoice = useRef(false);

  useEffect(() => {
    const chosen = explicitThemeChoice.current;
    explicitThemeChoice.current = false;
    const root = window.document.documentElement;
    root.classList.remove(theme === 'light' ? 'dark' : 'light');
    root.classList.add(theme);
     try {
        localStorage.setItem('theme', theme);
        if (chosen) setThemeSaveIssue(false);
    } catch (error) {
        if (chosen) setThemeSaveIssue(true);
        console.warn('Could not save theme to localStorage');
    }
  }, [theme]);

  const toggleTheme = () => {
    explicitThemeChoice.current = true;
    setTheme((prevTheme) => (prevTheme === 'light' ? 'dark' : 'light'));
  };

  const value = useMemo(() => ({ theme, toggleTheme, themeSaveIssue }), [theme, themeSaveIssue]);

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
