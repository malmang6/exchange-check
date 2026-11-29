// ③ 메일 알림. SMTP_HOST가 있으면 실제 발송, 없으면 data/outbox.json에 쌓는다(시연용).
import nodemailer from "nodemailer";
import fs from "node:fs/promises";
import path from "node:path";
import { fmtD, RULE } from "./rules.js";

const DATA = path.resolve(process.env.DATA_DIR || "data");
const DISCLAIMER = "AI 판정은 참고용입니다. 최종 자격과 선발은 국제처 선발요강·운영지침과 파견대학의 결정을 따릅니다.";
let transport;
export const mailEnabled = () => !!process.env.SMTP_HOST;

async function send({ to, subject, text }) {
  if (!mailEnabled()) {
    await fs.mkdir(DATA, { recursive: true });
    const f = path.join(DATA, "outbox.json");
    let box = []; try { box = JSON.parse(await fs.readFile(f, "utf8")); } catch {}
    box.push({ at: new Date().toISOString(), to, subject, text });
    await fs.writeFile(f, JSON.stringify(box.slice(-200), null, 1));
    return { delivered: false };
  }
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === "1",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  await transport.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
  return { delivered: true };
}

export function resultMail(student, judged, unis, sched, expl) {
  const byCode = Object.fromEntries(unis.map((u) => [u.code, u]));
  const { counts, results } = judged;
  const list = (st, n = 8) => results.filter((x) => x.status === st).slice(0, n);
  const lines = [
    `${student.dept} 학생님, 입력하신 정보로 2027-1학기 1차 교환지 ${results.length}곳을 판정했습니다.`, "",
    expl.summary, "",
    `■ 가능 (${counts.ok})`, ...(counts.ok ? list("ok").map((x) => `  - ${byCode[x.code].name} (${byCode[x.code].country})`) : ["  - 없음"]), "",
    `■ 조건부 (${counts.cond})`, ...(counts.cond ? list("cond").map((x) => `  - ${byCode[x.code].name} : ${x.rules.filter((r) => r.s !== "pass").map((r) => RULE[r.k]).join("·")} 확인`) : ["  - 없음"]), "",
    "■ 준비 순서", ...expl.next_steps.map((s, i) => `  ${i + 1}. ${s}`), "",
    "■ 일정", `  - 온라인 지원: ${fmtD(sched.start)} ~ ${fmtD(sched.end)}`, `  - 서류 제출 마감: ${fmtD(sched.docs)}`, "",
    "지원은 스마트학생지원시스템에서 직접 하셔야 합니다.", DISCLAIMER,
  ];
  return { subject: `[교환학생 판정] 가능 ${counts.ok}곳 · 조건부 ${counts.cond}곳 · 불가 ${counts.no}곳`, text: lines.join("\n") };
}

export function reminderMail(student, sched, daysLeft) {
  return {
    subject: `[교환학생] 1차 지원 마감 ${daysLeft}일 전 (${fmtD(sched.end)})`,
    text: [
      `${student.dept} 학생님, 2027-1학기 정규학기 해외파견 1차 온라인 지원 마감이 ${daysLeft}일 남았습니다.`, "",
      `  - 온라인 지원 마감: ${fmtD(sched.end)}`, `  - 서류 제출 마감: ${fmtD(sched.docs)}`, "",
      "조건이 바뀌었다면(새 어학성적 등) 판정기에서 다시 판정해 보세요.",
      "지원은 스마트학생지원시스템에서 직접 하셔야 합니다.", DISCLAIMER,
    ].join("\n"),
  };
}

export { send as sendMail };
