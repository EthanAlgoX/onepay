import type { Metadata } from 'next';
import Storefront from '../../../components/Storefront';

export const metadata: Metadata = {
  title: 'OnePay · 买家体验',
  description: '体验报告生成与模拟次数包，所有操作均在本机完成。',
  robots: { index: false, follow: false },
};

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <Storefront key={slug} slug={slug} />;
}
