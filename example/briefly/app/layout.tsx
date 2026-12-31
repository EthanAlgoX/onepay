import '@fontsource-variable/inter';
import './globals.css';
import type { ReactNode } from 'react';
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ background: '#f5f6fb', margin: 0 }}>{children}</body>
    </html>
  );
}
