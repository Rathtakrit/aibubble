import companiesJson from "../../../data/companies.json" with { type: "json" };
import valuesJson from "../../../data/values.json" with { type: "json" };
import dealsJson from "../../../data/deals.json" with { type: "json" };
import newsJson from "../../../data/news.json" with { type: "json" };
import { companiesOf, latestDateOf } from "../data-state.ts";
import type { DataStatus, Dataset, Deal, NewsItem, ValuePoint } from "../data-state.ts";

const companies = companiesOf(companiesJson);
const values = valuesJson.items as unknown as ValuePoint[];
const deals = dealsJson.items as unknown as Deal[];
const news = newsJson.items as unknown as NewsItem[];
const firstDay = "2022-11-30";

export const dataset: Dataset = {
  id: "ai",
  status: companiesJson.status as DataStatus,
  companies,
  values,
  deals,
  news,
  kinds: [
    { id: "investment", label: "Investment" },
    { id: "cloud", label: "Cloud deal" },
    { id: "chip", label: "Chip deal" },
  ],
  firstDay,
  lastDay: latestDateOf({ companies, values, deals, news, firstDay }),
};
