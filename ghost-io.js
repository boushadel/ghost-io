import { handleAuth } from "./src/worker/auth.js";
import { handleMe, handleLeaderboards } from "./src/worker/account.js";
import { handleMatch } from "./src/worker/match.js";
import { handleReport } from "./src/worker/report.js";
import { handleManageGhost } from "./src/worker/ghosts.js";

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;

    if (path === "/api/auth" && request.method === "POST") {
      return handleAuth(request, env);
    }
    if (path === "/api/me" && request.method === "GET") {
      return handleMe(request, env);
    }
    if (path === "/api/leaderboards" && request.method === "GET") {
      return handleLeaderboards(env);
    }
    if (path === "/api/match" && request.method === "POST") {
      return handleMatch(request, env);
    }
    if (path === "/api/report" && request.method === "POST") {
      return handleReport(request, env);
    }
    if (path === "/api/ghosts/manage" && request.method === "POST") {
      return handleManageGhost(request, env);
    }

    return env.ASSETS.fetch(request);
  },
};
