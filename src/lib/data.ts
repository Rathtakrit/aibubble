import { dataset as ai } from "./datasets/ai.ts";
import { dataset as dotcom } from "./datasets/dotcom.ts";
import { dataset as housing } from "./datasets/housing.ts";
import { activateDataset } from "./data-state.ts";
import type { Dataset, DatasetId } from "./data-state.ts";

export * from "./data-state.ts";

const DATASETS: Record<DatasetId, Dataset> = { ai, dotcom, housing };

// "ai" is active when the module loads.
activateDataset(DATASETS.ai);

// Makes one data set active for everything that follows. The day scale starts on its first day
// too (see FIRST_DAY in timeline.ts).
export function useDataset(id: DatasetId): void {
  activateDataset(DATASETS[id]);
}
