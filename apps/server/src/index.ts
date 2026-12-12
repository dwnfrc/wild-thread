import { app } from "./app";

const port = Number(process.env.PORT ?? 4310);

// Listen on 0.0.0.0 because the container port is published; publishing to 127.0.0.1 is what keeps other machines out (ADR-024).
app.listen({ hostname: "0.0.0.0", port });

console.log(JSON.stringify({ time: new Date().toISOString(), level: "info", event: "server.started", port }));
