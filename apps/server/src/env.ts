import { telemetryEnvSchema } from "@otel-bun/telemetry/env";
import { z } from "zod";

export const settings = telemetryEnvSchema("otel-bun-example")
	.extend({
		PORT: z.coerce.number().int().positive().default(3000),
		DATABASE_URL: z.url().default("postgresql://lab:lab@postgres:5432/lab"),
		REDIS_URL: z.url().default("redis://redis:6379"),
		S3_ENDPOINT: z.url().default("http://s3:9000"),
		S3_BUCKET: z.string().default("lab"),
		S3_ACCESS_KEY_ID: z.string().default("lab-access"),
		S3_SECRET_ACCESS_KEY: z.string().default("lab-secret-key"),
		UPSTREAM_URL: z.url().default("http://upstream:3001"),
	})
	.parse(process.env);
