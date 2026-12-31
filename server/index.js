// server/index.js
//
// Boots the real server: wires up the on-disk JSON store, seeds demo data
// on first run, and starts listening.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { createStore } from "./store.js";
import { SEED_USERS, seedDocumentsFor } from "./seed.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DATA_FILE || path.join(__dirname, "..", "data", "db.json");

const store = createStore(DB_PATH);
store.seedUsersIfEmpty(SEED_USERS);
seedDocumentsFor(store);

const app = createApp(store);
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Ajaia Docs server running at http://localhost:${PORT}`);
  console.log(`Data file: ${DB_PATH}`);
});
