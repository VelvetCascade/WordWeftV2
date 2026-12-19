import React, { createContext, useState, useContext, useEffect, useMemo, useCallback } from 'react';

type Theme = 'light' | 'dark';
const deviceColorScheme = '(prefers-color-scheme: dark)';
const readDeviceTheme = (): Theme => window.matchMedia?.(deviceColorScheme).matches ? 'dark' : 'light';

interface ThemeContextType {
  theme: Theme;
  themeSaveIssue: boolean;
  toggleTheme: () => void;
  followsDevice: boolean;
  useDeviceAppearance: () => void;
  retryAppearanceSave: () => boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [{ theme, source }, setAppearance] = useState<{ theme: Theme; source: 'device' | 'saved' | 'chosen' }>(() => {
    try {
      const savedTheme = localStorage.getItem('theme');
      if (savedTheme === 'light' || savedTheme === 'dark') return { theme: savedTheme, source: 'saved' };
    } catch {
      // The device preference is still available when browser storage is blocked.
    }
    return { theme: readDeviceTheme(), source: 'device' };
  });

  const [themeSaveIssue, setThemeSaveIssue] = useState(false);

  useEffect(() => {
    if (source !== 'device' || !window.matchMedia) return;
    const device = window.matchMedia(deviceColorScheme);
    const followDevice = () => {
      const next = device.matches ? 'dark' : 'light';
      setAppearance(current => current.source === 'device' && current.theme !== next
        ? { theme: next, source: 'device' } : current);
    };
    followDevice();
    if (typeof device.addEventListener === 'function') {
      device.addEventListener('change', followDevice);
      return () => device.removeEventListener('change', followDevice);
    }
    device.addListener?.(followDevice);
    return () => device.removeListener?.(followDevice);
  }, [source]);

  useEffect(() => {
    const syncAppearance = (event: StorageEvent) => {
      if (event.key !== 'theme' && event.key !== null) return;
      try {
        if (event.storageArea !== localStorage) return;
        const saved = localStorage.getItem('theme');
        if (saved === 'light' || saved === 'dark') setAppearance({ theme: saved, source: 'saved' });
        else setAppearance({ theme: readDeviceTheme(), source: 'device' });
        setThemeSaveIssue(false);
      } catch {
        // Another tab's choice can't be read when storage is blocked.
      }
    };
    window.addEventListener('storage', syncAppearance);
    return () => window.removeEventListener('storage', syncAppearance);
  }, []);

  const saveChosenTheme = useCallback((chosenTheme: Theme) => {
    try {
      localStorage.setItem('theme', chosenTheme);
      setThemeSaveIssue(false);
      return true;
    } catch {
      setThemeSaveIssue(true);
      console.warn('Could not save theme to localStorage');
      return false;
    }
  }, []);

  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove(theme === 'light' ? 'dark' : 'light');
    root.classList.add(theme);
    if (source === 'chosen') saveChosenTheme(theme);
  }, [theme, source, saveChosenTheme]);

  const retryAppearanceSave = useCallback(() => source === 'chosen' && saveChosenTheme(theme),
    [source, theme, saveChosenTheme]);

  const toggleTheme = useCallback(() => {
    setAppearance(previous => ({ theme: previous.theme === 'light' ? 'dark' : 'light', source: 'chosen' }));
  }, []);

  const followsDevice = source === 'device';
  const useDeviceAppearance = useCallback(() => {
    const next = readDeviceTheme();
    setAppearance({ theme: next, source: 'device' });
    try {
      localStorage.removeItem('theme');
      setThemeSaveIssue(false);
    } catch {
      setThemeSaveIssue(true);
      console.warn('Could not clear the saved appearance');
    }
  }, []);
  const value = useMemo(() => ({ theme, toggleTheme, themeSaveIssue, followsDevice, useDeviceAppearance, retryAppearanceSave }),
    [theme, toggleTheme, themeSaveIssue, followsDevice, useDeviceAppearance, retryAppearanceSave]);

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
