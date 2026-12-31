"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

const LINKS = [
  { href: "/", label: "Resumen", icon: "◫" },
  { href: "/movimientos", label: "Movimientos", icon: "☰" },
  { href: "/importar", label: "Importar", icon: "⇪" },
  { href: "/presupuestos", label: "Presupuestos", icon: "◎" },
  { href: "/cuentas", label: "Cuentas", icon: "▤" },
  { href: "/recurrentes", label: "Recurrentes", icon: "↻" },
  { href: "/ajustes", label: "Ajustes", icon: "⚙" },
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
    <div className="min-h-screen flex flex-col md:flex-row">
      <aside className={`${menuOpen ? "block" : "hidden"} md:flex md:w-60 md:flex-col bg-[#0f172a] text-slate-200 p-4`}>
        <div className="flex items-center justify-between mb-8">
          <div>
            <div className="text-lg font-bold text-white tracking-tight">Mis Finanzas</div>
            <div className="text-xs text-slate-400">COP · Telegram bot</div>
          </div>
          <button className="md:hidden text-slate-300" onClick={() => setMenuOpen(false)}>✕</button>
        </div>
        <nav className="flex flex-col gap-1 flex-1">
          {LINKS.map((link) => {
            const active = pathname === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active ? "bg-emerald-600 text-white" : "text-slate-300 hover:bg-slate-800"
                }`}
              >
                <span className="w-5 text-center opacity-80">{link.icon}</span>
                {link.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-6 border-t border-slate-700 pt-4 text-xs text-slate-400">
          <div className="mb-2 truncate">👤 {userName || "Mi cuenta"}</div>
          <button onClick={logout} className="text-slate-300 hover:text-white underline">
            Cerrar sesión
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        <header className="md:hidden flex items-center justify-between bg-[#0f172a] text-white px-4 py-3">
          <span className="font-semibold">Mis Finanzas</span>
          <button onClick={() => setMenuOpen(!menuOpen)} className="px-2 py-1 border border-slate-600 rounded">
            ☰
          </button>
        </header>
        <main className="max-w-6xl mx-auto p-4 md:p-7">{children}</main>
      </div>
    </div>
  );
}
