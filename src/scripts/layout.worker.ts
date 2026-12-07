import type { Company, Deal, ValuePoint } from "../lib/data-state.ts";
import { dayLayouts } from "../lib/layout.ts";

export type LayoutRequest = {
  companies: Company[];
  values: readonly ValuePoint[];
  deals: Deal[];
  firstDay: string;
  lastDay: string;
};

self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  const { companies, values, deals, firstDay, lastDay } = event.data;
  self.postMessage(dayLayouts(companies, values, deals, lastDay, firstDay));
};
