// A second workerd isolate forwards the private service binding to the local ASGI process.
export default {
  fetch(request, env) {
    const target = new URL(env.AGENT_ORIGIN);
    target.pathname = new URL(request.url).pathname;
    return fetch(new Request(target, request));
  },
} satisfies ExportedHandler<{ AGENT_ORIGIN: string }>;
