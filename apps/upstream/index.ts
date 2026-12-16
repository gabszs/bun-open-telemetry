Bun.serve({
	port: 3001,
	fetch: async (request) =>
		new Response(await request.arrayBuffer(), {
			headers: { "content-type": "application/octet-stream" },
		}),
});
