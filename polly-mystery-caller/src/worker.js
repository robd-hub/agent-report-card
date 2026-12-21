// Cloudflare Worker entry point.
import { handle } from "./app.js";
export { Ledger } from "./ledger.js";

export default {
  fetch(request, env, ctx) {
    return handle(request, env, ctx).catch(() => new Response("Something went wrong", { status: 500 }));
  },
};
