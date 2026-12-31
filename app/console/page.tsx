import type { Metadata } from 'next';
import Console from '../../components/Console';

export const metadata: Metadata = {
  title: '开发者控制台 · OnePay',
  description: '为项目配置本地模拟收银台，核对测试订单，按币种试算服务费。',
};

export default function ConsolePage() {
  return <Console />;
}
