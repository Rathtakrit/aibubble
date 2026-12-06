import companiesJson from "../../../data/companies.json" with { type: "json" };
import valuesJson from "../../../data/values.json" with { type: "json" };
import dealsJson from "../../../data/deals.json" with { type: "json" };
import newsJson from "../../../data/news.json" with { type: "json" };
import { companiesOf } from "../data-state.ts";
import type { DataStatus, Dataset, Deal, NewsItem, ValuePoint } from "../data-state.ts";

export const dataset: Dataset = {
  id: "ai",
  status: companiesJson.status as DataStatus,
  companies: companiesOf(companiesJson),
  values: valuesJson.items as unknown as ValuePoint[],
  deals: dealsJson.items as unknown as Deal[],
  news: newsJson.items as unknown as NewsItem[],
  // The three kinds the AI page has always drawn its money lines in.
  kinds: [
    { id: "investment", label: "Investment" },
    { id: "cloud", label: "Cloud deal" },
    { id: "chip", label: "Chip deal" },
  ],
  firstDay: "2022-11-30",
  lastDay: null,
};
