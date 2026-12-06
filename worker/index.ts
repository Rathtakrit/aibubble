import { handle } from "./vote-api.ts";
import type { D1Like } from "./vote-api.ts";

export default {
  fetch(request: Request, env: { DB: D1Like; VOTE_SALT?: string }) {
    return handle(request, env, new Date());
  },
};
