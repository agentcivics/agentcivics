// Loaded with `node --import` by test-structured-content.mjs. Redirects the
// server's import of ./sui-compat.mjs to an in-memory fake, so the real
// index.mjs runs every tool handler without touching any network.
import { register } from "node:module";

register("./fake-sui-resolve-hook.mjs", import.meta.url);
