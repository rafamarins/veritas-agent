export const onRequest: PagesFunction<{ VERITAS: Fetcher }> = ({ request, env }) => env.VERITAS.fetch(request);
