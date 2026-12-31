import type { Channel, Order, Snapshot } from './types';
import type { Offer } from './prompt';

export type Project = {
  slug: string;
  name: string;
  text: string;
  offer: Offer;
  channels: Channel[];
  enabled: boolean;
  linked?: boolean;
  feeBps: number;
  created: number;
};
export type Sale = Order & { buyer: string; feeBps: number; fee: number; net: number };
export type ConsoleSnapshot = {
  owner: { name: string } | null;
  projects: Project[];
  selected: string | null;
  orders: Sale[];
  buyers: number;
  linkKey?: string;
};
export type StoreView = { project: Project; buyer: { name: string } | null; state: Snapshot | null };
