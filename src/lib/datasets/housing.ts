import companiesJson from "../../../data/past/housing/companies.json" with { type: "json" };
import valuesJson from "../../../data/past/housing/values.json" with { type: "json" };
import dealsJson from "../../../data/past/housing/deals.json" with { type: "json" };
import newsJson from "../../../data/past/housing/news.json" with { type: "json" };
import metaJson from "../../../data/past/housing/meta.json" with { type: "json" };
import { companiesOf } from "../data-state.ts";
import type { DataStatus, Dataset, Deal, MetaFile, NewsItem, ValuePoint } from "../data-state.ts";

const meta = metaJson as MetaFile;

export const dataset: Dataset = {
  id: "housing",
  status: companiesJson.status as DataStatus,
  companies: companiesOf(companiesJson),
  values: valuesJson.items as unknown as ValuePoint[],
  deals: dealsJson.items as unknown as Deal[],
  news: newsJson.items as unknown as NewsItem[],
  kinds: meta.kinds,
  firstDay: meta.first_day,
  lastDay: meta.last_day,
  burst: meta.burst,
};
