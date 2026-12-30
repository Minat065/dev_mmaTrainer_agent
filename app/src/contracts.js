/**
 * The contracts between the coach (skills), the athlete (records, decisions), and the app.
 * docs/DOMAIN.md section 5. Checked at the boundary; trusted inside.
 */

/** The input has the wrong shape. The caller's mistake, not a state conflict. */
export class ContractError extends Error {
  /** @param {string[]} errors */
  constructor(subject, errors) {
    super(`${subject}の形が正しくありません:\n  ${errors.join('\n  ')}`);
    this.errors = errors;
  }
}

export const GATE_STATES = ['未判定', '通過', '縮小'];
export const ITEM_KINDS = ['起床', '食事', '練習', '水分', '就寝'];
export const CONDITIONS = ['問題なし', '関節の警告', '症状あり'];
export const SYMPTOM_TRENDS = ['改善', '同じ', '悪化', '新規'];
export const CONFIRMED_TRAININGS = ['予定どおり', '変更', 'なし'];
export const FOODS = ['献立どおり', '差分あり'];
export const FATIGUES = ['軽い', '普通', '重い'];
export const DEVIATION_KINDS = ['仕事で埋まった日', '回復日'];
export const LIST_STATUSES = ['下書き', '修正済み', '確定', '保留'];
export const LIST_GROUPS = ['主食', 'たんぱく源', '補助食品', '飲料', '野菜'];
export const DECISION_STATES = ['未決', '同意', '変更要求'];
export const RECORD_KINDS = ['morning', 'evening', 'strength', 'deviation'];

export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const WEEK_ID = /^\d{4}-W\d{2}$/;
const CLOCK = /^(\d{2}:\d{2})?$/;

// A shape is { type, ...constraints }. `optional` fields may be absent; `nullable` values may be null.
const str = (extra = {}) => ({ type: 'string', ...extra });
const num = (extra = {}) => ({ type: 'number', ...extra });
const bool = () => ({ type: 'boolean' });
const arr = (items, extra = {}) => ({ type: 'array', items, ...extra });
const obj = (fields, extra = {}) => ({ type: 'object', fields, ...extra });

function check(value, shape, path, errors) {
  if (value === null) {
    if (!shape.nullable) errors.push(`${path}: null は許されない`);
    return;
  }
  if (value === undefined) {
    errors.push(`${path}: 必須`);
    return;
  }
  switch (shape.type) {
    case 'string':
      if (typeof value !== 'string') return errors.push(`${path}: 文字列が要る`);
      if (shape.enum && !shape.enum.includes(value)) errors.push(`${path}: ${shape.enum.join(' / ')} のどれかが要る（${value}）`);
      if (shape.pattern && !shape.pattern.test(value)) errors.push(`${path}: 形式が違う（${value}）`);
      if (shape.nonEmpty && value.trim() === '') errors.push(`${path}: 空にできない`);
      return;
    case 'number':
      if (typeof value !== 'number' || Number.isNaN(value)) return errors.push(`${path}: 数値が要る`);
      if (shape.min !== undefined && value < shape.min) errors.push(`${path}: ${shape.min} 以上が要る`);
      return;
    case 'boolean':
      if (typeof value !== 'boolean') errors.push(`${path}: true か false が要る`);
      return;
    case 'array':
      if (!Array.isArray(value)) return errors.push(`${path}: 配列が要る`);
      if (shape.nonEmpty && value.length === 0) errors.push(`${path}: 1 件以上が要る`);
      value.forEach((item, i) => check(item, shape.items, `${path}[${i}]`, errors));
      return;
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value)) return errors.push(`${path}: オブジェクトが要る`);
      for (const [name, field] of Object.entries(shape.fields)) {
        if (value[name] === undefined && field.optional) continue;
        check(value[name], field, `${path}.${name}`, errors);
      }
      return;
    }
    default:
      throw new Error(`unknown shape ${shape.type}`);
  }
}

const SET = obj({
  exercise: str({ nonEmpty: true }),
  weightKg: num({ nullable: true, min: 0 }),
  sets: num({ min: 1 }),
  reps: num({ nullable: true, min: 1 }),
  rest: str(),
  unmeasured: bool(),
});

const ITEM = obj({
  id: str({ nonEmpty: true }),
  time: str({ pattern: CLOCK }),
  kind: str({ enum: ITEM_KINDS }),
  text: str({ optional: true }),
  amount: str({ optional: true }),
  fromStock: { ...bool(), optional: true },
  sets: arr(SET, { optional: true }),
});

export const PLAN = obj({
  producedAt: str({ nonEmpty: true }),
  basis: obj({ week: str({ pattern: WEEK_ID }), fromLastConfirmed: bool() }),
  gate: obj({ state: str({ enum: GATE_STATES }), reason: str() }),
  reduction: obj({ cost: str({ nonEmpty: true }), alternative: str({ nonEmpty: true }), returnCriteria: str({ nonEmpty: true }) }, { nullable: true }),
  items: arr(ITEM, { nonEmpty: true }),
});

/** Rules that a shape alone cannot say. docs/DOMAIN.md 4.2 (Day invariants). */
function planRules(plan, errors) {
  if (plan.gate.state === '縮小' && !plan.reduction) errors.push('gate.state が 縮小 なら reduction（コスト、代替案、復帰基準）が要る');
  const ids = new Set();
  plan.items.forEach((item, i) => {
    const at = `items[${i}]`;
    if (ids.has(item.id)) errors.push(`${at}.id: 重複（${item.id}）`);
    ids.add(item.id);
    if (item.kind === '食事' && !(item.text && item.amount)) errors.push(`${at}: 食事には text と amount が要る`);
    if (item.kind === '水分' && !item.amount) errors.push(`${at}: 水分には amount が要る`);
    if (item.kind === '練習') {
      if (!item.sets?.length) errors.push(`${at}: 練習には sets が 1 件以上要る`);
      item.sets?.forEach((s, k) => {
        if (s.unmeasured && s.weightKg !== null) errors.push(`${at}.sets[${k}]: 未測定の種目に重量を書かない`);
        if (!s.unmeasured && (s.weightKg === null || s.reps === null)) errors.push(`${at}.sets[${k}]: 測定済みの種目には weightKg と reps が要る`);
      });
    }
  });
}

export const MORNING = obj({
  sleepHours: num({ nullable: true, min: 0 }),
  weightKg: num({ nullable: true, min: 0 }),
  restingHr: num({ nullable: true, min: 0 }),
  condition: str({ enum: CONDITIONS }),
  conditionNote: str({ optional: true }),
  symptomTrend: str({ enum: SYMPTOM_TRENDS, nullable: true, optional: true }),
  confirmedTraining: str({ enum: CONFIRMED_TRAININGS }),
  trainingNote: str({ optional: true }),
});

function morningRules(morning, errors) {
  if (morning.condition !== '問題なし' && !morning.symptomTrend) {
    errors.push('condition が 問題なし でないなら symptomTrend（改善 / 同じ / 悪化 / 新規）が要る');
  }
}

export const EVENING = obj({
  done: arr(str({ nonEmpty: true })),
  notDone: arr(str({ nonEmpty: true })),
  food: str({ enum: FOODS }),
  foodNote: str({ optional: true }),
  fatigue: str({ enum: FATIGUES }),
  bedtime: str({ pattern: CLOCK }),
  note: str({ optional: true }),
});

export const STRENGTH_ENTRY = obj({
  exercise: str({ nonEmpty: true }),
  weightKg: num({ min: 0 }),
  reps: arr(num({ min: 0 }), { nonEmpty: true }),
  feel: str({ optional: true }),
});

export const DEVIATION = obj({ kind: str({ enum: DEVIATION_KINDS }), reason: str() });

export const WEEK = obj({
  week: str({ pattern: WEEK_ID }),
  menu: arr(obj({ day: str({ nonEmpty: true }), text: str(), provided: bool() })),
  list: obj({
    status: str({ enum: LIST_STATUSES }),
    heldOn: str({ pattern: DATE, nullable: true, optional: true }),
    items: arr(obj({ group: str({ enum: LIST_GROUPS }), item: str({ nonEmpty: true }), quantity: str({ nonEmpty: true }), bought: bool() })),
  }),
  decisions: arr(obj({
    id: str({ nonEmpty: true }),
    question: str({ nonEmpty: true }),
    detail: { type: 'object', fields: {}, optional: true },
    state: str({ enum: DECISION_STATES }),
    answer: str(),
    answeredAt: str({ nullable: true }),
  })),
});

function weekRules(week, errors) {
  if (week.list.status === '保留' && !week.list.heldOn) errors.push('list.status が 保留 なら heldOn が要る');
  const ids = new Set();
  week.decisions.forEach((d, i) => {
    if (ids.has(d.id)) errors.push(`decisions[${i}].id: 重複（${d.id}）`);
    ids.add(d.id);
  });
}

/**
 * What the coach (skill) returns for a week: the parts the athlete acts on, without the
 * fields the app owns (bought marks, answers). 確定 is not a status the coach may write;
 * only the athlete's agreement sets it (docs/DOMAIN.md 5.2).
 */
export const WEEK_DRAFT = obj({
  week: str({ pattern: WEEK_ID }),
  menu: arr(obj({ day: str({ nonEmpty: true }), text: str(), provided: bool() })),
  list: obj({
    status: str({ enum: LIST_STATUSES.filter((s) => s !== '確定') }),
    heldOn: str({ pattern: DATE, nullable: true, optional: true }),
    items: arr(obj({ group: str({ enum: LIST_GROUPS }), item: str({ nonEmpty: true }), quantity: str({ nonEmpty: true }), bought: { ...bool(), optional: true } })),
  }),
  decisions: arr(obj({
    id: str({ nonEmpty: true }),
    question: str({ nonEmpty: true }),
    detail: { type: 'object', fields: {}, optional: true },
    state: str({ enum: DECISION_STATES, optional: true }),
    answer: str({ optional: true }),
    answeredAt: str({ nullable: true, optional: true }),
  })),
});

/** @returns {string[]} empty when the value fits */
export function violations(subject, value) {
  const { shape, rules } = CONTRACTS[subject];
  const errors = [];
  check(value, shape, subject, errors);
  // The rules assume the shape. When the shape is broken they may throw; the shape errors already explain.
  try {
    rules?.(value, errors);
  } catch {
    if (errors.length === 0) throw new Error(`${subject} の規則の検査に失敗`);
  }
  return errors;
}

/** Throws ContractError. Returns the value unchanged, for chaining. */
export function assertContract(subject, value) {
  const errors = violations(subject, value);
  if (errors.length) throw new ContractError(LABELS[subject], errors);
  return value;
}

const CONTRACTS = {
  plan: { shape: PLAN, rules: planRules },
  morning: { shape: MORNING, rules: morningRules },
  evening: { shape: EVENING },
  strength: { shape: arr(STRENGTH_ENTRY, { nonEmpty: true }) },
  deviation: { shape: DEVIATION },
  week: { shape: WEEK, rules: weekRules },
  weekDraft: { shape: WEEK_DRAFT, rules: weekRules },
};

const LABELS = {
  plan: '今日の計画',
  morning: '朝の記録',
  evening: '夕の記録',
  strength: '筋力ログ',
  deviation: '逸脱の記録',
  week: '週',
  weekDraft: '週の下書き',
};

/**
 * The JSON in a coach's reply. The reply is the whole JSON, or holds it in a fenced block, or
 * surrounds it with prose. Null when there is no JSON object.
 * @returns {object | null}
 */
export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*\n([\s\S]*?)\n\s*```/);
  const candidates = [text, fenced?.[1], text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      // the next candidate may parse
    }
  }
  return null;
}
