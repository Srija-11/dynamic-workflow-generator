/*
 * workflow-core.js
 * Shared by the browser (window.WorkflowCore) and by Node (require).
 *
 *   normalize / validate / toExport  -> the workflow JSON model
 *   layout                           -> JSON -> x/y positions + edge paths for rendering
 *   generateFromPrompt               -> small rule-based generator, used when no LLM is available
 *
 * Workflow JSON shape:
 * {
 *   "title": "Employee Onboarding Process",
 *   "steps": [
 *     { "id": "s1", "name": "Collect documents", "type": "Input", "actor": "HR",
 *       "description": "...", "dependsOn": [ { "id": "s0", "label": "" } ] }
 *   ]
 * }
 * The order of "steps" is the sequence of execution (always a valid topological order).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkflowCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STEP_TYPES = ['Input', 'Approval', 'Notification', 'Decision', 'Action', 'End'];

  /* ------------------------------------------------------------------ */
  /* Model: normalize / validate / export                                */
  /* ------------------------------------------------------------------ */

  function clean(v, max) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 300);
  }

  function normDeps(list) {
    const out = [];
    const seen = new Set();
    (Array.isArray(list) ? list : []).forEach((d) => {
      const id = typeof d === 'string' ? d : d && d.id;
      if (id == null || id === '' || seen.has(String(id))) return;
      seen.add(String(id));
      out.push({ id: String(id), label: d && typeof d === 'object' ? clean(d.label, 40) : '' });
    });
    return out;
  }

  /**
   * Turns anything LLM-ish or user-edited into a clean, consistent workflow:
   * valid types, unique ids, no dangling/self dependencies, no cycles,
   * and steps ordered so every step comes after the steps it depends on.
   * options.chainIfNoDeps: if the source has no dependencies at all, chain steps in listed order.
   */
  function normalize(raw, options) {
    const opts = options || {};
    const src = raw && Array.isArray(raw.steps) ? raw.steps : [];
    const used = new Set();

    const steps = src.map((s, i) => {
      s = s || {};
      let id = clean(s.id, 40) || 's' + (i + 1);
      while (used.has(id)) id += '_';
      used.add(id);
      const type = STEP_TYPES.find((t) => t.toLowerCase() === clean(s.type, 20).toLowerCase()) || 'Action';
      return {
        id,
        name: clean(s.name, 120) || 'Untitled step',
        type,
        actor: clean(s.actor, 60),
        description: clean(s.description, 300),
        dependsOn: normDeps(s.dependsOn),
      };
    });

    const ids = new Set(steps.map((s) => s.id));
    steps.forEach((s) => {
      s.dependsOn = s.dependsOn.filter((d) => d.id !== s.id && ids.has(d.id));
    });

    if (opts.chainIfNoDeps && steps.length > 1 && steps.every((s) => !s.dependsOn.length)) {
      steps.forEach((s, i) => {
        if (i) s.dependsOn = [{ id: steps[i - 1].id, label: '' }];
      });
    }

    // Stable topological sort. If a cycle is found, cut the unmet dependencies of the first remaining step.
    const placed = new Set();
    const ordered = [];
    const remaining = steps.slice();
    while (remaining.length) {
      let idx = remaining.findIndex((s) => s.dependsOn.every((d) => placed.has(d.id)));
      if (idx === -1) {
        idx = 0;
        remaining[0].dependsOn = remaining[0].dependsOn.filter((d) => placed.has(d.id));
      }
      const s = remaining.splice(idx, 1)[0];
      placed.add(s.id);
      ordered.push(s);
    }

    return { title: clean(raw && raw.title, 100) || 'Untitled workflow', steps: ordered };
  }

  function nextId(steps) {
    let n = 0;
    steps.forEach((s) => {
      const m = /^s(\d+)$/.exec(s.id);
      if (m) n = Math.max(n, Number(m[1]));
    });
    let id = 's' + (n + 1);
    while (steps.some((s) => s.id === id)) id += '_';
    return id;
  }

  /** ids of every step that (directly or indirectly) depends on `id` */
  function descendants(steps, id) {
    const out = new Set();
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      steps.forEach((s) => {
        if (s.dependsOn.some((d) => d.id === cur) && !out.has(s.id)) {
          out.add(s.id);
          stack.push(s.id);
        }
      });
    }
    return out;
  }

  function hasCycle(steps) {
    const indeg = new Map(steps.map((s) => [s.id, s.dependsOn.filter((d) => steps.some((o) => o.id === d.id)).length]));
    const queue = steps.filter((s) => indeg.get(s.id) === 0).map((s) => s.id);
    let seen = 0;
    while (queue.length) {
      const cur = queue.shift();
      seen++;
      steps.forEach((s) => {
        if (s.dependsOn.some((d) => d.id === cur)) {
          indeg.set(s.id, indeg.get(s.id) - 1);
          if (indeg.get(s.id) === 0) queue.push(s.id);
        }
      });
    }
    return seen < steps.length;
  }

  function validate(wf) {
    const errors = [];
    const warnings = [];
    const steps = (wf && wf.steps) || [];
    if (!steps.length) return { errors: ['The workflow has no steps yet.'], warnings };

    const ids = new Set(steps.map((s) => s.id));
    const kids = new Map(steps.map((s) => [s.id, []]));
    steps.forEach((s) =>
      s.dependsOn.forEach((d) => {
        if (kids.has(d.id)) kids.get(d.id).push({ step: s, label: d.label });
      })
    );
    const tag = (s, i) => 'Step ' + (i + 1) + ' “' + (s.name || 'unnamed') + '”';

    steps.forEach((s, i) => {
      if (!String(s.name || '').trim()) errors.push('Step ' + (i + 1) + ' has no name.');
      s.dependsOn.forEach((d) => {
        if (!ids.has(d.id)) errors.push(tag(s, i) + ' depends on a step that no longer exists.');
      });
      const out = kids.get(s.id);
      if (s.type === 'End' && out.length) errors.push(tag(s, i) + ' is an End step, but other steps follow it.');
      if (s.type === 'Decision') {
        if (out.length < 2) warnings.push(tag(s, i) + ' is a Decision with fewer than two branches.');
        else if (out.some((o) => !o.label)) warnings.push(tag(s, i) + ': label each branch (e.g. Yes / No).');
      }
      if (s.type !== 'End' && s.type !== 'Decision' && !out.length) {
        warnings.push(tag(s, i) + ' leads nowhere — connect it to a next step or make it an End step.');
      }
    });

    if (!steps.some((s) => s.type === 'End')) errors.push('Add at least one End step.');
    const roots = steps.filter((s) => !s.dependsOn.length);
    if (!roots.length) errors.push('There is no starting step: every step depends on another one.');
    else if (roots.length > 1) warnings.push(roots.length + ' steps have no dependencies, so they all start at once.');
    if (hasCycle(steps)) errors.push('The dependencies form a loop.');

    return { errors, warnings };
  }

  /** The JSON that is shown to the user / downloaded (adds the explicit sequence number). */
  function toExport(wf) {
    return {
      title: wf.title,
      steps: wf.steps.map((s, i) => ({
        id: s.id,
        sequence: i + 1,
        name: s.name,
        type: s.type,
        actor: s.actor,
        description: s.description,
        dependsOn: s.dependsOn.map((d) => ({ id: d.id, label: d.label })),
      })),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Layout: JSON -> positions + routed edges                            */
  /* ------------------------------------------------------------------ */

  const BOX = { W: 224, H: 100, HG: 48, VG: 76, PAD: 32 };

  function mean(a) {
    return a.reduce((x, y) => x + y, 0) / (a.length || 1);
  }

  function roundedPath(pts, r) {
    if (pts.length < 3) return pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ',' + p[1]).join(' ');
    let d = 'M' + pts[0][0] + ',' + pts[0][1];
    for (let i = 1; i < pts.length - 1; i++) {
      const px = pts[i - 1][0], py = pts[i - 1][1];
      const x = pts[i][0], y = pts[i][1];
      const nx = pts[i + 1][0], ny = pts[i + 1][1];
      const l1 = Math.hypot(x - px, y - py);
      const l2 = Math.hypot(nx - x, ny - y);
      const rr = Math.min(r, l1 / 2, l2 / 2);
      if (!rr) {
        d += ' L' + x + ',' + y;
        continue;
      }
      d +=
        ' L' + (x - ((x - px) / l1) * rr) + ',' + (y - ((y - py) / l1) * rr) +
        ' Q' + x + ',' + y + ' ' + (x + ((nx - x) / l2) * rr) + ',' + (y + ((ny - y) / l2) * rr);
    }
    const last = pts[pts.length - 1];
    return d + ' L' + last[0] + ',' + last[1];
  }

  function layout(wf) {
    const W = BOX.W, H = BOX.H, HG = BOX.HG, VG = BOX.VG, PAD = BOX.PAD;
    const steps = wf.steps;

    // level = longest dependency chain above the step (steps are already topologically sorted)
    const level = {};
    steps.forEach((s) => {
      level[s.id] = s.dependsOn.length
        ? Math.max.apply(null, s.dependsOn.map((d) => (level[d.id] == null ? 0 : level[d.id]))) + 1
        : 0;
    });
    const depth = steps.length ? Math.max.apply(null, Object.keys(level).map((k) => level[k])) : 0;
    const rows = Array.from({ length: depth + 1 }, () => []);
    steps.forEach((s) => rows[level[s.id]].push(s));

    // horizontal placement: sit under the parents, never overlap, keep the row centred on its parents
    const cx = {};
    rows.forEach((row, li) => {
      const items = row.map((s, i) => {
        const xs = s.dependsOn.map((d) => cx[d.id]).filter((v) => v != null);
        return { s, i, want: xs.length ? mean(xs) : null };
      });
      if (li === 0) {
        items.forEach((it, i) => (it.want = i * (W + HG)));
      } else {
        const known = items.filter((it) => it.want != null).map((it) => it.want);
        const fallback = known.length ? mean(known) : 0;
        items.forEach((it) => {
          if (it.want == null) it.want = fallback;
        });
        items.sort((a, b) => a.want - b.want || a.i - b.i);
      }
      let prev = -Infinity;
      items.forEach((it) => {
        it.c = Math.max(it.want, prev + W + HG);
        prev = it.c;
      });
      const shift = mean(items.map((it) => it.want)) - mean(items.map((it) => it.c));
      items.forEach((it) => (cx[it.s.id] = it.c + shift));
    });

    const minLeft = steps.length ? Math.min.apply(null, steps.map((s) => cx[s.id] - W / 2)) : 0;
    const offset = PAD - minLeft;
    const nodes = {};
    steps.forEach((s) => {
      nodes[s.id] = { x: cx[s.id] - W / 2 + offset, y: PAD + level[s.id] * (H + VG), w: W, h: H, level: level[s.id] };
    });

    let width = steps.length ? Math.max.apply(null, steps.map((s) => nodes[s.id].x + W)) + PAD : PAD * 2;
    const height = PAD * 2 + (depth + 1) * H + depth * VG;

    // edges: orthogonal routes with rounded corners; edges that skip levels detour around the nodes in between
    const edges = [];
    let lane = 0;
    steps.forEach((s) => {
      s.dependsOn.forEach((d) => {
        const p = nodes[d.id];
        const c = nodes[s.id];
        if (!p || !c) return;
        const x1 = p.x + W / 2, y1 = p.y + H, x2 = c.x + W / 2, y2 = c.y;
        const span = c.level - p.level;
        let pts;
        if (span <= 1) {
          pts = Math.abs(x1 - x2) < 1 ? [[x1, y1], [x2, y2]] : [[x1, y1], [x1, y1 + VG / 2], [x2, y1 + VG / 2], [x2, y2]];
        } else {
          let right = Math.max(x1, x2) + W / 2;
          steps.forEach((o) => {
            const n = nodes[o.id];
            if (n.level > p.level && n.level < c.level) right = Math.max(right, n.x + W);
          });
          const xm = right + 22 + (lane++ % 4) * 12;
          width = Math.max(width, xm + PAD);
          pts = [[x1, y1], [x1, y1 + VG / 2], [xm, y1 + VG / 2], [xm, y2 - VG / 2], [x2, y2 - VG / 2], [x2, y2]];
        }
        const a = pts.length === 2 ? pts[0] : pts[1];
        const b = pts.length === 2 ? pts[1] : pts[2];
        edges.push({
          from: d.id,
          to: s.id,
          label: d.label,
          d: roundedPath(pts, 12),
          lx: (a[0] + b[0]) / 2,
          ly: (a[1] + b[1]) / 2,
        });
      });
    });

    return { nodes, edges, width, height };
  }

  /* ------------------------------------------------------------------ */
  /* Rule-based generator (fallback when no LLM is configured)           */
  /* ------------------------------------------------------------------ */

  const ACTORS = new Set([
    'hr', 'it', 'manager', 'employee', 'customer', 'executive', 'admin', 'finance', 'legal', 'supervisor',
    'vendor', 'user', 'agent', 'system', 'team', 'accounts', 'procurement', 'security', 'director',
    'requester', 'applicant', 'reviewer', 'approver', 'support',
  ]);

  const PARTICIPLES = {
    logged: 'log', sent: 'send', paid: 'pay', made: 'make', given: 'give', taken: 'take', done: 'do', kept: 'keep',
    held: 'hold', built: 'build', set: 'set', put: 'put', filed: 'file', stored: 'store', signed: 'sign',
    opened: 'open', entered: 'enter', escalated: 'escalate', closed: 'close', resolved: 'resolve',
    approved: 'approve', rejected: 'reject', assigned: 'assign', allocated: 'allocate', scheduled: 'schedule',
    completed: 'complete', created: 'create', updated: 'update', verified: 'verify', reviewed: 'review',
    collected: 'collect', submitted: 'submit', notified: 'notify', routed: 'route', processed: 'process',
    registered: 'register', recorded: 'record', received: 'receive', issued: 'issue', confirmed: 'confirm',
    validated: 'validate', checked: 'check', archived: 'archive', delivered: 'deliver', shipped: 'ship',
    raised: 'raise', forwarded: 'forward', reported: 'report', reassigned: 'reassign', informed: 'inform',
  };

  const BASE_VERBS = new Set([
    'collect', 'submit', 'upload', 'review', 'approve', 'send', 'notify', 'assign', 'schedule', 'verify', 'check',
    'create', 'update', 'close', 'archive', 'escalate', 'log', 'register', 'allocate', 'prepare', 'complete',
    'process', 'confirm', 'issue', 'raise', 'resolve', 'ship', 'deliver', 'pay', 'sign', 'record', 'fill',
    'request', 'receive', 'validate', 'inform', 'email', 'forward', 'report', 'reject',
  ]);

  const NOT_VERBS = new Set([
    'has', 'was', 'does', 'this', 'his', 'its', 'always', 'across', 'perhaps', 'sometimes', 'thus', 'plus',
    'unless', 'less', 'various', 'previous', 'analysis', 'status', 'access', 'business',
  ]);

  function sentence(s) {
    s = String(s || '').trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  function titleCase(s) {
    return String(s).replace(/\S+/g, (w) =>
      w.length <= 4 && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    );
  }

  function stripArticles(s) {
    return String(s || '').replace(/^(?:(?:a|an|the|their|his|her|its|all|any|some)\s+)+/i, '').trim();
  }

  function actorName(s) {
    const a = stripArticles(s);
    return a === a.toUpperCase() && a.length <= 4 ? a : titleCase(a);
  }

  function isParticiple(w) {
    w = String(w).toLowerCase();
    return Object.prototype.hasOwnProperty.call(PARTICIPLES, w) || /^[a-z]{3,}ed$/.test(w);
  }

  function toBase(word) {
    const w = word.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(PARTICIPLES, w)) return PARTICIPLES[w];
    if (/ied$/.test(w)) return w.slice(0, -3) + 'y';
    if (/([b-df-hj-kmnp-tv-z])\1ed$/.test(w)) return w.slice(0, -3);
    if (/(at|iz|is|iv|ov|ur|ul|et|ag|ak|ad|ir|us|ec)ed$/.test(w)) return w.slice(0, -1);
    return w.replace(/ed$/, '');
  }

  function thirdToBase(w) {
    w = w.toLowerCase();
    if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
    if (/(ss|sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
    if (/s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
    return w;
  }

  function inferType(text) {
    const t = ' ' + String(text).toLowerCase() + ' ';
    if (/\b(if|whether|unless|otherwise|depending)\b|\?/.test(t)) return 'Decision';
    if (/\b(approv\w*|authori[sz]\w*|sign[- ]?off|confirm\w*|verif\w*|validat\w*|accept\w*|sanction\w*|endorse\w*|review\w*)\b/.test(t)) return 'Approval';
    if (/\b(notif\w*|inform\w*|e-?mail\w*|alert\w*|remind\w*|message\w*|announce\w*|communicat\w*|send\w*|sent)\b/.test(t)) return 'Notification';
    if (/\b(collect\w*|submit\w*|upload\w*|fill\w*|enter\w*|provid\w*|log|logs|logged|regist\w*|rais\w*|request\w*|receiv\w*|captur\w*|gather\w*|record\w*|appl(y|ies|ied)|input)\b/.test(t)) return 'Input';
    if (/\b(clos\w*|archiv\w*|finish\w*|terminat\w*|end|ends|ended)\b/.test(t)) return 'End';
    return 'Action';
  }

  function passiveStep(part, subject, rest) {
    const base = toBase(part);
    let actor = '';
    let tail = stripArticles(rest || '');
    const m = String(rest || '').trim().match(/^(to|by)\s+(.+)$/i);
    if (m) {
      actor = actorName(m[2]);
      tail = m[1].toLowerCase() === 'to' ? 'to ' + stripArticles(m[2]) : '';
    }
    return { name: sentence([base, subject, tail].filter(Boolean).join(' ')), actor };
  }

  function activeStep(actorStr, verb, object, ctx) {
    let obj = stripArticles(object);
    if (/^(it|them|this|that)$/i.test(obj)) obj = ctx.subject || obj;
    else if (obj) ctx.subject = obj.split(/\s+(?:to|for|from|with|in|on|by|within)\s+/i)[0];
    return {
      name: sentence([verb, obj].filter(Boolean).join(' ')),
      actor: actorStr ? actorName(actorStr) : '',
    };
  }

  /** One clause -> { name, actor } (or null) */
  function parseClause(clause, ctx) {
    let c = String(clause).replace(/[.!?]+$/, '').trim();
    let prev;
    do {
      prev = c;
      c = c.replace(/^(?:and|then|finally|next|lastly|also|afterwards|after that)\b[\s,]*/i, '').trim();
    } while (c !== prev);
    if (!c) return null;

    // passive: "the complaint is logged", "the vendor is notified"
    let m = c.match(/^(.+?)\s+(?:is|are|gets|get|was|will be|should be|must be|has to be|needs to be)\s+(?:then\s+|finally\s+)?([a-z]+)\b\s*(.*)$/i);
    if (m && isParticiple(m[2])) {
      ctx.subject = stripArticles(m[1]) || ctx.subject;
      return passiveStep(m[2], ctx.subject, m[3]);
    }

    // list continuation: "assigned to an executive", "escalated", "closed"
    m = c.match(/^([a-z]+)\b\s*(.*)$/i);
    if (m && isParticiple(m[1]) && ctx.subject) return passiveStep(m[1], ctx.subject, m[2]);

    // modal: "HR will collect documents"
    m = c.match(/^(.+?)\s+(?:will|should|must|shall|can|needs? to|has to|have to)\s+([a-z]+)\b\s*(.*)$/i);
    if (m) return activeStep(m[1], m[2].toLowerCase(), m[3], ctx);

    // active: "HR collects documents", "the manager schedules induction"
    const tokens = c.split(/\s+/);
    const start = /^(the|a|an)$/i.test(tokens[0]) ? 1 : 0;
    if (tokens.length > start + 1 && BASE_VERBS.has(tokens[start + 1].toLowerCase()) && !BASE_VERBS.has(tokens[start].toLowerCase())) {
      return activeStep(tokens[start], tokens[start + 1].toLowerCase(), tokens.slice(start + 2).join(' '), ctx);
    }
    for (let i = start + 1; i < Math.min(tokens.length, start + 4); i++) {
      const w = tokens[i];
      if (/^[a-z]{3,}s$/i.test(w) && !/(ss|us|is)$/i.test(w) && !NOT_VERBS.has(w.toLowerCase())) {
        return activeStep(tokens.slice(start, i).join(' '), thirdToBase(w), tokens.slice(i + 1).join(' '), ctx);
      }
    }

    // imperative: "Collect documents"
    if (BASE_VERBS.has(tokens[start].toLowerCase())) {
      return activeStep('', tokens[start].toLowerCase(), tokens.slice(start + 1).join(' '), ctx);
    }

    // noun phrase: "customer confirmation"
    const words = stripArticles(c).split(/\s+/).slice(0, 8).join(' ');
    return { name: sentence(words), actor: ACTORS.has(tokens[start].toLowerCase()) ? actorName(tokens[start]) : '' };
  }

  function splitClauses(text) {
    const splitter = /\s*[,;]\s*|\s+(?:and then|and finally|and afterwards|then|afterwards|after that)\s+|\s+and\s+(?=(?:the\s+)?(?:\w+\s+(?:will|should|must|can|\w+s)\b|[a-z]{3,}ed\b))/i;
    return text
      .split(/(?<=[.!?])\s+/)
      .reduce((acc, sent) => acc.concat(sent.replace(/[.!?]+$/, '').split(splitter)), [])
      .map((c) => (c || '').trim())
      .filter(Boolean);
  }

  /**
   * Basic offline generator: understands sequences ("A, B, then C"), passive/active clauses,
   * "X if Y" (becomes a Decision with Yes/No branches) and "X after Y".
   * It is intentionally simple - the LLM does the real language understanding.
   */
  function generateFromPrompt(prompt) {
    const raw = String(prompt == null ? '' : prompt).trim();
    if (!raw) throw new Error('Please describe a business process.');

    const lines = raw
      .split(/\r?\n+/)
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
      .filter(Boolean);

    let title = 'Custom workflow';
    let clauses;
    if (lines.length >= 3) {
      clauses = lines.map((l) => l.replace(/[.!?]+$/, ''));
    } else {
      let text = lines.join(' ').replace(/^(?:i|we)\s+(?:need|want|would like|require)\s+(?:an?|the)?\s*/i, '');
      const m = text.match(/^(.*?\b(?:process|workflow|procedure|flow|pipeline))\b[\s,:;-]*(?:where|in which|that|which|whereby)?\s*(.*)$/i);
      if (m && m[2]) {
        title = titleCase(m[1]);
        text = m[2];
      }
      clauses = splitClauses(text);
    }
    if (!clauses.length) throw new Error('Could not find any steps in that description.');

    const steps = [];
    let tails = []; // the step(s) the next step will wait for
    const ctx = { subject: '' };
    const deps = () => tails.map((t) => ({ id: t.id, label: t.label || '' }));
    const push = (name, type, actor, description, dependsOn) => {
      const id = 's' + (steps.length + 1);
      steps.push({ id, name, type, actor: actor || '', description: description || '', dependsOn });
      return id;
    };

    const simple = (c) => {
      const p = parseClause(c, ctx);
      if (!p) return;
      const type = inferType(p.name + ' ' + c);
      const id = push(p.name, type, p.actor, sentence(c.replace(/[.!?]+$/, '')) + '.', deps());
      tails = [{ id, label: type === 'Decision' ? 'Yes' : '' }];
    };

    const handle = (clause, depth) => {
      const c = clause.trim();
      if (!c) return;

      const cond = c.match(/^(.+?)\s+(if|when|unless)\s+(.+)$/i);
      if (cond) {
        const unless = cond[2].toLowerCase() === 'unless';
        const decId = push(sentence(cond[3].replace(/[?.!]+$/, '')) + '?', 'Decision', '', sentence(c.replace(/[.!?]+$/, '')) + '.', deps());
        const p = parseClause(cond[1], ctx);
        if (!p) {
          tails = [{ id: decId, label: 'Yes' }];
          return;
        }
        const actId = push(p.name, inferType(p.name), p.actor, sentence(cond[1]) + '.', [{ id: decId, label: unless ? 'No' : 'Yes' }]);
        tails = [{ id: decId, label: unless ? 'Yes' : 'No' }, { id: actId, label: '' }];
        return;
      }

      const aft = c.match(/^(.+?)\s+after\s+(.+)$/i);
      if (aft && depth < 3) {
        handle(aft[2], depth + 1); // what has to happen first
        handle(aft[1], depth + 1);
        return;
      }
      simple(c);
    };

    clauses.forEach((c) => handle(c, 0));
    if (!steps.length) throw new Error('Could not find any steps in that description.');
    if (steps[steps.length - 1].type !== 'End') {
      push('Workflow complete', 'End', '', 'The process finishes.', deps());
    }
    return normalize({ title, steps });
  }

  return {
    STEP_TYPES,
    BOX,
    normalize,
    nextId,
    descendants,
    validate,
    toExport,
    layout,
    generateFromPrompt,
  };
});
