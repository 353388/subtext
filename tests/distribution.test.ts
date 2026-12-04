import test from "node:test";
import assert from "node:assert/strict";
import { normalizeDistribution } from "../server/ark-adapter";

const KEYS = Array.from({ length: 35 }, (_, index) => `k${index}`);

// Every distribution that reaches validateResult must satisfy the result
// schema: one entry per criterion key, each probability inside [0, 1], and the
// total equal to 1. A negative residual used to slip through here and failed
// the whole analysis with "Incomplete model response."
function assertLegal(raw: unknown, keys: string[]) {
  const distribution = normalizeDistribution(raw, keys);
  assert.ok(distribution, "分布不应为 null");
  assert.equal(Object.keys(distribution).length, keys.length);
  let sum = 0;
  for (const key of keys) {
    assert.ok(Object.hasOwn(distribution, key), `缺少候选键 ${key}`);
    const value = distribution[key];
    assert.ok(value >= 0 && value <= 1, `概率越界: ${key}=${value}`);
    sum += value;
  }
  assert.ok(Math.abs(sum - 1) < 1e-9, `概率之和应为 1，实际 ${sum}`);
}

test("归一化：曾产生负残差的输入不再越界", () => {
  assertLegal(
    {
      k0: 0.47663247896655614,
      k1: 0.749598317523261,
      k2: 0.8151781658213799,
      k3: 0.07474082541041316,
      k4: 0.9544127247531227,
      k5: 0.4170526925988016,
      k6: 0.967995335044797,
    },
    KEYS,
  );
});

test("归一化：多位小数权重", () => {
  assertLegal({ k0: 0.66665, k1: 0.33335 }, KEYS);
  assertLegal({ k0: 0.1, k1: 0.2, k2: 0.30000000000000004 }, KEYS);
});

test("归一化：权重之和不为 1 时按比例重算", () => {
  const distribution = normalizeDistribution({ a: 0.5, b: 0.3, c: 0.2 }, [
    "a",
    "b",
    "c",
  ]);
  assert.ok(distribution);
  assert.equal(distribution.a, 0.5);
  assert.equal(distribution.b, 0.3);
  assert.equal(distribution.c, 0.2);
});

test("归一化：超过 1 的权重被截断后仍给出合法分布", () => {
  // A model must never report a probability above 1; if it does, clamping to 1
  // is the safe reading, so 5/3/2 collapses to an even split.
  assertLegal({ a: 5, b: 3, c: 2 }, ["a", "b", "c"]);
});

test("归一化：35 个候选均匀分布", () => {
  assertLegal(
    Object.fromEntries(KEYS.map((key) => [key, 1])),
    KEYS,
  );
});

test("归一化：单候选", () => {
  const single = normalizeDistribution({ k0: 0.42 }, KEYS);
  assert.ok(single);
  assert.equal(single.k0, 1);
  assert.equal(single.k1, 0);
});

test("归一化：非法或超范围权重被安全处理", () => {
  assertLegal({ k0: 3, k1: -2, k2: Number.NaN, k3: "0.5" }, KEYS.slice(0, 5));
});

test("归一化：没有可用权重或没有候选时返回 null", () => {
  assert.equal(normalizeDistribution({}, KEYS), null);
  assert.equal(normalizeDistribution(null, KEYS), null);
  assert.equal(normalizeDistribution({ a: 1 }, []), null);
});
