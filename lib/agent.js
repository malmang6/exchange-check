// 에이전트 흐름: ① 명단 정리 → ② 판정·대안 → ③ 메일 알림 을 이어서 실행하고 기록을 남긴다.
import fs from "node:fs/promises";
import path from "node:path";
import { store, getSchedule } from "./store.js";
import { judgeAll, addDays, todayStr } from "./rules.js";
import { explain } from "./ai.js";
import { sendMail, resultMail, reminderMail } from "./mailer.js";

const DATA = path.resolve(process.env.DATA_DIR || "data");
let logCache = null;
export async function getLog() {
  if (!logCache) { try { logCache = JSON.parse(await fs.readFile(path.join(DATA, "agent-log.json"), "utf8")); } catch { logCache = []; } }
  return logCache;
}
export async function log(agent, msg) {
  const l = await getLog();
  l.unshift({ at: new Date().toISOString(), agent, msg });
  logCache = l.slice(0, 100);
  console.log(`[${agent}] ${msg}`);
  try { await fs.mkdir(DATA, { recursive: true }); await fs.writeFile(path.join(DATA, "agent-log.json"), JSON.stringify(logCache, null, 1)); } catch {}
}

// ② + ③ : 한 학생 판정 → 저장 → 결과 메일
export async function judgeStudent(student, { reason = "학생 정보 입력", sendResultMail = true } = {}) {
  const [unis, sched] = await Promise.all([store.getUniversities("공개"), getSchedule()]);
  const judged = judgeAll(student, unis, sched);
  const expl = await explain(student, judged, unis, sched);
  const at = new Date().toISOString();
  await store.saveStudent({ ...student, judgedAt: at });
  await store.replaceResults(student.email, judged.results, unis, at);
  await log("판정·대안", `${reason} → ${unis.length}개 대학 판정 (가능 ${judged.counts.ok} · 조건부 ${judged.counts.cond} · 불가 ${judged.counts.no}), 설명: ${expl.source}`);
  const mail = resultMail(student, judged, unis, sched, expl);
  let mailStatus = "skipped";
  if (sendResultMail && student.consent) {
    try {
      const r = await sendMail({ to: student.email, ...mail });
      await store.markStudent(student.email, { 결과메일발송: new Date().toISOString() });
      mailStatus = r.delivered ? "sent" : "outbox";
      await log("메일 알림", `결과 요약 메일 ${r.delivered ? "발송" : "작성(SMTP 미설정, outbox 저장)"} → ${mask(student.email)}`);
    } catch (e) { mailStatus = "error"; await log("메일 알림", `결과 메일 발송 실패: ${e.message}`); }
  }
  return { unis, sched, judged, expl, mail, mailStatus };
}

// 관리자가 명단을 공개하면 기존 학생 전원을 다시 판정한다(메일은 다시 보내지 않음).
export async function rejudgeAll() {
  const students = await store.listStudents();
  for (const s of students) await judgeStudent(s, { reason: "교환지 명단 공개", sendResultMail: false });
  return students.length;
}

// 매일 실행: 마감 7일 전·1일 전 리마인더
export async function runReminders(today = todayStr()) {
  const sched = await getSchedule();
  const plan = [{ days: 7, field: "리마인더7일전발송", key: "remind7At" }, { days: 1, field: "리마인더1일전발송", key: "remind1At" }];
  const due = plan.filter((p) => addDays(sched.end, -p.days) === today);
  if (!due.length) return 0;
  let n = 0;
  for (const s of await store.listStudents()) {
    if (!s.consent || !s.email) continue;
    for (const p of due) {
      if (s[p.key]) continue;
      try {
        await sendMail({ to: s.email, ...reminderMail(s, sched, p.days) });
        await store.markStudent(s.email, { [p.field]: new Date().toISOString() });
        n++;
      } catch (e) { await log("메일 알림", `리마인더 실패 ${mask(s.email)}: ${e.message}`); }
    }
  }
  await log("메일 알림", `마감 ${due.map((d) => d.days + "일").join("·")} 전 리마인더 ${n}건 처리`);
  return n;
}

export const mask = (m) => String(m).replace(/^(.{2}).*(@.*)$/, "$1***$2");
