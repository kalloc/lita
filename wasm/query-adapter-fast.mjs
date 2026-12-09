// Experimental lita/query-ast/0.5 adapter for the unchanged WASM tape ABI v1.
// ID lookup tables are built once. Each call fuses semantic validation and
// materialization directly into the final owned named AST, without numeric Maps.
//
// materializeTape consumes a structurally validated, resident { tape, source,
// count } bundle synchronously. The source/tape views must remain unchanged for
// the call. Use codec.withParsedTape(wire, adapter.materializeTape); arbitrary
// caller-written tapes are outside this adapter's contract. No view escapes.

const UINT = 1, STR = 2, BIN = 3, ARRAY = 5, MAP = 6;

export function createQueryAdapter({ descriptor, contractBytes, contractBase64 }) {
  if (descriptor?.profile !== 'lita/query-ast/0.5' || descriptor.format !== 1) throw new TypeError('unsupported query descriptor');
  if (!(contractBytes instanceof Uint8Array) || contractBytes.length !== 32 || typeof contractBase64 !== 'string') throw new TypeError('invalid contract fingerprint');
  for (const [actual, expected] of [
    [descriptor.envelope, { op: 1, requestId: 2, seq: 3, select: 4 }],
    [descriptor.select, { format: 1, contract: 2, branches: 3 }],
    [descriptor.branch, { api: 1, method: 2, args: 3, selection: 4 }],
    [descriptor.nestedSelection, { field: 1, selection: 2 }],
  ]) {
    if (!actual || Object.keys(actual).length !== Object.keys(expected).length || Object.entries(expected).some(([key, value]) => actual[key] !== value)) throw new TypeError('unsupported query record layout');
  }
  const expectedContract = Uint8Array.from(contractBytes);
  const modelNames = new Set(descriptor.models.map(model => model.name));
  function referencedModel(type) {
    let base = type.endsWith('?') ? type.slice(0, -1) : type;
    if (base.startsWith('list<')) base = base.slice(5, -1);
    if (base.startsWith('stream<')) base = base.slice(7, -1).split(',')[0];
    return modelNames.has(base) ? base : null;
  }
  const models = new Map(descriptor.models.map(model => [model.name, new Map(model.fields.map(field => [field.id, { name: field.name, model: referencedModel(field.type) }]))]));
  let maxArgs = 0;
  const apis = new Map(descriptor.apis.map(api => [api.id, {
    name: api.name,
    methods: new Map(api.methods.map(method => {
      maxArgs = Math.max(maxArgs, method.args.length);
      const args = method.args.map((arg, index) => {
        if (arg.type !== 'string' && arg.type !== 'u32') throw new TypeError('unsupported query argument type');
        return { id: arg.id, name: arg.name, type: arg.type, index };
      });
      return [method.id, { name: method.name, model: referencedModel(method.returns), args, byId: new Map(args.map(arg => [arg.id, arg])) }];
    })),
  }]));
  const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  // Synchronous calls reuse a few indices. Parents copy indices into locals
  // before recursion; this scratch space never becomes part of the output.
  const recordSlots = new Int32Array(4);
  const argumentSlots = new Int32Array(maxArgs), argumentOrder = new Int32Array(maxArgs);
  let tape = null, source = null, active = false;

  function fail(message) { throw new TypeError(message); }
  function uintAt(index, message) {
    if (tape[index * 4] !== UINT) fail(message);
    return tape[index * 4 + 1];
  }
  function stringAt(index, message) {
    const at = index * 4;
    if (tape[at] !== STR) fail(message);
    const length = tape[at + 1], offset = tape[at + 2];
    return textDecoder.decode(source.subarray(offset, offset + length));
  }
  function validateDiscardedStrings(index) {
    // Generic Map materialization decodes all values, even a value overwritten
    // by a later duplicate key. Preserve its fatal UTF-8 acceptance semantics.
    const end = tape[index * 4 + 3];
    for (let cursor = index; cursor < end; cursor++) {
      if (tape[cursor * 4] === STR) stringAt(cursor, 'expected string');
    }
  }
  function recordAt(index, width, what) {
    const at = index * 4;
    if (tape[at] !== MAP) fail(`${what}: unsupported or missing key`);
    for (let i = 0; i < width; i++) recordSlots[i] = -1;
    let mask = 0, cursor = index + 1;
    const pairs = tape[at + 1];
    for (let i = 0; i < pairs; i++) {
      // The kernel has already checked positive-u32 map keys and tree bounds.
      const key = tape[cursor * 4 + 1], valueIndex = cursor + 1;
      if (key < 1 || key > width) fail(`${what}: unsupported key`);
      const slot = key - 1;
      if (recordSlots[slot] !== -1) validateDiscardedStrings(recordSlots[slot]);
      recordSlots[slot] = valueIndex;
      mask |= 1 << slot;
      cursor = tape[valueIndex * 4 + 3];
    }
    if (mask !== (1 << width) - 1) fail(`${what}: unsupported or missing key`);
    return recordSlots;
  }
  function argumentsAt(index, method) {
    const at = index * 4;
    if (tape[at] !== MAP) fail('missing or unsupported argument');
    const expected = method.args.length;
    for (let i = 0; i < expected; i++) argumentSlots[i] = -1;
    let distinct = 0, cursor = index + 1;
    for (let i = 0; i < tape[at + 1]; i++) {
      const id = tape[cursor * 4 + 1], valueIndex = cursor + 1;
      const arg = method.byId.get(id);
      if (!arg) fail('unknown argument ID');
      const slot = arg.index;
      if (argumentSlots[slot] === -1) argumentOrder[distinct++] = slot;
      else validateDiscardedStrings(argumentSlots[slot]);
      argumentSlots[slot] = valueIndex;
      cursor = tape[valueIndex * 4 + 3];
    }
    if (distinct !== expected) fail('missing or unsupported argument');
    const output = {};
    // First occurrence determines insertion order, while the last occurrence
    // supplies the value, matching JavaScript Map exactly.
    for (let i = 0; i < distinct; i++) {
      const arg = method.args[argumentOrder[i]], valueIndex = argumentSlots[arg.index];
      output[arg.name] = arg.type === 'string'
        ? stringAt(valueIndex, `unsupported argument type/value: ${arg.name}`)
        : uintAt(valueIndex, `unsupported argument type/value: ${arg.name}`);
    }
    return output;
  }
  function selectionAt(index, modelName) {
    const at = index * 4, length = tape[at + 1];
    if (tape[at] !== ARRAY || !length) fail('expected nonempty numeric selection');
    const model = models.get(modelName);
    if (!model) fail('unsupported result type');
    const output = {};
    let cursor = index + 1;
    for (let i = 0; i < length; i++) {
      const item = cursor, end = tape[item * 4 + 3];
      let fieldId, child = -1;
      if (tape[item * 4] === UINT) fieldId = tape[item * 4 + 1];
      else {
        const slots = recordAt(item, 2, 'nested selection');
        const fieldIndex = slots[0]; child = slots[1];
        fieldId = uintAt(fieldIndex, 'unknown field ID');
      }
      const field = model.get(fieldId);
      if (!field) fail(`unknown field ID: ${modelName}.${fieldId}`);
      if (Object.hasOwn(output, field.name)) fail('duplicate selection requires an extended named AST');
      if (field.model) {
        if (child === -1) fail(`nested selection required: ${field.name}`);
        output[field.name] = selectionAt(child, field.model);
      } else {
        if (child !== -1) fail(`scalar cannot have nested selection: ${field.name}`);
        output[field.name] = true;
      }
      cursor = end;
    }
    return output;
  }
  function branchAt(index) {
    const slots = recordAt(index, 4, 'branch');
    const apiIndex = slots[0], methodIndex = slots[1], argsIndex = slots[2], selectionIndex = slots[3];
    const api = apis.get(uintAt(apiIndex, 'unknown API or method ID'));
    const method = api?.methods.get(uintAt(methodIndex, 'unknown API or method ID'));
    if (!method) fail('unknown API or method ID');
    return { api: api.name, method: method.name, args: argumentsAt(argsIndex, method), selection: selectionAt(selectionIndex, method.model) };
  }
  function materializeTape(bundle) {
    if (active) throw new Error('query adapter is not reentrant');
    if (!(bundle?.tape instanceof Uint32Array) || !(bundle.source instanceof Uint8Array) || !Number.isInteger(bundle.count) || bundle.count < 1 || bundle.tape.length !== bundle.count * 4) throw new TypeError('invalid parsed tape bundle');
    active = true; tape = bundle.tape; source = bundle.source;
    try {
      const eventSlots = recordAt(0, 4, 'event');
      const opIndex = eventSlots[0], requestIndex = eventSlots[1], seqIndex = eventSlots[2], selectIndex = eventSlots[3];
      const op = uintAt(opIndex, 'unsupported query header');
      const requestId = stringAt(requestIndex, 'unsupported query header');
      const seq = uintAt(seqIndex, 'unsupported query header');
      const selectSlots = recordAt(selectIndex, 3, 'select');
      const formatIndex = selectSlots[0], contractIndex = selectSlots[1], branchesIndex = selectSlots[2];
      const format = uintAt(formatIndex, 'unsupported query header');
      if (op !== 1 || seq !== 0 || format !== 1) fail('unsupported query header');
      const contractAt = contractIndex * 4;
      if (tape[contractAt] !== BIN || tape[contractAt + 1] !== 32) fail('contract fingerprint mismatch');
      const contractOffset = tape[contractAt + 2];
      for (let i = 0; i < 32; i++) if (source[contractOffset + i] !== expectedContract[i]) fail('contract fingerprint mismatch');
      const branchesAt = branchesIndex * 4, length = tape[branchesAt + 1];
      if (tape[branchesAt] !== ARRAY || !length) fail('expected branches');
      const branches = new Array(length);
      let cursor = branchesIndex + 1;
      for (let i = 0; i < length; i++) {
        const end = tape[cursor * 4 + 3];
        branches[i] = branchAt(cursor); cursor = end;
      }
      return { op, requestId, seq, select: { format, contract: contractBase64, branches } };
    } finally {
      tape = null; source = null; active = false;
    }
  }
  return Object.freeze({ materializeTape });
}
