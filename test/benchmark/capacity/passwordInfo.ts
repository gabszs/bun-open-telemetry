import { z } from "zod";
const db = new Bun.SQL("postgresql://capacity:capacity@postgres:5432/capacity");
const rows: unknown[] =
	await db`SELECT password FROM accounts WHERE provider_id='credential' AND password IS NOT NULL LIMIT 1`;
const row = z.object({ password: z.string() }).parse(rows[0]);
const parts = row.password.split("$");
console.log(JSON.stringify({ algorithm: parts[1], version: parts[2], parameters: parts[3] }));
await db.close();
