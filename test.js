'use strict';
// Quick checks for the shared core: `npm test`
const assert = require('assert');
const core = require('./public/workflow-core.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    console.error('FAIL  ' + name + '\n      ' + err.message);
    process.exitCode = 1;
  }
}

const names = (wf) => wf.steps.map((s) => s.name);
const types = (wf) => wf.steps.map((s) => s.type);

test('onboarding prompt -> 4 steps + End, correct types', () => {
  const wf = core.generateFromPrompt(
    'I need an employee onboarding process where HR collects documents, IT allocates a laptop, the manager schedules induction, and the employee completes mandatory training.'
  );
  assert.strictEqual(wf.title, 'Employee Onboarding Process');
  assert.deepStrictEqual(names(wf).slice(0, 4), ['Collect documents', 'Allocate laptop', 'Schedule induction', 'Complete mandatory training']);
  assert.deepStrictEqual(types(wf), ['Input', 'Action', 'Action', 'Action', 'End']);
  assert.deepStrictEqual(wf.steps.map((s) => s.actor).slice(0, 4), ['HR', 'IT', 'Manager', 'Employee']);
  assert.deepStrictEqual(core.validate(wf), { errors: [], warnings: [] });
});

test('complaint prompt -> decision with Yes/No branches, approval, End', () => {
  const wf = core.generateFromPrompt(
    'I need a customer complaint resolution process where the complaint is logged, assigned to an executive, escalated if unresolved within 48 hours, and finally closed after customer confirmation.'
  );
  assert.deepStrictEqual(names(wf), [
    'Log complaint',
    'Assign complaint to executive',
    'Unresolved within 48 hours?',
    'Escalate complaint',
    'Customer confirmation',
    'Close complaint',
  ]);
  assert.deepStrictEqual(types(wf), ['Input', 'Action', 'Decision', 'Action', 'Approval', 'End']);
  const [, , decision, escalate, confirm] = wf.steps;
  assert.deepStrictEqual(escalate.dependsOn, [{ id: decision.id, label: 'Yes' }]);
  assert.deepStrictEqual(confirm.dependsOn, [{ id: decision.id, label: 'No' }, { id: escalate.id, label: '' }]);
  assert.deepStrictEqual(core.validate(wf), { errors: [], warnings: [] });
});

test('purchase approval prompt', () => {
  const wf = core.generateFromPrompt(
    'I need a purchase approval process where the employee submits a request, the manager approves it, finance verifies the budget, and the vendor is notified.'
  );
  assert.deepStrictEqual(names(wf).slice(0, 4), ['Submit request', 'Approve request', 'Verify budget', 'Notify vendor']);
  assert.deepStrictEqual(types(wf), ['Input', 'Approval', 'Approval', 'Notification', 'End']);
});

test('empty prompt is rejected', () => {
  assert.throws(() => core.generateFromPrompt('   '), /describe/i);
});

test('normalize repairs bad LLM output (types, ids, dangling deps, cycles, order)', () => {
  const wf = core.normalize({
    title: '  Demo ',
    steps: [
      { id: 'b', name: 'B', type: 'approval', dependsOn: ['a', 'ghost', 'b'] },
      { id: 'a', name: 'A', type: 'nonsense', dependsOn: ['b'] },
      { id: 'a', name: 'dup', type: 'End', dependsOn: [{ id: 'b', label: 'Yes' }] },
    ],
  });
  assert.strictEqual(wf.title, 'Demo');
  assert.strictEqual(new Set(wf.steps.map((s) => s.id)).size, 3);
  wf.steps.forEach((s) => assert.ok(core.STEP_TYPES.includes(s.type)));
  assert.ok(!wf.steps.some((s) => s.dependsOn.some((d) => d.id === 'ghost' || d.id === s.id)));
  // every dependency appears earlier in the list
  wf.steps.forEach((s, i) => s.dependsOn.forEach((d) => assert.ok(wf.steps.findIndex((o) => o.id === d.id) < i)));
  assert.ok(!core.validate(wf).errors.some((e) => /loop/.test(e)));
});

test('normalize chains steps when the source gave no dependencies (LLM mode only)', () => {
  const raw = { steps: [{ name: 'One' }, { name: 'Two' }, { name: 'Three', type: 'End' }] };
  assert.strictEqual(core.normalize(raw).steps.filter((s) => s.dependsOn.length).length, 0);
  const chained = core.normalize(raw, { chainIfNoDeps: true });
  assert.deepStrictEqual(chained.steps.map((s) => s.dependsOn.length), [0, 1, 1]);
});

test('validate flags missing End, End with followers, empty names', () => {
  const noEnd = core.normalize({ steps: [{ id: 's1', name: 'A' }, { id: 's2', name: 'B', dependsOn: ['s1'] }] });
  assert.ok(core.validate(noEnd).errors.some((e) => /End step/.test(e)));

  const badEnd = core.normalize({ steps: [{ id: 's1', name: 'A', type: 'End' }, { id: 's2', name: 'B', type: 'End', dependsOn: ['s1'] }] });
  assert.ok(core.validate(badEnd).errors.some((e) => /followed|follow/.test(e)));

  const unnamed = core.normalize({ steps: [{ id: 's1', name: 'A' }, { id: 's2', name: 'B', type: 'End', dependsOn: ['s1'] }] });
  unnamed.steps[0].name = '  ';
  assert.ok(core.validate(unnamed).errors.some((e) => /no name/.test(e)));
});

test('descendants + nextId', () => {
  const wf = core.generateFromPrompt('A process where HR collects documents, IT allocates a laptop, and the manager schedules induction.');
  const d = core.descendants(wf.steps, wf.steps[0].id);
  assert.strictEqual(d.size, wf.steps.length - 1);
  assert.strictEqual(core.nextId(wf.steps), 's' + (wf.steps.length + 1));
});

test('layout: no overlapping nodes, every edge is routed', () => {
  const wf = core.generateFromPrompt(
    'I need a customer complaint resolution process where the complaint is logged, assigned to an executive, escalated if unresolved within 48 hours, and finally closed after customer confirmation.'
  );
  const L = core.layout(wf);
  const ns = Object.values(L.nodes);
  ns.forEach((a, i) =>
    ns.forEach((b, j) => {
      if (i < j) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'nodes overlap');
    })
  );
  const edgeCount = wf.steps.reduce((n, s) => n + s.dependsOn.length, 0);
  assert.strictEqual(L.edges.length, edgeCount);
  L.edges.forEach((e) => assert.ok(/^M/.test(e.d) && !/NaN/.test(e.d)));
  ns.forEach((n) => assert.ok(n.x >= 0 && n.x + n.w <= L.width && n.y + n.h <= L.height));
});

test('toExport adds sequence numbers', () => {
  const wf = core.generateFromPrompt('A process where HR collects documents and IT allocates a laptop.');
  assert.deepStrictEqual(core.toExport(wf).steps.map((s) => s.sequence), wf.steps.map((_, i) => i + 1));
});

console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
