// @deprecated Stage 1: Shielded legacy API endpoint — returns 404.
// Original implementation preserved below as comments for easy restoration.
export const prerender = false;

export const ALL = () =>
  new Response(JSON.stringify({ error: 'Not Found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  });

// --- ORIGINAL SOURCE PRESERVED BELOW ---
// import { validateAdminSession } from '../../lib/auth.js';
// import { dispatchBackgroundEmail, sendMessageReplyEmail } from '../../lib/email.js';
// import { validateEmail } from '../../lib/validation.js';
//
// export const prerender = false;
//
// // 增加 PATCH 方法用于处理 Update 按钮传来的修改请求
// export const PATCH = async ({ request, locals }) => {
//     try {
//         const env = locals.runtime?.env;
//         if (!env?.DB) throw new Error('Database not available');
//
//         const auth = await validateAdminSession(request, locals.runtime?.env);
//         if (!auth.valid) return auth.response;
//
//         const { id, content, reply, reply_method, status, title, is_public } = await request.json();
//
//         let existing = null;
//         try {
//             existing = await env.DB.prepare(
//                 `SELECT id, content, reply, reply_method, email, title, status, is_public, token FROM messages WHERE id = ?`
//             ).bind(id).first();
//         } catch (_) {
//             existing = null;
//         }
//
//         try {
//             await env.DB.prepare(
//                 `UPDATE messages SET content = ?, reply = ?, reply_method = ?, status = ?, title = ?, is_public = ? WHERE id = ?`
//             ).bind(content || '', reply || null, reply_method || 'web', status || 'PENDING', title || '', is_public !== undefined ? (is_public ? 1 : 0) : 0, id).run();
//         } catch (_) {
//             await env.DB.prepare(
//                 `UPDATE messages SET content = ?, reply = ?, reply_method = ?, title = ?, is_public = ? WHERE id = ?`
//             ).bind(content || '', reply || null, reply_method || 'web', title || '', is_public !== undefined ? (is_public ? 1 : 0) : 0, id).run();
//         }
//
//         const effectiveReplyMethod = reply_method || existing?.reply_method || 'web';
//         const trimmedReply = typeof reply === 'string' ? reply.trim() : '';
//         const prevReply = typeof existing?.reply === 'string' ? existing.reply.trim() : '';
//         const recipientEmail = typeof existing?.email === 'string' ? existing.email.trim() : '';
//         const shouldNotify =
//             effectiveReplyMethod === 'email' &&
//             trimmedReply.length > 0 &&
//             validateEmail(recipientEmail) &&
//             (trimmedReply !== prevReply || existing?.reply_method !== 'email');
//
//         if (shouldNotify) {
//             await dispatchBackgroundEmail(locals, () =>
//                 sendMessageReplyEmail(env, {
//                     id,
//                     to: recipientEmail,
//                     title: title ?? existing?.title ?? '',
//                     content: content ?? existing?.content ?? '',
//                     reply: trimmedReply,
//                     isPublic: is_public !== undefined ? Boolean(is_public) : Boolean(existing?.is_public),
//                     token: existing?.token || null,
//                 })
//             );
//         }
//
//         return new Response(JSON.stringify({ success: true }), {
//             status: 200,
//             headers: { 'Content-Type': 'application/json' }
//         });
//     } catch (error) {
//         return new Response(JSON.stringify({ error: error.message }), {
//             status: 500,
//             headers: { 'Content-Type': 'application/json' }
//         });
//     }
// };
//
// export const DELETE = async ({ request, locals }) => {
//     try {
//         const env = locals.runtime?.env;
//         if (!env?.DB) throw new Error('DB 暂不可用');
//
//         const auth = await validateAdminSession(request, locals.runtime?.env);
//         if (!auth.valid) return auth.response;
//
//         const { id } = await request.json();
//         await env.DB.prepare(`DELETE FROM messages WHERE id = ?`).bind(id).run();
//
//         return new Response(JSON.stringify({ success: true }), {
//             status: 200,
//             headers: { 'Content-Type': 'application/json' }
//         });
//     } catch (error) {
//         return new Response(JSON.stringify({ error: error.message }), {
//             status: 500,
//             headers: { 'Content-Type': 'application/json' }
//         });
//     }
// };
//
