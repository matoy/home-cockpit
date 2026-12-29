import type {
  AutomationAction,
  AutomationActionCategory,
  AutomationCondition,
  AutomationConditionCategory,
  AutomationEffectiveTime,
  AutomationMatchType,
  AutomationRecord,
  AutomationRuleType,
} from '@/types';

export interface TuyaAutomationsResult {
  automations: AutomationRecord[];
  warning?: string;
}

function formatPropertyValue(v: unknown): string {
  return typeof v === 'boolean' ? (v ? 'ON' : 'OFF') : String(v);
}

function formatPropertyPairs(props: Record<string, unknown>): string {
  const entries = Object.entries(props);
  if (entries.length === 0) return 'Action exécutée';

  if (typeof props.function_code === 'string' && 'function_value' in props) {
    const primary = `${props.function_code}: ${formatPropertyValue(props.function_value)}`;
    const extras = entries
      .filter(([k]) => k !== 'function_code' && k !== 'function_value')
      .map(([k, v]) => `${k}: ${formatPropertyValue(v)}`);
    return [primary, ...extras].join(', ');
  }

  return entries.map(([k, v]) => `${k}: ${formatPropertyValue(v)}`).join(', ');
}

function parseRuleEnabled(raw: Record<string, unknown>): boolean {
  if (typeof raw.enabled === 'boolean') return raw.enabled;
  if (typeof raw.status === 'boolean') return raw.status;
  if (typeof raw.status === 'number') return raw.status !== 0;
  if (typeof raw.status === 'string') {
    const s = raw.status.trim().toLowerCase();
    if (['disable', 'disabled', 'false', '0', 'off', 'inactive'].includes(s)) return false;
    if (['enable', 'enabled', 'true', '1', 'on', 'active'].includes(s)) return true;
  }
  return true;
}

function normalizeCondition(raw: Record<string, unknown>): AutomationCondition {
  const entityType = raw.entity_type;
  const entityTypeLower = typeof entityType === 'string' ? entityType.trim().toLowerCase() : '';
  const display = (raw.display ?? raw.rule ?? {}) as Record<string, unknown>;
  const firstExpr: Record<string, unknown> = Array.isArray(raw.expr)
    ? ((raw.expr[0] as Record<string, unknown> | undefined) ?? {})
    : raw.expr && typeof raw.expr === 'object'
      ? (raw.expr as Record<string, unknown>)
      : {};

  const code =
    (typeof firstExpr.status_code === 'string' ? firstExpr.status_code : null) ??
    (typeof firstExpr.code === 'string' ? firstExpr.code : null) ??
    (typeof firstExpr.weather_code === 'string' ? firstExpr.weather_code : null) ??
    (typeof display.code === 'string' ? display.code : null) ??
    (typeof raw.cond_type === 'string' ? raw.cond_type : null);

  const operator =
    (typeof firstExpr.comparator === 'string' ? firstExpr.comparator : null) ??
    (typeof firstExpr.operator === 'string' ? firstExpr.operator : null) ??
    (typeof display.operator === 'string' ? display.operator : null) ??
    null;

  const rawVal =
    firstExpr.status_value ??
    firstExpr.value ??
    firstExpr.weather_value ??
    firstExpr.time ??
    display.value ??
    display.time ??
    null;
  const value: string | number | boolean | null =
    typeof rawVal === 'string' || typeof rawVal === 'number' || typeof rawVal === 'boolean'
      ? rawVal
      : rawVal !== null && rawVal !== undefined
        ? JSON.stringify(rawVal)
        : null;

  const entityIdRaw = raw.dev_id ?? raw.entity_id;
  const entityId =
    entityIdRaw !== undefined && entityIdRaw !== null && String(entityIdRaw).trim()
      ? String(entityIdRaw).trim()
      : null;
  const entityName = typeof raw.entity_name === 'string' ? raw.entity_name.trim() : null;

  let category: AutomationConditionCategory = 'other';
  if (
    entityType === 4 ||
    entityType === 6 ||
    entityTypeLower === 'timer' ||
    entityTypeLower === 'time' ||
    entityTypeLower === 'schedule' ||
    code === 'timer' ||
    code === 'time' ||
    typeof firstExpr.time === 'string' ||
    typeof display.time === 'string'
  ) {
    category = 'timer';
  } else if (
    entityType === 3 ||
    entityType === 10 ||
    entityTypeLower === 'weather' ||
    entityTypeLower === 'weather_report'
  ) {
    category = 'weather';
  } else if (
    entityType === 5 ||
    entityTypeLower === 'geofence' ||
    entityTypeLower === 'location'
  ) {
    category = 'geofence';
  } else if (
    entityType === 1 ||
    entityTypeLower === 'device' ||
    entityTypeLower === 'device_report' ||
    entityTypeLower === 'device_status' ||
    Boolean(raw.dev_id) ||
    Boolean(code)
  ) {
    category = 'device';
  }

  let summary = '';
  if (category === 'timer') {
    const timeVal =
      (typeof firstExpr.time === 'string' ? firstExpr.time : null) ??
      (typeof display.time === 'string' ? display.time : null) ??
      (value !== null ? String(value) : null) ??
      'Planifié';
    summary = `Horaire : ${timeVal}`;
  } else if (category === 'weather') {
    summary = `Météo (${code ?? 'condition'}${operator ? ` ${operator}` : ''}${value !== null ? ` ${String(value)}` : ''})`;
  } else if (category === 'geofence') {
    summary = `Géolocalisation (${code ?? String(value ?? 'zone')})`;
  } else if (code) {
    const valStr =
      typeof value === 'boolean' ? (value ? 'true' : 'false') : value !== null ? String(value) : '';
    summary = `${code}${operator ? ` ${operator}` : ' :'}${valStr ? ` ${valStr}` : ''}`.trim();
  } else {
    summary = entityName || 'Condition configurée';
  }

  return {
    category,
    entityId: category === 'device' ? entityId : null,
    entityName,
    code,
    operator,
    value,
    summary,
  };
}

function normalizeAction(raw: Record<string, unknown>): AutomationAction {
  const executor = typeof raw.action_executor === 'string' ? raw.action_executor : null;
  const execLower = (executor ?? '').toLowerCase();
  const entityIdRaw = raw.dev_id ?? raw.entity_id;
  const entityId =
    entityIdRaw !== undefined && entityIdRaw !== null && String(entityIdRaw).trim()
      ? String(entityIdRaw).trim()
      : null;
  const entityName = typeof raw.entity_name === 'string' ? raw.entity_name.trim() : null;

  const propObj = (
    raw.executor_property && typeof raw.executor_property === 'object'
      ? raw.executor_property
      : raw.rule && typeof raw.rule === 'object'
        ? raw.rule
        : {}
  ) as Record<string, unknown>;

  let category: AutomationActionCategory = 'other';
  if (execLower.includes('delay')) {
    category = 'delay';
  } else if (
    execLower.includes('notify') ||
    execLower.includes('push') ||
    execLower.includes('sms') ||
    execLower.includes('message')
  ) {
    category = 'notification';
  } else if (
    execLower.includes('rule') ||
    execLower.includes('scene') ||
    execLower.includes('automation')
  ) {
    category = 'rule';
  } else if (
    execLower === 'dpissue' ||
    execLower.includes('device') ||
    Boolean(raw.dev_id) ||
    Object.keys(propObj).length > 0
  ) {
    category = 'device';
  }

  let summary = '';
  if (category === 'delay') {
    const mins = propObj.minutes ?? propObj.minute ?? 0;
    const secs = propObj.seconds ?? propObj.second ?? propObj.delay_seconds ?? 0;
    const timeFallback = typeof propObj.time === 'string' ? propObj.time : null;
    const parts = [mins ? `${mins} min` : '', secs ? `${secs} s` : ''].filter(Boolean);
    summary =
      parts.length > 0
        ? `Temporisation : ${parts.join(' ')}`
        : timeFallback
          ? `Temporisation : ${timeFallback}`
          : 'Temporisation';
  } else if (category === 'notification') {
    summary = 'Notification Push Smart Life';
  } else if (category === 'rule') {
    const verb = execLower.includes('enable')
      ? 'Activer scénario'
      : execLower.includes('disable')
        ? 'Désactiver scénario'
        : 'Exécuter scénario';
    summary = `${verb}${entityName ? ` (${entityName})` : ''}`;
  } else {
    summary = formatPropertyPairs(propObj);
  }

  return {
    category,
    entityId: category === 'device' ? entityId : null,
    entityName,
    executor,
    properties: propObj,
    summary,
  };
}

function normalizeEffectiveTime(raw: Record<string, unknown>): AutomationEffectiveTime | null {
  const eff = (raw.effective_time ?? null) as Record<string, unknown> | null;
  if (!eff || typeof eff !== 'object') return null;

  const startTime =
    typeof eff.start_time === 'string'
      ? eff.start_time
      : typeof eff.start === 'string'
        ? eff.start
        : '00:00';
  const endTime =
    typeof eff.end_time === 'string'
      ? eff.end_time
      : typeof eff.end === 'string'
        ? eff.end
        : '23:59';

  return {
    allDay: Boolean(eff.all_day ?? (startTime === '00:00' && endTime === '23:59')),
    startTime,
    endTime,
    loops: typeof eff.loops === 'string' ? eff.loops : '1111111',
  };
}

export function isInternalTuyaSystemRule(
  raw: Record<string, unknown>,
  normalized: Pick<AutomationRecord, 'name' | 'conditions' | 'actions'>
): boolean {
  if (raw.is_deleted === true || raw.deleted === true) return true;
  if (/^timo_cloud_hub_rule_/i.test(normalized.name)) return true;
  if (
    normalized.actions.length > 0 &&
    normalized.actions.every((a) => a.executor?.toLowerCase() === 'alarm_parse')
  ) {
    return true;
  }
  return false;
}

export function normalizeTuyaRule(
  raw: Record<string, unknown>,
  homeId: string,
  defaultType: AutomationRuleType,
  nowIso: string
): AutomationRecord | null {
  const rawId = raw.rule_id ?? raw.automation_id ?? raw.scene_id ?? raw.id;
  if (!rawId) return null;
  const id = String(rawId);
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Scénario ${id}`;

  const rawRuleType =
    raw.type === 'scene' || raw.rule_type === 'scene' || defaultType === 'scene'
      ? 'scene'
      : 'automation';

  const enabled = parseRuleEnabled(raw);

  const rawMatch = raw.match_type ?? raw.cond_type;
  let matchType: AutomationMatchType = 'any';
  if (rawRuleType === 'scene') {
    matchType = 'manual';
  } else if (typeof raw.decision_expr === 'string' && raw.decision_expr.trim()) {
    const exprLower = raw.decision_expr.trim().toLowerCase();
    matchType =
      exprLower === 'and' || (exprLower.includes('&') && !exprLower.includes('|')) ? 'all' : 'any';
  } else {
    matchType = rawMatch === 2 ? 'all' : 'any';
  }

  const rawConditions = Array.isArray(raw.conditions)
    ? (raw.conditions as Array<Record<string, unknown>>)
    : [];
  const rawActions = Array.isArray(raw.actions)
    ? (raw.actions as Array<Record<string, unknown>>)
    : [];

  const normalized: AutomationRecord = {
    id,
    homeId,
    name,
    ruleType: rawRuleType,
    enabled,
    matchType,
    effectiveTime: normalizeEffectiveTime(raw),
    conditions: rawConditions.map(normalizeCondition),
    actions: rawActions.map(normalizeAction),
    rawPayload: raw,
    syncedAt: nowIso,
  };

  if (isInternalTuyaSystemRule(raw, normalized)) {
    return null;
  }

  return normalized;
}
