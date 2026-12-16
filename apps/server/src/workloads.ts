import { settings } from "./env";
import { createItem, readItem, updateItem, deleteItem, sql, redis, s3 } from "./repository";

const payload = new Uint8Array(4096).fill(65);
export async function pgCycle() {
	const id = crypto.randomUUID();
	await sql`INSERT INTO items (id,name) VALUES (${id},${"pg-cycle"})`;
	const rows = await sql`SELECT name FROM items WHERE id=${id}`;
	if (rows[0]?.name !== "pg-cycle") throw new Error("PG read mismatch");
	await sql`UPDATE items SET version=version+1 WHERE id=${id}`;
	await sql`DELETE FROM items WHERE id=${id}`;
}
export async function cacheCycle() {
	const key = `bench:${crypto.randomUUID()}`;
	await redis.set(key, "cache-value", "EX", 60);
	if ((await redis.get(key)) !== "cache-value") throw new Error("Cache read mismatch");
	await redis.del(key);
}
export async function s3Cycle() {
	const key = `bench/${crypto.randomUUID()}.bin`;
	await s3.write(key, payload);
	const data = await s3.file(key).bytes();
	if (data.length !== payload.length || data[0] !== 65) throw new Error("S3 read mismatch");
	await s3.delete(key);
}
export async function fetchCycle() {
	const response = await fetch(`${settings.UPSTREAM_URL}/echo`, {
		method: "POST",
		body: payload,
	});
	if (!response.ok || (await response.arrayBuffer()).byteLength !== payload.byteLength) {
		throw new Error("Upstream mismatch");
	}
}
export async function mixedCycle() {
	const item = await createItem("mixed");
	try {
		await readItem(item.id);
		await readItem(item.id);
		await updateItem(item.id, "updated");
		await readItem(item.id);
		await s3Cycle();
		await fetchCycle();
	} finally {
		await deleteItem(item.id);
	}
}
export function cpuCycle() {
	let result = "cpu";
	for (let i = 0; i < 300; i++) {
		result = new Bun.CryptoHasher("sha256").update(result).digest("hex");
	}
	return result;
}
