"use client";

import { MoonIcon, SunIcon } from "@heroicons/react/24/outline";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

type Theme = "light" | "dark";

const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);

  const toggle = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem("finanzas-theme", next);
      } catch {
        // Si el navegador bloquea localStorage, el tema sigue funcionando en la sesión.
      }
      return next;
    });
  }, []);

  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): { theme: Theme; toggle: () => void } {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme debe usarse dentro de ThemeProvider");
  return context;
}

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      className={compact ? "btn btn-ghost btn-xs" : "btn btn-ghost w-full justify-start"}
      aria-label="Cambiar tema claro u oscuro"
      title="Cambiar tema claro/oscuro"
    >
      {theme === "dark" ? <SunIcon className="h-3.5 w-3.5 shrink-0" /> : <MoonIcon className="h-3.5 w-3.5 shrink-0" />}
      <span>{theme === "dark" ? (compact ? "Claro" : "Tema claro") : compact ? "Oscuro" : "Tema oscuro"}</span>
    </button>
  );
}
