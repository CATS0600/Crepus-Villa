// Stage 1: Automatic submission emails disabled; records stay PENDING until manual admin review.
// import { dispatchBackgroundEmail, sendExamSubmissionEmail } from '../../../lib/email.js';

export const prerender = false;

export const POST = async ({ request, locals }) => {
  try {
    const env = locals.runtime?.env;
    if (!env?.DB) {
      throw new Error('数据库无效');
    }

    const body = await request.json();
    const { user_uuid, qqid, app_type, answers } = body || {};

    // 校验必填字段
    if (!user_uuid || !qqid || answers === undefined || answers === null) {
      return new Response(JSON.stringify({ error: '数据缺失: user_uuid, qqid, answers' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 类型安全性防护：强制将 qqid 解析为数值整型
    const targetQqid = parseInt(qqid, 10);
    if (isNaN(targetQqid)) {
      return new Response(JSON.stringify({ error: '无效的QQID' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    let parsedAnswers = answers;
    if (typeof answers === 'string') {
      try {
        parsedAnswers = JSON.parse(answers);
      } catch (parseError) {
        return new Response(JSON.stringify({ error: '无效的答案格式' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    // 2. 校验邮箱地址格式 (对应需求 2 和 4)
    const email = parsedAnswers.email ? String(parsedAnswers.email).trim() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return new Response(JSON.stringify({ error: '邮箱地址未填写或格式不正确' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 考试次数必须按服务端认可的 QQ 号限制，不能依赖可被清除的 localStorage UUID。
    const sevenDayResult = await env.DB.prepare(
      `SELECT COUNT(*) as count FROM exam_records WHERE qqid = ? AND created_at > datetime('now', '-7 days')`
    ).bind(targetQqid).first();
    if (sevenDayResult && Number(sevenDayResult.count) >= 2) {
      return new Response(JSON.stringify({ error: '您在 7 天内最多参加 2 次考试' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const totalResult = await env.DB.prepare(
      'SELECT COUNT(*) as count FROM exam_records WHERE qqid = ?'
    ).bind(targetQqid).first();
    if (totalResult && Number(totalResult.count) >= 4) {
      return new Response(JSON.stringify({ error: '您的考试次数已达到上限，请联系管理员重置资格' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 校验客户端时间戳（记录作答耗时）
    const clientTimestamp = body.client_timestamp;

    // 将申请类型也并入 answers 中方便后续在数据库查看
    if (app_type) {
      parsedAnswers.app_type = app_type;
    }

    // 1. 标准答案配置
    // 单选题与判断题 (每题 5 分，包含原 11 题 + 新增的 6 题单选占位 = 17 题)
    const standardAnswersSingle = {
      q2: 'C',
      q3: 'A',
      q4: 'A',
      q5: 'B',
      q6: 'N',
      q7: 'Y',
      q8: 'N',
      q9: 'N',
      q10: 'N',
      q14: 'D',
      q15: 'C',
      q16: 'C',
      q17: 'B',
      q21: 'D'
    };

    // 多选题 (共 3 题。为了满足“总分100分，每题5分”的要求，分值由原来的10分调整为5分)
    const standardAnswersMulti = {
      q11: ['A', 'B', 'C'],
      q12: ['C', 'D'],
      q13: ['A', 'D'],
      q18: ['A','B','C'],
      q19: ['A','B','C'],
      q20: ['A','C','D'],
    };

    let score = 0;

    // 单选题/判断题 评分逻辑 (每题 5 分)
    Object.keys(standardAnswersSingle).forEach((key) => {
      const userAns = parsedAnswers[key] ? String(parsedAnswers[key]).trim() : '';
      if (userAns === standardAnswersSingle[key]) {
        score += 5;
      }
    });

    // 多选题 评分逻辑 (每题 5 分，全对得 5 分，少选得 3 分，错选不得分)
    Object.keys(standardAnswersMulti).forEach((key) => {
      const userAnsArray = Array.isArray(parsedAnswers[key]) ? parsedAnswers[key] : [];
      const correctAnsArray = standardAnswersMulti[key];

      if (userAnsArray.length === 0) return;

      const hasWrong = userAnsArray.some(val => !correctAnsArray.includes(val));
      if (hasWrong) return;

      if (userAnsArray.length === correctAnsArray.length) {
        score += 5;
      } else {
        score += 3;
      }
    });

    const exam_result = score; // 20 题 × 5 分 = 总分 100 分

    // 查询该 QQ 的累计考试次数
    const countResult = await env.DB.prepare(
      'SELECT COUNT(*) as count FROM exam_records WHERE qqid = ?'
    ).bind(targetQqid).first();
    const historyCount = Number(countResult?.count ?? 0);
    const exam_times = historyCount + 1;

    // 4. 提取上一次关联记录进行 [双向校验]
    const lastRecordByUuid = await env.DB.prepare(
      'SELECT qqid FROM exam_records WHERE user_uuid = ? ORDER BY id DESC LIMIT 1'
    ).bind(user_uuid).first();

    const lastRecordByQqid = await env.DB.prepare(
      'SELECT user_uuid FROM exam_records WHERE qqid = ? ORDER BY id DESC LIMIT 1'
    ).bind(targetQqid).first();

    const notes = [];
    
    // 校验 A: user_uuid 没变，但传入的 qqid 和上一条对不上了
    if (lastRecordByUuid && Number(lastRecordByUuid.qqid) !== targetQqid) {
      notes.push('[ACHTUNG] QQID修改');
    }
    
    // 校验 B: qqid 没变，但是提交的物理设备/环境 user_uuid 与之前不符
    if (lastRecordByQqid && lastRecordByQqid.user_uuid !== user_uuid) {
      notes.push('[ACHTUNG] 同用户环境修改');
    }

    // 校验 C: 提交速度异常检测
    const singleKeys = Object.keys(standardAnswersSingle);
    const multiKeys = Object.keys(standardAnswersMulti);
    let answeredCount = 0;
    singleKeys.forEach(key => {
      if (parsedAnswers[key] && String(parsedAnswers[key]).trim()) answeredCount++;
    });
    multiKeys.forEach(key => {
      const arr = Array.isArray(parsedAnswers[key]) ? parsedAnswers[key] : [];
      if (arr.length > 0) answeredCount++;
    });
    const totalExamQuestions = singleKeys.length + multiKeys.length;
    if (answeredCount < totalExamQuestions && clientTimestamp) {
      const elapsed = Date.now() - Number(clientTimestamp);
      if (elapsed < 180000) {
        notes.push('[ACHTUNG] 极速提交');
      }
    }

    // 校验 D: 作答时间过长
    if (clientTimestamp) {
      const durationMs = Date.now() - Number(clientTimestamp);
      const durationMin = Math.floor(durationMs / 60000);
      if (durationMin > 35) {
        notes.push(`[ACHTUNG] 作答时间过长:${durationMin}分钟`);
      }
    }

    // 校验 E: 多次截屏检测
    if (body.prtscn_count && Number(body.prtscn_count) > 10) {
      notes.push(`[ACHTUNG] 多次截屏:${body.prtscn_count}次`);
    }
    
    const achtung_notes = notes.length > 0 ? notes.join(' ') : null;

    // 5. 将答题数据转换为安全字符串（邮箱数据此时已随 `parsedAnswers` 序列化在内）
    const answersString = JSON.stringify(parsedAnswers);

    // 6. 写入数据库 (采用多层平滑降级，确保即使数据库未添加独立的 email 列也绝不报错)
    try {
      // 优先尝试全字段插入（包含新增的 email 列）
      await env.DB.prepare(
        'INSERT INTO exam_records (user_uuid, qqid, exam_times, exam_result, achtung_notes, answers, email) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(user_uuid, targetQqid, exam_times, exam_result, achtung_notes, answersString, email).run();
    } catch (insertError) {
      const errorStr = String(insertError);
      if (errorStr.includes('no such column: email')) {
        // 如果数据库没有独立 email 列，平滑降级到只插入 answers 列（邮箱信息依然完好保存在 answers 的 JSON 字符串中）
        try {
          await env.DB.prepare(
            'INSERT INTO exam_records (user_uuid, qqid, exam_times, exam_result, achtung_notes, answers) VALUES (?, ?, ?, ?, ?, ?)'
          ).bind(user_uuid, targetQqid, exam_times, exam_result, achtung_notes, answersString).run();
        } catch (innerError) {
          if (String(innerError).includes('no such column: answers')) {
            await env.DB.prepare(
              'INSERT INTO exam_records (user_uuid, qqid, exam_times, exam_result, achtung_notes) VALUES (?, ?, ?, ?, ?)'
            ).bind(user_uuid, targetQqid, exam_times, exam_result, achtung_notes).run();
          } else {
            throw innerError;
          }
        }
      } else if (errorStr.includes('no such column: answers')) {
        await env.DB.prepare(
          'INSERT INTO exam_records (user_uuid, qqid, exam_times, exam_result, achtung_notes) VALUES (?, ?, ?, ?, ?)'
        ).bind(user_uuid, targetQqid, exam_times, exam_result, achtung_notes).run();
      } else {
        throw insertError;
      }
    }

    // 7. 传播 is_noted：如果同 user_uuid 有任何已标记记录，新记录也自动标记
    try {
      const notedCheck = await env.DB.prepare(
        'SELECT 1 FROM exam_records WHERE user_uuid = ? AND is_noted = 1 LIMIT 1'
      ).bind(user_uuid).first();
      if (notedCheck) {
        await env.DB.prepare(
          'UPDATE exam_records SET is_noted = 1 WHERE user_uuid = ?'
        ).bind(user_uuid).run();
      }
    } catch (e) {
      // is_noted 列可能尚不存在于旧数据库中，忽略
    }

    // Stage 1: Automatic email sending on submission disabled pending manual admin approval.
    // await dispatchBackgroundEmail(locals, () =>
    //   sendExamSubmissionEmail(env, {
    //     userUuid: user_uuid,
    //     qqid: targetQqid,
    //     to: email,
    //     username: parsedAnswers?.username ? String(parsedAnswers.username).trim() : '',
    //     appType: parsedAnswers?.app_type ? String(parsedAnswers.app_type).trim() : '',
    //     examResult: exam_result,
    //     examTimes: exam_times,
    //   })
    // );

    return new Response(JSON.stringify({
      success: true,
      exam_times,
      exam_result,
      notes: achtung_notes
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    console.error('exam-submit POST error:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};
