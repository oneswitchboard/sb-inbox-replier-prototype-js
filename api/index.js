// Vercel's Node.js runtime can hand requests directly to an Express app
// instance — no need to split routes into separate files per endpoint.
// app/main.js already skips app.listen() when process.env.VERCEL is set.
import { app } from "../app/main.js";

export default app;
