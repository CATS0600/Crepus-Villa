import { Resend } from 'resend';
import { validateEmail } from './validation.js';

export const DEFAULT_FROM = "Crepuscular's Villa <noreply@crepus.asia>";
const SITE_URL = 'https://crepus.asia';

/**
 * Escape untrusted strings before embedding in HTML emails.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Create a deterministic, ASCII-safe idempotency key (<= 256 chars) using SHA-256.
 * @param {string} prefix
 * @param {...unknown} parts
 * @returns {Promise<string>}
 */
export async function createIdempotencyKey(prefix, ...parts) {
  const input = parts.map((p) => String(p ?? '')).join('|');
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}/${hex.slice(0, 32)}`;
}

/**
 * Dispatch an email task without blocking or failing the caller's D1 write / HTTP response.
 * Uses `ctx.waitUntil` on Cloudflare Workers/Pages when available; awaits safely otherwise.
 *
 * @param {Record<string, any> | undefined} locals
 * @param {() => Promise<unknown>} task
 * @returns {Promise<void>}
 */
export async function dispatchBackgroundEmail(locals, task) {
  const promise = Promise.resolve()
    .then(task)
    .catch((err) => {
      console.error('Background email task failed:', err?.message || err);
    });

  const waitUntil = locals?.runtime?.ctx?.waitUntil;
  if (typeof waitUntil === 'function') {
    waitUntil.call(locals.runtime.ctx, promise);
    return;
  }

  await promise;
}

/**
 * Send an email via Resend in the Cloudflare Workers/Pages runtime (`nodejs_compat`).
 *
 * @param {Record<string, any> | undefined} env - Runtime env (`locals.runtime?.env`).
 * @param {object} options
 * @param {string | string[]} options.to - Recipient email address(es).
 * @param {string} options.subject - Email subject line.
 * @param {string} [options.html] - HTML body.
 * @param {string} [options.text] - Plain text body (auto-generated from `html` if omitted).
 * @param {string} [options.from] - Sender address (defaults to `env.RESEND_FROM_EMAIL` or `DEFAULT_FROM`).
 * @param {string | string[]} [options.replyTo] - Optional reply-to address(es).
 * @param {string} [options.idempotencyKey] - Optional Idempotency-Key header value (max 256 chars).
 * @param {Array<{ name: string, value: string }>} [options.tags] - Optional tracking tags.
 * @returns {Promise<{ data: { id: string } | null, error: { name: string, message: string } | null, skipped?: boolean }>}
 */
export async function sendEmail(
  env,
  { to, subject, html, text, from, replyTo, idempotencyKey, tags }
) {
  const recipients = (Array.isArray(to) ? to : [to])
    .map((addr) => (typeof addr === 'string' ? addr.trim() : ''))
    .filter(Boolean);

  if (recipients.length === 0 || recipients.some((addr) => !validateEmail(addr))) {
    return {
      data: null,
      error: {
        name: 'invalid_recipient',
        message: 'Invalid recipient email address',
      },
      skipped: true,
    };
  }

  const apiKey = typeof env?.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  if (!apiKey) {
    console.warn('Email skipped: RESEND_API_KEY is not configured');
    return {
      data: null,
      error: null,
      skipped: true,
    };
  }

  try {
    const resend = new Resend(apiKey);
    const payload = {
      from: from || env?.RESEND_FROM_EMAIL || DEFAULT_FROM,
      to: recipients.length === 1 ? recipients[0] : recipients,
      subject,
    };

    if (html !== undefined) payload.html = html;
    if (text !== undefined) payload.text = text;
    if (replyTo !== undefined) payload.replyTo = replyTo;
    if (tags !== undefined) payload.tags = tags;

    const requestOptions = idempotencyKey ? { idempotencyKey } : undefined;
    const { data, error } = await resend.emails.send(payload, requestOptions);

    if (error) {
      console.error('Resend email error:', error.name, error.message);
      return { data: null, error };
    }

    console.log('Resend email sent:', data?.id);
    return { data, error: null };
  } catch (err) {
    const message = err?.message || 'Unknown error';
    console.error('Resend email exception:', message);
    return {
      data: null,
      error: {
        name: 'unexpected_error',
        message,
      },
    };
  }
}

function truncateText(value, maxLength = 300) {
  const str = String(value ?? '').trim();
  if (str.length <= maxLength) return str;
  return `${str.slice(0, maxLength)}...`;
}

/**
 * Notify a user when they submit a message requesting email notification.
 */
export async function sendMessageReceiptEmail(env, { id, to, title, isPublic, token }) {
  const safeTitle = String(title ?? '').trim() || '未命名留言';
  const safeToken = String(token ?? '').trim();
  const idempotencyKey = await createIdempotencyKey('message-receipt', id || safeToken, to);

  const privateLink = `${SITE_URL}/reply/private`;
  const publicLink = `${SITE_URL}/reply`;
  const statusUrl = isPublic ? publicLink : privateLink;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1f2937; line-height: 1.6; max-width: 600px; margin: 0 auto;">
      <h2 style="margin-bottom: 12px;">已收到您的留言</h2>
      <p>您好，您的留言 <strong>${escapeHtml(safeTitle)}</strong> 已提交至 Crepuscular's Villa。</p>
      ${
        !isPublic && safeToken
          ? `<p>您的私密留言查询凭证（Token）：<code style="background: #f3f4f6; padding: 2px 6px; border-radius: 4px;">${escapeHtml(safeToken)}</code></p>`
          : ''
      }
      <p>管理员回复后，我们将再次向此邮箱发送通知。您也可以随时访问：<a href="${statusUrl}">${statusUrl}</a></p>
    </div>
  `.trim();

  const textLines = [
    '已收到您的留言',
    `标题：${safeTitle}`,
    ...(!isPublic && safeToken ? [`私密留言查询凭证（Token）：${safeToken}`] : []),
    `查看地址：${statusUrl}`,
  ];

  return sendEmail(env, {
    to,
    subject: `Crepuscular's Villa — 已收到您的留言「${safeTitle}」`,
    html,
    text: textLines.join('\n\n'),
    idempotencyKey,
    tags: [{ name: 'category', value: 'message-receipt' }],
  });
}

/**
 * Notify a user when an admin replies to their message (`reply_method === 'email'`).
 */
export async function sendMessageReplyEmail(env, { id, to, title, content, reply, isPublic, token }) {
  const safeTitle = String(title ?? '').trim() || '留言回复';
  const safeReply = String(reply ?? '').trim();
  const excerpt = truncateText(content, 300);
  const safeToken = String(token ?? '').trim();
  const viewUrl = isPublic ? `${SITE_URL}/reply` : `${SITE_URL}/reply/private`;
  const idempotencyKey = await createIdempotencyKey('message-reply', id, to, safeReply);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1f2937; line-height: 1.6; max-width: 600px; margin: 0 auto;">
      <h2 style="margin-bottom: 12px;">您的留言收到了新回复</h2>
      <p>留言标题：<strong>${escapeHtml(safeTitle)}</strong></p>
      ${
        excerpt
          ? `<blockquote style="margin: 12px 0; padding: 10px 14px; border-left: 3px solid #d1d5db; color: #4b5563; background: #f9fafb;">${escapeHtml(excerpt)}</blockquote>`
          : ''
      }
      <p style="margin-top: 16px; font-weight: 600;">管理员回复：</p>
      <div style="padding: 12px 14px; background: #f3f4f6; border-radius: 6px; white-space: pre-wrap;">${escapeHtml(safeReply)}</div>
      ${
        !isPublic && safeToken
          ? `<p style="margin-top: 14px;">私密查询凭证（Token）：<code>${escapeHtml(safeToken)}</code></p>`
          : ''
      }
      <p style="margin-top: 16px;">查看详情：<a href="${viewUrl}">${viewUrl}</a></p>
    </div>
  `.trim();

  const textLines = [
    `您的留言「${safeTitle}」收到了新回复`,
    ...(excerpt ? [`原留言摘录：${excerpt}`] : []),
    `管理员回复：\n${safeReply}`,
    ...(!isPublic && safeToken ? [`私密查询凭证（Token）：${safeToken}`] : []),
    `查看详情：${viewUrl}`,
  ];

  return sendEmail(env, {
    to,
    subject: `Crepuscular's Villa — 留言回复：${safeTitle}`,
    html,
    text: textLines.join('\n\n'),
    idempotencyKey,
    tags: [{ name: 'category', value: 'message-reply' }],
  });
}

/**
 * Send exam receipt and score confirmation (never includes internal `achtung_notes`).
 */
export async function sendExamSubmissionEmail(
  env,
  { userUuid, qqid, to, username, appType, examResult, examTimes }
) {
  const safeName = String(username ?? '').trim() || '申请者';
  const safeAppType = String(appType ?? '').trim() || '入群考核';
  const idempotencyKey = await createIdempotencyKey('exam-submitted', userUuid, qqid, examTimes);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1f2937; line-height: 1.6; max-width: 600px; margin: 0 auto;">
      <h2 style="margin-bottom: 12px;">考核答卷已收到</h2>
      <p>${escapeHtml(safeName)} 您好，您提交的 <strong>${escapeHtml(safeAppType)}</strong> 答卷已记录。</p>
      <ul>
        <li>第 <strong>${escapeHtml(examTimes)}</strong> 次作答</li>
        <li>客观题得分：<strong>${escapeHtml(examResult)} / 100</strong></li>
      </ul>
      <p>管理员审核后如有更新，将通过此邮箱通知您。</p>
    </div>
  `.trim();

  const text = [
    `${safeName} 您好，您提交的「${safeAppType}」答卷已记录。`,
    `作答次数：第 ${examTimes} 次`,
    `客观题得分：${examResult} / 100`,
    '管理员审核后如有更新，将通过此邮箱通知您。',
  ].join('\n');

  return sendEmail(env, {
    to,
    subject: `Crepuscular's Villa — 考核提交确认（第 ${examTimes} 次）`,
    html,
    text,
    idempotencyKey,
    tags: [{ name: 'category', value: 'exam-submitted' }],
  });
}

/**
 * Notify applicant when an admin marks/notes their exam record (`is_noted = 1`).
 */
export async function sendExamReviewNotificationEmail(
  env,
  { id, userUuid, to, username, appType, examResult, examTimes }
) {
  const safeName = String(username ?? '').trim() || '申请者';
  const safeAppType = String(appType ?? '').trim() || '入群考核';
  const idempotencyKey = await createIdempotencyKey('exam-noted', userUuid, id);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1f2937; line-height: 1.6; max-width: 600px; margin: 0 auto;">
      <h2 style="margin-bottom: 12px;">考核记录审核状态更新</h2>
      <p>${escapeHtml(safeName)} 您好，您提交的 <strong>${escapeHtml(safeAppType)}</strong>（第 ${escapeHtml(examTimes)} 次，客观题得分 ${escapeHtml(examResult)} / 100）已被管理员审阅并标记。</p>
      <p>请留意后续群组或邮件通知。</p>
    </div>
  `.trim();

  const text = [
    `${safeName} 您好，您提交的「${safeAppType}」（第 ${examTimes} 次，客观题得分 ${examResult} / 100）已被管理员审阅并标记。`,
    '请留意后续群组或邮件通知。',
  ].join('\n');

  return sendEmail(env, {
    to,
    subject: `Crepuscular's Villa — 考核审阅通知`,
    html,
    text,
    idempotencyKey,
    tags: [{ name: 'category', value: 'exam-noted' }],
  });
}

const VISA_NOTICE_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Normalize an application type code (e.g., `EB3C` -> `EB 3 C`, `EB1` -> `EB 1`, `F` -> `F`).
 * @param {unknown} rawAppType
 * @returns {string}
 */
export function formatVisaClass(rawAppType) {
  const cleaned = String(rawAppType ?? '').trim().toUpperCase();
  if (!cleaned) return 'N/A';
  const match = cleaned.match(/^EB(\d+)([A-Z])?$/);
  if (match) {
    return match[2] ? `EB ${match[1]} ${match[2]}` : `EB ${match[1]}`;
  }
  return cleaned;
}

/**
 * Format a UTC calendar date as `Month D, YYYY` (day precision).
 * @param {Date} utcDate
 * @returns {string}
 */
function formatNoticeDateUtc(utcDate) {
  const monthName = VISA_NOTICE_MONTHS[utcDate.getUTCMonth()];
  return `${monthName} ${utcDate.getUTCDate()}, ${utcDate.getUTCFullYear()}`;
}

/**
 * Compute Release Date (today in Asia/Shanghai) and Expiration date (+30 calendar days).
 * @param {Date} [now]
 * @returns {{ releaseDate: string, expirationDate: string }}
 */
export function computeNoticeDates(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now);

  const getPart = (type) => Number(parts.find((p) => p.type === type)?.value || 0);
  const baseUtc = new Date(Date.UTC(getPart('year'), getPart('month') - 1, getPart('day')));
  const expireUtc = new Date(baseUtc.getTime() + 30 * 24 * 60 * 60 * 1000);

  return {
    releaseDate: formatNoticeDateUtc(baseUtc),
    expirationDate: formatNoticeDateUtc(expireUtc),
  };
}

/**
 * Render a plain-text official visa notice safely inside formal HTML.
 * @param {string} plainText
 * @returns {string}
 */
export function renderVisaNoticeHtml(plainText) {
  const safeBody = escapeHtml(String(plainText ?? ''));
  return `
    <div style="background-color: #f3f1eb; padding: 24px 12px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', 'Microsoft YaHei', sans-serif;">
      <div style="max-width: 680px; margin: 0 auto; background-color: #faf9f6; border: 1px solid #d9d3c5; border-top: 4px solid #133129; border-radius: 6px; padding: 28px 26px; color: #111827;">
        <div style="white-space: pre-wrap; line-height: 1.7; font-size: 14px; color: #111827; word-break: break-word;">${safeBody}</div>
      </div>
    </div>
  `.trim();
}

/**
 * Build the official KEMDR - VILLA IMMIGRATION VISA notice (`Form A`, `Form R`, or `Form D`).
 *
 * @param {Record<string, any>} record
 * @param {{ status?: string, decisionReason?: string, now?: Date }} [options]
 */
export function buildVisaNoticeEmail(record, options = {}) {
  let parsed = record?.basicInfo || null;
  if (!parsed && typeof record?.answers === 'string') {
    try {
      parsed = JSON.parse(record.answers);
    } catch {
      parsed = null;
    }
  }

  const requestedStatus = String(options.status || record?.case_status || '')
    .trim()
    .toUpperCase();

  let status = requestedStatus;
  if (
    status !== 'APPROVED' &&
    status !== 'UNDER_INVESTIGATION' &&
    status !== 'DECLINED'
  ) {
    status = Number(record?.is_noted) === 1 ? 'DECLINED' : 'APPROVED';
  }

  const { releaseDate, expirationDate } = computeNoticeDates(options.now || new Date());
  const visaClass = formatVisaClass(parsed?.app_type || record?.app_type);
  const applicant =
    String(record?.username ?? record?.Username ?? '').trim() ||
    String(parsed?.username ?? parsed?.Username ?? '').trim() ||
    String(record?.user_uuid ?? '').trim() ||
    'Applicant';
  const id = record?.id ?? '';
  const decisionReason =
    String(options.decisionReason ?? record?.decision_reason ?? '').trim() ||
    '(请在此填写具体原因)';

  let noticeType;
  let caseStatusLabel;
  let text;

  if (status === 'APPROVED') {
    noticeType = 'Approval Notice (Form A)';
    caseStatusLabel = 'APPROVED';
    text = [
      'KEMDR - VILLA IMMIGRATION VISA',
      "CREPUSCULAR'S VILLA ADMINISTRATIVE CENTER",
      'KEMDR - Villa 移民签证处',
      '',
      `Notice Type: ${noticeType}`,
      `Release Date: ${releaseDate}`,
      `Expiration date: ${expirationDate}`,
      `Visa Class: ${visaClass}`,
      `Applicant: ${applicant}`,
      `Application ID: #${id}`,
      `Case Status: ${caseStatusLabel}`,
      '',
      '进群考试审理单',
      '',
      `Dear ${applicant},`,
      '',
      '感谢您提交的入群申请。管理团队已对您提交的申请信息及合规材料完成了常规技术审查与行政审查。',
      `经过核验，确认您在 ${visaClass} 类型下提交的考试，已符合该类型所需的相关条件。基于这一项合规性表现，我们已正式批准您的入群申请。`,
      '您可以通过以下方式进入群聊：',
      '',
      '官方指定加群路径 / ACCESS CREDENTIALS',
      '群号加群：1045718332',
      '我们将在您向群聊发出加群申请后在 48 小时内审理您的申请。',
      '',
      '请妥善保管此通知书。如果您在履行上述入群程序或技术操作过程中遇到任何系统性障碍，或对准入类型有进一步问询，可直接通过本发送渠道回复此消息，与我们取得联系。',
      '',
      '此致，',
      '',
      'Cyril Crepus',
      'Chief Administrator of KEMDR',
      "Administrator of Crepuscular's Villa",
      '',
      "CREPUSCULAR'S VILLA ADMINISTRATIVE CENTER",
      'Crepus.asia  -  E-Crepuscular@outlook.com  -  noreply@crepus.asia  -  QQ:1704776843',
      '我们只会通过邮件或QQ Chat告知结果。请勿相信任何非官方的通知。',
    ].join('\n');
  } else if (status === 'UNDER_INVESTIGATION') {
    noticeType = 'Review Notice (Form R)';
    caseStatusLabel = 'UNDER INVESTIGATION';
    text = [
      'KEMDR - VILLA IMMIGRATION VISA',
      "CREPUSCULAR'S VILLA ADMINISTRATIVE CENTER",
      'KEMDR - Villa 移民签证处',
      '',
      `Notice Type: ${noticeType}`,
      `Release Date: ${releaseDate}`,
      `Expiration date: ${expirationDate}`,
      `Visa Class: ${visaClass}`,
      `Applicant: ${applicant}`,
      `Application ID: #${id}`,
      `Case Status: ${caseStatusLabel}`,
      '',
      '进群考试审理单',
      '',
      `Dear ${applicant},`,
      '',
      '感谢您提交的入群申请。管理团队已对您提交的申请信息及合规材料完成了常规技术审查与行政审查。',
      '',
      `根据 KEMDR 进群考试相关条款，您的进群考试（申请类型：${visaClass} ）被拒签了。请知悉，对于签证申请者来说，根据该条款所作的决定等同于签证被拒。如果您能尽快提供补充资料，本次申请将得到进一步审理。您无需重新提交新的申请。行政审理可能需要1天或者更长的时间。`,
      '补充项目栏：',
      '',
      decisionReason,
      '',
      '请将所需资料发送到电子邮件（e-crepuscular@outlook.com）或该QQ窗口。附件格式必须为MS Word、PDF 或 JPEG 格式。如果您未在48小时内收到回复，这表明我们可能并没有收到您的邮件。在这种情况下，请您尝试使用不同的邮箱或QQ窗口再次发送带有附件的邮件或信息。',
      '',
      '此致，',
      '',
      'Cyril Crepus',
      'Chief Administrator of KEMDR',
      "Administrator of Crepuscular's Villa",
      '',
      "CREPUSCULAR'S VILLA ADMINISTRATIVE CENTER",
      'Crepus.asia  -  E-Crepuscular@outlook.com  -  noreply@crepus.asia  -  QQ:1704776843',
      '我们只会通过邮件或QQ Chat告知结果。请勿相信任何非官方的通知。',
      '如果您从未申请过 KVIV / KEMDR - VILLA IMMIGRATION VISA，您可以忽略这个通知。',
    ].join('\n');
  } else {
    noticeType = 'Decision Notice (Form D)';
    caseStatusLabel = 'DECLINED';
    text = [
      'KEMDR - VILLA IMMIGRATION VISA',
      "CREPUSCULAR'S VILLA ADMINISTRATIVE CENTER",
      'KEMDR - Villa 移民签证处',
      '',
      `Notice Type: ${noticeType}`,
      `Release Date: ${releaseDate}`,
      `Expiration date: ${expirationDate}`,
      `Visa Class: ${visaClass}`,
      `Applicant: ${applicant}`,
      `Application ID: #${id}`,
      `Case Status: ${caseStatusLabel}`,
      '',
      '进群考试审理单',
      '',
      `Dear ${applicant},`,
      '',
      '感谢您提交的入群申请。管理团队已对您提交的申请信息及合规材料完成了常规技术审查与行政审查。',
      '',
      `根据 KEMDR 进群考试相关条款，经综合审理，您的进群考试（申请类型：${visaClass} ）未获通过，本次申请已正式拒签（DECLINED）。`,
      '审理决定说明 / 原因栏：',
      '',
      decisionReason,
      '',
      '本次审理程序至此终结。如需再次申请，请依据相关规定重新提交新的入群申请。如果您对本决定有合规性问询，可通过电子邮件（e-crepuscular@outlook.com）或官方QQ窗口与我们取得联系。',
      '',
      '此致，',
      '',
      'Cyril Crepus',
      'Chief Administrator of KEMDR',
      "Administrator of Crepuscular's Villa",
      '',
      "CREPUSCULAR'S VILLA ADMINISTRATIVE CENTER",
      'Crepus.asia  -  E-Crepuscular@outlook.com  -  noreply@crepus.asia  -  QQ:1704776843',
      '我们只会通过邮件或QQ Chat告知结果。请勿相信任何非官方的通知。',
      '如果您从未申请过 KVIV / KEMDR - VILLA IMMIGRATION VISA，您可以忽略这个通知。',
    ].join('\n');
  }

  const subject = `[KEMDR - KVIV] ${noticeType} - Application #${id} (${caseStatusLabel})`;
  const html = renderVisaNoticeHtml(text);

  return {
    status,
    noticeType,
    caseStatusLabel,
    releaseDate,
    expirationDate,
    visaClass,
    applicant,
    subject,
    text,
    html,
  };
}
