"use client";

import {
  ArrowLeftStartOnRectangleIcon,
  ArrowPathIcon,
  ArrowsRightLeftIcon,
  BanknotesIcon,
  Bars3Icon,
  ChartPieIcon,
  Cog6ToothIcon,
  HomeIcon,
  SparklesIcon,
  UserIcon,
  WalletIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { ThemeToggle } from "./Theme";

const LINKS = [
  { href: "/", label: "Resumen", Icon: HomeIcon },
  { href: "/lukitas", label: "Lukitas", Icon: SparklesIcon },
  { href: "/movimientos", label: "Movimientos", Icon: ArrowsRightLeftIcon },
  { href: "/presupuestos", label: "Presupuestos", Icon: ChartPieIcon },
  { href: "/cuentas", label: "Cuentas", Icon: WalletIcon },
  { href: "/recurrentes", label: "Recurrentes", Icon: ArrowPathIcon },
  { href: "/prestamos", label: "Préstamos", Icon: BanknotesIcon },
  { href: "/ajustes", label: "Ajustes", Icon: Cog6ToothIcon },
];

export function AppShell({ children, userName }: { children: React.ReactNode; userName?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-canvas text-ink">
      <aside
        className={`${menuOpen ? "block" : "hidden"} md:flex md:w-52 md:flex-col bg-sidebar text-sidebar-text p-3`}
      >
        <div className="flex items-center justify-between mb-4 px-1">
          <div>
            <div className="text-sm font-bold text-white tracking-tight">Mis Finanzas</div>
            <div className="text-[10px] text-sidebar-text/70">COP · Telegram bot</div>
          </div>
          <button
            type="button"
            className="md:hidden text-sidebar-text"
            onClick={() => setMenuOpen(false)}
            aria-label="Cerrar menú"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex flex-col gap-0.5 flex-1">
          {LINKS.map(({ href, label, Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setMenuOpen(false)}
                className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  active ? "bg-accent text-white" : "text-sidebar-text hover:bg-white/5"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0 opacity-90" />
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-4 border-t border-white/10 pt-3 space-y-2 text-[11px] text-sidebar-text">
          <div className="truncate px-1 flex items-center gap-1.5">
            <UserIcon className="h-3.5 w-3.5 shrink-0" />
            {userName || "Mi cuenta"}
          </div>
          <div className="[&_.btn]:bg-transparent [&_.btn]:border-white/15 [&_.btn]:text-sidebar-text [&_.btn]:hover:bg-white/5">
            <ThemeToggle />
          </div>
          <button
            type="button"
            onClick={logout}
            className="px-1 text-sidebar-text hover:text-white inline-flex items-center gap-1.5"
          >
            <ArrowLeftStartOnRectangleIcon className="h-3.5 w-3.5" />
            Cerrar sesión
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        <header className="md:hidden flex items-center justify-between bg-sidebar text-white px-3 py-2">
          <span className="text-sm font-semibold">Mis Finanzas</span>
          <div className="flex items-center gap-2 [&_.btn]:bg-transparent [&_.btn]:border-white/15 [&_.btn]:text-sidebar-text">
            <ThemeToggle compact />
            <button
              type="button"
              onClick={() => setMenuOpen(!menuOpen)}
              className="p-1 border border-white/20 rounded"
              aria-label="Abrir menú"
            >
              <Bars3Icon className="h-5 w-5" />
            </button>
          </div>
        </header>
        <main className="max-w-6xl mx-auto p-3 md:p-5">{children}</main>
      </div>
    </div>
  );
}
