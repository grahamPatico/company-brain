// Plain SVG charts for the workspace (SPEC-0026, REQ-483 to REQ-486). No library, no build step.
// Every text from the ledger is inserted as a text node or an attribute value, never as HTML.
// Each chart is a figure: a labelled, focusable scroll region holding an <svg role="img"> with a
// <title> and a <desc>, then a "View as table" disclosure with the same facts as rows. States are
// written as words and drawn with shape or line style as well as color. Nothing animates.
'use strict';

(function (root) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let uid = 0;

  function add(node, children) {
    for (const child of [children].flat(Infinity)) {
      if (child === undefined || child === null || child === false) continue;
      node.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function setAll(node, attrs) {
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      node.setAttribute(key, String(value));
    }
    return node;
  }

  /** An HTML element. */
  function el(tag, attrs, ...children) {
    return add(setAll(document.createElement(tag), attrs), children);
  }

  /** An SVG element. */
  function sv(tag, attrs, ...children) {
    return add(setAll(document.createElementNS(SVG_NS, tag), attrs), children);
  }

  /** Shorten text for a label inside a chart; the table keeps it whole. */
  function short(text, max) {
    const s = String(text || '');
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  function days(from, to) {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
  }

  function recordLink(id, cls, ...children) {
    return sv('a', { href: `#r/${id}`, class: `chart-link ${cls || ''}`.trim() }, ...children);
  }

  function htmlLink(id, text) {
    return el('a', { href: `#r/${id}` }, text);
  }

  function table(head, rows) {
    return el(
      'table',
      {},
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          head.map((c) => el('th', { scope: 'col' }, c)),
        ),
      ),
      el(
        'tbody',
        {},
        rows.map((r) =>
          el(
            'tr',
            {},
            r.map((c) => el('td', {}, c)),
          ),
        ),
      ),
    );
  }

  /**
   * The frame every chart shares: the SVG with its title and description, in a focusable region
   * that scrolls sideways on a narrow screen, and the same facts as a table under it.
   */
  function figure(opts, draw) {
    uid += 1;
    const id = `chart-${uid}`;
    const svg = sv(
      'svg',
      {
        class: `chart-svg ${opts.cls || ''}`.trim(),
        viewBox: `0 0 ${opts.width} ${opts.height}`,
        width: opts.width,
        height: opts.height,
        role: 'img',
        'aria-labelledby': `${id}-t ${id}-d`,
      },
      sv('title', { id: `${id}-t` }, opts.title),
      sv('desc', { id: `${id}-d` }, opts.desc),
    );
    draw(svg, id);
    return el(
      'figure',
      { class: 'chart' },
      el(
        'div',
        { class: 'chart-scroll', tabindex: '0', role: 'region', 'aria-label': opts.title },
        svg,
      ),
      el(
        'details',
        { class: 'chart-table' },
        el('summary', {}, 'View as table'),
        el('div', { class: 'table-wrap' }, table(opts.head, opts.rows)),
      ),
    );
  }

  function empty(text) {
    return el('p', { class: 'empty' }, text);
  }

  // ---------- 1. goal and milestone timeline (REQ-483) ----------

  const MILESTONE_WORDS = {
    done: 'Done',
    late: 'Late',
    open: 'Open',
    proposed: 'Idea',
    stopped: 'Stopped',
  };

  function goalTimeline(data) {
    const goals = (data && data.goals) || [];
    if (!goals.length) return empty('No active goals, so there is no timeline yet.');
    const width = 760;
    const x0 = 230;
    const x1 = width - 30;
    const rowH = 64;
    const top = 44;
    const height = top + goals.length * rowH + 12;
    const span = Math.max(1, days(data.start, data.end));
    const x = (date) =>
      x0 + (Math.min(Math.max(days(data.start, date), 0), span) / span) * (x1 - x0);
    const milestones = goals.flatMap((g) => g.milestones.map((m) => ({ g, m })));
    const late = milestones.filter(({ m }) => m.state === 'late').length;
    return figure(
      {
        title: 'Goals and milestones over time',
        desc: `${goals.length} active goal(s) from ${data.start} to ${data.end}, today ${data.today}. ${milestones.length} milestone(s), ${late} late.`,
        width,
        height,
        head: ['Goal', 'Target', 'Review', 'Milestone', 'Due', 'State'],
        rows: goals.flatMap((g) =>
          (g.milestones.length ? g.milestones : [null]).map((m) => [
            htmlLink(g.id, `${g.id} ${g.title}`),
            `${g.target_date}${g.daysLeft < 0 ? ' (past)' : ''}`,
            g.review_date,
            m ? htmlLink(m.id, `${m.id} ${m.title}`) : 'None',
            m ? m.due : '',
            m ? MILESTONE_WORDS[m.state] || m.state : '',
          ]),
        ),
      },
      (svg) => {
        add(svg, [
          sv('text', { x: x0, y: 14, class: 'chart-axis' }, data.start),
          sv('text', { x: x1, y: 14, class: 'chart-axis', 'text-anchor': 'end' }, data.end),
          sv('line', {
            x1: x(data.today),
            x2: x(data.today),
            y1: 20,
            y2: height - 4,
            class: 'chart-today',
          }),
          sv('text', { x: x(data.today) + 4, y: 32, class: 'chart-today-label' }, 'Today'),
        ]);
        goals.forEach((g, i) => {
          const y = top + i * rowH + 18;
          const past = g.daysLeft < 0;
          add(svg, [
            recordLink(
              g.id,
              '',
              sv('text', { x: 8, y: y + 4, class: 'chart-label' }, short(`${g.id} ${g.title}`, 30)),
            ),
            sv(
              'text',
              { x: 8, y: y + 20, class: 'chart-small' },
              past ? `Past target ${g.target_date}` : `Target ${g.target_date}`,
            ),
            sv('rect', {
              x: x0,
              y: y - 5,
              width: Math.max(2, x(g.target_date) - x0),
              height: 10,
              rx: 3,
              class: past ? 'chart-goal chart-goal-late' : 'chart-goal',
            }),
            sv('line', {
              x1: x(g.review_date),
              x2: x(g.review_date),
              y1: y - 12,
              y2: y + 12,
              class: 'chart-review',
            }),
            sv(
              'text',
              { x: x(g.review_date), y: y - 15, class: 'chart-small', 'text-anchor': 'middle' },
              'Review',
            ),
          ]);
          for (const m of g.milestones) {
            const mx = x(m.due);
            add(
              svg,
              recordLink(
                m.id,
                `chart-ms chart-ms-${m.state}`,
                sv(
                  'title',
                  {},
                  `${m.id} ${m.title}, due ${m.due}, ${MILESTONE_WORDS[m.state] || m.state}`,
                ),
                sv('polygon', {
                  points: `${mx},${y - 8} ${mx + 8},${y} ${mx},${y + 8} ${mx - 8},${y}`,
                  class: 'chart-diamond',
                }),
                sv(
                  'text',
                  { x: mx, y: y + 22, class: 'chart-small', 'text-anchor': 'middle' },
                  MILESTONE_WORDS[m.state] || m.state,
                ),
              ),
            );
          }
        });
      },
    );
  }

  // ---------- 2. project progress bars and step strip (REQ-484) ----------

  const STEP_STATES = ['done', 'waiting', 'open', 'blocked', 'stopped'];
  const STEP_WORDS = {
    done: 'done',
    waiting: 'waiting verification',
    open: 'active or ready',
    blocked: 'blocked or sent back',
    stopped: 'stopped',
  };
  const VERDICT_WORDS = { pass: 'Verified: pass', fail: 'Verified: fail', none: 'No verdict' };

  function countWords(p) {
    return STEP_STATES.map((s) => `${p.counts[s]} ${STEP_WORDS[s]}`).join(', ');
  }

  function projectBars(projects) {
    const list = projects || [];
    if (!list.length) return empty('No open projects.');
    const width = 760;
    const x0 = 240;
    const barW = 300;
    const rowH = 56;
    const height = 12 + list.length * rowH;
    return figure(
      {
        title: 'Project progress by step',
        desc: list
          .map((p) => `${p.id}: ${p.counts.done} of ${p.total} steps done, ${p.clock.text}.`)
          .join(' '),
        width,
        height,
        head: ['Project', 'Owner', ...STEP_STATES.map((s) => STEP_WORDS[s]), 'Exit clock'],
        rows: list.map((p) => [
          htmlLink(p.id, `${p.id} ${p.title}`),
          p.owner,
          ...STEP_STATES.map((s) => String(p.counts[s])),
          p.clock.text,
        ]),
      },
      (svg) => {
        list.forEach((p, i) => {
          const y = 10 + i * rowH;
          add(svg, [
            recordLink(
              p.id,
              '',
              sv(
                'text',
                { x: 8, y: y + 14, class: 'chart-label' },
                short(`${p.id} ${p.title}`, 32),
              ),
            ),
            sv('rect', { x: x0, y, width: barW, height: 18, rx: 3, class: 'chart-track' }),
          ]);
          let at = x0;
          for (const s of STEP_STATES) {
            if (!p.counts[s] || !p.total) continue;
            const w = (p.counts[s] / p.total) * barW;
            add(
              svg,
              sv(
                'rect',
                {
                  x: at,
                  y,
                  width: Math.max(1, w - 1),
                  height: 18,
                  class: `chart-step chart-step-${s}`,
                },
                sv('title', {}, `${p.counts[s]} ${STEP_WORDS[s]}`),
              ),
            );
            at += w;
          }
          add(svg, [
            sv(
              'text',
              { x: x0 + barW + 10, y: y + 14, class: `chart-label chart-clock-${p.clock.state}` },
              p.clock.text,
            ),
            sv(
              'text',
              { x: x0, y: y + 34, class: 'chart-small' },
              p.total ? `${p.counts.done} of ${p.total} done; ${countWords(p)}` : 'No steps yet',
            ),
          ]);
        });
      },
    );
  }

  function stepStrip(project) {
    const steps = (project && project.steps) || [];
    if (!steps.length) return empty('No steps yet. Add one with brain step.');
    const groups = [];
    for (const s of steps) {
      const key = s.step === undefined ? '?' : String(s.step);
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.steps.push(s);
      else groups.push({ key, steps: [s] });
    }
    const colW = 170;
    const boxW = 150;
    const boxH = 58;
    const width = 16 + groups.length * colW;
    const tall = Math.max(...groups.map((g) => g.steps.length));
    const height = 34 + tall * (boxH + 8);
    const verdictOf = (s) =>
      s.verdict === 'none'
        ? s.state === 'waiting'
          ? 'Report waiting'
          : 'No report'
        : VERDICT_WORDS[s.verdict];
    return figure(
      {
        title: `Steps of ${project.id}`,
        desc: `${steps.length} step(s) in ${groups.length} group(s): ${countWords(project)}. ${project.clock.text}.`,
        width,
        height,
        head: ['Step', 'Id', 'Title', 'State', 'Verdict'],
        rows: steps.map((s) => [
          s.step === undefined ? '?' : String(s.step),
          htmlLink(s.id, s.id),
          s.title,
          STEP_WORDS[s.state],
          verdictOf(s),
        ]),
      },
      (svg) => {
        groups.forEach((g, i) => {
          const x = 8 + i * colW;
          add(svg, sv('text', { x, y: 16, class: 'chart-label' }, `Step ${g.key}`));
          if (i > 0) {
            add(
              svg,
              sv('line', {
                x1: x - 18,
                x2: x - 4,
                y1: 30 + boxH / 2,
                y2: 30 + boxH / 2,
                class: 'chart-edge',
              }),
            );
          }
          g.steps.forEach((s, j) => {
            const y = 26 + j * (boxH + 8);
            add(
              svg,
              recordLink(
                s.id,
                `chart-node chart-step-box-${s.state}`,
                sv('rect', { x, y, width: boxW, height: boxH, rx: 4, class: 'chart-box' }),
                sv(
                  'text',
                  { x: x + 6, y: y + 15, class: 'chart-label' },
                  short(`${s.id} ${s.title}`, 22),
                ),
                sv('text', { x: x + 6, y: y + 32, class: 'chart-small' }, STEP_WORDS[s.state]),
                sv('text', { x: x + 6, y: y + 48, class: 'chart-small' }, verdictOf(s)),
              ),
            );
          });
        });
      },
    );
  }

  // ---------- 3. fact freshness and sync map (REQ-485) ----------

  const BUCKETS = ['out_of_sync', 'stale', 'due_soon', 'fresh'];
  const BUCKET_WORDS = {
    out_of_sync: 'Out of sync',
    stale: 'Stale',
    due_soon: 'Due within 7 days',
    fresh: 'Fresh',
  };

  function freshnessMap(map) {
    const tiles = (map && map.tiles) || [];
    if (!tiles.length) return empty('No current facts or active tracked pages yet.');
    const groups = [];
    for (const t of tiles) {
      let g = groups.find((x) => x.name === t.group);
      if (!g) {
        g = { name: t.group, tiles: [] };
        groups.push(g);
      }
      g.tiles.push(t);
    }
    groups.sort((a, b) => a.name.localeCompare(b.name));
    const width = 760;
    const perRow = 5;
    const tileW = 140;
    const tileH = 46;
    let height = 76;
    for (const g of groups) height += 22 + Math.ceil(g.tiles.length / perRow) * (tileH + 8);
    const summary = BUCKETS.map((b) => `${map.counts[b]} ${BUCKET_WORDS[b]}`).join(', ');
    return figure(
      {
        title: 'Facts and tracked pages by freshness',
        desc: `${tiles.length} record(s): ${summary}.`,
        width,
        height,
        head: ['Id', 'Title', 'Group', 'Last confirmed', 'Days left', 'State'],
        rows: tiles.map((t) => [
          htmlLink(t.id, t.id),
          t.title,
          t.group,
          t.lastConfirmed,
          String(t.daysLeft),
          `${BUCKET_WORDS[t.bucket]} (${t.badge})`,
        ]),
      },
      (svg) => {
        const barW = width - 16;
        let at = 8;
        for (const b of BUCKETS) {
          if (!map.counts[b]) continue;
          const w = (map.counts[b] / tiles.length) * barW;
          add(
            svg,
            sv(
              'rect',
              {
                x: at,
                y: 8,
                width: Math.max(1, w - 1),
                height: 18,
                class: `chart-bucket chart-bucket-${b}`,
              },
              sv('title', {}, `${map.counts[b]} ${BUCKET_WORDS[b]}`),
            ),
          );
          at += w;
        }
        add(svg, sv('text', { x: 8, y: 44, class: 'chart-small' }, summary));
        let y = 66;
        for (const g of groups) {
          add(svg, sv('text', { x: 8, y: y + 4, class: 'chart-label' }, g.name));
          y += 12;
          g.tiles.forEach((t, i) => {
            const tx = 8 + (i % perRow) * (tileW + 8);
            const ty = y + Math.floor(i / perRow) * (tileH + 8);
            add(
              svg,
              recordLink(
                t.id,
                `chart-node chart-tile chart-bucket-tile-${t.bucket}`,
                sv('title', {}, `${t.id} ${t.title}: ${BUCKET_WORDS[t.bucket]}`),
                sv('rect', {
                  x: tx,
                  y: ty,
                  width: tileW,
                  height: tileH,
                  rx: 4,
                  class: 'chart-box',
                }),
                sv('text', { x: tx + 6, y: ty + 16, class: 'chart-label' }, `${t.id} ${t.badge}`),
                sv(
                  'text',
                  { x: tx + 6, y: ty + 34, class: 'chart-small' },
                  t.daysLeft < 0
                    ? `${t.ageDays}d old, ${-t.daysLeft}d over`
                    : `${t.ageDays}d old, ${t.daysLeft}d left`,
                ),
              ),
            );
          });
          y += Math.ceil(g.tiles.length / perRow) * (tileH + 8) + 10;
        }
      },
    );
  }

  // ---------- 4. a fact's dependency graph (REQ-485) ----------

  function columnName(layer, last) {
    if (layer === 0) return 'This fact';
    if (layer < 0) return `Upstream ${-layer}`;
    if (layer === last) return 'Cited by';
    return `Downstream ${layer}`;
  }

  function dependencyGraph(graph) {
    const nodes = (graph && graph.nodes) || [];
    if (!nodes.length) return empty('No graph for this fact.');
    const surfaceLayer = nodes.some((n) => n.type === 'surface')
      ? Math.max(...nodes.filter((n) => n.type === 'surface').map((n) => n.layer))
      : null;
    const layers = [...new Set(nodes.map((n) => n.layer))].sort((a, b) => a - b);
    const colW = 180;
    const boxW = 156;
    const boxH = 46;
    const rowH = 58;
    const tall = Math.max(...layers.map((l) => nodes.filter((n) => n.layer === l).length));
    const more = graph.overflow > 0 || graph.deeper;
    const width = 16 + layers.length * colW;
    const height = 32 + tall * rowH + (more ? 26 : 4);
    const pos = new Map();
    layers.forEach((l, i) => {
      nodes
        .filter((n) => n.layer === l)
        .forEach((n, j) => pos.set(n.id, { x: 8 + i * colW, y: 26 + j * rowH }));
    });
    const deps = graph.edges.filter((e) => e.kind === 'depends_on').length;
    const cites = graph.edges.length - deps;
    const where = (n) => (n.type === 'surface' ? 'Cited by' : columnName(n.layer, null));
    const moreText =
      graph.overflow > 0
        ? `+${graph.overflow} more; run brain trace ${graph.id}`
        : `More beyond 3 links; run brain trace ${graph.id}`;
    return figure(
      {
        title: `What ${graph.id} depends on and what depends on it`,
        desc: `${nodes.length} record(s), ${deps} depends_on link(s) drawn solid, ${cites} cites link(s) drawn dashed.${more ? ` ${moreText}.` : ''}`,
        width,
        height,
        head: ['Id', 'Title', 'Position', 'State', 'Links'],
        rows: nodes.map((n) => [
          htmlLink(n.id, n.id),
          n.title,
          where(n),
          n.badge,
          graph.edges
            .filter((e) => e.to === n.id)
            .map((e) => `${e.kind === 'cites' ? 'cites' : 'depends on'} ${e.from}`)
            .join(', ') || 'None',
        ]),
      },
      (svg, id) => {
        add(
          svg,
          sv(
            'defs',
            {},
            sv(
              'marker',
              {
                id: `${id}-arrow`,
                viewBox: '0 0 10 10',
                refX: 10,
                refY: 5,
                markerWidth: 7,
                markerHeight: 7,
                orient: 'auto-start-reverse',
              },
              sv('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'chart-arrow' }),
            ),
          ),
        );
        layers.forEach((l, i) => {
          const name = l === surfaceLayer ? 'Cited by' : columnName(l, null);
          add(svg, sv('text', { x: 8 + i * colW, y: 14, class: 'chart-small' }, name));
        });
        for (const e of graph.edges) {
          const a = pos.get(e.from);
          const b = pos.get(e.to);
          if (!a || !b) continue;
          add(
            svg,
            sv('line', {
              x1: a.x + boxW,
              y1: a.y + boxH / 2,
              x2: b.x,
              y2: b.y + boxH / 2,
              class:
                e.kind === 'cites' ? 'chart-edge chart-edge-cites' : 'chart-edge chart-edge-dep',
              'stroke-dasharray': e.kind === 'cites' ? '6 4' : undefined,
              'marker-end': `url(#${id}-arrow)`,
            }),
          );
        }
        for (const n of nodes) {
          const p = pos.get(n.id);
          const box = [
            sv('title', {}, `${n.id} ${n.title}: ${n.badge}`),
            sv('rect', {
              x: p.x,
              y: p.y,
              width: boxW,
              height: boxH,
              rx: n.type === 'surface' ? 12 : 3,
              class: `chart-box${n.id === graph.id ? ' chart-self' : ''}`,
            }),
            sv('text', { x: p.x + 6, y: p.y + 16, class: 'chart-label' }, `${n.id} ${n.badge}`),
            sv('text', { x: p.x + 6, y: p.y + 34, class: 'chart-small' }, short(n.title, 24)),
          ];
          add(
            svg,
            n.type === 'missing'
              ? sv('g', { class: 'chart-node chart-badge-missing' }, box)
              : recordLink(
                  n.id,
                  `chart-node chart-badge-${n.badge.split(' ')[0].toLowerCase()}`,
                  box,
                ),
          );
        }
        if (more) {
          add(svg, sv('text', { x: 8, y: height - 8, class: 'chart-label chart-more' }, moreText));
        }
      },
    );
  }

  root.BrainCharts = { goalTimeline, projectBars, stepStrip, freshnessMap, dependencyGraph };
})(typeof window !== 'undefined' ? window : globalThis);
