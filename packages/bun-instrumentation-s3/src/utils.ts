import type { Attributes } from "@opentelemetry/api";

import { ATTR_SERVER_ADDRESS, ATTR_SERVER_PORT } from "@opentelemetry/semantic-conventions";
import {
	ATTR_CLOUD_REGION,
	ATTR_RPC_SERVICE,
	ATTR_RPC_SYSTEM,
	ATTR_RPC_SYSTEM_NAME,
} from "@opentelemetry/semantic-conventions/incubating";

import type { BunS3ClientInstance, BunS3ClientOptions } from "./types";

// Re-export standard semantic conventions for external consumers
export { ATTR_ERROR_TYPE } from "@opentelemetry/semantic-conventions";
export {
	ATTR_AWS_EXTENDED_REQUEST_ID,
	ATTR_AWS_REQUEST_ID,
	ATTR_AWS_S3_BUCKET,
	ATTR_AWS_S3_COPY_SOURCE,
	ATTR_AWS_S3_DELETE,
	ATTR_AWS_S3_KEY,
	ATTR_AWS_S3_PART_NUMBER,
	ATTR_AWS_S3_UPLOAD_ID,
	ATTR_CLOUD_REGION,
	ATTR_RPC_METHOD,
	ATTR_RPC_SERVICE,
	ATTR_RPC_SYSTEM,
	ATTR_RPC_SYSTEM_NAME,
} from "@opentelemetry/semantic-conventions/incubating";

export function getClientConnectionAttributes(client?: BunS3ClientInstance): Attributes {
	const attributes: Attributes = {
		[ATTR_RPC_SYSTEM]: "aws-api",
		[ATTR_RPC_SYSTEM_NAME]: "aws-api",
		[ATTR_RPC_SERVICE]: "S3",
	};

	const options: BunS3ClientOptions = {
		bucket: client?._otel_options?.bucket || process.env.AWS_BUCKET || process.env.S3_BUCKET,
		region:
			client?._otel_options?.region ||
			process.env.AWS_REGION ||
			process.env.AWS_DEFAULT_REGION,
		endpoint:
			client?._otel_options?.endpoint ||
			process.env.AWS_ENDPOINT_URL_S3 ||
			process.env.AWS_ENDPOINT_URL,
	};

	if (options.region) {
		attributes[ATTR_CLOUD_REGION] = options.region;
	}

	if (options.endpoint) {
		try {
			const parsed = new URL(options.endpoint);
			attributes[ATTR_SERVER_ADDRESS] = parsed.hostname;
			if (parsed.port) {
				attributes[ATTR_SERVER_PORT] = Math.trunc(Number(parsed.port));
			} else {
				attributes[ATTR_SERVER_PORT] = parsed.protocol === "https:" ? 443 : 80;
			}
		} catch {
			attributes[ATTR_SERVER_ADDRESS] = options.endpoint;
		}
	} else {
		// Default AWS S3 endpoint
		const region = options.region || "us-east-1";
		attributes[ATTR_SERVER_ADDRESS] =
			region === "us-east-1" ? "s3.amazonaws.com" : `s3.${region}.amazonaws.com`;
		attributes[ATTR_SERVER_PORT] = 443;
	}

	return attributes;
}

interface S3Metadata {
	attributes: Attributes;
	region: string | undefined;
	endpoint: string | undefined;
}
const metadataCache = new WeakMap<BunS3ClientInstance, S3Metadata>();
/** Internal immutable metadata; environment fallbacks remain observable after changes. */
export function getCachedS3ConnectionAttributes(client: BunS3ClientInstance): Attributes {
	const region =
		client._otel_options?.region || process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
	const endpoint =
		client._otel_options?.endpoint ||
		process.env.AWS_ENDPOINT_URL_S3 ||
		process.env.AWS_ENDPOINT_URL;
	const cached = metadataCache.get(client);
	if (cached && cached.region === region && cached.endpoint === endpoint) {
		return cached.attributes;
	}
	const attributes = Object.freeze(getClientConnectionAttributes(client));
	metadataCache.set(client, { attributes, region, endpoint });
	return attributes;
}
