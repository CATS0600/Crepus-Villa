import { validateAdminSession } from '../../../lib/auth.js';

const standardAnswersSingle = {
  q2: 'C', q3: 'A', q4: 'A', q5: 'B', q6: 'N', q7: 'Y', q8: 'N',
  q9: 'N', q10: 'N', q14: 'D', q15: 'C', q16: 'C', q17: 'B', q21: 'D',
};

const standardAnswersMulti = {
  q11: ['A', 'B', 'C'],
  q12: ['C', 'D'],
  q13: ['A', 'D'],
  q18: ['A', 'B', 'C'],
  q19: ['A', 'B', 'C'],
  q20: ['A', 'C', 'D'],
};

const VALID_CASE_STATUSES = new Set([
  'PENDING',
  'APPROVED',
  'UNDER_INVESTIGATION',
  'DECLINED',
  'UI_TIMEOUT',
  'ARCHIEVED',
]);

const REASON_REQUIRED_STATUSES = new Set([
  'DECLINED',
  'UNDER_INVESTIGATION',
]);

export const prerender = false;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function qNum(key) {
  return parseInt(key.replace('q', ''), 10);
}

/**
 * Normalize a raw `exam_records` row into the review payload expected by `/security`.
 */
function formatExamRecord(row, violation = null) {
  let parsed = null;
  if (row.answers && typeof row.answers === 'string') {
    try {
      parsed = JSON.parse(row.answers);
    } catch {
      parsed = null;
    }
  }

  let basicInfo = null;
  let comparison = null;
  const resolvedUsername =
    String(row.username ?? row.Username ?? '').trim() ||
    String(parsed?.username ?? parsed?.Username ?? '').trim();

  if (parsed && typeof parsed === 'object') {
    basicInfo = {
      username: resolvedUsername,
      qq: parsed.qq || '',
      email: parsed.email || '',
      app_type: parsed.app_type || '',
      exp_a: parsed.exp_a || '',
      exp_b: parsed.exp_b || '',
      exp_c: parsed.exp_c || '',
      exp_d: parsed.exp_d || '',
    };

    const allComparisons = [];
    for (const k of Object.keys(standardAnswersSingle)) {
      const userAns = parsed[k] !== undefined ? String(parsed[k]).trim() : '';
      allComparisons.push({
        q: k,
        userAns,
        correctAns: standardAnswersSingle[k],
        isCorrect: userAns === standardAnswersSingle[k],
      });
    }
    for (const k of Object.keys(standardAnswersMulti)) {
      const ua = Array.isArray(parsed[k]) ? parsed[k] : [];
      const ca = standardAnswersMulti[k];
      const isFull = ua.length === ca.length && ca.every((v) => ua.includes(v));
      const hasWrong = ua.some((v) => !ca.includes(v));
      const isPartial = !isFull && !hasWrong && ua.length > 0;
      allComparisons.push({
        q: k,
        userAns: ua.join(', '),
        correctAns: [...ca].sort().join(', '),
        isCorrect: isFull,
        isPartial,
      });
    }

    comparison = allComparisons
      .filter((c) => qNum(c.q) >= 2)
      .sort((a, b) => qNum(a.q) - qNum(b.q));
  }

  return {
    id: row.id,
    user_uuid: row.user_uuid,
    username: resolvedUsername,
    qqid: row.qqid,
    exam_times: row.exam_times,
    exam_result: row.exam_result,
    achtung_notes: row.achtung_notes ?? null,
    created_at: row.created_at ?? null,
    answers: row.answers ?? null,
    email: (row.email && String(row.email).trim()) || (parsed?.email ? String(parsed.email).trim() : ''),
    is_noted: Number(row.is_noted || 0),
    case_status: row.case_status ? String(row.case_status).toUpperCase() : 'PENDING',
    is_sentemail: Number(row.is_sentemail || 0),
    decision_reason: row.decision_reason ?? null,
    reviewed_at: row.reviewed_at ?? null,
    violation,
    basicInfo,
    comparison,
  };
}

function computeViolations(rows) {
  const uuidGroups = {};
  for (const row of rows) {
    const uuid = row.user_uuid || 'unknown';
    if (!uuidGroups[uuid]) uuidGroups[uuid] = [];
    uuidGroups[uuid].push(row);
  }

  const violations = {};
  for (const group of Object.values(uuidGroups)) {
    group.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const total = group.length;
    if (total >= 5) {
      for (const record of group) {
        violations[record.id] = '考试次数超出限制';
      }
    } else if (total >= 3) {
      for (let i = 2; i < total; i++) {
        const curr = new Date(group[i].created_at);
        const twoBefore = new Date(group[i - 2].created_at);
        const diffDays = (curr - twoBefore) / (1000 * 60 * 60 * 24);
        if (diffDays < 7 && !violations[group[i].id]) {
          violations[group[i].id] = '考试次数超出7D限制';
        }
      }
    }
  }
  return violations;
}

export const GET = async ({ request, locals }) => {
  try {
    const env = locals.runtime?.env;
    if (!env?.DB) throw new Error('Database not available');

    const auth = await validateAdminSession(request, env);
    if (!auth.valid) return auth.response;

    // Auto-transition UNDER_INVESTIGATION records older than 30 days to UI_TIMEOUT
    try {
      await env.DB.prepare(
        `UPDATE exam_records
         SET case_status = 'UI_TIMEOUT'
         WHERE case_status = 'UNDER_INVESTIGATION'
           AND COALESCE(reviewed_at, created_at) <= datetime('now', '-30 days')`
      ).run();
    } catch {
      try {
        await env.DB.prepare(
          `UPDATE exam_records
           SET case_status = 'UI_TIMEOUT'
           WHERE case_status = 'UNDER_INVESTIGATION'
             AND created_at <= datetime('now', '-30 days')`
        ).run();
      } catch {
        // Ignore if schema column is absent in an unmigrated local DB
      }
    }

    const result = await env.DB.prepare('SELECT * FROM exam_records ORDER BY id DESC').all();
    const rows = result.results || [];
    const violations = computeViolations(rows);
    let records = rows.map((row) => formatExamRecord(row, violations[row.id] || null));

    const url = new URL(request.url);
    const appTypeFilter = (url.searchParams.get('app_type') || '').trim().toUpperCase();
    const statusFilter = (url.searchParams.get('case_status') || '').trim().toUpperCase();
    const notedFilter = url.searchParams.get('is_noted');
    const searchQuery = (url.searchParams.get('q') || '').trim().toLowerCase();

    if (appTypeFilter && appTypeFilter !== 'ALL') {
      records = records.filter(
        (r) => String(r.basicInfo?.app_type || '').toUpperCase() === appTypeFilter
      );
    }
    if (statusFilter && statusFilter !== 'ALL') {
      records = records.filter((r) => r.case_status === statusFilter);
    }
    if (notedFilter === '0' || notedFilter === '1') {
      const targetNoted = Number(notedFilter);
      records = records.filter((r) => r.is_noted === targetNoted);
    }
    if (searchQuery) {
      const strippedId = searchQuery.startsWith('#') ? searchQuery.slice(1) : searchQuery;
      records = records.filter((r) => {
        const idStr = String(r.id);
        const qqidStr = String(r.qqid ?? '').toLowerCase();
        const uuidStr = String(r.user_uuid ?? '').toLowerCase();
        const usernameStr = String(r.username || r.basicInfo?.username || '').toLowerCase();
        const emailStr = String(r.email ?? '').toLowerCase();
        return (
          idStr === strippedId ||
          idStr.includes(strippedId) ||
          qqidStr.includes(searchQuery) ||
          uuidStr.includes(searchQuery) ||
          usernameStr.includes(searchQuery) ||
          emailStr.includes(searchQuery)
        );
      });
    }

    return jsonResponse(records, 200);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
};

export const DELETE = async ({ request, locals }) => {
  try {
    const env = locals.runtime?.env;
    if (!env?.DB) throw new Error('Database not available');

    const auth = await validateAdminSession(request, env);
    if (!auth.valid) return auth.response;

    const { id } = await request.json();
    await env.DB.prepare('DELETE FROM exam_records WHERE id = ?').bind(id).run();

    return jsonResponse({ success: true }, 200);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
};

export const PATCH = async ({ request, locals }) => {
  try {
    const env = locals.runtime?.env;
    if (!env?.DB) throw new Error('Database not available');

    const auth = await validateAdminSession(request, env);
    if (!auth.valid) return auth.response;

    const body = await request.json();
    const { id, is_noted, disnote, case_status, decision_reason } = body || {};

    if (id === undefined || id === null || id === '') {
      return jsonResponse({ error: 'Missing record id' }, 400);
    }

    const existing = await env.DB.prepare('SELECT * FROM exam_records WHERE id = ?').bind(id).first();
    if (!existing) {
      return jsonResponse({ error: 'Record not found' }, 404);
    }

    const hasNotedUpdate = is_noted !== undefined || disnote !== undefined;
    const hasStatusUpdate = case_status !== undefined;

    if (!hasNotedUpdate && !hasStatusUpdate) {
      return jsonResponse({ error: 'No valid update fields provided' }, 400);
    }

    const setClauses = [];
    const params = [];

    if (hasNotedUpdate) {
      const nextNoted =
        is_noted !== undefined ? (Number(is_noted) ? 1 : 0) : (disnote ? 0 : 1);
      setClauses.push('is_noted = ?');
      params.push(nextNoted);
    }

    if (hasStatusUpdate) {
      const nextStatus = String(case_status).trim().toUpperCase();
      if (!VALID_CASE_STATUSES.has(nextStatus)) {
        return jsonResponse({ error: 'Invalid case_status' }, 400);
      }

      const trimmedReason = typeof decision_reason === 'string' ? decision_reason.trim() : '';
      if (REASON_REQUIRED_STATUSES.has(nextStatus) && !trimmedReason) {
        return jsonResponse(
          { error: 'A non-empty decision_reason is required for DECLINED or UNDER_INVESTIGATION' },
          400
        );
      }

      setClauses.push('case_status = ?', 'decision_reason = ?', 'reviewed_at = CURRENT_TIMESTAMP');
      params.push(nextStatus, trimmedReason || null);
    }

    params.push(id);
    await env.DB.prepare(`UPDATE exam_records SET ${setClauses.join(', ')} WHERE id = ?`)
      .bind(...params)
      .run();

    const updated = await env.DB.prepare('SELECT * FROM exam_records WHERE id = ?').bind(id).first();
    const formatted = formatExamRecord(updated);

    return jsonResponse(
      {
        success: true,
        id: formatted.id,
        user_uuid: formatted.user_uuid,
        is_noted: formatted.is_noted,
        case_status: formatted.case_status,
        decision_reason: formatted.decision_reason,
        reviewed_at: formatted.reviewed_at,
        record: formatted,
      },
      200
    );
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
};
