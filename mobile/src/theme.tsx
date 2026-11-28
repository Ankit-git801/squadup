// Neobrutalist tokens, matching web/src/styles.css, plus the light/dark switch.
// The chosen mode is saved on the device and pushed to the WebView over the bridge.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ThemeMode } from './bridge';

const shared = {
  ink: '#111111',
  yellow: '#ffd23f',
  pink: '#ff6b9d',
  cyan: '#3ddbd9',
  lime: '#b4f04a',
  violet: '#a48bff',
  orange: '#ff9447',
  red: '#ff5a4f',
};

const palettes = {
  light: { ...shared, bg: '#fff5df', surface: '#ffffff', surface2: '#f3ecdb', border: '#111111', text: '#111111', muted: '#55524a', shadow: '#111111' },
  dark: { ...shared, bg: '#17161c', surface: '#24232b', surface2: '#32313c', border: '#f6f1e4', text: '#f6f1e4', muted: '#b9b4a6', shadow: '#000000' },
};

export type Palette = typeof palettes.light;

interface ThemeState { mode: ThemeMode; colors: Palette; setMode: (mode: ThemeMode) => void }

const ThemeContext = createContext<ThemeState>({ mode: 'light', colors: palettes.light, setMode: () => {} });
const STORAGE_KEY = 'squadup.theme';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>(system === 'dark' ? 'dark' : 'light');

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((saved) => {
      if (saved === 'light' || saved === 'dark') setModeState(saved);
    }).catch(() => {});
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
  }, []);

  const value = useMemo(() => ({ mode, colors: palettes[mode], setMode }), [mode, setMode]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
