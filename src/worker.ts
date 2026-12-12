import type { Env } from './types.ts';
import { handleRequest } from './http.ts';
import { runDailyMaintenance } from './review.ts';
export { VeritasQuality } from './quality-store.ts';

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith('/api/'))
      return handleRequest(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env) {
    const day = new Date(controller.scheduledTime).toISOString().slice(0, 10);
    const status = await runDailyMaintenance(env, day);
    console.info(JSON.stringify({ day, maintenance: status }));
  },
} satisfies ExportedHandler<Env>;
