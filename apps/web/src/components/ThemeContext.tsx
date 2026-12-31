import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { applyTheme, readPref, resolveTheme, startThemeController, writePref, type Theme, type ThemePref } from "../lib/theme.ts";
import { Segmented } from "./ui.tsx";

interface ThemeState {
  pref: ThemePref;
  theme: Theme;
  setPref: (p: ThemePref) => void;
}

const ThemeContext = createContext<ThemeState>({ pref: "auto", theme: "light", setPref: () => {} });
export const useTheme = () => useContext(ThemeContext);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(readPref);
  const [theme, setTheme] = useState<Theme>(() => resolveTheme(readPref(), new Date()));

  useEffect(
    () =>
      startThemeController((t) => {
        setTheme(t);
        setPrefState(readPref());
      }),
    [],
  );

  const setPref = useCallback((p: ThemePref) => {
    writePref(p);
    setPrefState(p);
    const t = resolveTheme(p, new Date());
    applyTheme(t, true);
    setTheme(t);
  }, []);

  return <ThemeContext.Provider value={{ pref, theme, setPref }}>{children}</ThemeContext.Provider>;
}

/** Automatic follows Auckland time. The same control appears in Settings and on the phone's More page. */
export function ThemePicker() {
  const { pref, setPref } = useTheme();
  return <Segmented role="radiogroup" label="Theme" value={pref} onChange={(k) => setPref(k as ThemePref)} items={[{ key: "auto", label: "Automatic" }, { key: "light", label: "Light" }, { key: "dark", label: "Dark" }]} />;
}
