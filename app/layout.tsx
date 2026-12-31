import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import './globals.css';
export const metadata: Metadata = {
  title: 'OnePay · 收费接入工作台',
  description: '用一句话给已有 Next.js 项目接入支付宝和 Creem 模拟收费，查看订单并试算服务费。',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
