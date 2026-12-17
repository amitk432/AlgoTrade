// Do not load the application Vite proxy in browser automation. Browser routes
// supply fixtures, and any API request that reaches this server fails locally.
export default {
  plugins: [{
    name: "delta-qa-no-upstream",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = new URL(request.url, "http://localhost").pathname;
        if (path === "/health" || path === "/api" || path.startsWith("/api/")) {
          response.writeHead(503, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ detail: "Isolated QA preview" }));
          return;
        }
        next();
      });
    },
  }],
};
