import { defineConfig } from "astro/config";
import { datasetModulePreload } from "./scripts/modulepreload.mjs";

export default defineConfig({
  site: "https://bubble.rathtakrit.com",
  integrations: [datasetModulePreload()],
});
