/* Front end for the Dynamic Workflow Generator. Plain JS + Tailwind; the workflow is always rendered from its JSON. */
(() => {
  'use strict';

  const C = window.WorkflowCore;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const TYPE_META = {
    Input:        { color: '#2563eb', tint: '#eff6ff', icon: '\u{1F4DD}', hint: 'Someone provides data or documents' },
    Approval:     { color: '#d97706', tint: '#fffbeb', icon: '✅',    hint: 'A person approves or confirms' },
    Notification: { color: '#7c3aed', tint: '#f5f3ff', icon: '\u{1F514}', hint: 'A message or alert is sent' },
    Decision:     { color: '#db2777', tint: '#fdf2f8', icon: '\u{1F500}', hint: 'A condition that branches the flow' },
    Action:       { color: '#059669', tint: '#ecfdf5', icon: '⚙️', hint: 'Work gets done' },
    End:          { color: '#475569', tint: '#f1f5f9', icon: '\u{1F3C1}', hint: 'The workflow finishes' },
  };

  const EXAMPLES = [
    {
      label: 'Employee onboarding',
      text: 'I need an employee onboarding process where HR collects documents, IT allocates a laptop, the manager schedules induction, and the employee completes mandatory training.',
    },
    {
      label: 'Complaint resolution',
      text: 'I need a customer complaint resolution process where the complaint is logged, assigned to an executive, escalated if unresolved within 48 hours, and finally closed after customer confirmation.',
    },
    {
      label: 'Purchase approval',
      text: 'I need a purchase approval process where the employee submits a request, the manager approves it, finance verifies the budget, and the vendor is notified.',
    },
  ];

  const STORE_KEY = 'dynamic-workflow-generator:v1';
  const state = { wf: { title: '', steps: [] }, selectedId: null, finalized: false, busy: false, llm: undefined, model: null };
  let pendingFocus = false;

  /* ---------- tiny DOM helper ---------- */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    let value;
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'value') value = v;
      else if (k === 'disabled') el.disabled = true;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    kids.flat(Infinity).forEach((kid) => {
      if (kid === null || kid === undefined || kid === false) return;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    });
    if (value !== undefined) el.value = value; // after <option>s exist
    return el;
  }

  const getStep = (id) => state.wf.steps.find((s) => s.id === id);

  /* ---------- persistence (so a refresh does not lose work) ---------- */
  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ prompt: $('prompt').value, wf: state.wf, finalized: state.finalized }));
    } catch (_) { /* storage unavailable - ignore */ }
  }
  function restore() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(STORE_KEY) || 'null'
    );

    if (
      saved &&
      saved.prompt &&
      saved.prompt.trim() &&
      saved.wf &&
      Array.isArray(saved.wf.steps)
    ) {
      $('prompt').value = saved.prompt;
      state.wf = C.normalize(saved.wf);
      state.finalized = Boolean(saved.finalized);
    }
  } catch (_) {
    // Ignore corrupt data
  }
}

  /* ---------- state changes ---------- */
  // structural = steps/types/dependencies changed (re-normalise + redraw everything)
  // otherwise only text changed: redraw the diagram but keep the editor (and your cursor) untouched
  function commit(structural) {
    if (structural) state.wf = C.normalize(state.wf);
    if (state.selectedId && !getStep(state.selectedId)) state.selectedId = null;
    persist();
    if (structural) renderAll();
    else renderLight();
  }

  function select(id) {
    state.selectedId = state.selectedId === id ? null : id;
    renderEditor();
    renderDiagram();
    if (state.selectedId) {
      const row = $('stepList').querySelector('[data-id="' + CSS.escape(state.selectedId) + '"]');
      if (row) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function addStep() {
    if (state.finalized) return;
    const steps = state.wf.steps;
    const anchor = getStep(state.selectedId) || steps[steps.length - 1] || null;
    const step = { id: C.nextId(steps), name: 'New step', type: 'Action', actor: '', description: '', dependsOn: [] };

    if (!anchor) {
      steps.push(step);
    } else if (anchor.type === 'End') {
      // insert before the End step
      step.dependsOn = anchor.dependsOn.map((d) => ({ id: d.id, label: d.label }));
      anchor.dependsOn = [{ id: step.id, label: '' }];
      steps.splice(steps.indexOf(anchor), 0, step);
    } else if (anchor.type === 'Decision') {
      // a new branch of the decision
      step.dependsOn = [{ id: anchor.id, label: '' }];
      steps.splice(steps.indexOf(anchor) + 1, 0, step);
    } else {
      // insert in-line: the new step takes over the anchor's followers
      step.dependsOn = [{ id: anchor.id, label: '' }];
      steps.forEach((o) => o.dependsOn.forEach((d) => { if (d.id === anchor.id) d.id = step.id; }));
      steps.splice(steps.indexOf(anchor) + 1, 0, step);
    }
    state.selectedId = step.id;
    pendingFocus = true;
    commit(true);
  }

  function removeStep(id) {
    const victim = getStep(id);
    if (!victim || state.finalized) return;
    // keep the flow connected: followers inherit the removed step's dependencies
    state.wf.steps.forEach((o) => {
      const idx = o.dependsOn.findIndex((d) => d.id === id);
      if (idx === -1) return;
      const edge = o.dependsOn[idx];
      const bridged = victim.dependsOn
        .filter((p) => !o.dependsOn.some((x) => x.id === p.id))
        .map((p) => ({ id: p.id, label: edge.label || p.label }));
      o.dependsOn.splice(idx, 1, ...bridged);
    });
    state.wf.steps = state.wf.steps.filter((s) => s.id !== id);
    state.selectedId = null;
    commit(true);
  }

  function moveStep(id, dir) {
    const steps = state.wf.steps;
    const i = steps.findIndex((s) => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= steps.length) return;
    const t = steps[i]; steps[i] = steps[j]; steps[j] = t;
    commit(true);
  }

  /* ---------- rendering: diagram ---------- */
  function labelColor(label) {
    if (/^(yes|approved|true|pass|ok)/i.test(label)) return '#059669';
    if (/^(no|rejected|false|fail)/i.test(label)) return '#dc2626';
    return '#475569';
  }

  function renderDiagram() {
    const steps = state.wf.steps;
    const canvas = $('canvas');
    $('emptyState').classList.toggle('hidden', steps.length > 0);
    $('canvasWrap').classList.toggle('hidden', steps.length === 0);
    canvas.replaceChildren();
    if (!steps.length) return;

    const L = C.layout(state.wf);
    const sel = state.selectedId;
    canvas.style.width = L.width + 'px';
    canvas.style.height = L.height + 'px';

    let svg = '<svg width="' + L.width + '" height="' + L.height + '" class="pointer-events-none absolute left-0 top-0" aria-hidden="true"><defs>' +
      ['arr:#94a3b8', 'arrSel:#6366f1'].map((m) => {
        const [id, col] = m.split(':');
        return '<marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="' + col + '"/></marker>';
      }).join('') + '</defs>';
    L.edges.forEach((e) => {
      const on = sel && (e.from === sel || e.to === sel);
      svg += '<path d="' + e.d + '" fill="none" stroke="' + (on ? '#6366f1' : '#94a3b8') + '" stroke-width="' + (on ? 2.5 : 1.75) + '" marker-end="url(#' + (on ? 'arrSel' : 'arr') + ')"/>';
    });
    L.edges.forEach((e) => {
      if (!e.label) return;
      const w = Math.max(30, e.label.length * 7 + 14);
      const col = labelColor(e.label);
      svg += '<g transform="translate(' + e.lx + ',' + e.ly + ')"><rect x="' + (-w / 2) + '" y="-10" width="' + w + '" height="20" rx="10" fill="#fff" stroke="' + col + '"/>' +
        '<text text-anchor="middle" y="4" font-size="11" font-weight="600" fill="' + col + '">' + esc(e.label) + '</text></g>';
    });
    svg += '</svg>';
    canvas.insertAdjacentHTML('afterbegin', svg);

    steps.forEach((s, i) => {
      const p = L.nodes[s.id];
      const meta = TYPE_META[s.type];
      canvas.append(
        h('div', {
          class: 'absolute cursor-pointer rounded-xl p-2.5 shadow-sm transition-shadow hover:shadow-md focus:outline-none' + (s.id === sel ? ' ring-4 ring-indigo-200' : ''),
          style: 'left:' + p.x + 'px;top:' + p.y + 'px;width:' + p.w + 'px;height:' + p.h + 'px;background:' + meta.tint + ';border:2px ' + (s.type === 'Decision' ? 'dashed' : 'solid') + ' ' + meta.color,
          title: s.description || s.name,
          role: 'button',
          tabindex: '0',
          onclick: () => select(s.id),
          onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(s.id); } },
        },
          h('div', { class: 'flex items-center justify-between gap-2' },
            h('span', { class: 'text-[11px] font-semibold uppercase tracking-wide', style: 'color:' + meta.color }, meta.icon + ' ' + s.type),
            h('span', { class: 'flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-white', style: 'background:' + meta.color }, i + 1)),
          h('div', { class: 'mt-1 text-sm font-semibold leading-snug text-slate-800', style: 'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden' }, s.name),
          s.actor ? h('div', { class: 'mt-0.5 truncate text-xs text-slate-500' }, '\u{1F464} ' + s.actor) : null)
      );
    });
  }

  /* ---------- rendering: execution logic ---------- */
  function renderLogic() {
    const steps = state.wf.steps;
    const box = $('logic');
    box.replaceChildren();
    const num = (id) => steps.findIndex((s) => s.id === id) + 1;
    const sig = (s) => s.dependsOn.map((d) => d.id).sort().join('|');

    steps.forEach((s, i) => {
      const meta = TYPE_META[s.type];
      const bits = [];
      bits.push(s.dependsOn.length
        ? 'Runs after ' + s.dependsOn.map((d) => 'step ' + num(d.id) + (d.label ? ' (' + d.label + ')' : '')).join(' and ')
        : 'Starts the workflow');
      const parallel = steps.filter((o, k) => k !== i && sig(o) === sig(s) && s.dependsOn.every((d) => !d.label) && o.dependsOn.every((d) => !d.label));
      if (parallel.length) bits.push('can run in parallel with step ' + parallel.map((o) => num(o.id)).join(', '));
      if (s.type === 'Decision') {
        const out = steps.filter((o) => o.dependsOn.some((d) => d.id === s.id));
        if (out.length) {
          bits.push('branches: ' + out.map((o) => (o.dependsOn.find((d) => d.id === s.id).label || 'continue') + ' → step ' + num(o.id)).join('; '));
        }
      }
      if (s.type === 'End') bits.push('ends the workflow');

      box.append(
        h('li', { class: 'flex items-start gap-3 px-4 py-2.5' },
          h('span', { class: 'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white', style: 'background:' + meta.color }, i + 1),
          h('div', { class: 'min-w-0' },
            h('div', { class: 'flex flex-wrap items-center gap-2' },
              h('span', { class: 'text-sm font-medium' }, s.name),
              h('span', { class: 'rounded px-1.5 py-0.5 text-[11px]', style: 'color:' + meta.color + ';background:' + meta.tint }, s.type),
              s.actor ? h('span', { class: 'text-xs text-slate-500' }, '\u{1F464} ' + s.actor) : null),
            h('div', { class: 'text-xs text-slate-500' }, bits.join(' · '))))
      );
    });
  }

  /* ---------- rendering: JSON, status, title ---------- */
  function renderJson() {
    $('jsonOut').textContent = JSON.stringify(C.toExport(state.wf), null, 2);
  }

  function renderTitle() {
    const el = $('wfTitle');
    if (document.activeElement !== el) el.value = state.wf.title || '';
    el.disabled = state.finalized;
  }

  function renderStatus() {
    const v = C.validate(state.wf);
    const has = state.wf.steps.length > 0;
    const box = $('validation');
    box.replaceChildren();
    if (has && !state.finalized) {
      v.errors.forEach((m) => box.append(h('div', { class: 'rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700' }, '⛔ ' + m)));
      v.warnings.forEach((m) => box.append(h('div', { class: 'rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800' }, '⚠️ ' + m)));
    }
    box.classList.toggle('hidden', !box.children.length);

    const fin = $('btnFinalize');
    fin.disabled = !has || v.errors.length > 0 || state.finalized;
    fin.textContent = state.finalized ? 'Finalized ✓' : 'Finalize workflow';
    fin.title = v.errors.length ? v.errors[0] : '';
    $('btnAdd').disabled = state.finalized;
    $('btnRegenerate').disabled = !has || state.busy;
    $('btnGenerate').disabled =
    state.busy || !$('prompt').value.trim();
    $('btnGenerate').textContent = state.busy ? 'Generating…' : 'Generate workflow';

    const fb = $('finalBox');
    fb.replaceChildren();
    fb.classList.toggle('hidden', !state.finalized);
    if (state.finalized) {
      fb.append(
        h('div', { class: 'rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800' },
          h('div', { class: 'font-semibold' }, 'Workflow finalized'),
          h('div', { class: 'mb-2 text-xs' }, 'Editing is locked. Download the JSON or unlock to keep editing.'),
          h('div', { class: 'flex gap-2' },
            h('button', { type: 'button', class: 'rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700', onclick: download }, 'Download JSON'),
            h('button', { type: 'button', class: 'rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100', onclick: () => { state.finalized = false; persist(); renderAll(); } }, 'Edit again')))
      );
    }
  }

  /* ---------- rendering: step editor ---------- */
  const INPUT = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:bg-slate-100 disabled:text-slate-500';
  const LABEL = 'mb-1 block text-xs font-medium text-slate-500';

  function stepRow(s, i) {
    const meta = TYPE_META[s.type];
    return h('button', {
      type: 'button', 'data-id': s.id,
      class: 'flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:border-slate-300',
      onclick: () => select(s.id),
    },
      h('span', { class: 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white', style: 'background:' + meta.color }, i + 1),
      h('span', { class: 'min-w-0 flex-1 truncate text-sm font-medium' }, s.name),
      h('span', { class: 'rounded px-1.5 py-0.5 text-[11px]', style: 'color:' + meta.color + ';background:' + meta.tint }, s.type));
  }

  function stepForm(s, i) {
    const ro = state.finalized;
    const steps = state.wf.steps;
    const meta = TYPE_META[s.type];
    const blocked = C.descendants(steps, s.id); // depending on these would create a loop

    const depRows = s.dependsOn.map((d, k) => {
      const options = steps.filter((o) => o.id !== s.id && !blocked.has(o.id) && (o.id === d.id || !s.dependsOn.some((x) => x.id === o.id)));
      return h('div', { class: 'flex items-center gap-1.5' },
        h('select', {
          class: INPUT, disabled: ro, value: d.id, 'aria-label': 'Depends on',
          onchange: (e) => { getStep(s.id).dependsOn[k].id = e.target.value; commit(true); },
        }, options.map((o) => h('option', { value: o.id }, (steps.indexOf(o) + 1) + '. ' + o.name))),
        h('input', {
          class: INPUT + ' !w-24', disabled: ro, value: d.label, placeholder: 'label', 'aria-label': 'Branch label',
          oninput: (e) => { getStep(s.id).dependsOn[k].label = e.target.value; commit(false); },
        }),
        h('button', {
          type: 'button', title: 'Remove dependency', 'aria-label': 'Remove dependency', disabled: ro,
          class: 'rounded-md px-2 py-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40',
          onclick: () => { getStep(s.id).dependsOn.splice(k, 1); commit(true); },
        }, '✕'));
    });

    const candidates = steps.filter((o) => o.id !== s.id && !blocked.has(o.id) && !s.dependsOn.some((x) => x.id === o.id));
    const canUp = i > 0 && !s.dependsOn.some((d) => d.id === steps[i - 1].id);
    const canDown = i < steps.length - 1 && !steps[i + 1].dependsOn.some((d) => d.id === s.id);
    const smallBtn = 'rounded-md border border-slate-300 px-2 py-1 text-xs font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40';

    return h('div', { 'data-id': s.id, class: 'space-y-2.5 rounded-lg border-2 bg-white p-3', style: 'border-color:' + meta.color },
      h('div', { class: 'flex items-center justify-between' },
        h('span', { class: 'text-xs font-semibold', style: 'color:' + meta.color }, 'STEP ' + (i + 1)),
        h('button', { type: 'button', class: 'text-xs text-slate-500 hover:text-slate-800', onclick: () => select(s.id) }, 'Collapse')),
      h('div', {},
        h('label', { class: LABEL }, 'Step name'),
        h('input', { id: 'nameInput', class: INPUT, disabled: ro, value: s.name, oninput: (e) => { getStep(s.id).name = e.target.value; commit(false); } })),
      h('div', { class: 'grid grid-cols-2 gap-2' },
        h('div', {},
          h('label', { class: LABEL }, 'Type'),
          h('select', { class: INPUT, disabled: ro, value: s.type, onchange: (e) => { getStep(s.id).type = e.target.value; commit(true); } },
            C.STEP_TYPES.map((t) => h('option', { value: t }, t)))),
        h('div', {},
          h('label', { class: LABEL }, 'Responsible'),
          h('input', { class: INPUT, disabled: ro, value: s.actor, placeholder: 'e.g. HR', oninput: (e) => { getStep(s.id).actor = e.target.value; commit(false); } }))),
      h('div', {},
        h('label', { class: LABEL }, 'Description'),
        h('textarea', { class: INPUT, rows: '2', disabled: ro, value: s.description, oninput: (e) => { getStep(s.id).description = e.target.value; commit(false); } })),
      h('div', { class: 'space-y-1.5' },
        h('label', { class: LABEL }, 'Depends on (this step waits for…)'),
        depRows.length ? depRows : h('div', { class: 'text-xs text-slate-400' }, 'Nothing — this step starts the workflow.'),
        h('button', {
          type: 'button', disabled: ro || !candidates.length, class: 'text-xs font-medium text-indigo-600 hover:text-indigo-800 disabled:text-slate-300',
          onclick: () => { getStep(s.id).dependsOn.push({ id: candidates[0].id, label: '' }); commit(true); },
        }, '+ Add dependency')),
      h('div', { class: 'flex flex-wrap gap-2 pt-1' },
        h('button', { type: 'button', class: smallBtn, disabled: ro || !canUp, onclick: () => moveStep(s.id, -1) }, '↑ Earlier'),
        h('button', { type: 'button', class: smallBtn, disabled: ro || !canDown, onclick: () => moveStep(s.id, 1) }, '↓ Later'),
        h('button', { type: 'button', class: smallBtn + ' ml-auto !border-red-200 text-red-600 hover:!bg-red-50', disabled: ro, onclick: () => removeStep(s.id) }, 'Delete step')));
  }

  function renderEditor() {
    const list = $('stepList');
    list.replaceChildren();
    if (!state.wf.steps.length) {
      list.append(h('div', { class: 'rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500' }, 'No steps yet. Generate a workflow or add a step.'));
      return;
    }
    state.wf.steps.forEach((s, i) => list.append(s.id === state.selectedId ? stepForm(s, i) : stepRow(s, i)));
    if (pendingFocus) {
      pendingFocus = false;
      const input = $('nameInput');
      if (input) { input.focus(); input.select(); }
    }
  }

  function renderAll() {
    renderTitle();
    renderDiagram();
    renderEditor();
    renderLogic();
    renderJson();
    renderStatus();
  }
  function renderLight() {
    renderDiagram();
    renderLogic();
    renderJson();
    renderStatus();
  }

  /* ---------- generate / regenerate ---------- */
  function notice(message, kind) {
    const el = $('notice');
    if (!message) { el.classList.add('hidden'); return; }
    const styles = { info: 'bg-indigo-50 text-indigo-800', warn: 'bg-amber-50 text-amber-800', error: 'bg-red-50 text-red-700' };
    el.className = 'mt-3 rounded-lg px-3 py-2 text-sm ' + (styles[kind] || styles.info);
    el.textContent = message;
  }

  function applyWorkflow(wf, message, kind) {
    state.wf = C.normalize(wf);
    state.finalized = false;
    state.selectedId = null;
    persist();
    renderAll();
    notice(message, kind);
  }

  async function generate(mode) {
    const prompt = $('prompt').value.trim();
    if (mode === 'new' && !prompt) { notice('Please describe a business process first.', 'warn'); return; }
    if (state.busy) return;
    state.busy = true;
    renderStatus();
    notice('');

    try {
      let data = null;
      try {
        const res = await fetch('/api/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: mode === 'refine'
              ? `Regenerate the workflow using the current edited JSON as the authoritative source.
                Preserve all manually edited step names, types, actors, descriptions,
                added steps, deleted steps and dependencies.
                Do not restore deleted steps.
                Only improve structural consistency and execution ordering.`
              : prompt,
            current: mode === 'refine' ? state.wf : undefined
          }),
        });
        data = await res.json();
        if (!res.ok) {
          const err = new Error(data.error || res.statusText);
          err.fromServer = true;
          throw err;
        }
      } catch (err) {
        if (err.fromServer) throw err;
        data = null; // server not reachable (e.g. opened as a file): fall back to the browser copy of the rule-based generator
      }

      if (data) {
        applyWorkflow(data.workflow, data.note, data.source === 'llm' ? 'info' : 'warn');
      } else {
        const wf = mode === 'refine' ? C.normalize(state.wf) : C.generateFromPrompt(prompt);
        applyWorkflow(wf, 'Server not reachable — used the rule-based generator built into this page.', 'warn');
      }
    } catch (err) {
      notice(err.message || 'Something went wrong.', 'error');
    } finally {
      state.busy = false;
      renderStatus();
    }
  }

  /* ---------- finalize / export ---------- */
  function finalize() {
    const v = C.validate(state.wf);
    if (v.errors.length) return;
    state.finalized = true;
    state.selectedId = null;
    persist();
    renderAll();
  }

  function download() {
    const slug = (state.wf.title || 'workflow').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workflow';
    const blob = new Blob([JSON.stringify(C.toExport(state.wf), null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: slug + '.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function copyJson() {
    const btn = $('btnCopy');
    try {
      await navigator.clipboard.writeText($('jsonOut').textContent);
      btn.textContent = 'Copied ✓';
    } catch (_) {
      btn.textContent = 'Copy failed';
    }
    setTimeout(() => (btn.textContent = 'Copy'), 1500);
  }

  /* ---------- setup ---------- */
  function renderBadge() {
    const b = $('modeBadge');
    const base = 'rounded-full px-2.5 py-1 text-xs font-medium ';
    if (state.llm === true) {
      b.className = base + 'bg-emerald-100 text-emerald-700';
      b.textContent = 'AI mode · ' + state.model;
    } else if (state.llm === false) {
      b.className = base + 'bg-amber-100 text-amber-800';
      b.textContent = 'Rule-based mode · add  to use an LLM';
    } else {
      b.className = base + 'bg-slate-200 text-slate-700';
      b.textContent = 'Offline mode · server not reachable';
    }
  }

  async function init() {
    $('legend').append(...Object.entries(TYPE_META).map(([name, m]) =>
      h('span', { class: 'rounded px-1.5 py-0.5 text-[11px] font-medium', style: 'color:' + m.color + ';background:' + m.tint, title: m.hint }, m.icon + ' ' + name)));

    $('examples').append(...EXAMPLES.map((ex) =>
      h('button', {
        type: 'button', class: 'rounded-full border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50',
        onclick: () => {
          $('prompt').value = ex.text;
          renderStatus();
          persist();
          $('prompt').focus();
        },
      }, ex.label)));

    $('btnGenerate').addEventListener('click', () => generate('new'));
    $('btnRegenerate').addEventListener('click', () => generate('refine'));
    $('btnAdd').addEventListener('click', addStep);
    $('btnFinalize').addEventListener('click', finalize);
    $('btnCopy').addEventListener('click', copyJson);
    $('btnDownload').addEventListener('click', download);
    $('prompt').addEventListener('input', () => {
      if (!$('prompt').value.trim()) {
        state.wf = { title: '', steps: [] };
        state.selectedId = null;
        state.finalized = false;
        notice('');
        renderAll();
      }

      renderStatus();
      persist();
    });
    $('prompt').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') generate('new'); });
    $('wfTitle').addEventListener('input', (e) => { state.wf.title = e.target.value; persist(); renderJson(); });

    restore();
    renderAll();
    renderBadge();

    try {
      const res = await fetch('/api/health');
      const j = await res.json();
      state.llm = Boolean(j.llm);
      state.model = j.model;
    } catch (_) {
      state.llm = null;
    }
    renderBadge();
  }

  init();
})();
