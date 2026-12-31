import type { Metadata } from "next";
import { ModalProvider } from "@/components/Modal";
import { ThemeProvider } from "@/components/Theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mis Finanzas · COP",
  description: "Gestor de finanzas personal con registro rápido desde Telegram",
};

const themeInitScript = `(function(){try{var t=localStorage.getItem('finanzas-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='light';}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <ThemeProvider>
          <ModalProvider>{children}</ModalProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
