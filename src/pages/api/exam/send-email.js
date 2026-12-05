import { validateAdminSession } from '../../../lib/auth.js';
import { buildVisaNoticeEmail, normalizeEmailLineEndings, renderVisaNoticeHtml, sendEmail } from '../../../lib/email.js';
import { validateEmail } from '../../../lib/validation.js';

export const prerender = false;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function parseAnswers(rawAnswers) {
  if (!rawAnswers || typeof rawAnswers !== 'string') return null;
  try {
    return JSON.parse(rawAnswers);
  } catch {
    return null;
  }
}

export const GET = async ({ request, locals }) => {
  try {
    const env = locals.runtime?.env;
    if (!env?.DB) throw new Error('Database not available');

    const auth = await validateAdminSession(request, env);
    if (!auth.valid) return auth.response;

    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    const requestedStatus = url.searchParams.get('status') || undefined;
    const requestedReason = url.searchParams.get('reason');

    if (!id) {
      return jsonResponse({ error: 'Missing record id' }, 400);
    }

    const row = await env.DB.prepare('SELECT * FROM exam_records WHERE id = ?').bind(id).first();
    if (!row) {
      return jsonResponse({ error: 'Record not found' }, 404);
    }

    const parsed = parseAnswers(row.answers);
    const resolvedUsername =
      String(row.username ?? row.Username ?? '').trim() ||
      String(parsed?.username ?? parsed?.Username ?? '').trim();
    const recipient =
      (row.email && String(row.email).trim()) ||
      (parsed?.email && String(parsed.email).trim()) ||
      '';

    const draft = buildVisaNoticeEmail(
      { ...row, username: resolvedUsername, basicInfo: parsed },
      {
        status: requestedStatus,
        decisionReason: requestedReason !== null ? requestedReason : undefined,
      }
    );

    return jsonResponse(
      {
        id: row.id,
        to: recipient,
        username: resolvedUsername,
        applicant: draft.applicant,
        subject: draft.subject,
        body: draft.text,
        status: draft.status,
        noticeType: draft.noticeType,
        is_sentemail: Number(row.is_sentemail || 0),
        case_status: row.case_status || 'PENDING',
      },
      200
    );
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
};

export const POST = async ({ request, locals }) => {
  try {
    const env = locals.runtime?.env;
    if (!env?.DB) throw new Error('Database not available');

    const auth = await validateAdminSession(request, env);
    if (!auth.valid) return auth.response;

    const payload = await request.json().catch(() => null);
    const { id, to, subject, body } = payload || {};

    if (id === undefined || id === null || id === '') {
      return jsonResponse({ error: 'Missing record id' }, 400);
    }

    const trimmedTo = typeof to === 'string' ? to.trim() : '';
    if (!trimmedTo || !validateEmail(trimmedTo)) {
      return jsonResponse({ error: 'Valid recipient email address is required' }, 400);
    }

    const trimmedSubject = typeof subject === 'string' ? subject.trim() : '';
    if (!trimmedSubject) {
      return jsonResponse({ error: 'Email subject cannot be empty' }, 400);
    }

    const normalizedBody = normalizeEmailLineEndings(typeof body === 'string' ? body : '');
    if (!normalizedBody.trim()) {
      return jsonResponse({ error: 'Email body cannot be empty' }, 400);
    }

    const row = await env.DB.prepare('SELECT id FROM exam_records WHERE id = ?').bind(id).first();
    if (!row) {
      return jsonResponse({ error: 'Record not found' }, 404);
    }

    const html = renderVisaNoticeHtml(normalizedBody);
    const sendResult = await sendEmail(env, {
      to: trimmedTo,
      subject: trimmedSubject,
      html,
      text: normalizedBody,
      tags: [
        { name: 'category', value: 'kviv-notice' },
        { name: 'application_id', value: String(id) },
      ],
    });

    if (sendResult.skipped && !sendResult.data?.id) {
      return jsonResponse(
        { error: 'RESEND_API_KEY is not configured in runtime environment.' },
        503
      );
    }

    if (sendResult.error || !sendResult.data?.id) {
      return jsonResponse(
        { error: sendResult.error?.message || 'Failed to send email via Resend.' },
        502
      );
    }

    await env.DB.prepare('UPDATE exam_records SET is_sentemail = 1 WHERE id = ?').bind(id).run();

    return jsonResponse(
      {
        success: true,
        id: Number(id),
        messageId: sendResult.data.id,
        to: trimmedTo,
        is_sentemail: 1,
      },
      200
    );
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
};
