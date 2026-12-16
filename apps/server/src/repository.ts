import { z } from "zod";

import { settings } from "./env";
// Instantiate after the telemetry preload patches Bun's native constructors.
export const sql = new Bun.SQL(settings.DATABASE_URL, { max: 32 });
export const redis = new Bun.RedisClient(settings.REDIS_URL);
export const s3 = new Bun.S3Client({
	endpoint: settings.S3_ENDPOINT,
	bucket: settings.S3_BUCKET,
	accessKeyId: settings.S3_ACCESS_KEY_ID,
	secretAccessKey: settings.S3_SECRET_ACCESS_KEY,
	region: "us-east-1",
	virtualHostedStyle: false,
});
export const itemSchema = z.object({ id: z.string(), name: z.string(), version: z.number() });
export const inputSchema = z.object({ name: z.string().min(1).max(200) });
export async function initialize() {
	await sql`CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1)`;
	await redis.connect();
}
export async function createItem(name: string) {
	const id = crypto.randomUUID();
	const rows =
		await sql`INSERT INTO items (id,name) VALUES (${id},${name}) RETURNING id,name,version`;
	return itemSchema.parse(rows[0]);
}
export async function readItem(id: string) {
	const cached = await redis.get(`item:${id}`);
	if (cached) return { item: itemSchema.parse(JSON.parse(cached)), cache: "hit" };
	const rows = await sql`SELECT id,name,version FROM items WHERE id=${id}`;
	if (!rows[0]) return null;
	const item = itemSchema.parse(rows[0]);
	await redis.set(`item:${id}`, JSON.stringify(item), "EX", 60);
	return { item, cache: "miss" };
}
export async function updateItem(id: string, name: string) {
	const rows =
		await sql`UPDATE items SET name=${name},version=version+1 WHERE id=${id} RETURNING id,name,version`;
	await redis.del(`item:${id}`);
	return rows[0] ? itemSchema.parse(rows[0]) : null;
}
export async function deleteItem(id: string) {
	await sql`DELETE FROM items WHERE id=${id}`;
	await redis.del(`item:${id}`);
}
