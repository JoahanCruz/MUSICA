const registeredTests = [];

export function clearRegisteredTests() {
  registeredTests.length = 0;
}

export function getRegisteredTests() {
  return registeredTests.slice();
}

export function test(name, fn) {
  registeredTests.push({ name, fn });
}

function formatVal(v) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export const assert = {
  ok(cond, msg = 'Se esperaba un valor verdadero (truthy)') {
    if (!cond) {
      throw new Error(msg);
    }
  },
  equal(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error(msg || `Desigualdad: actual=${formatVal(actual)} !== esperado=${formatVal(expected)}`);
    }
  },
  deepEqual(actual, expected, msg) {
    const a = formatVal(actual);
    const b = formatVal(expected);
    if (a !== b) {
      throw new Error(msg || `Desigualdad profunda: actual=${a} !== esperado=${b}`);
    }
  },
  match(actual, regex, msg) {
    const text = String(actual ?? '');
    if (!regex.test(text)) {
      throw new Error(msg || `El texto "${text}" no coincide con ${regex}`);
    }
  },
};
