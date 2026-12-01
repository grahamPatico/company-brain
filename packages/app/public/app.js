// The company-brain workspace. Plain JavaScript, no build step. Every text from the ledger is
// inserted as text, never as HTML, so a record body cannot add markup or scripts to the page.
'use strict';

const TOKEN = document.querySelector('meta[name="brain-token"]').getAttribute('content');
const view = document.getElementById('view');
const toast = document.getElementById('toast');
/** A proposal file name the router opens (#p/<name>); anything else is shown as plain text. */
const PROPOSAL_NAME = /^[A-Z]+-\d{4,}-\d+$/;
let state = null;
let person = null;
try {
  person = localStorage.getItem('brain-person');
} catch {
  person = null;
}

const STATUS_LABEL = {
  triage: 'Triage',
  proposed: 'Idea',
  ready: 'Ready',
  active: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
  stopped: 'Stopped',
  draft: 'Waiting for review',
  approved: 'Approved',
  superseded: 'Replaced',
  accepted: 'Agreed',
  current: 'Current',
  retired: 'Retired',
  open: 'Open',
  closed: 'Closed',
  held: 'Held',
  prepared: 'Prepared',
};
const STATUS_TONE = {
  triage: 'warn',
  blocked: 'bad',
  active: 'info',
  ready: '',
  done: 'good',
  approved: 'good',
  accepted: 'good',
  current: 'good',
  draft: 'warn',
  open: 'bad',
};
const TYPE_LABEL = {
  goal: 'Goal',
  work_item: 'Work',
  spec: 'Plan',
  decision: 'Decision',
  fact: 'Fact',
  review: 'Review',
  miss: 'Lesson',
  surface: 'Tracked page',
};
const EVERY_LABEL = { day: 'Every day', week: 'Every week', month: 'Every month' };

// ---------- small DOM helpers ----------

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

function tag(text, tone) {
  return h('span', { class: `tag ${tone || ''}` }, text);
}

function statusTag(status) {
  return tag(STATUS_LABEL[status] || status, STATUS_TONE[status]);
}

function link(id, text) {
  return h('a', { href: `#r/${id}`, class: 'row-title' }, text);
}

function say(message) {
  toast.textContent = message;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => {
    toast.textContent = '';
  }, 5000);
}

function niceDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function daysBetween(a, b) {
  return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
}

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function minutes(m) {
  if (!m) return '';
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

function whoName(handle) {
  if (!handle) return '';
  if (handle.startsWith('role:')) {
    const role = state.roles.find((r) => `role:${r.name}` === handle);
    return role ? `${role.name} (${role.holder})` : handle;
  }
  return handle;
}

function byId(id) {
  return state.records.find((r) => r.id === id);
}

// ---------- server calls ----------

async function load() {
  const qs = person ? `?as=${encodeURIComponent(person)}` : '';
  const res = await fetch(`/api/state${qs}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'could not load the ledger');
  state = data;
  person = data.person;
  drawChrome();
}

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-brain-token': TOKEN },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({ error: 'the workspace did not answer' }));
  if (!res.ok) {
    const detail = data.issues && data.issues.length ? `: ${data.issues.join('; ')}` : '';
    throw new Error(`${data.error}${detail}`);
  }
  return data;
}

async function act(path, body, done) {
  try {
    const result = await post(path, body);
    await load();
    render();
    say(done || `Saved ${result.id}`);
    return true;
  } catch (error) {
    say(`Not saved. ${error.message}`);
    return false;
  }
}

// ---------- the form dialog ----------

const dialog = document.getElementById('form-dialog');
const dialogForm = document.getElementById('dialog-form');
let dialogSubmit = null;

function openForm(title, fields, submitLabel, onSubmit) {
  document.getElementById('form-title').textContent = title;
  document.getElementById('form-submit').textContent = submitLabel;
  document.getElementById('form-error').textContent = '';
  const box = document.getElementById('form-fields');
  box.replaceChildren(
    ...fields.map((f) => {
      let input;
      if (f.type === 'select') {
        input = h(
          'select',
          { name: f.name, id: `f-${f.name}` },
          f.options.map((o) =>
            h('option', { value: o.value, selected: o.value === f.value }, o.label),
          ),
        );
      } else if (f.type === 'textarea') {
        input = h(
          'textarea',
          { name: f.name, id: `f-${f.name}`, rows: 3, required: f.required },
          f.value || '',
        );
      } else {
        input = h('input', {
          name: f.name,
          id: `f-${f.name}`,
          type: f.type || 'text',
          value: f.value ?? '',
          required: f.required,
          min: f.min,
          placeholder: f.placeholder,
        });
      }
      return h('label', { for: `f-${f.name}` }, f.label, input);
    }),
  );
  dialogSubmit = onSubmit;
  dialog.showModal();
  const first =
    box.querySelector('[required]:not(select)') || box.querySelector('input, select, textarea');
  if (first) first.focus();
}

dialogForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(dialogForm).entries());
  const ok = await dialogSubmit(values);
  if (ok) dialog.close();
  else document.getElementById('form-error').textContent = toast.textContent;
});
document.getElementById('form-cancel').addEventListener('click', () => dialog.close());

// ---------- actions on a work item ----------

function planForm(item, date) {
  openForm(
    `Plan: ${item.title}`,
    [
      {
        name: 'date',
        label: 'Day',
        type: 'date',
        value: date || item.planned_for || state.today,
        required: true,
      },
      {
        name: 'estimate_minutes',
        label: 'Estimate in minutes',
        type: 'number',
        min: 1,
        value: item.estimate_minutes || '',
      },
      {
        name: 'when',
        label: 'When and where (optional), for example "after standup, at my desk"',
        value: item.when || '',
      },
    ],
    'Plan it',
    (v) =>
      act(
        `/api/plan/${item.id}`,
        {
          date: v.date,
          estimate_minutes: v.estimate_minutes ? Number(v.estimate_minutes) : null,
          when: v.when || null,
        },
        `Planned ${item.id} for ${niceDate(v.date)}`,
      ),
  );
}

function workActions(item) {
  const buttons = [];
  const add = (label, handler, primary) =>
    buttons.push(
      h(
        'button',
        {
          type: 'button',
          class: `btn${primary ? ' primary' : ''}`,
          onclick: handler,
          'aria-label': `${label}: ${item.title}`,
        },
        label,
      ),
    );
  if (item.status === 'triage') {
    add('Triage', () => (location.hash = '#triage'), true);
    return h('div', { class: 'actions' }, buttons);
  }
  if (item.kind === 'routine') {
    add(
      'Mark done',
      () =>
        act(
          `/api/routine-done/${item.id}`,
          {},
          `Done for this ${item.every}. Next one is scheduled.`,
        ),
      true,
    );
  } else if (item.status === 'active') {
    add('Finish', () => act(`/api/done/${item.id}`, {}, `Finished ${item.id}`), true);
  } else if (item.status === 'ready') {
    add('Start', () => act(`/api/start/${item.id}`, {}, `Started ${item.id}`));
  }
  if (['ready', 'active', 'proposed', 'blocked'].includes(item.status)) {
    if (item.planned_for === state.today)
      add('Unplan', () => act(`/api/plan/${item.id}`, { date: null }, `Took ${item.id} off today`));
    else add('Plan', () => planForm(item, state.today));
  }
  if (['ready', 'active', 'proposed', 'blocked'].includes(item.status) && item.kind !== 'routine') {
    add('Stop', () =>
      openForm(
        `Stop: ${item.title}`,
        [{ name: 'reason', label: 'Why stop it?', type: 'textarea', required: true }],
        'Stop it',
        (v) => act(`/api/stop/${item.id}`, { reason: v.reason }, `Stopped ${item.id}`),
      ),
    );
  }
  return h('div', { class: 'actions' }, buttons);
}

function workRow(item, extra) {
  const full = byId(item.id) || item;
  const late = full.due && full.due < state.today && !['done', 'stopped'].includes(full.status);
  return h(
    'li',
    { class: 'row-item' },
    h(
      'div',
      { class: 'row-main' },
      link(full.id, full.title),
      h(
        'div',
        { class: 'row-meta' },
        h('span', { class: 'id' }, full.id),
        statusTag(full.status),
        full.kind === 'routine' ? tag(EVERY_LABEL[full.every] || 'Routine', 'info') : null,
        late
          ? tag(`Late, was due ${niceDate(full.due)}`, 'bad')
          : h('span', {}, `Due ${niceDate(full.due)}`),
        h('span', {}, `Owner ${whoName(full.owner)}`),
        full.estimate_minutes ? h('span', {}, minutes(full.estimate_minutes)) : null,
        full.when ? h('span', {}, `When: ${full.when}`) : null,
        extra || null,
      ),
      full.next_action ? h('span', { class: 'small muted' }, `Next: ${full.next_action}`) : null,
    ),
    workActions(full),
  );
}

function list(items, empty, extra) {
  if (!items.length) return h('p', { class: 'empty' }, empty);
  return h(
    'ul',
    { class: 'rows' },
    items.map((i) => workRow(i, extra && extra(i))),
  );
}

function section(title, count, ...content) {
  return h(
    'section',
    { class: 'section' },
    h('h2', {}, title, count === undefined ? null : h('span', { class: 'count' }, String(count))),
    ...content,
  );
}

// ---------- views ----------

function captureBox(placeholder) {
  const input = h('input', {
    id: 'capture',
    type: 'text',
    placeholder,
    'aria-label': 'Capture a new item',
    autocomplete: 'off',
  });
  return h(
    'form',
    {
      class: 'capture',
      onsubmit: async (e) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title) return;
        if (await act('/api/capture', { title, owner: person }, `Added to triage: ${title}`))
          document.getElementById('capture')?.focus();
      },
    },
    input,
    h('button', { type: 'submit', class: 'btn primary' }, 'Add to triage'),
  );
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

// Date warnings (SPEC-0016, REQ-265): the person's own, with a count of everyone else's.
// Record text goes in as text nodes through h(), never as HTML.
function needsALook() {
  const warnings = state.warnings || [];
  if (!warnings.length) return null;
  const mine = warnings.filter((w) => {
    const rec = w.id ? byId(w.id) : null;
    return rec && rec.person === person;
  });
  const others = warnings.length - mine.length;
  return section(
    'Needs a look',
    mine.length,
    mine.length
      ? h(
          'ul',
          { class: 'rows' },
          mine.map((w) =>
            h(
              'li',
              { class: 'row-item' },
              h(
                'div',
                { class: 'row-main' },
                h(
                  'div',
                  {},
                  tag('Warning', 'warn'),
                  ' ',
                  link(w.id, `${w.id} ${byId(w.id).title}`),
                ),
                h('div', { class: 'small' }, w.text),
              ),
            ),
          ),
        )
      : h('p', { class: 'empty' }, 'Nothing of yours needs a look.'),
    others
      ? h(
          'p',
          { class: 'small muted' },
          `${others} warning${others === 1 ? '' : 's'} on other people's records.`,
        )
      : null,
  );
}

// The Day / Week / Month switch on Today (SPEC-0025, REQ-478). Week and month come from
// /api/todo; every record text goes in through h() as text, and nothing here writes.
let todoHorizon = 'day';
const HORIZON_LABEL = { day: 'Day', week: 'Week', month: 'Month' };

function horizonBar() {
  return h(
    'div',
    { class: 'horizon' },
    h(
      'div',
      { class: 'filters', role: 'group', 'aria-label': 'Show the list for' },
      Object.entries(HORIZON_LABEL).map(([key, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'data-horizon': key,
            'aria-pressed': String(todoHorizon === key),
            onclick: async () => {
              todoHorizon = key;
              await render();
              document.querySelector(`[data-horizon="${key}"]`)?.focus();
            },
          },
          label,
        ),
      ),
    ),
    h('button', { type: 'button', class: 'btn', onclick: copyTodo }, 'Copy Markdown'),
    h('div', { id: 'todo-copy' }),
  );
}

async function fetchTodo(horizon) {
  const res = await fetch(`/api/todo?horizon=${horizon}&as=${encodeURIComponent(person)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'could not build the list');
  return data;
}

// Copy the list as Markdown; with no clipboard, show it in a read-only box to copy by hand.
async function copyTodo() {
  let text;
  try {
    text = (await fetchTodo(todoHorizon)).markdown;
  } catch (error) {
    say(`Not copied. ${error.message}`);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    say('Copied the list as Markdown');
  } catch {
    const box = h('textarea', {
      class: 'todo-markdown',
      readonly: true,
      rows: 12,
      'aria-label': 'The list as Markdown',
    });
    box.value = text;
    document.getElementById('todo-copy')?.replaceChildren(box);
    box.focus();
    box.select();
    say('The clipboard is not available here: copy the list from the box.');
  }
}

function todoTone(text) {
  if (/^(OVERDUE|G6|G7|STALE|REVIEW OVERDUE)/.test(text)) return 'bad';
  if (/^(STALLED|CARRIED|EXPIRES)/.test(text)) return 'warn';
  return 'info';
}

function todoRow(item) {
  const detail = [item.week ? `week ${item.week}` : null, item.detail, item.action]
    .filter(Boolean)
    .join('; ');
  return h(
    'li',
    { class: 'row-item' },
    h(
      'div',
      { class: 'row-main' },
      h(
        'div',
        {},
        tag(item.tag, todoTone(item.tag)),
        ' ',
        link(item.id, `${item.id} ${item.title}`),
      ),
      detail ? h('div', { class: 'small' }, detail) : null,
    ),
  );
}

async function viewHorizon(horizon) {
  let t;
  try {
    t = await fetchTodo(horizon);
  } catch (error) {
    return [h('h1', {}, 'The list could not load'), h('p', {}, error.message), horizonBar()];
  }
  const blocks = [
    h(
      'header',
      { class: 'section' },
      h('p', { class: 'muted' }, `${niceDate(t.from)} to ${niceDate(t.to)}`),
      h('h1', {}, `${HORIZON_LABEL[horizon]} for ${person}`),
    ),
    horizonBar(),
  ];
  for (const s of t.sections) {
    blocks.push(
      section(
        s.heading,
        s.items.length,
        s.items.length
          ? h('ul', { class: 'rows' }, s.items.map(todoRow))
          : h('p', { class: 'empty' }, 'Nothing here.'),
      ),
    );
  }
  const i = t.inbox;
  blocks.push(
    section(
      'Inbox',
      undefined,
      h(
        'ul',
        {},
        h(
          'li',
          {},
          `Triage: ${i.triage.length} to sort. `,
          h('a', { href: '#triage' }, 'Open triage'),
        ),
        h(
          'li',
          {},
          `Proposals waiting: ${i.proposals} (all owners). `,
          h('a', { href: '#proposals' }, 'Open proposals'),
        ),
        h(
          'li',
          {},
          i.reviewOverdue
            ? 'Weekly review: none held in the last 7 days.'
            : `Weekly review: last held ${i.lastReview ? i.lastReview.date : ''}.`,
        ),
      ),
    ),
  );
  return blocks;
}

function viewToday() {
  if (todoHorizon !== 'day') return viewHorizon(todoHorizon);
  const a = state.agenda;
  const pct = Math.min(100, Math.round((a.plannedMinutes / a.dayMinutes) * 100));
  const fill = h('span', {});
  fill.style.width = `${pct}%`;
  const blocks = [];
  blocks.push(
    h(
      'header',
      { class: 'section' },
      h('p', { class: 'muted' }, niceDate(state.today)),
      h('h1', {}, `${greeting()}, ${person}`),
    ),
    horizonBar(),
    captureBox('Capture anything: a task, an idea, a request. It goes to triage.'),
    h(
      'div',
      { class: 'capacity' },
      h(
        'div',
        {
          class: `bar${a.overCapacity ? ' over' : ''}`,
          role: 'img',
          'aria-label': `${minutes(a.plannedMinutes) || '0 min'} planned of ${minutes(a.dayMinutes)}`,
        },
        fill,
      ),
      h(
        'p',
        { class: 'small' },
        `${minutes(a.plannedMinutes) || 'Nothing'} planned of ${minutes(a.dayMinutes)} today. `,
        a.overCapacity
          ? h('strong', {}, 'Over capacity: move something to another day.')
          : 'Give each item an estimate to see if the day fits.',
      ),
    ),
  );
  if (a.carriedOver.length) {
    blocks.push(
      section(
        'Carried over from earlier days',
        a.carriedOver.length,
        h(
          'p',
          { class: 'small muted' },
          'Planned before and not finished. Plan each for today, another day, or stop it.',
        ),
        list(a.carriedOver, ''),
      ),
    );
  }
  const look = needsALook();
  if (look) blocks.push(look);
  blocks.push(
    section(
      'Today',
      a.planned.length,
      list(a.planned, 'Nothing planned yet. Pick from the lists below with Plan.'),
    ),
  );
  blocks.push(section('Due or late', a.due.length, list(a.due, 'Nothing due today.')));
  blocks.push(
    section(
      'Routines this week',
      a.routines.length,
      list(a.routines, 'No routine is due in the next 7 days.'),
    ),
  );
  blocks.push(
    section(
      'Triage',
      a.triage.length,
      a.triage.length
        ? h(
            'p',
            {},
            `${a.triage.length} new item${a.triage.length === 1 ? '' : 's'} to sort. `,
            h('a', { href: '#triage' }, 'Open triage'),
          )
        : h('p', { class: 'empty' }, 'Triage is empty.'),
    ),
  );
  return blocks;
}

function viewTriage() {
  const items = state.records
    .filter((r) => r.type === 'work_item' && r.status === 'triage')
    .sort((x, y) => x.created.localeCompare(y.created));
  const visible = items.filter((r) => !r.snoozed_until || r.snoozed_until <= state.today);
  const snoozed = items.filter((r) => r.snoozed_until && r.snoozed_until > state.today);
  const live = state.records.filter(
    (r) => r.type === 'work_item' && !['done', 'stopped', 'triage'].includes(r.status),
  );
  const row = (item) =>
    h(
      'li',
      { class: 'row-item' },
      h(
        'div',
        { class: 'row-main' },
        link(item.id, item.title),
        h(
          'div',
          { class: 'row-meta' },
          h('span', { class: 'id' }, item.id),
          h('span', {}, `Added ${niceDate(item.created)}`),
          h('span', {}, `Owner ${whoName(item.owner)}`),
          item.snoozed_until ? tag(`Snoozed until ${niceDate(item.snoozed_until)}`) : null,
        ),
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn primary',
            'aria-label': `Accept: ${item.title}`,
            onclick: () =>
              openForm(
                `Accept: ${item.title}`,
                [
                  {
                    name: 'owner',
                    label: 'Owner',
                    type: 'select',
                    value: item.owner,
                    options: state.people.map((p) => ({ value: p, label: p })),
                  },
                  {
                    name: 'next_action',
                    label: 'Next step',
                    value: '',
                    placeholder: 'The first concrete thing to do',
                    required: true,
                  },
                  { name: 'due', label: 'Due', type: 'date', value: item.due },
                  {
                    name: 'planned_for',
                    label: 'Plan it for a day (optional)',
                    type: 'date',
                    value: '',
                  },
                ],
                'Accept',
                (v) =>
                  act(
                    `/api/triage/${item.id}`,
                    {
                      action: 'accept',
                      owner: v.owner,
                      next_action: v.next_action,
                      due: v.due,
                      planned_for: v.planned_for || undefined,
                    },
                    `Accepted ${item.id}`,
                  ),
              ),
          },
          'Accept',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'aria-label': `Decline: ${item.title}`,
            onclick: () =>
              openForm(
                `Decline: ${item.title}`,
                [
                  {
                    name: 'reason',
                    label: 'Reason (the person who asked will see it in the record)',
                    type: 'textarea',
                    required: true,
                  },
                ],
                'Decline',
                (v) =>
                  act(
                    `/api/triage/${item.id}`,
                    { action: 'decline', reason: v.reason },
                    `Declined ${item.id}`,
                  ),
              ),
          },
          'Decline',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'aria-label': `Duplicate: ${item.title}`,
            disabled: live.length === 0,
            onclick: () =>
              openForm(
                `Duplicate: ${item.title}`,
                [
                  {
                    name: 'of',
                    label: 'Duplicate of',
                    type: 'select',
                    value: live[0]?.id,
                    options: live.map((r) => ({ value: r.id, label: `${r.id} ${r.title}` })),
                  },
                ],
                'Merge',
                (v) =>
                  act(
                    `/api/triage/${item.id}`,
                    { action: 'duplicate', of: v.of },
                    `Merged ${item.id} into ${v.of}`,
                  ),
              ),
          },
          'Duplicate',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'aria-label': `Snooze: ${item.title}`,
            onclick: () =>
              openForm(
                `Snooze: ${item.title}`,
                [
                  {
                    name: 'until',
                    label: 'Hide until',
                    type: 'date',
                    value: addDays(state.today, 3),
                    min: addDays(state.today, 1),
                    required: true,
                  },
                ],
                'Snooze',
                (v) =>
                  act(
                    `/api/triage/${item.id}`,
                    { action: 'snooze', until: v.until },
                    `Snoozed ${item.id}`,
                  ),
              ),
          },
          'Snooze',
        ),
      ),
    );
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'Triage'),
      h(
        'p',
        { class: 'muted' },
        'New items land here. Empty it once a day: accept with an owner and a next step, decline with a reason, merge a duplicate, or snooze it.',
      ),
    ),
    captureBox('Capture a new item'),
    section(
      'To sort',
      visible.length,
      visible.length
        ? h('ul', { class: 'rows' }, visible.map(row))
        : h('p', { class: 'empty' }, 'Triage is empty. Nice.'),
    ),
    snoozed.length
      ? section('Snoozed', snoozed.length, h('ul', { class: 'rows' }, snoozed.map(row)))
      : null,
  ];
}

function viewMine() {
  const mine = state.records.filter(
    (r) =>
      r.type === 'work_item' &&
      r.person === person &&
      !['done', 'stopped', 'triage'].includes(r.status),
  );
  const groups = ['active', 'blocked', 'ready', 'proposed'];
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'My work'),
      h(
        'p',
        { class: 'muted' },
        `Everything ${person} owns that is still open, including routines and work owned through a role.`,
      ),
    ),
    ...groups.map((g) => {
      const items = mine.filter((r) => r.status === g).sort((x, y) => x.due.localeCompare(y.due));
      return section(
        STATUS_LABEL[g],
        items.length,
        list(items, `Nothing ${STATUS_LABEL[g].toLowerCase()}.`),
      );
    }),
  ];
}

let boardOwner = 'all';
function viewBoard() {
  const cols = ['triage', 'proposed', 'ready', 'active', 'blocked'];
  const items = state.records.filter(
    (r) => r.type === 'work_item' && (boardOwner === 'all' || r.person === boardOwner),
  );
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'Board'),
      h('p', { class: 'muted' }, 'Open work by state. Every card names its owner.'),
    ),
    h(
      'div',
      { class: 'filters', role: 'group', 'aria-label': 'Filter by owner' },
      ['all', ...state.people].map((p) =>
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'aria-pressed': String(boardOwner === p),
            onclick: () => {
              boardOwner = p;
              render();
            },
          },
          p === 'all' ? 'Everyone' : p,
        ),
      ),
    ),
    h(
      'div',
      { class: 'board' },
      cols.map((c) => {
        const inCol = items
          .filter((r) => r.status === c)
          .sort((x, y) => x.due.localeCompare(y.due));
        return h(
          'section',
          { class: 'column', 'aria-label': STATUS_LABEL[c] },
          h('h2', {}, STATUS_LABEL[c], h('span', { class: 'count' }, String(inCol.length))),
          inCol.length
            ? h(
                'ul',
                {},
                inCol.map((r) =>
                  h(
                    'li',
                    { class: 'card' },
                    h('a', { href: `#r/${r.id}` }, r.title),
                    h(
                      'div',
                      { class: 'row-meta' },
                      h('span', { class: 'id' }, r.id),
                      r.kind === 'routine' ? tag(EVERY_LABEL[r.every], 'info') : null,
                      r.due < state.today ? tag('Late', 'bad') : h('span', {}, niceDate(r.due)),
                    ),
                    h('span', { class: 'small muted' }, whoName(r.owner)),
                  ),
                ),
              )
            : h('p', { class: 'small muted' }, 'Empty'),
        );
      }),
    ),
  ];
}

function lastDone(id) {
  const event = state.timeline.find((e) => e.id === id && e.kind === 'done');
  return event ? event.date : null;
}

function viewRoutines() {
  const routines = state.records
    .filter(
      (r) =>
        r.type === 'work_item' && r.kind === 'routine' && !['done', 'stopped'].includes(r.status),
    )
    .sort((x, y) => x.due.localeCompare(y.due));
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'Routines'),
      h(
        'p',
        { class: 'muted' },
        'Recurring work with one owner each, such as the weekly blog. Mark done moves it to the next date.',
      ),
    ),
    routines.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            {},
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                ['Routine', 'Owner', 'Repeats', 'Next due', 'State', 'Last done', ''].map((t) =>
                  h('th', { scope: 'col' }, t),
                ),
              ),
            ),
            h(
              'tbody',
              {},
              routines.map((r) => {
                const days = daysBetween(state.today, r.due);
                const st =
                  days < 0
                    ? tag(`Late by ${-days} day${days === -1 ? '' : 's'}`, 'bad')
                    : days <= 2
                      ? tag(
                          days === 0
                            ? 'Due today'
                            : days === 1
                              ? 'Due tomorrow'
                              : `Due in ${days} days`,
                          'warn',
                        )
                      : tag('On track', 'good');
                return h(
                  'tr',
                  {},
                  h('td', {}, link(r.id, r.title)),
                  h('td', {}, whoName(r.owner)),
                  h('td', {}, EVERY_LABEL[r.every]),
                  h('td', {}, niceDate(r.due)),
                  h('td', {}, st),
                  h('td', {}, lastDone(r.id) ? niceDate(lastDone(r.id)) : 'Not yet'),
                  h('td', {}, workActions(r)),
                );
              }),
            ),
          ),
        )
      : h(
          'p',
          { class: 'empty' },
          'No routines yet. Create one with brain new work_item and kind routine, every week.',
        ),
  ];
}

// ---------- charts (SPEC-0026): drawn by charts.js from read-only routes ----------

async function fetchVisuals() {
  const res = await fetch('/api/visuals');
  return res.ok ? res.json() : null;
}

function chartBlock(title, draw) {
  if (!window.BrainCharts) return null;
  return h(
    'section',
    { class: 'section chart-block' },
    h('h2', {}, title),
    draw(window.BrainCharts),
  );
}

async function viewGoals() {
  const goals = state.records.filter((r) => r.type === 'goal');
  const visuals = await fetchVisuals();
  return [
    h('header', { class: 'section' }, h('h1', {}, 'Goals')),
    visuals ? chartBlock('Timeline', (c) => c.goalTimeline(visuals.timeline)) : null,
    goals.length
      ? h(
          'div',
          { class: 'grid2' },
          goals.map((g) => {
            const work = state.records.filter((r) => r.type === 'work_item' && r.goal === g.id);
            const open = work.filter((r) => !['done', 'stopped'].includes(r.status)).length;
            const left = daysBetween(state.today, g.target_date);
            return h(
              'article',
              { class: 'card' },
              h('a', { href: `#r/${g.id}` }, g.title),
              h(
                'div',
                { class: 'row-meta' },
                statusTag(g.status),
                h('span', {}, `Target ${niceDate(g.target_date)}`),
                left >= 0 ? h('span', {}, `${left} days left`) : tag('Past target', 'bad'),
              ),
              h('p', { class: 'small' }, `Measured by: ${g.metric}`),
              h(
                'p',
                { class: 'small muted' },
                `${open} open of ${work.length} linked work items. Owner ${whoName(g.owner)}.`,
              ),
            );
          }),
        )
      : h('p', { class: 'empty' }, 'No goals yet.'),
  ];
}

function recordTable(records, cols) {
  if (!records.length) return h('p', { class: 'empty' }, 'Nothing here yet.');
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          cols.map((c) => h('th', { scope: 'col' }, c[0])),
        ),
      ),
      h(
        'tbody',
        {},
        records.map((r) =>
          h(
            'tr',
            {},
            cols.map((c) => h('td', {}, c[1](r))),
          ),
        ),
      ),
    ),
  );
}

async function viewPlans() {
  const specs = state.records.filter((r) => r.type === 'spec');
  const visuals = await fetchVisuals();
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'Plans'),
      h(
        'p',
        { class: 'muted' },
        'Each plan (spec) says what a piece of work is for and how we will know it is done. Nothing gets built before its plan is approved by someone other than its owner.',
      ),
    ),
    visuals ? chartBlock('Projects', (c) => c.projectBars(visuals.projects)) : null,
    recordTable(specs, [
      ['Plan', (r) => link(r.id, r.title)],
      ['State', (r) => statusTag(r.status)],
      ['Owner', (r) => whoName(r.owner)],
      ['For', (r) => (r.work_item ? link(r.work_item, r.work_item) : '')],
    ]),
  ];
}

async function viewKnowledge() {
  const facts = state.records.filter((r) => r.type === 'fact');
  const visuals = await fetchVisuals();
  const surfaces = state.records.filter((r) => r.type === 'surface' && r.status === 'active');
  const decisions = state.records.filter((r) => r.type === 'decision');
  const misses = state.records.filter((r) => r.type === 'miss');
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'Knowledge'),
      h(
        'p',
        { class: 'muted' },
        'What we know, what we decided and what we learned. Each fact lists the pages that repeat it, so a change reaches all of them.',
      ),
    ),
    visuals ? chartBlock('Freshness', (c) => c.freshnessMap(visuals.freshness)) : null,
    section(
      'Facts',
      facts.length,
      recordTable(facts, [
        ['Fact', (r) => link(r.id, r.title)],
        ['Source', (r) => `${r.source} (${r.source_date})`],
        [
          'Repeated on',
          (r) =>
            surfaces
              .filter((s) => (s.cites || []).includes(r.id))
              .map((s) => s.location)
              .join('; ') || 'Nowhere yet',
        ],
      ]),
    ),
    section(
      'Decisions',
      decisions.length,
      recordTable(decisions, [
        ['Decision', (r) => link(r.id, r.title)],
        ['State', (r) => statusTag(r.status)],
        ['Decided', (r) => `${r.decided_by}, ${r.date}`],
      ]),
    ),
    section(
      'Lessons',
      misses.length,
      recordTable(misses, [
        ['What happened', (r) => link(r.id, r.title)],
        ['State', (r) => statusTag(r.status)],
        ['Rule change', (r) => r.rule_change || 'None yet'],
      ]),
    ),
  ];
}

function viewActivity() {
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'Activity'),
      h('p', { class: 'muted' }, 'The latest dated changes in the ledger, newest first.'),
    ),
    state.issues.length
      ? h(
          'div',
          { class: 'notice bad' },
          h('strong', {}, `${state.issues.length} check problem(s): `),
          state.issues.slice(0, 5).map((i) => h('div', { class: 'small' }, i.text)),
        )
      : null,
    recordTable(state.timeline, [
      ['Date', (e) => niceDate(e.date)],
      ['What', (e) => e.kind],
      ['Record', (e) => link(e.id, `${e.id} ${byId(e.id)?.title || ''}`)],
      ['Detail', (e) => e.text],
    ]),
  ];
}

function viewAi() {
  const pre = h(
    'pre',
    { class: 'brief', tabindex: '0', 'aria-label': 'Context brief' },
    'Loading the brief…',
  );
  fetch('/context.md')
    .then((r) => r.text())
    .then((t) => {
      pre.textContent = t;
    })
    .catch(() => {
      pre.textContent = 'Could not load the brief.';
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent);
      say('Copied the brief. Paste it as the first message to any AI.');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(pre);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      say('Selected the brief. Press Cmd+C or Ctrl+C to copy.');
    }
  };
  return [
    h(
      'header',
      { class: 'section' },
      h('h1', {}, 'Ask an AI'),
      h(
        'p',
        { class: 'muted' },
        'Any AI can catch up on where things stand from this brief. It is rebuilt from the ledger every time.',
      ),
    ),
    h(
      'section',
      { class: 'section' },
      h('h2', {}, 'How to use it'),
      h(
        'ul',
        {},
        h(
          'li',
          {},
          h('strong', {}, 'Claude Code or another coding agent: '),
          'it reads AGENTS.md, which says to run ',
          h('code', {}, 'brain context'),
          ' first.',
        ),
        h(
          'li',
          {},
          h('strong', {}, 'Claude Desktop or any MCP client: '),
          'connect the company-brain MCP server; the brief is the resource ',
          h('code', {}, 'ledger://context'),
          '.',
        ),
        h(
          'li',
          {},
          h('strong', {}, 'Any chat app or API, for example through OpenRouter: '),
          'copy the brief below and paste it as the first message (or system prompt).',
        ),
        h(
          'li',
          {},
          h('strong', {}, 'Scripts: '),
          'fetch ',
          h('code', {}, `${location.origin}/context.md`),
          ' while this workspace is running.',
        ),
      ),
    ),
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'button', class: 'btn primary', onclick: copy }, 'Copy the brief'),
    ),
    pre,
  ];
}

// ---------- a record page ----------

function inline(text) {
  const out = [];
  const re =
    /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\b((?:GOAL|WI|SPEC|DEC|FACT|REV|MISS|SURF)-\d{4,})\b)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2]) out.push(h('strong', {}, m[2]));
    else if (m[3]) out.push(h('code', {}, m[3]));
    else if (m[4]) {
      const href = m[5];
      const safe = /^https?:\/\//.test(href);
      out.push(
        safe
          ? h('a', { href, rel: 'noopener noreferrer nofollow', target: '_blank' }, m[4])
          : h('span', {}, m[4]),
      );
    } else if (m[6]) out.push(byId(m[6]) ? h('a', { href: `#r/${m[6]}` }, m[6]) : m[6]);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function markdown(text) {
  const blocks = [];
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i++;
      blocks.push(h('pre', {}, code.join('\n')));
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(h(`h${Math.min(4, heading[1].length + 1)}`, {}, inline(heading[2])));
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]))
        items.push(h('li', {}, inline(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''))));
      blocks.push(h(ordered ? 'ol' : 'ul', {}, items));
      continue;
    }
    if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = (r) =>
        r
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
      const body = rows.filter((r) => !/^\|[\s|:-]+\|$/.test(r));
      blocks.push(
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            {},
            body.map((r, n) =>
              h(
                'tr',
                {},
                cells(r).map((c) => h(n === 0 ? 'th' : 'td', {}, inline(c))),
              ),
            ),
          ),
        ),
      );
      continue;
    }
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s|```|\s*([-*]|\d+\.)\s|\|)/.test(lines[i])
    )
      para.push(lines[i++]);
    blocks.push(h('p', {}, inline(para.join(' '))));
  }
  return blocks;
}

const PROP_ORDER = [
  ['status', 'Status'],
  ['owner', 'Owner'],
  ['checker', 'Reviewer'],
  ['kind', 'Kind'],
  ['every', 'Repeats'],
  ['due', 'Due'],
  ['planned_for', 'Planned for'],
  ['estimate_minutes', 'Estimate'],
  ['when', 'When'],
  ['next_action', 'Next step'],
  ['goal', 'Goal'],
  ['parent', 'Part of'],
  ['spec', 'Plan'],
  ['work_item', 'For work'],
  ['metric', 'Measured by'],
  ['target_date', 'Target date'],
  ['in_order_to', 'In order to'],
  ['done_test', 'Done when'],
  ['source', 'Source'],
  ['grade', 'Evidence'],
  ['subject', 'Subject'],
  ['fresh_days', 'Fresh for (days)'],
  ['approved_on', 'Approved on'],
  ['scope_decision', 'Scope decision'],
  ['location', 'Location'],
  ['cites', 'Cites'],
  ['verified', 'Last checked'],
  ['created', 'Created'],
  ['updated', 'Updated'],
];

/** The step strip of a project, or the dependency graph of a fact (SPEC-0026); else null. */
async function recordChart(rec) {
  if (rec.type === 'work_item' && rec.data.kind === 'project') {
    const visuals = await fetchVisuals();
    const project = visuals && visuals.projects.find((p) => p.id === rec.id);
    return project ? chartBlock('Steps', (c) => c.stepStrip(project)) : null;
  }
  if (rec.type === 'fact') {
    const res = await fetch(`/api/graph/${encodeURIComponent(rec.id)}`);
    if (!res.ok) return null;
    const graph = await res.json();
    return chartBlock('Depends on and feeds', (c) => c.dependencyGraph(graph));
  }
  return null;
}

async function viewRecord(id) {
  // view=1 marks a record view, which the server may note as a local signal (SPEC-0027).
  const res = await fetch(`/api/record/${encodeURIComponent(id)}?view=1`);
  if (!res.ok) return [h('h1', {}, 'Not found'), h('p', {}, `${id} is not in this ledger.`)];
  const rec = await res.json();
  const d = rec.data;
  const value = (key, v) => {
    if (key === 'status') return statusTag(v);
    if (key === 'owner' || key === 'checker') return whoName(v);
    if (key === 'every') return EVERY_LABEL[v];
    if (key === 'estimate_minutes') return minutes(v);
    if (
      [
        'due',
        'planned_for',
        'target_date',
        'verified',
        'approved_on',
        'created',
        'updated',
      ].includes(key)
    )
      return niceDate(v);
    if (Array.isArray(v))
      return h(
        'span',
        {},
        v.map((x, n) => [n ? ', ' : '', byId(x) ? link(x, x) : x]),
      );
    if (typeof v === 'string' && byId(v)) return link(v, `${v} ${byId(v).title}`);
    return String(v);
  };
  const props = PROP_ORDER.filter(([k]) => d[k] !== undefined).map(([k, label]) => [
    h('dt', {}, label),
    h('dd', {}, value(k, d[k])),
  ]);
  const item = byId(id);
  const issues = state.issues.filter((i) => i.id === id);
  const warnings = (state.warnings || []).filter((i) => i.id === id);
  const chart = await recordChart(rec);
  return [
    h(
      'p',
      { class: 'muted small' },
      `${TYPE_LABEL[rec.type]} · `,
      h('span', { class: 'id' }, id),
      ` · ${rec.file}`,
    ),
    h('h1', {}, d.title),
    issues.length
      ? h(
          'div',
          { class: 'notice bad' },
          issues.map((i) => h('div', { class: 'small' }, i.text)),
        )
      : null,
    warnings.length
      ? h(
          'div',
          { class: 'notice' },
          warnings.map((i) => h('div', { class: 'small' }, h('strong', {}, 'Warning: '), i.text)),
        )
      : null,
    saveNoteBlock(id),
    rec.type === 'work_item' && item ? workActions(item) : null,
    editTools(rec),
    h('dl', { class: 'props' }, props),
    chart,
    h(
      'div',
      { class: 'body' },
      rec.body.trim() ? markdown(rec.body) : h('p', { class: 'muted' }, 'No notes yet.'),
    ),
    rec.backlinks.length
      ? section(
          'Linked from',
          rec.backlinks.length,
          h(
            'ul',
            { class: 'rows' },
            rec.backlinks.map((b) =>
              h(
                'li',
                { class: 'row-item' },
                h(
                  'div',
                  { class: 'row-main' },
                  link(b.id, b.title),
                  h(
                    'div',
                    { class: 'row-meta' },
                    h('span', { class: 'id' }, b.id),
                    statusTag(b.status),
                  ),
                ),
              ),
            ),
          ),
        )
      : null,
    h(
      'p',
      { class: 'small muted' },
      'Edit changes the fields and notes of a plan, fact, tracked page, decision or work item. Status changes only through the buttons above; approving a plan or agreeing a decision is done by a person in the file.',
    ),
  ];
}

// ---------- the proposal inbox (SPEC-0015) ----------
// Proposal text was written by agents. It is shown as text only, and status words such as
// STALE and WARNING are written out, never shown by color alone.

function shown(value) {
  if (value === undefined) return '(none)';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function proposalFlags(p) {
  return [
    p.stale ? tag('STALE', 'warn') : null,
    p.warnings && p.warnings.length ? tag('WARNING', 'bad') : null,
    p.kind === 'unreadable' ? tag('UNREADABLE', 'bad') : null,
  ];
}

async function review(path, body, done) {
  try {
    const result = await post(path, { ...body, as: person });
    await load();
    say(done(result));
    if (location.hash === '#proposals') render();
    else location.hash = '#proposals';
    return true;
  } catch (error) {
    say(`Not saved. ${error.message}`);
    return false;
  }
}

function rejectForm(label, path, body) {
  openForm(
    `Reject ${label}`,
    [{ name: 'reason', label: 'Why (required, one line)', type: 'textarea', required: true }],
    'Reject',
    (values) =>
      String(values.reason || '').trim()
        ? review(
            path,
            { ...body, reason: values.reason },
            () => `Rejected ${label}. No record changed.`,
          )
        : (say('Not saved. Reject needs a reason.'), false),
  );
}

async function viewProposals() {
  const res = await fetch('/api/proposals');
  const data = await res.json();
  if (!res.ok) return [h('h1', {}, 'Proposals'), h('p', { class: 'notice bad' }, data.error)];
  const waiting = data.proposals;
  const inPlace = data.inPlace;
  const waitingList = waiting.length
    ? h(
        'ul',
        { class: 'rows' },
        waiting.map((p) =>
          h(
            'li',
            { class: 'row-item' },
            h(
              'div',
              { class: 'row-main' },
              h('a', { href: `#p/${p.name}`, class: 'row-title' }, p.title || p.name),
              h(
                'div',
                { class: 'row-meta' },
                h('span', { class: 'id' }, p.name),
                h('span', {}, p.kind === 'new' ? `New ${p.target}` : `Change to ${p.target}`),
                h('span', {}, `Says it is from ${p.author}`),
                p.ageDays !== undefined ? h('span', {}, `${p.ageDays} d old`) : null,
                proposalFlags(p),
              ),
            ),
            h(
              'div',
              { class: 'actions' },
              h('a', { class: 'btn', href: `#p/${p.name}` }, 'Review'),
            ),
          ),
        ),
      )
    : h('p', { class: 'empty' }, 'Nothing waiting. Agents propose with ledger_propose.');
  const inPlaceList = inPlace.length
    ? h(
        'ul',
        { class: 'rows' },
        inPlace.map((item) =>
          h(
            'li',
            { class: 'row-item' },
            h(
              'div',
              { class: 'row-main' },
              link(item.id, item.title),
              h(
                'div',
                { class: 'row-meta' },
                h('span', { class: 'id' }, item.id),
                h('span', {}, `Owner ${whoName(item.owner)}`),
                h('span', {}, `${item.ageDays} d old`),
              ),
            ),
            h(
              'div',
              { class: 'actions' },
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn primary',
                  onclick: () =>
                    review(
                      `/api/approve/${item.id}`,
                      {},
                      () => `Accepted ${item.id}: it is ready.`,
                    ),
                },
                'Accept',
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn',
                  onclick: () => rejectForm(item.id, `/api/reject/${item.id}`, {}),
                },
                'Reject',
              ),
            ),
          ),
        ),
      )
    : h('p', { class: 'empty' }, 'No work items proposed in place.');
  return [
    h('h1', {}, 'Proposals'),
    h(
      'p',
      { class: 'muted' },
      'What agents proposed, oldest first. Open one to see exactly what it would change. Approve runs the gates first; every reviewed proposal is kept in proposals/archive/.',
    ),
    section('Waiting', waiting.length, waitingList),
    section('Proposed in place', inPlace.length, inPlaceList),
  ];
}

async function viewProposal(name) {
  const res = await fetch(`/api/proposal/${encodeURIComponent(name)}`);
  const d = await res.json();
  if (!res.ok)
    return [h('h1', {}, 'Proposal not found'), h('p', {}, d.error || `${name} is not waiting.`)];
  const p = d.entry;
  const rows = [
    ...d.added.map((c) => ['Added', c.field, '', shown(c.new)]),
    ...d.removed.map((c) => ['Removed', c.field, shown(c.old), '']),
    ...d.changed.map((c) => ['Changed', c.field, shown(c.old), shown(c.new)]),
  ];
  const approve = () => {
    const send = () =>
      review(
        '/api/approve',
        { name, digest: d.digest, allow_stale: p.stale },
        (r) => `Approved ${r.id}. Archived at ${r.archived}.`,
      );
    if (!p.stale) return send();
    openForm(
      `Approve a stale proposal for ${p.target}?`,
      [
        {
          name: 'confirm',
          label: `${p.target} changed after this proposal was written. Approving puts back the old values in the table. Type ${p.target} to go ahead.`,
          required: true,
        },
      ],
      'Approve anyway',
      (values) =>
        String(values.confirm || '').trim() === p.target
          ? send()
          : (say(`Not saved. Type ${p.target} to approve a stale proposal.`), false),
    );
    return undefined;
  };
  return [
    h('p', { class: 'muted small' }, h('a', { href: '#proposals' }, 'Proposals'), ` · ${p.file}`),
    h('h1', {}, p.title || p.name),
    h(
      'p',
      { class: 'row-meta' },
      h('span', {}, p.kind === 'new' ? `New record ${p.target}` : `Change to ${p.target}`),
      h('span', {}, `Says it is from ${p.author}`),
      p.ageDays !== undefined ? h('span', {}, `${p.ageDays} d old`) : null,
      proposalFlags(p),
    ),
    p.stale
      ? h(
          'div',
          { class: 'notice bad' },
          `STALE: ${p.target} changed after this proposal was written. Approving it puts back the older values shown below.`,
        )
      : null,
    p.warnings.length
      ? h(
          'div',
          { class: 'notice bad' },
          p.warnings.map((w) => h('div', { class: 'small' }, `WARNING: ${w}`)),
        )
      : null,
    p.kind === 'unreadable'
      ? h('div', { class: 'notice bad' }, `UNREADABLE: ${p.reason}. It can only be rejected.`)
      : null,
    h(
      'div',
      { class: 'actions' },
      p.kind === 'unreadable'
        ? null
        : h('button', { type: 'button', class: 'btn primary', onclick: approve }, 'Approve'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn',
          onclick: () => rejectForm(name, '/api/reject', { name }),
        },
        'Reject',
      ),
    ),
    p.kind === 'unreadable'
      ? null
      : section(
          'Fields',
          rows.length,
          rows.length
            ? h(
                'div',
                { class: 'table-wrap' },
                h(
                  'table',
                  {},
                  h(
                    'thead',
                    {},
                    h(
                      'tr',
                      {},
                      ['Change', 'Field', 'Now', 'Proposed'].map((c) =>
                        h('th', { scope: 'col' }, c),
                      ),
                    ),
                  ),
                  h(
                    'tbody',
                    {},
                    rows.map((r) =>
                      h(
                        'tr',
                        {},
                        r.map((c) => h('td', {}, c)),
                      ),
                    ),
                  ),
                ),
              )
            : h('p', { class: 'empty' }, 'No field changes.'),
          h(
            'p',
            { class: 'small muted' },
            `${d.same} field(s) unchanged. The ledger sets updated.`,
          ),
        ),
    p.kind === 'unreadable'
      ? null
      : section(
          'Body',
          undefined,
          h(
            'p',
            {},
            d.body.changed
              ? `${d.body.added} line(s) added, ${d.body.removed} line(s) removed.`
              : 'Unchanged.',
          ),
          d.body.headings.length
            ? h(
                'ul',
                {},
                d.body.headings.map((x) => h('li', {}, `Adds section: ${x}`)),
              )
            : null,
          d.body.changed && d.body.lines
            ? h(
                'details',
                {},
                h('summary', {}, 'Show the full body diff'),
                h(
                  'pre',
                  { class: 'brief' },
                  d.body.lines.map((l) => `${l.op} ${l.text}\n`).join(''),
                ),
              )
            : null,
        ),
  ];
}

// ---------- the daily digest (SPEC-0017, REQ-284) ----------

// Everyone, or only the person the workspace acts as. Kept for this page load only.
let digestScope = 'everyone';

function digestIssueRows(issues) {
  return issues.map((i) =>
    h(
      'li',
      { class: 'row-item' },
      h(
        'div',
        { class: 'row-main' },
        i.id ? link(i.id, i.id) : null,
        h('div', { class: 'small' }, `[${i.gate}] ${i.file}: ${i.message}`),
      ),
    ),
  );
}

function digestRows(items, meta) {
  return items.map((item) =>
    h(
      'li',
      { class: 'row-item' },
      h(
        'div',
        { class: 'row-main' },
        link(item.id, `${item.id} ${item.title}`),
        h(
          'div',
          { class: 'row-meta' },
          meta(item).map((m) => h('span', {}, m)),
        ),
      ),
    ),
  );
}

function digestSection(title, count, rows, empty) {
  return section(
    title,
    count,
    rows.length ? h('ul', { class: 'rows' }, rows) : h('p', { class: 'empty' }, empty || 'None.'),
  );
}

// Read only: this view fetches /api/digest and has no control that writes. Record text goes in
// as text nodes through h(), never as HTML.
async function viewDigest() {
  const qs = digestScope === 'mine' ? `?as=${encodeURIComponent(person)}` : '';
  const res = await fetch(`/api/digest${qs}`);
  const d = await res.json();
  if (!res.ok) return [h('h1', {}, 'Digest'), h('p', { class: 'notice bad' }, d.error)];
  const scope = h(
    'select',
    {
      'aria-label': 'Show the digest for',
      onchange: (e) => {
        digestScope = e.target.value;
        render();
      },
    },
    h('option', { value: 'everyone', selected: digestScope === 'everyone' }, 'Everyone'),
    h('option', { value: 'mine', selected: digestScope === 'mine' }, `Only ${person}`),
  );
  const p = d.proposals;
  const proposalRows = p.entries.map((e) =>
    h(
      'li',
      { class: 'row-item' },
      h(
        'div',
        { class: 'row-main' },
        e.source !== 'file'
          ? link(e.name, `${e.name} ${e.title || ''}`)
          : e.kind === 'unreadable' || !PROPOSAL_NAME.test(e.name)
            ? h('span', { class: 'row-title' }, `${e.name} ${e.title || ''} (unreadable)`)
            : h('a', { href: `#p/${e.name}`, class: 'row-title' }, `${e.name} ${e.title || ''}`),
        h(
          'div',
          { class: 'row-meta' },
          h(
            'span',
            {},
            e.source === 'file'
              ? `Says it is from ${e.author}`
              : `Proposed in place, owner ${whoName(e.owner)}`,
          ),
          e.ageDays !== undefined ? h('span', {}, `${e.ageDays} d old`) : null,
        ),
      ),
    ),
  );
  const r = d.review;
  const reviewText = !r.lastHeld
    ? 'No review was ever held.'
    : r.overdue
      ? `No review was held in the last 7 days; the latest was ${r.lastHeld.id} on ${niceDate(r.lastHeld.date)}.`
      : `Last review held: ${r.lastHeld.id} on ${niceDate(r.lastHeld.date)}.`;
  return [
    h('h1', {}, 'Digest'),
    h(
      'p',
      { class: 'muted' },
      `What needs a look on ${niceDate(d.date)}, made from the ledger. This page only reads.`,
    ),
    h('label', { class: 'small' }, 'Show ', scope),
    digestSection('Proposals waiting', p.count, proposalRows, 'Nothing waiting.'),
    p.count && digestScope === 'mine'
      ? h(
          'p',
          { class: 'small muted' },
          'Proposals are for all owners: a proposal carries no owner.',
        )
      : null,
    digestSection('Check problems', d.problems.length, digestIssueRows(d.problems)),
    digestSection(
      'Late',
      d.late.length,
      digestRows(d.late, (l) => [
        `Owner ${l.owner}`,
        `Due ${niceDate(l.due)}`,
        `${l.daysLate} d late`,
      ]),
    ),
    digestSection(
      'Stalled',
      d.stalled.length,
      digestRows(d.stalled, (s) => [
        `Owner ${s.owner}`,
        STATUS_LABEL[s.status] || s.status,
        `No change for ${s.daysSince} d`,
      ]),
    ),
    digestSection('Surfaces out of sync', d.outOfSync.length, digestIssueRows(d.outOfSync)),
    digestSection('Date warnings', d.warnings.length, digestIssueRows(d.warnings)),
    digestSection(
      'Work in progress against the cap',
      d.wip.length,
      d.wip.map((w) =>
        h(
          'li',
          { class: 'row-item' },
          h(
            'div',
            { class: 'row-main' },
            h('span', {}, `${w.person}: ${w.active} of ${w.cap}`),
            w.overCap ? tag('Over cap', 'bad') : null,
          ),
        ),
      ),
    ),
    digestSection(
      'Closed',
      d.closed.length,
      digestRows(d.closed, (c) => [`Owner ${c.owner}`, STATUS_LABEL[c.status] || c.status]),
    ),
    section(
      'Weekly review',
      undefined,
      h('p', {}, reviewText),
      r.prepared.length
        ? h(
            'p',
            {},
            'Still prepared, not held: ',
            r.prepared.map((id, i) => [i ? ', ' : '', link(id, id)]),
          )
        : null,
    ),
  ];
}

// ---------- create and edit (SPEC-0019) ----------
// The forms are driven by state.editFields, the one table the server checks too. They never
// send a status: a new record gets its type's default and an edit keeps the status it has.
// Record text is shown through h() and markdown(), which make text nodes only.

const STALE_MESSAGE =
  'This record changed since you opened it. Your text is still here. Open the current version, copy across what you need, then reload.';
const EDIT_TYPE_LABEL = {
  spec: 'Plan (spec)',
  fact: 'Fact',
  surface: 'Tracked page',
  decision: 'Decision',
  work_item: 'Work item',
};
const DEFAULT_STATUS = {
  spec: 'draft',
  fact: 'current',
  surface: 'active',
  decision: 'proposed',
  work_item: 'proposed',
};
/** Set while a form holds text that is not saved, so leaving asks first (REQ-322). */
let unsaved = false;
/** What the last save said, shown once on the record page after it ("saved, and note"). */
let saveNote = null;

function peopleOptions(withRoles) {
  const people = state.people.map((p) => ({ value: p, label: p }));
  const roles = withRoles
    ? state.roles.map((r) => ({ value: `role:${r.name}`, label: `${r.name} (${r.holder})` }))
    : [];
  return [...people, ...roles];
}

/** One labelled control for one field of EDIT_FIELDS (REQ-320). */
function fieldControl(f, value) {
  const id = `e-${f.name}`;
  const base = { id, name: f.name, 'aria-describedby': `${id}-err` };
  // A checker of `proof` is shown as text with no control, so the form can neither send it nor
  // swap it for a person by accident; a person changes checker mode in the file (REQ-320).
  if (f.kind === 'person' && value === 'proof') {
    return h(
      'p',
      { class: 'small', id },
      `${f.label}: `,
      h('strong', {}, 'proof'),
      ' (checker mode; a person changes it in the file, not here)',
    );
  }
  let input;
  if (f.kind === 'select' || f.kind === 'person' || f.kind === 'handle') {
    const options =
      f.kind === 'select'
        ? f.options.map((o) => ({ value: o, label: o.replace(/_/g, ' ') }))
        : peopleOptions(f.kind === 'person');
    // `proof` is never offered: checker mode is set by a person in the file.
    const shownOptions = options.filter((o) => o.value !== 'proof');
    if (value !== undefined && !shownOptions.some((o) => o.value === value) && value !== 'proof')
      shownOptions.push({ value, label: value });
    input = h(
      'select',
      base,
      f.required ? null : h('option', { value: '' }, '(none)'),
      shownOptions.map((o) =>
        h('option', { value: o.value, selected: o.value === value }, o.label),
      ),
    );
  } else if (f.kind === 'date') {
    input = h('input', { ...base, type: 'date', value: value || '' });
  } else if (f.kind === 'number') {
    input = h('input', { ...base, type: 'number', min: 1, step: 1, value: value ?? '' });
  } else if (f.kind === 'id' || f.kind === 'ids') {
    const listId = `${id}-list`;
    input = [
      h('input', {
        ...base,
        type: 'text',
        list: listId,
        autocomplete: 'off',
        placeholder: f.kind === 'ids' ? `${f.prefix}-0001, ${f.prefix}-0002` : `${f.prefix}-0001`,
        value: Array.isArray(value) ? value.join(', ') : value || '',
      }),
      h(
        'datalist',
        { id: listId },
        state.records
          .filter((r) => r.id.startsWith(`${f.prefix}-`))
          .map((r) => h('option', { value: r.id }, `${r.id} ${r.title}`)),
      ),
    ];
  } else if (f.long) {
    input = h('textarea', { ...base, rows: 2 }, value || '');
  } else {
    input = h('input', { ...base, type: 'text', value: value || '' });
  }
  return h(
    'label',
    { for: id },
    `${f.label}${f.required ? '' : ' (optional)'}`,
    input,
    h('span', { class: 'error', id: `${id}-err`, 'data-field': f.name }),
  );
}

/** A copy without the fields left empty. */
function withoutEmpty(values) {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null));
}

/** The values of the form's controls, with an empty box sent as null (remove the field). */
function readFields(form, fields) {
  const out = {};
  for (const f of fields) {
    const el = form.elements.namedItem(f.name);
    if (!el) continue;
    const v = el.value.trim();
    if (v === '') out[f.name] = null;
    else if (f.kind === 'number') out[f.name] = Number(v);
    else if (f.kind === 'ids') out[f.name] = v.split(/[\s,]+/).filter(Boolean);
    else out[f.name] = v;
  }
  return out;
}

/** A field's stored value in the form `readFields` gives, so the two can be compared. */
function asSent(f, value) {
  if (value === undefined || value === null || value === '') return null;
  if (f.kind === 'ids') return (Array.isArray(value) ? value : [value]).map(String);
  if (f.kind === 'number') return Number(value);
  return String(value).trim();
}

/** Only the fields the person changed, so a save never rewrites a value nobody touched (REQ-320). */
function changedFields(sent, data, fields) {
  const out = {};
  for (const f of fields) {
    if (!(f.name in sent)) continue;
    const was = asSent(f, data[f.name]);
    const now = sent[f.name];
    if (JSON.stringify(was) !== JSON.stringify(now)) out[f.name] = now;
  }
  return out;
}

/** The body box: a textarea, a count against the limit and a Preview (REQ-321). */
function bodyEditor(text) {
  const max = state.bodyMaxChars;
  const area = h('textarea', {
    id: 'e-body',
    name: 'body',
    rows: 14,
    class: 'body-input',
    'aria-describedby': 'e-body-count',
  });
  area.value = text || '';
  const count = h('span', { id: 'e-body-count', class: 'small muted' });
  const preview = h('div', { class: 'body preview', hidden: true, 'aria-live': 'polite' });
  const toggle = h('button', { type: 'button', class: 'btn', 'aria-pressed': 'false' }, 'Preview');
  const recount = () => {
    count.textContent = `${area.value.length.toLocaleString()} of ${max.toLocaleString()} characters`;
    count.className = area.value.length > max ? 'small error' : 'small muted';
  };
  area.addEventListener('input', recount);
  toggle.addEventListener('click', () => {
    const show = preview.hidden;
    preview.hidden = !show;
    area.hidden = show;
    toggle.textContent = show ? 'Write' : 'Preview';
    toggle.setAttribute('aria-pressed', String(show));
    if (show) {
      preview.replaceChildren(
        ...(area.value.trim()
          ? markdown(area.value)
          : [h('p', { class: 'muted' }, 'Nothing yet.')]),
      );
    }
  });
  recount();
  return h(
    'div',
    { class: 'fields' },
    h('label', { for: 'e-body' }, 'Notes (Markdown)', area),
    preview,
    h('div', { class: 'row' }, toggle, count),
  );
}

/** Post a form, showing refusals in place and keeping everything typed (REQ-322). */
async function sendForm(form, path, payload) {
  const errorBox = form.querySelector('.form-error');
  for (const el of form.querySelectorAll('[data-field]')) el.textContent = '';
  errorBox.replaceChildren();
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-brain-token': TOKEN },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({ error: 'the workspace did not answer' }));
  if (res.ok) return data;
  if (data.stale) {
    const id = path.split('/').pop();
    errorBox.replaceChildren(
      h('p', {}, STALE_MESSAGE),
      h(
        'a',
        { href: `/#r/${id}`, target: '_blank', rel: 'noopener' },
        'Open the current version in a new tab',
      ),
    );
    say(`Not saved. ${STALE_MESSAGE}`);
    return null;
  }
  for (const [field, message] of Object.entries(data.fields || {})) {
    const slot = form.querySelector(`[data-field="${field}"]`);
    if (slot) slot.textContent = message;
  }
  errorBox.replaceChildren(
    h('p', {}, `Not saved. ${data.error}`),
    (data.issues || []).length
      ? h(
          'ul',
          {},
          data.issues.map((i) => h('li', {}, i)),
        )
      : null,
  );
  say(
    `Not saved. ${data.error}${data.issues && data.issues.length ? `: ${data.issues.join('; ')}` : ''}`,
  );
  return null;
}

/** Remember warnings, problems caused elsewhere and the impact, to show after the save. */
function noteSaved(id, data, what) {
  const notes = [...(data.warnings || []), ...(data.caused || [])];
  saveNote = { id, what, notes, impact: data.impact || null };
  say(notes.length ? `${what}, and note: ${notes.join('; ')}` : what);
}

function saveNoteBlock(id) {
  if (!saveNote || saveNote.id !== id) return null;
  const note = saveNote;
  saveNote = null;
  return h(
    'div',
    { class: 'notice' },
    h('p', {}, h('strong', {}, note.notes.length ? `${note.what}, and note:` : note.what)),
    note.notes.length
      ? h(
          'ul',
          {},
          note.notes.map((n) => h('li', { class: 'small' }, n)),
        )
      : null,
    note.impact ? impactList(note.impact, 'Pages that repeat this fact') : null,
  );
}

function impactList(impact, title) {
  if (!impact.surfaces.length)
    return h('p', { class: 'small muted' }, 'No tracked page cites this fact.');
  return h(
    'div',
    {},
    h('p', { class: 'small' }, title),
    h(
      'ul',
      { class: 'rows' },
      impact.surfaces.map((s) =>
        h(
          'li',
          { class: 'row-item' },
          h(
            'div',
            { class: 'row-main' },
            link(s.id, s.location),
            h(
              'div',
              { class: 'row-meta' },
              h('span', { class: 'id' }, s.id),
              h('span', {}, `Owner ${whoName(s.owner)}`),
              s.inSync ? tag('In sync', 'good') : tag('OUT OF SYNC: check this page', 'bad'),
            ),
          ),
        ),
      ),
    ),
  );
}

/** The New and Edit form for the five types (REQ-320). `rec` is the record when editing. */
function recordForm(type, rec) {
  const mode = rec ? 'edit' : 'create';
  const fields = state.editFields[type].filter((f) => f[mode]);
  const data = rec ? rec.data : {};
  const values = (f) =>
    data[f.name] !== undefined ? data[f.name] : f.name === 'owner' ? person : undefined;
  const form = h(
    'form',
    { class: 'edit-form', novalidate: true },
    h(
      'p',
      { class: 'small muted' },
      'Status: ',
      statusTag(rec ? data.status : DEFAULT_STATUS[type]),
      rec
        ? ' (the form never changes status)'
        : ' (every new record starts here; the form never sets status)',
    ),
    h(
      'div',
      { class: 'fields' },
      fields.map((f) => fieldControl(f, values(f))),
    ),
    bodyEditor(rec ? rec.body : ''),
    h('div', { class: 'form-error error', role: 'alert' }),
    h(
      'div',
      { class: 'row end' },
      h('a', { class: 'btn', href: rec ? `#r/${rec.id}` : '#today' }, 'Cancel'),
      h('button', { type: 'submit', class: 'btn primary' }, rec ? 'Save' : 'Create'),
    ),
  );
  form.addEventListener('input', () => {
    unsaved = true;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sent = readFields(form, fields);
    const body = form.elements.namedItem('body').value;
    let data;
    if (rec) {
      data = await sendForm(form, `/api/save/${rec.id}`, {
        fields: changedFields(sent, rec.data, fields),
        body,
        base: rec.digest,
      });
    } else {
      data = await sendForm(form, '/api/create', { type, fields: withoutEmpty(sent), body });
    }
    if (!data) return;
    unsaved = false;
    noteSaved(
      data.id,
      data,
      data.unchanged
        ? `Nothing changed in ${data.id}`
        : rec
          ? `Saved ${data.id}`
          : `Created ${data.id}${data.linked ? ` and linked it from ${data.linked}` : ''}`,
    );
    await load();
    location.hash = `#r/${data.id}`;
  });
  return form;
}

async function viewNew(type) {
  if (!state.editTypes.includes(type)) return viewNewPicker();
  return [h('h1', {}, `New ${EDIT_TYPE_LABEL[type].toLowerCase()}`), recordForm(type, null)];
}

function viewNewPicker() {
  return [
    h('h1', {}, 'New'),
    h('p', { class: 'muted' }, 'What do you want to write?'),
    h(
      'ul',
      { class: 'rows' },
      state.editTypes.map((t) =>
        h(
          'li',
          { class: 'row-item' },
          h('a', { href: `#new/${t}`, class: 'row-title' }, EDIT_TYPE_LABEL[t]),
        ),
      ),
    ),
  ];
}

async function fetchRecord(id) {
  const res = await fetch(`/api/record/${encodeURIComponent(id)}`);
  return res.ok ? res.json() : null;
}

async function viewEdit(id) {
  const rec = await fetchRecord(id);
  if (!rec) return [h('h1', {}, 'Not found'), h('p', {}, `${id} is not in this ledger.`)];
  if (!rec.editable)
    return [
      h('h1', {}, `Edit ${id}`),
      h('p', { class: 'notice' }, rec.editableReason),
      h('a', { href: `#r/${id}` }, 'Back to the record'),
    ];
  return [
    h('p', { class: 'muted small' }, `${TYPE_LABEL[rec.type]} · `, h('span', { class: 'id' }, id)),
    h('h1', {}, `Edit: ${rec.data.title}`),
    rec.type === 'fact'
      ? h(
          'p',
          { class: 'small muted' },
          'To change the claim itself, use ',
          h('a', { href: `#change/${id}` }, 'Change the claim'),
          ', which keeps the old claim and a reason.',
        )
      : null,
    recordForm(rec.type, rec),
  ];
}

/** Change a fact's claim through changeFact, with the surfaces shown before and after (REQ-323). */
async function viewChange(id) {
  const rec = await fetchRecord(id);
  if (!rec || rec.type !== 'fact')
    return [h('h1', {}, 'Not a fact'), h('p', {}, `${id} is not a fact in this ledger.`)];
  const impact = await (await fetch(`/api/impact/${encodeURIComponent(id)}`)).json();
  const fields = state.editFields.fact.filter((f) =>
    ['source', 'source_date', 'grade', 'subject'].includes(f.name),
  );
  const form = h(
    'form',
    { class: 'edit-form', novalidate: true },
    h(
      'div',
      { class: 'fields' },
      h('p', { class: 'small' }, 'The claim now: ', h('strong', {}, rec.data.title)),
      h(
        'label',
        { for: 'e-title' },
        'The new claim',
        h('input', {
          id: 'e-title',
          name: 'title',
          type: 'text',
          required: true,
          value: rec.data.title,
          'aria-describedby': 'e-title-err',
        }),
        h('span', { class: 'error', id: 'e-title-err', 'data-field': 'title' }),
      ),
      h(
        'label',
        { for: 'e-reason' },
        'Why it changed (required)',
        h('textarea', { id: 'e-reason', name: 'reason', rows: 2, required: true }),
      ),
      fields.map((f) => fieldControl(f, rec.data[f.name])),
    ),
    impactList(impact, 'These pages repeat the fact and will need a check after the change:'),
    h('div', { class: 'form-error error', role: 'alert' }),
    h(
      'div',
      { class: 'row end' },
      h('a', { class: 'btn', href: `#r/${id}` }, 'Cancel'),
      h('button', { type: 'submit', class: 'btn primary' }, 'Change the claim'),
    ),
  );
  form.addEventListener('input', () => {
    unsaved = true;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let extra = readFields(form, fields);
    extra = withoutEmpty(extra);
    const data = await sendForm(form, `/api/change/${id}`, {
      title: form.elements.namedItem('title').value,
      reason: form.elements.namedItem('reason').value,
      fields: extra,
      base: rec.digest,
    });
    if (!data) return;
    unsaved = false;
    noteSaved(id, data, `Changed the claim of ${id}`);
    await load();
    location.hash = `#r/${id}`;
  });
  return [h('h1', {}, `Change the claim: ${id}`), form];
}

/** Mark verified, with an optional note; a surface shows the claims it repeats (REQ-323). */
function verifyButton(rec) {
  return h(
    'button',
    {
      type: 'button',
      class: 'btn',
      onclick: () =>
        openForm(
          `Mark verified: ${rec.data.title}`,
          [{ name: 'note', label: 'Note (optional)', type: 'textarea' }],
          'Mark verified',
          async (v) => {
            try {
              const data = await post(`/api/verify/${rec.id}`, { note: v.note || '' });
              noteSaved(rec.id, data, `Marked ${rec.id} verified today`);
              await load();
              render();
              return true;
            } catch (error) {
              say(`Not saved. ${error.message}`);
              return false;
            }
          },
        ),
    },
    'Mark verified',
  );
}

const FLAG_REASON_LABEL = {
  outdated: 'Outdated',
  contradicted: 'Contradicted by something else',
  unclear: 'Unclear',
  missing_source: 'Missing a source',
};

/**
 * Flag suspect (SPEC-0027, REQ-492): records a local signal on this computer for the retro.
 * It never changes the record; Mark verified and Change the claim do that.
 */
function flagButton(rec) {
  return h(
    'button',
    {
      type: 'button',
      class: 'btn',
      onclick: () =>
        openForm(
          `Flag suspect: ${rec.data.title}`,
          [
            {
              name: 'reason',
              label: 'Why it looks wrong',
              type: 'select',
              value: 'outdated',
              options: Object.entries(FLAG_REASON_LABEL).map(([value, label]) => ({
                value,
                label,
              })),
            },
            { name: 'note', label: 'Note (optional, one line)', type: 'textarea' },
          ],
          'Flag suspect',
          async (v) => {
            try {
              const data = await post(`/api/flag/${rec.id}`, {
                reason: v.reason,
                ...(v.note ? { note: v.note } : {}),
              });
              say(
                data.recorded
                  ? `Flagged ${rec.id} on this computer. The record is unchanged; the next retro with signals proposes a check.`
                  : `Not recorded (signals are off here). ${rec.id} is unchanged.`,
              );
              return true;
            } catch (error) {
              say(`Not flagged. ${error.message}`);
              return false;
            }
          },
        ),
    },
    'Flag suspect',
  );
}

function editTools(rec) {
  const tools = [];
  if (!state.editTypes.includes(rec.type)) return null;
  if (rec.editable) {
    tools.push(h('a', { class: 'btn', href: `#edit/${rec.id}` }, 'Edit'));
    if (rec.type === 'fact')
      tools.push(h('a', { class: 'btn', href: `#change/${rec.id}` }, 'Change the claim'));
    if (rec.type === 'fact' || rec.type === 'surface') tools.push(verifyButton(rec));
  } else {
    tools.push(h('span', { class: 'small muted' }, `Read only here: ${rec.editableReason}`));
  }
  const live =
    (rec.type === 'fact' && rec.data.status === 'current') ||
    (rec.type === 'surface' && rec.data.status === 'active');
  if (live) tools.push(flagButton(rec));
  const cited =
    rec.type === 'surface' && rec.editable
      ? h(
          'ul',
          { class: 'small' },
          rec.data.cites.map((c) =>
            h('li', {}, link(c, c), `: ${byId(c) ? byId(c).title : 'not found'}`),
          ),
        )
      : null;
  return h(
    'div',
    {},
    h('div', { class: 'actions' }, tools),
    cited
      ? h('div', {}, h('p', { class: 'small muted' }, 'The claims this page repeats:'), cited)
      : null,
  );
}

window.addEventListener('beforeunload', (e) => {
  if (unsaved) e.preventDefault();
});

// ---------- routing and chrome ----------

const VIEWS = {
  today: viewToday,
  digest: viewDigest,
  triage: viewTriage,
  proposals: viewProposals,
  mine: viewMine,
  board: viewBoard,
  routines: viewRoutines,
  goals: viewGoals,
  plans: viewPlans,
  knowledge: viewKnowledge,
  activity: viewActivity,
  ai: viewAi,
};
const TITLES = {
  today: 'Today',
  digest: 'Digest',
  triage: 'Triage',
  proposals: 'Proposals',
  mine: 'My work',
  board: 'Board',
  routines: 'Routines',
  goals: 'Goals',
  plans: 'Plans',
  knowledge: 'Knowledge',
  activity: 'Activity',
  ai: 'Ask an AI',
};

function drawChrome() {
  const select = document.getElementById('person');
  select.replaceChildren(
    ...state.people.map((p) => h('option', { value: p, selected: p === person }, p)),
  );
  const count = state.agenda.triage.length;
  document.getElementById('triage-count').textContent = count ? String(count) : '';
  document.getElementById('triage-count').setAttribute('aria-label', `${count} to sort`);
  const waiting = state.proposalsWaiting || 0;
  const badge = document.getElementById('proposal-count');
  badge.textContent = waiting ? String(waiting) : '';
  badge.setAttribute('aria-label', `${waiting} waiting`);
}

// A Map, so a name from the address bar can only ever pick one of these views.
const VIEW_BY_NAME = new Map(Object.entries(VIEWS));

let lastRoute = null;
async function render() {
  const hash = location.hash.slice(1) || 'today';
  // Leaving a form with unsaved text asks first (SPEC-0019, REQ-322).
  if (unsaved && lastRoute !== null && hash !== lastRoute) {
    if (!window.confirm('Leave this form? Your unsaved text will be lost.')) {
      window.history.replaceState(null, '', `#${lastRoute}`);
      return;
    }
    unsaved = false;
  }
  // A redraw of the same form would rebuild it from the server and drop what was typed, so a
  // form with unsaved text is left as it is (REQ-322).
  if (unsaved && hash === lastRoute) return;
  const recordMatch = /^r\/([A-Z]+-\d{4,})$/.exec(hash);
  const proposalMatch = /^p\/([A-Z]+-\d{4,}-\d+)$/.exec(hash);
  const newMatch = /^new(?:\/([a-z_]+))?$/.exec(hash);
  const editMatch = /^edit\/([A-Z]+-\d{4,})$/.exec(hash);
  const changeMatch = /^change\/(FACT-\d{4,})$/.exec(hash);
  const formRoute = newMatch || editMatch || changeMatch;
  if (formRoute) {
    for (const a of document.querySelectorAll('#nav a')) a.removeAttribute('aria-current');
    const content = newMatch
      ? newMatch[1]
        ? await viewNew(newMatch[1])
        : viewNewPicker()
      : editMatch
        ? await viewEdit(editMatch[1])
        : await viewChange(changeMatch[1]);
    view.replaceChildren(...content.flat().filter(Boolean));
    document.title = `${newMatch ? 'New' : editMatch ? `Edit ${editMatch[1]}` : `Change ${changeMatch[1]}`} · company-brain`;
    if (lastRoute !== hash) {
      lastRoute = hash;
      document.getElementById('main').focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    return;
  }
  const name = recordMatch
    ? null
    : proposalMatch
      ? 'proposals'
      : VIEW_BY_NAME.has(hash)
        ? hash
        : 'today';
  for (const a of document.querySelectorAll('#nav a')) {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const content = recordMatch
    ? await viewRecord(recordMatch[1])
    : proposalMatch
      ? await viewProposal(proposalMatch[1])
      : await (VIEW_BY_NAME.get(name) ?? VIEWS.today)();
  view.replaceChildren(...content.flat().filter(Boolean));
  const heading = recordMatch ? recordMatch[1] : proposalMatch ? proposalMatch[1] : TITLES[name];
  document.title = `${heading} · company-brain`;
  if (lastRoute !== hash) {
    lastRoute = hash;
    document.getElementById('main').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

// ---------- search ----------

const search = document.getElementById('search');
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');

// Where a ranked hit matched, as a word on a badge (SPEC-0025, REQ-475).
const MATCH_LABEL = { id: 'Id', title: 'Title', heading: 'Heading', body: 'Body' };
let searchSeq = 0;
let searchTimer = null;

function searchRow(r) {
  return h(
    'li',
    {},
    h(
      'a',
      { href: `#r/${r.id}`, onclick: () => search.close() },
      h('span', { class: 'id' }, r.id),
      h('span', {}, r.title),
      h('span', { class: 'muted small' }, TYPE_LABEL[r.type]),
    ),
  );
}

function rankedRow(hit) {
  const where = hit.match === 'field' ? hit.field || 'Field' : MATCH_LABEL[hit.match] || hit.match;
  return h(
    'li',
    {},
    h(
      'a',
      { href: `#r/${hit.id}`, onclick: () => search.close() },
      h('span', { class: 'id' }, hit.id),
      h('span', {}, hit.title),
      h('span', { class: 'muted small' }, TYPE_LABEL[hit.type] || hit.type),
      tag(where, 'info'),
      hit.fuzzy ? tag('Fuzzy', 'warn') : null,
      hit.snippet ? h('span', { class: 'snippet small muted' }, hit.snippet) : null,
    ),
  );
}

// Local id and title matches at once; ranked full-text results from /api/search 80 ms after the
// last key. A late answer for an older query is dropped. Text goes in as text, never as HTML.
function drawSearch() {
  const raw = searchInput.value.trim();
  const q = raw.toLowerCase();
  const hits = state.records
    .filter((r) => !q || r.id.toLowerCase().includes(q) || r.title.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        (b.id.toLowerCase() === q) - (a.id.toLowerCase() === q) ||
        (b.title.toLowerCase().startsWith(q) ? 1 : 0) -
          (a.title.toLowerCase().startsWith(q) ? 1 : 0),
    )
    .slice(0, 12);
  // The palette also offers New for the five types (REQ-320).
  const news = () =>
    (state.editTypes || [])
      .map((t) => ({ t, label: `New ${EDIT_TYPE_LABEL[t].toLowerCase()}` }))
      .filter((n) => q.length > 0 && n.label.toLowerCase().includes(q))
      .map((n) =>
        h(
          'li',
          {},
          h(
            'a',
            { href: `#new/${n.t}`, onclick: () => search.close() },
            h('span', { class: 'id' }, 'New'),
            h('span', {}, n.label),
          ),
        ),
      );
  const none = () => [h('li', { class: 'muted small' }, 'No matches.')];
  searchResults.replaceChildren(...news(), ...(hits.length ? hits.map(searchRow) : none()));
  clearTimeout(searchTimer);
  const seq = ++searchSeq;
  if (!q) return;
  searchTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(raw)}&limit=12`);
      if (!res.ok) return;
      const data = await res.json();
      if (seq !== searchSeq || !search.open) return;
      searchResults.replaceChildren(
        ...news(),
        ...(data.hits.length ? data.hits.map(rankedRow) : none()),
      );
    } catch {
      // The local matches stay on screen.
    }
  }, 80);
}

function openSearch() {
  searchInput.value = '';
  drawSearch();
  search.showModal();
  searchInput.focus();
}

searchInput.addEventListener('input', drawSearch);
search.querySelector('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const first = searchResults.querySelector('a');
  if (first) {
    location.hash = first.getAttribute('href');
    search.close();
  }
});
document.getElementById('open-search').addEventListener('click', openSearch);
document.getElementById('open-new').addEventListener('click', () => {
  location.hash = '#new';
});

document.addEventListener('keydown', (e) => {
  const typing =
    /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') ||
    dialog.open ||
    search.open;
  if (typing || e.metaKey || e.ctrlKey || e.altKey) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearch();
    }
    return;
  }
  if (e.key === '/') {
    e.preventDefault();
    openSearch();
  } else if (e.key === 'n') {
    e.preventDefault();
    location.hash = '#new';
  } else if (e.key === 'c') {
    e.preventDefault();
    if (!document.getElementById('capture')) location.hash = '#triage';
    setTimeout(() => document.getElementById('capture')?.focus(), 50);
  }
});

document.getElementById('person').addEventListener('change', async (e) => {
  // Switching person redraws the page, so a form with unsaved text asks first (REQ-322).
  if (unsaved) {
    if (!window.confirm('Switch person? Your unsaved text on this form will be lost.')) {
      e.target.value = person;
      return;
    }
    unsaved = false;
  }
  person = e.target.value;
  try {
    localStorage.setItem('brain-person', person);
  } catch {
    // Remembering the person is a convenience only.
  }
  await load();
  render();
  say(`Now showing ${person}'s day`);
});

window.addEventListener('hashchange', render);

load()
  .then(render)
  .catch((error) => {
    view.replaceChildren(h('h1', {}, 'The workspace could not load'), h('p', {}, error.message));
  });
