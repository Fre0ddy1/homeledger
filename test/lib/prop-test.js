'use strict';
/**
 * 零依赖确定性属性测试引擎（Property-Based Testing Engine）
 * - Mulberry32 确定性 PRNG（可通过 PROP_SEED 精准复现任意随机用例）
 * - 内置常用 Arbitrary 生成器（整数、金额分、日期、时刻、Unicode、XSS 载荷、数组、记录）
 * - 自动反例缩减（Shrinking）：对整数、字符串、数组、对象及状态机指令序列自动寻找最小反例
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function shrinkInt(n, min = -Infinity, max = Infinity) {
  const out = [];
  if (n === 0) return out;
  if (min <= 0 && max >= 0) out.push(0);
  if (n < 0 && -n <= max) out.push(-n);
  let step = Math.trunc(n / 2);
  while (step !== 0 && step !== n) {
    const cand = n - step;
    if (cand >= min && cand <= max && cand !== n) out.push(cand);
    step = Math.trunc(step / 2);
  }
  const towardZero = n > 0 ? n - 1 : n + 1;
  if (towardZero >= min && towardZero <= max && !out.includes(towardZero)) out.push(towardZero);
  return out;
}

const arb = {
  int(min = -10000, max = 10000) {
    return {
      generate(rng) {
        // 15% 概率刻意命中边界值（0, min, max, ±1）以增强反例检出率
        const p = rng();
        if (p < 0.05 && min <= 0 && max >= 0) return 0;
        if (p < 0.09) return min;
        if (p < 0.13) return max;
        if (p < 0.15 && min <= 1 && max >= 1) return 1;
        return randInt(rng, min, max);
      },
      shrink(v) {
        return shrinkInt(v, min, max);
      },
    };
  },

  nat(max = 10000) {
    return arb.int(0, max);
  },

  amountCents({ allowNegative = false, allowZero = false, max = 50000000 } = {}) {
    const min = allowNegative ? -max : (allowZero ? 0 : 1);
    const edges = [1, 2, 10, 99, 100, 101, 999, 10000, 123456, max]
      .concat(allowZero ? [0] : [])
      .concat(allowNegative ? [-1, -99, -100, -123456, -max] : [])
      .filter((x) => x >= min && x <= max);
    return {
      generate(rng) {
        if (rng() < 0.25 && edges.length) return edges[randInt(rng, 0, edges.length - 1)];
        return randInt(rng, min, max);
      },
      shrink(v) {
        return shrinkInt(v, min, max);
      },
    };
  },

  bool() {
    return {
      generate(rng) { return rng() < 0.5; },
      shrink(v) { return v ? [false] : []; },
    };
  },

  constantFrom(...values) {
    return {
      generate(rng) { return values[randInt(rng, 0, values.length - 1)]; },
      shrink(v) {
        const idx = values.indexOf(v);
        return idx > 0 ? [values[0]] : [];
      },
    };
  },

  oneOf(...arbs) {
    return {
      generate(rng) {
        return arbs[randInt(rng, 0, arbs.length - 1)].generate(rng);
      },
      shrink() { return []; },
    };
  },

  dateStr(yearMin = 2022, yearMax = 2027) {
    return {
      generate(rng) {
        const y = randInt(rng, yearMin, yearMax);
        const m = randInt(rng, 1, 12);
        const maxD = new Date(y, m, 0).getDate();
        const d = rng() < 0.2 ? (rng() < 0.5 ? 1 : maxD) : randInt(rng, 1, maxD);
        return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      },
      shrink() { return []; },
    };
  },

  timeStr({ allowNull = true } = {}) {
    return {
      generate(rng) {
        if (allowNull && rng() < 0.25) return null;
        const p = rng();
        if (p < 0.08) return '00:00:00';
        if (p < 0.16) return '23:59:59';
        const hh = String(randInt(rng, 0, 23)).padStart(2, '0');
        const mm = String(randInt(rng, 0, 59)).padStart(2, '0');
        const ss = String(randInt(rng, 0, 59)).padStart(2, '0');
        return rng() < 0.2 ? `${hh}:${mm}` : `${hh}:${mm}:${ss}`;
      },
      shrink(v) { return v ? [null, '00:00:00'] : []; },
    };
  },

  string({ minLen = 0, maxLen = 24, alphabet = 'abcXYZ0123456789中文餐饮咖啡-_/. ' } = {}) {
    return {
      generate(rng) {
        const len = randInt(rng, minLen, maxLen);
        let out = '';
        for (let i = 0; i < len; i++) out += alphabet[randInt(rng, 0, alphabet.length - 1)];
        return out;
      },
      shrink(v) {
        if (v.length <= minLen) return [];
        const out = [];
        if (minLen === 0) out.push('');
        const half = Math.max(minLen, Math.floor(v.length / 2));
        if (half < v.length) out.push(v.slice(0, half));
        if (v.length - 1 >= minLen) out.push(v.slice(0, -1));
        return out;
      },
    };
  },

  xssPayload() {
    const payloads = [
      '<script>alert(1)</script>',
      '"><img src=x onerror=alert(1)>',
      "' onmouseover='alert(1)",
      'svg:../etc/passwd',
      'svg:unknown_key_123456789',
      'svg:<script>',
      'javascript:alert(1)',
      'data:text/html,<svg onload=alert(1)>',
      '<svg/onload=alert(1)>',
      '🍜<script>x</script>',
      '   ',
      '',
      'a'.repeat(200),
      'svg:utensils',
      'svg:coffee',
    ];
    return arb.constantFrom(...payloads);
  },

  array(itemArb, { minLen = 0, maxLen = 12 } = {}) {
    return {
      generate(rng) {
        const len = randInt(rng, minLen, maxLen);
        const arr = [];
        for (let i = 0; i < len; i++) arr.push(itemArb.generate(rng));
        return arr;
      },
      shrink(arr) {
        const out = [];
        if (arr.length > minLen) {
          if (minLen === 0 && arr.length > 1) out.push([]);
          const half = Math.max(minLen, Math.floor(arr.length / 2));
          if (half < arr.length) {
            out.push(arr.slice(0, half));
            out.push(arr.slice(arr.length - half));
          }
          for (let i = 0; i < arr.length; i++) {
            out.push(arr.slice(0, i).concat(arr.slice(i + 1)));
          }
        }
        for (let i = 0; i < arr.length; i++) {
          const itemShrinks = itemArb.shrink ? itemArb.shrink(arr[i]) : [];
          for (const s of itemShrinks.slice(0, 3)) {
            const next = arr.slice();
            next[i] = s;
            out.push(next);
          }
        }
        return out;
      },
    };
  },

  record(spec) {
    const keys = Object.keys(spec);
    return {
      generate(rng) {
        const obj = {};
        for (const k of keys) obj[k] = spec[k].generate(rng);
        return obj;
      },
      shrink(obj) {
        const out = [];
        for (const k of keys) {
          const shrinks = spec[k].shrink ? spec[k].shrink(obj[k]) : [];
          for (const s of shrinks.slice(0, 4)) {
            out.push({ ...obj, [k]: s });
          }
        }
        return out;
      },
    };
  },
};

function testPredicate(predicate, value) {
  try {
    const r = predicate(value);
    if (r === false) return { ok: false, error: 'predicate returned false' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

function shrinkCounterexample(arbitrary, initialValue, predicate, maxSteps = 80) {
  let best = initialValue;
  let bestErr = testPredicate(predicate, best).error;
  if (!arbitrary.shrink) return { shrunk: best, error: bestErr, shrinkSteps: 0 };
  let steps = 0;
  let improved = true;
  while (improved && steps < maxSteps) {
    improved = false;
    const candidates = arbitrary.shrink(best);
    for (const cand of candidates) {
      steps++;
      const res = testPredicate(predicate, cand);
      if (!res.ok) {
        best = cand;
        bestErr = res.error;
        improved = true;
        break;
      }
      if (steps >= maxSteps) break;
    }
  }
  return { shrunk: best, error: bestErr, shrinkSteps: steps };
}

function forAll(name, arbitrary, predicate, opts = {}) {
  const iterations = Math.max(1, Number(opts.iterations ?? process.env.PROP_ITERATIONS) || 120);
  const seed = Number(opts.seed ?? process.env.PROP_SEED) || 20261209;
  const rng = mulberry32(seed);
  for (let i = 0; i < iterations; i++) {
    const value = arbitrary.generate(rng);
    const res = testPredicate(predicate, value);
    if (!res.ok) {
      const { shrunk, error, shrinkSteps } = shrinkCounterexample(arbitrary, value, predicate);
      return {
        ok: false, name, iterations: i + 1, seed,
        counterexample: value, shrunk, shrinkSteps, error,
      };
    }
  }
  return { ok: true, name, iterations, seed };
}

function forAllStateMachine(name, { commandArb, runSequence, minSteps = 4, maxSteps = 20, iterations, seed }) {
  const seqArb = arb.array(commandArb, { minLen: minSteps, maxLen: maxSteps });
  return forAll(name, seqArb, (cmds) => runSequence(cmds), { iterations: iterations || 40, seed });
}

module.exports = { mulberry32, arb, forAll, forAllStateMachine };
