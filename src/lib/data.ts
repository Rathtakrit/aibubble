import { dataset as ai } from "./datasets/ai.ts";
import { dataset as dotcom } from "./datasets/dotcom.ts";
import { dataset as housing } from "./datasets/housing.ts";
import { activateDataset } from "./data-state.ts";
import type { Dataset, DatasetId } from "./data-state.ts";

export * from "./data-state.ts";

const DATASETS: Record<DatasetId, Dataset> = { ai, dotcom, housing };

activateDataset(DATASETS.ai);

export function useDataset(id: DatasetId): void {
  activateDataset(DATASETS[id]);
}
