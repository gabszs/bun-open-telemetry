type Method = (...args: unknown[]) => unknown;
interface Entry {
	source: unknown;
	receiver: unknown;
	wrapped: unknown;
}

/** Memoize by native function and receiver identity. The common single-method case needs no Map. */
export function cachedMethodGetter<T extends object>(
	wrap: (target: T, key: PropertyKey, receiver: unknown, source: Method) => unknown,
): NonNullable<ProxyHandler<T>["get"]> {
	let firstKey: PropertyKey | undefined;
	let firstSource: unknown;
	let firstReceiver: unknown;
	let firstWrapped: unknown;
	let additional: Map<PropertyKey, Entry> | undefined;
	return (target: T, key: string | symbol, receiver: unknown): unknown => {
		const source: unknown = Reflect.get(target, key, receiver);
		if (typeof source !== "function") return source;
		if (key === firstKey && source === firstSource && receiver === firstReceiver) {
			return firstWrapped;
		}
		const entry = additional?.get(key);
		if (entry?.source === source && entry.receiver === receiver) return entry.wrapped;
		const wrapped = wrap(target, key, receiver, source as Method);
		if (firstKey === undefined || firstKey === key) {
			firstKey = key;
			firstSource = source;
			firstReceiver = receiver;
			firstWrapped = wrapped;
		} else {
			additional ??= new Map();
			additional.set(key, { source, wrapped, receiver });
		}
		return wrapped;
	};
}
