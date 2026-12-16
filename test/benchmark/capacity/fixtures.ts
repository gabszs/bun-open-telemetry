import { writeFile } from "node:fs/promises";
import { z } from "zod";

import { fixtureSchema } from "./schemas";
const base = "http://api:5051";
const origin = "http://capacity.local";
const db = new Bun.SQL("postgresql://capacity:capacity@postgres:5432/capacity");
function applyCookies(response: Response, jar: Map<string, string>) {
	for (const cookie of response.headers.getSetCookie()) {
		const part = cookie.split(";")[0];
		if (!part) continue;
		const separator = part.indexOf("=");
		if (separator > 0) jar.set(part.slice(0, separator), part.slice(separator + 1));
	}
}
const fixtures = [];
for (let index = 0; index < 8; index += 1) {
	const email = `capacity-${index}@benchmark.invalid`,
		password = "Capacity-lab-password-123!";
	const jar = new Map<string, string>();
	async function request(path: string, method = "GET", body?: unknown): Promise<unknown> {
		const response = await fetch(base + path, {
			method,
			headers: {
				origin,
				"content-type": "application/json",
				cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(30000),
		});
		applyCookies(response, jar);
		const text = await response.text();
		if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
		return text ? JSON.parse(text) : null;
	}
	const signup = z.object({ user: z.object({ id: z.string().uuid() }) }).parse(
		await request("/v1/auth/sign-up/email", "POST", {
			email,
			password,
			name: `Capacity user ${index}`,
		}),
	);
	// Fixture-only email verification. Actual login always verifies the real Bun password hash.
	await db`UPDATE users SET email_verified=true WHERE id=${signup.user.id}`;
	await request("/v1/auth/sign-in/email", "POST", { email, password });
	const org = z.object({ id: z.string().uuid() }).parse(
		await request("/v1/auth/organization/create", "POST", {
			name: `Capacity ${index}`,
			slug: `capacity-${index}`,
		}),
	);
	await request("/v1/auth/organization/set-active", "POST", { organizationId: org.id });
	const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
	fixtures.push(fixtureSchema.parse({ email, password, cookie, organizationId: org.id }));
	const session = z.object({ id: z.string().uuid() }).parse(
		await request("/v1/sessions", "POST", {
			feature: "assistant",
			title: "Dependency preflight",
		}),
	);
	const agent = await fetch(`http://agents:5053/ai/assistant/${session.id}`, {
		method: "DELETE",
		headers: { cookie },
		signal: AbortSignal.timeout(10000),
	});
	if (agent.status !== 204)
		throw new Error(`Real agents dependency: ${agent.status} ${await agent.text()}`);
	await request(`/v1/sessions/${session.id}`, "DELETE");
	// Persistent read/list dataset, kept separate from temporary CRUD rows.
	for (let seed = 0; seed < 12; seed += 1)
		await request("/v1/sessions", "POST", { feature: "assistant", title: `Seed ${seed}` });
	console.log(`Prepared fixture user ${index + 1}/8`);
}
await db.close();
await writeFile("/artifacts/fixtures.json", JSON.stringify(fixtures, null, 2));
console.log(
	"Real signup, password login, organization, API CRUD and agents deletion preflight passed",
);
