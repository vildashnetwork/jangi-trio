import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { getStoredItem, setStoredItem } from './api';

export const palette = {
  cream: '#FBF7F2',
  surface: '#FFFDFC',
  burgundy: '#651D32',
  plum: '#7C2D48',
  rose: '#DDA6AD',
  champagne: '#DCC4A1',
  ink: '#26191E',
  muted: '#806F74',
  border: '#EDE2E5',
  success: '#3D7A62',
  danger: '#A33A4A',
};

export const themes = {
  light: {
    ...palette,
    background: palette.cream,
    text: palette.ink,
    accent: palette.burgundy,
    header: palette.surface,
    headerText: palette.ink,
    tabBar: palette.surface,
    overlay: 'rgba(24, 12, 17, 0.48)',
  },
  dark: {
    cream: '#0D0610',
    surface: '#1C0D20',
    burgundy: '#4A1238',
    plum: '#321126',
    rose: '#C9A3AC',
    champagne: '#E9B44C',
    ink: '#FFF4EA',
    muted: '#B8A6B6',
    border: '#3A293D',
    success: '#8CE6AC',
    danger: '#FF9A9A',
    background: '#0D0610',
    text: '#FFF4EA',
    accent: '#E9B44C',
    header: '#1C0D20',
    headerText: '#FFF4EA',
    tabBar: '#1B0710',
    overlay: 'rgba(0, 0, 0, 0.72)',
  },
};

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [mode, setMode] = useState('dark');

  useEffect(() => {
    let active = true;
    getStoredItem('themeMode')
      .then((storedMode) => {
        if (active && (storedMode === 'light' || storedMode === 'dark')) setMode(storedMode);
      })
      .catch((error) => console.error('Unable to load saved theme:', error));
    return () => { active = false; };
  }, []);

  const changeTheme = useCallback(async (nextMode) => {
    if (nextMode !== 'light' && nextMode !== 'dark') throw new TypeError('Theme must be light or dark');
    setMode(nextMode);
    await setStoredItem('themeMode', nextMode);
  }, []);
  const value = useMemo(() => ({
    mode,
    colors: themes[mode],
    changeTheme,
    toggleTheme: () => changeTheme(mode === 'dark' ? 'light' : 'dark'),
  }), [changeTheme, mode]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useAppTheme must be used within ThemeProvider');
  return context;
}
