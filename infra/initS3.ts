import { createHash, createHmac } from "node:crypto";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const hmac = (key: string | Uint8Array, text: string) =>
	createHmac("sha256", key).update(text).digest();
const endpoint = new URL(process.env.S3_ENDPOINT ?? "http://s3:9000");
const bucket = process.env.S3_BUCKET ?? "lab";
const access = process.env.S3_ACCESS_KEY_ID ?? "lab-access";
const secret = process.env.S3_SECRET_ACCESS_KEY ?? "lab-secret-key";
async function bucketRequest(method: "HEAD" | "PUT") {
	const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
	const day = date.slice(0, 8);
	const digest = hash("");
	const headers = `host:${endpoint.host}\nx-amz-content-sha256:${digest}\nx-amz-date:${date}\n`;
	const scope = `${day}/us-east-1/s3/aws4_request`;
	const canonical = `${method}\n/${bucket}\n\n${headers}\nhost;x-amz-content-sha256;x-amz-date\n${digest}`;
	const signingKey = hmac(
		hmac(hmac(hmac(`AWS4${secret}`, day), "us-east-1"), "s3"),
		"aws4_request",
	);
	const signature = createHmac("sha256", signingKey)
		.update(`AWS4-HMAC-SHA256\n${date}\n${scope}\n${hash(canonical)}`)
		.digest("hex");
	const response = await fetch(`${endpoint.origin}/${bucket}`, {
		method,
		signal: AbortSignal.timeout(5000),
		headers: {
			"x-amz-date": date,
			"x-amz-content-sha256": digest,
			authorization: `AWS4-HMAC-SHA256 Credential=${access}/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`,
		},
	});
	return response;
}
for (let i = 0; i < 90; i += 1) {
	try {
		if ((await bucketRequest("HEAD")).ok) {
			console.log("S3 bucket ready");
			break;
		}
		const response = await bucketRequest("PUT");
		const body = await response.text();
		if (response.ok || body.includes("BucketAlreadyOwnedByYou")) {
			console.log("S3 bucket ready");
			break;
		}
		if (i === 89) throw new Error(`S3 initialization failed: ${response.status} ${body}`);
	} catch (error) {
		if (i === 89) throw error;
	}
	await Bun.sleep(1000);
}
