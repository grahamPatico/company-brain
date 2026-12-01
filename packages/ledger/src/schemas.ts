import { z } from 'zod';

/** One row of the record type table: type name, id prefix and ledger folder. */
export interface RecordTypeInfo {
  readonly type: RecordType;
  readonly prefix: string;
  readonly folder: string;
  /** Status given to a new record when none is set. */
  readonly defaultStatus: string;
  readonly statuses: readonly string[];
}

export const RECORD_TYPES = [
  'goal',
  'work_item',
  'spec',
  'decision',
  'fact',
  'review',
  'miss',
  'surface',
] as const;

export type RecordType = (typeof RECORD_TYPES)[number];

export const GOAL_STATUSES = ['active', 'done', 'stopped'] as const;
export const WORK_ITEM_STATUSES = [
  'triage',
  'proposed',
  'ready',
  'active',
  'blocked',
  'done',
  'stopped',
] as const;
export const SPEC_STATUSES = ['draft', 'approved', 'superseded'] as const;
export const DECISION_STATUSES = ['proposed', 'accepted', 'superseded'] as const;
export const FACT_STATUSES = ['current', 'retired'] as const;
/** `prepared` is written by `brain review` and is live; a person sets `held` (SPEC-0017, REQ-275). */
export const REVIEW_STATUSES = ['held', 'prepared'] as const;
export const MISS_STATUSES = ['open', 'closed'] as const;
export const SURFACE_STATUSES = ['active', 'retired'] as const;

/** Statuses that end a record's life. Every other status is live and needs a present owner. */
export const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'done',
  'stopped',
  'superseded',
  'retired',
  'held',
  'closed',
]);

/** `milestone` is a dated checkpoint on a goal (SPEC-0026, REQ-480). */
export const WORK_ITEM_KINDS = [
  'project',
  'task',
  'ticket',
  'inquiry',
  'routine',
  'milestone',
] as const;
/** How often a routine repeats (SPEC-0010). */
export const ROUTINE_EVERY = ['day', 'week', 'month'] as const;
export const RISK_CLASSES = ['low', 'standard', 'outward'] as const;
export const EVIDENCE_GRADES = [
  'tested',
  'measured',
  'own_account',
  'worked_out',
  'unverified',
] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True when `value` is a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const isoDate = z
  .string()
  .refine(isIsoDate, { error: 'must be a date written as YYYY-MM-DD' });

/** A GitHub-style handle: letters, digits and single hyphens, at most 39 characters. */
export const handle = z
  .string()
  .min(1, { error: 'must not be empty' })
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/, {
    error: 'must be a handle (letters, digits and single hyphens)',
  });

/** A role name: lowercase letters, digits and single hyphens. */
export const ROLE_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const roleName = z.string().regex(ROLE_NAME_RE, {
  error: 'must be a role name (lowercase letters, digits and single hyphens)',
});

/** The prefix that marks an owner or checker as a role rather than a person. */
export const ROLE_PREFIX = 'role:';

/**
 * The reserved checker value of checker mode (SPEC-0018, REQ-290): recorded proof stands in for a
 * second person. It is not a person and not a role, so it is never valid as an owner.
 */
export const PROOF_CHECKER = 'proof';

/** An owner or checker: a person's handle, or `role:<name>` for a role held by one person. */
export const ownerRef = z
  .string()
  .refine(
    (value) =>
      value.startsWith(ROLE_PREFIX)
        ? ROLE_NAME_RE.test(value.slice(ROLE_PREFIX.length))
        : handle.safeParse(value).success,
    { error: 'must be a handle or role:<name>' },
  );

export function idPattern(prefix: string): RegExp {
  return new RegExp(`^${prefix}-\\d{4,}$`);
}

const idOf = (prefix: string) =>
  z.string().regex(idPattern(prefix), { error: `must be an id like ${prefix}-0001` });

export const nonEmpty = z.string().trim().min(1, { error: 'must not be empty' });

const common = {
  title: nonEmpty,
  owner: ownerRef,
  created: isoDate,
  updated: isoDate,
};

export const goalSchema = z.strictObject({
  id: idOf('GOAL'),
  type: z.literal('goal'),
  ...common,
  status: z.enum(GOAL_STATUSES),
  metric: nonEmpty,
  target_date: isoDate,
  review_date: isoDate,
});

export const budgetSchema = z.strictObject({
  max_wall_clock_minutes: z.number().positive(),
  max_cost_usd: z.number().nonnegative(),
});

export const workItemSchema = z
  .strictObject({
    id: idOf('WI'),
    type: z.literal('work_item'),
    ...common,
    status: z.enum(WORK_ITEM_STATUSES),
    kind: z.enum(WORK_ITEM_KINDS),
    next_action: nonEmpty,
    due: isoDate,
    risk_class: z.enum(RISK_CLASSES),
    checker: ownerRef,
    goal: idOf('GOAL').optional(),
    parent: idOf('WI').optional(),
    spec: idOf('SPEC').optional(),
    exit: nonEmpty.optional(),
    review_date: isoDate.optional(),
    budget: budgetSchema.optional(),
    /** The day this item is on its owner's agenda (SPEC-0010). */
    planned_for: isoDate.optional(),
    estimate_minutes: z.number().int().positive().optional(),
    /** When and where it will be done, written as a plan ("after standup, at my desk"). */
    when: nonEmpty.optional(),
    /** A triage item stays out of view until this date. */
    snoozed_until: isoDate.optional(),
    /** A routine repeats this often; its due date is the next occurrence. */
    every: z.enum(ROUTINE_EVERY).optional(),
    /** How a step is checked: a command to run or an outcome to observe (SPEC-0011). */
    done_test: nonEmpty.optional(),
    /** The order of a step under its parent project; steps that share a number run together. */
    step: z.number().int().positive().optional(),
    /** The accepted decision that let this step join its project after the spec was approved (SPEC-0016). */
    scope_decision: idOf('DEC').optional(),
  })
  .superRefine((item, ctx) => {
    if (item.kind === 'routine' && item.every === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['every'],
        message: 'is required when kind is routine',
      });
    }
    if (item.every !== undefined && item.kind !== 'routine') {
      ctx.addIssue({ code: 'custom', path: ['every'], message: 'is only for kind routine' });
    }
    if (item.kind === 'milestone') {
      // A milestone checks a goal (SPEC-0026, REQ-480); G2 does not apply to it.
      for (const field of ['goal', 'done_test'] as const) {
        if (item[field] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: 'is required when kind is milestone',
          });
        }
      }
    }
    if (item.kind === 'project') {
      if (item.exit === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['exit'],
          message: 'is required when kind is project',
        });
      }
      if (item.review_date === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['review_date'],
          message: 'is required when kind is project',
        });
      }
    }
  });

export const specSchema = z
  .strictObject({
    id: idOf('SPEC'),
    type: z.literal('spec'),
    ...common,
    status: z.enum(SPEC_STATUSES),
    work_item: idOf('WI'),
    /** The day a person approved the spec; written by that person, never by an agent (SPEC-0016). */
    approved_on: isoDate.optional(),
    in_order_to: nonEmpty,
    done_test: nonEmpty,
  })
  .superRefine((spec, ctx) => {
    if (spec.approved_on !== undefined && spec.status === 'draft') {
      ctx.addIssue({
        code: 'custom',
        path: ['approved_on'],
        message: 'is only for a spec that is approved or superseded, not a draft',
      });
    }
  });

/** What a fact states, which sets its default freshness limit (SPEC-0016). */
export const FACT_SUBJECTS = ['price', 'lead_time', 'product_spec', 'other'] as const;

/** Days a fact or surface stays fresh, overriding the default (SPEC-0016). */
const freshDays = z
  .number()
  .int({ error: 'must be a whole number of days' })
  .min(1, { error: 'must be at least 1' })
  .max(365, { error: 'must be at most 365' });

/** The longest fact `value` (SPEC-0020, REQ-329). */
export const FACT_VALUE_MAX_CHARS = 200;

/** True when text is already one line: no control or line-break characters, no outer spaces. */
function isOneLine(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text) && text.trim() === text;
}

const factValue = z
  .string()
  .refine(isOneLine, { error: 'must be one line with no control characters' })
  .refine((v) => v.length >= 1 && v.length <= FACT_VALUE_MAX_CHARS, {
    error: `must be 1 to ${String(FACT_VALUE_MAX_CHARS)} characters`,
  });

/**
 * A path a rendered surface names for its template or output (SPEC-0020, REQ-330): letters,
 * digits, `.`, `_`, `/` and `-`, ending in `.md`, with no `..` part and no leading `/` or `.`.
 */
export const RENDER_PATH_RE = /^[A-Za-z0-9._/-]+\.md$/;

/** Why a template or output path is refused, or undefined when it is fine (REQ-330). */
export function renderPathProblem(path: string, field: 'template' | 'output'): string | undefined {
  if (!RENDER_PATH_RE.test(path)) {
    return 'must be a relative path of letters, digits, ".", "_", "/" and "-" ending in .md';
  }
  if (path.startsWith('/') || path.startsWith('.')) return 'must not start with "/" or "."';
  const parts = path.split('/');
  if (parts.includes('..')) return 'must not have a ".." part';
  if (field === 'output' && (parts[0] === '.git' || parts[0] === 'node_modules')) {
    return 'must not start in .git or node_modules';
  }
  return undefined;
}

export const decisionSchema = z.strictObject({
  id: idOf('DEC'),
  type: z.literal('decision'),
  ...common,
  status: z.enum(DECISION_STATUSES),
  decided_by: handle,
  date: isoDate,
  supersedes: idOf('DEC').optional(),
  /**
   * What gate change this decision is (SPEC-0018, REQ-288). Only `checker_mode` exists: a ledger's
   * checker mode counts as on only when it names an accepted decision that carries this field.
   */
  gate_change: z.literal('checker_mode').optional(),
});

/** The longest `ref` of a source hop, and the longest `note` (SPEC-0024, REQ-450). */
export const SOURCE_REF_MAX_CHARS = 200;
export const SOURCE_NOTE_MAX_CHARS = 120;
/** At most this many source entries, and this many facts in `depends_on` (REQ-450, REQ-451). */
export const SOURCES_MAX = 5;
export const DEPENDS_ON_MAX = 20;

const oneLineText = (max: number) =>
  z
    .string()
    .refine(isOneLine, { error: 'must be one line with no control characters' })
    .refine((v) => v.length >= 1 && v.length <= max, {
      error: `must be 1 to ${String(max)} characters`,
    });

const hopFields = {
  ref: oneLineText(SOURCE_REF_MAX_CHARS),
  date: isoDate.optional(),
  note: oneLineText(SOURCE_NOTE_MAX_CHARS).optional(),
};

/**
 * One hop of a fact's source chain (SPEC-0024, REQ-450), unrolled to three levels so a fourth is
 * refused with a plain message. A `ref` is text only: nothing ever opens or fetches it.
 */
const sourceHopDeepest = z.strictObject({
  ...hopFields,
  via: z
    .never({ error: 'a source chain goes at most 3 levels deep (source, sub source, deeper)' })
    .optional(),
});
const sourceHopMiddle = z.strictObject({ ...hopFields, via: sourceHopDeepest.optional() });
export const sourceHop = z.strictObject({ ...hopFields, via: sourceHopMiddle.optional() });

export interface SourceHop {
  ref: string;
  date?: string;
  note?: string;
  via?: SourceHop;
}

export const factSchema = z
  .strictObject({
    id: idOf('FACT'),
    type: z.literal('fact'),
    ...common,
    status: z.enum(FACT_STATUSES),
    source: nonEmpty,
    source_date: isoDate,
    grade: z.enum(EVIDENCE_GRADES),
    subject: z.enum(FACT_SUBJECTS).optional(),
    /** The day a person last confirmed the fact still holds (`brain verify`); `updated` stays put. */
    verified: isoDate.optional(),
    fresh_days: freshDays.optional(),
    /**
     * The short form of the claim, such as `$1,200` or `8 weeks` (SPEC-0020, REQ-329). Templates
     * place it with `{{FACT-0001.value}}`, and `brain scan` looks for its old values.
     */
    value: factValue.optional(),
    /** Where the claim came from, hop by hop (SPEC-0024, REQ-450). `source` stays the summary. */
    sources: z
      .array(sourceHop)
      .min(1, { error: 'must list at least one source, or be left out' })
      .max(SOURCES_MAX, { error: `must list at most ${String(SOURCES_MAX)} sources` })
      .optional(),
    /** The facts this fact relies on (SPEC-0024, REQ-451); a change to one of them is gate G7. */
    depends_on: z
      .array(idOf('FACT'))
      .min(1, { error: 'must list at least one fact, or be left out' })
      .max(DEPENDS_ON_MAX, { error: `must list at most ${String(DEPENDS_ON_MAX)} facts` })
      .optional(),
  })
  .superRefine((fact, ctx) => {
    const seen = new Set<string>();
    for (const [i, dep] of (fact.depends_on ?? []).entries()) {
      if (dep === fact.id) {
        ctx.addIssue({
          code: 'custom',
          path: ['depends_on', i],
          message: 'must not list the fact itself',
        });
      } else if (seen.has(dep)) {
        ctx.addIssue({ code: 'custom', path: ['depends_on', i], message: `lists ${dep} twice` });
      }
      seen.add(dep);
    }
  });

const anyId = z
  .string()
  .regex(/^(GOAL|WI|SPEC|DEC|FACT|REV|MISS|SURF)-\d{4,}$/, { error: 'must be a record id' });

export const reviewSchema = z.strictObject({
  id: idOf('REV'),
  type: z.literal('review'),
  ...common,
  status: z.enum(REVIEW_STATUSES),
  date: isoDate,
  attendees: z.array(handle),
  /** The person who runs the review when the owner cannot (SPEC-0017, REQ-275). */
  successor: handle.optional(),
  closed: z.array(anyId),
});

export const missSchema = z.strictObject({
  id: idOf('MISS'),
  type: z.literal('miss'),
  ...common,
  status: z.enum(MISS_STATUSES),
  what_happened: nonEmpty,
  rule_change: nonEmpty.optional(),
  repeat_of: idOf('MISS').optional(),
  check: z
    .string()
    .regex(/^(gate|ci|test|form): \S/, {
      error: 'must be "<kind>: <where>" with kind gate, ci, test or form',
    })
    .optional(),
});

export const surfaceSchema = z
  .strictObject({
    id: idOf('SURF'),
    type: z.literal('surface'),
    ...common,
    status: z.enum(SURFACE_STATUSES),
    location: nonEmpty,
    cites: z.array(idOf('FACT')).min(1, { error: 'must cite at least one fact' }),
    verified: isoDate,
    fresh_days: freshDays.optional(),
    /** The template in `<ledger>/templates/` this surface is rendered from (SPEC-0020, REQ-330). */
    template: z.string().optional(),
    /** Where `brain render` writes it, relative to the folder that holds the ledger folder. */
    output: z.string().optional(),
    /** The day `brain render` last wrote it. Never a person's check: that is `verified`. */
    rendered: isoDate.optional(),
  })
  .superRefine((surface, ctx) => {
    for (const field of ['template', 'output'] as const) {
      const value = surface[field];
      if (value === undefined) continue;
      const problem = renderPathProblem(value, field);
      if (problem !== undefined) ctx.addIssue({ code: 'custom', path: [field], message: problem });
    }
    if ((surface.template === undefined) !== (surface.output === undefined)) {
      const missing = surface.template === undefined ? 'template' : 'output';
      ctx.addIssue({
        code: 'custom',
        path: [missing],
        message: 'is required when template or output is set; they come together',
      });
    }
    if (surface.rendered !== undefined && surface.template === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['rendered'],
        message: 'is only for a surface with a template and an output',
      });
    }
  });

export type Goal = z.infer<typeof goalSchema>;
export type WorkItem = z.infer<typeof workItemSchema>;
export type Spec = z.infer<typeof specSchema>;
export type Decision = z.infer<typeof decisionSchema>;
export type Fact = z.infer<typeof factSchema>;
export type Review = z.infer<typeof reviewSchema>;
export type Miss = z.infer<typeof missSchema>;
export type Surface = z.infer<typeof surfaceSchema>;
export type RecordData = Goal | WorkItem | Spec | Decision | Fact | Review | Miss | Surface;

export const SCHEMAS = {
  goal: goalSchema,
  work_item: workItemSchema,
  spec: specSchema,
  decision: decisionSchema,
  fact: factSchema,
  review: reviewSchema,
  miss: missSchema,
  surface: surfaceSchema,
} as const satisfies Record<RecordType, z.ZodType>;

export const TYPE_INFO: Readonly<Record<RecordType, RecordTypeInfo>> = {
  goal: {
    type: 'goal',
    prefix: 'GOAL',
    folder: 'goals',
    defaultStatus: 'active',
    statuses: GOAL_STATUSES,
  },
  work_item: {
    type: 'work_item',
    prefix: 'WI',
    folder: 'work',
    defaultStatus: 'proposed',
    statuses: WORK_ITEM_STATUSES,
  },
  spec: {
    type: 'spec',
    prefix: 'SPEC',
    folder: 'specs',
    defaultStatus: 'draft',
    statuses: SPEC_STATUSES,
  },
  decision: {
    type: 'decision',
    prefix: 'DEC',
    folder: 'decisions',
    defaultStatus: 'proposed',
    statuses: DECISION_STATUSES,
  },
  fact: {
    type: 'fact',
    prefix: 'FACT',
    folder: 'facts',
    defaultStatus: 'current',
    statuses: FACT_STATUSES,
  },
  review: {
    type: 'review',
    prefix: 'REV',
    folder: 'reviews',
    defaultStatus: 'held',
    statuses: REVIEW_STATUSES,
  },
  miss: {
    type: 'miss',
    prefix: 'MISS',
    folder: 'misses',
    defaultStatus: 'open',
    statuses: MISS_STATUSES,
  },
  surface: {
    type: 'surface',
    prefix: 'SURF',
    folder: 'surfaces',
    defaultStatus: 'active',
    statuses: SURFACE_STATUSES,
  },
};

export function isRecordType(value: unknown): value is RecordType {
  return typeof value === 'string' && (RECORD_TYPES as readonly string[]).includes(value);
}

/** Look up the record type for an id prefix such as `WI`. */
export function typeForPrefix(prefix: string): RecordType | undefined {
  return RECORD_TYPES.find((t) => TYPE_INFO[t].prefix === prefix);
}

/** Field order used when writing a record, so files stay stable under review. */
export const FIELD_ORDER: readonly string[] = [
  'id',
  'type',
  'title',
  'owner',
  'status',
  'kind',
  'created',
  'updated',
  'goal',
  'parent',
  'step',
  'spec',
  'scope_decision',
  'work_item',
  'approved_on',
  'metric',
  'target_date',
  'next_action',
  'due',
  'risk_class',
  'checker',
  'exit',
  'review_date',
  'budget',
  'in_order_to',
  'done_test',
  'decided_by',
  'date',
  'supersedes',
  'gate_change',
  'source',
  'source_date',
  'sources',
  'grade',
  'subject',
  'value',
  'depends_on',
  'attendees',
  'successor',
  'closed',
  'what_happened',
  'rule_change',
  'repeat_of',
  'check',
  'location',
  'cites',
  'template',
  'output',
  'verified',
  'rendered',
  'fresh_days',
];

export interface FieldIssue {
  path: string;
  message: string;
}

/** Validate front matter against the schema for its `type`. */
export function validateRecordData(
  data: unknown,
): { ok: true; data: RecordData } | { ok: false; issues: FieldIssue[] } {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, issues: [{ path: '', message: 'front matter must be a mapping' }] };
  }
  const type = (data as Record<string, unknown>).type;
  if (!isRecordType(type)) {
    return {
      ok: false,
      issues: [{ path: 'type', message: `must be one of ${RECORD_TYPES.join(', ')}` }],
    };
  }
  const result = SCHEMAS[type].safeParse(data);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  };
}
