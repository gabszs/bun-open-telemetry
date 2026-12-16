import { expect, test } from "bun:test";

import { cachedMethodGetter } from "../../bun-instrumentation-pg/src/cachedMethods";

interface Target {
	chain(): Target | string;
}
test("cached proxy methods preserve reflective receivers and observe replaced native functions", () => {
	const target: Target = {
		chain() {
			return this;
		},
	};
	const proxy = new Proxy(target, {
		get: cachedMethodGetter((native, _key, receiver, method) => (...args: unknown[]) => {
			const result: unknown = method.apply(native, args);
			return result === native ? receiver : result;
		}),
	});
	expect(proxy.chain).toBe(proxy.chain);
	expect(proxy.chain()).toBe(proxy);
	const view: object = Object.create(proxy);
	const read = (receiver: object) => {
		const fn: unknown = Reflect.get(proxy, "chain", receiver);
		if (typeof fn !== "function") throw new TypeError("Expected method");
		return fn as () => unknown;
	};
	expect(read(view)()).toBe(view);
	expect(proxy.chain()).toBe(proxy);
	const previous = proxy.chain;
	target.chain = () => "replacement";
	expect(proxy.chain).not.toBe(previous);
	expect(proxy.chain()).toBe("replacement");
});
