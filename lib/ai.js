// Claude 호출 두 가지:
//  ① 명단 정리 — 글로 적힌 자격기준을 칸으로 나눈다 (관리자가 검수 후 공개)
//  ② 판정 설명 — 규칙 엔진이 정한 결과를 바꾸지 않고, 부족한 점과 준비 순서를 글로 정리한다
// ANTHROPIC_API_KEY 등 자격 증명이 없으면 규칙 기반 대체 동작을 쓴다.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { TEST_KEYS, TESTS, parseCriteria, parseMajor, RULE } from "./rules.js";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
export const aiEnabled = () => process.env.AI_DISABLED !== "1" && !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
let client;
const getClient = () => (client ??= new Anthropic());

// 구조화 출력 + 서버 측 거절 대체 모델(fallbacks: "default")
async function askJSON({ system, user, schema, zodSchema, effort = "low", maxTokens = 16000 }) {
  const res = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort, format: { type: "json_schema", schema } },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason === "refusal") throw new Error("모델이 요청을 거절했습니다: " + (res.stop_details?.category ?? "unknown"));
  if (res.stop_reason === "max_tokens") throw new Error("응답이 길이 제한에서 잘렸습니다.");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return zodSchema.parse(JSON.parse(text));
}

// ---------- ① 명단 정리 ----------
const ORG_SCHEMA = {
  type: "object", additionalProperties: false, required: ["rows"],
  properties: {
    rows: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["index", "gpa", "semesters", "tests", "area_minimum", "major_type", "major_fields", "review_notes"],
        properties: {
          index: { type: "integer" },
          gpa: { type: ["number", "null"], description: "4.5 만점 기준 최소 평점. 4.0 만점 등 다른 척도면 4.5로 환산하지 말고 null + review_notes" },
          semesters: { type: ["integer", "null"], description: "파견 전 이수해야 하는 최소 학기 수. 'N학년 이상'은 (N-1)*2" },
          tests: {
            type: "array",
            items: {
              type: "object", additionalProperties: false, required: ["test", "min"],
              properties: { test: { type: "string", enum: TEST_KEYS }, min: { type: "string", description: "총점 기준. TOEFL '80', IELTS '6.5', JLPT 'N2', HSK '5', CEFR 'B2'" } },
            },
          },
          area_minimum: { type: "boolean", description: "영역별/섹션별 최소 점수 조건이 있으면 true" },
          major_type: { type: "string", enum: ["필수", "권장", "제한없음"] },
          major_fields: { type: "array", items: { type: "string" } },
          review_notes: { type: "array", items: { type: "string" }, description: "관리자가 확인해야 할 애매한 점, 칸에 넣지 못한 추가 요건(면접, 추천서, 다른 척도의 학점 등)" },
        },
      },
    },
  },
};
const OrgZ = z.object({
  rows: z.array(z.object({
    index: z.number().int(), gpa: z.number().nullable(), semesters: z.number().int().nullable(),
    tests: z.array(z.object({ test: z.enum(TEST_KEYS), min: z.string() })),
    area_minimum: z.boolean(), major_type: z.enum(["필수", "권장", "제한없음"]),
    major_fields: z.array(z.string()), review_notes: z.array(z.string()),
  })),
});

const ORG_SYSTEM = `부산대학교 국제처의 교환학생 교환지 리스트를 정리하는 일을 돕습니다.
각 행의 '자격기준' 원문과 '전공매칭' 원문을 읽고 칸으로 나눕니다. 원문에 없는 값은 지어내지 말고 null 또는 빈 배열로 둡니다.
어학 기준은 '이 중 하나 이상 충족'으로 판정되므로 원문에 나열된 시험을 모두 넣습니다. 원문이 특정 시험을 불인정한다고 하면 넣지 않습니다.
확신이 없는 부분은 review_notes에 한국어로 짧게 적습니다. 관리자가 이 메모를 보고 검수합니다.`;

function fromRegex(row) {
  const p = parseCriteria(row.raw), mj = parseMajor(row.majorRaw);
  return { gpa: p.gpa, sem: p.sem, tests: p.tests, area: p.area, major: mj.type, majorFields: mj.fields, flags: p.flags, source: "규칙" };
}

// rows: [{name,country,lang,seats,raw,majorRaw}] → 같은 순서의 정리 결과
export async function organizeRows(rows, log = () => {}) {
  if (!aiEnabled()) return rows.map(fromRegex);
  const out = new Array(rows.length);
  const CHUNK = 25;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const listing = part.map((r, j) => `#${i + j} | ${r.name} | ${r.country} | ${r.lang}\n자격기준: ${r.raw}\n전공매칭: ${r.majorRaw || "(없음)"}`).join("\n\n");
    try {
      const { rows: got } = await askJSON({ system: ORG_SYSTEM, user: `다음 ${part.length}개 행을 정리하세요. index는 # 뒤 번호를 그대로 씁니다.\n\n${listing}`, schema: ORG_SCHEMA, zodSchema: OrgZ });
      for (const g of got) {
        if (g.index < i || g.index >= i + part.length) continue;
        const rx = fromRegex(rows[g.index]);
        const tests = g.tests.map((t) => ({ t: t.test, min: TESTS[t.test].val(t.min) })).filter((t) => !isNaN(t.min) && t.min >= 0);
        const flags = [...g.review_notes];
        // 규칙 파서와 숫자가 다르면 관리자 확인으로 넘긴다
        if (rx.gpa != null && g.gpa != null && rx.gpa !== g.gpa) flags.push(`학점 해석 불일치 (AI ${g.gpa} / 규칙 ${rx.gpa})`);
        if (rx.sem != null && g.semesters != null && rx.sem !== g.semesters) flags.push(`학기 해석 불일치 (AI ${g.semesters} / 규칙 ${rx.sem})`);
        if (g.gpa == null) flags.push("학점 기준 없음");
        if (g.semesters == null) flags.push("학기 기준 없음");
        out[g.index] = { gpa: g.gpa, sem: g.semesters, tests, area: g.area_minimum, major: g.major_type, majorFields: g.major_fields, flags, source: "AI" };
      }
      log(`AI가 ${i + 1}~${i + part.length}행을 정리했습니다.`);
    } catch (e) {
      log(`AI 정리 실패(${i + 1}~${i + part.length}행): ${e.message} → 규칙 파서로 대신 정리합니다.`);
    }
    for (let j = i; j < i + part.length; j++) if (!out[j]) out[j] = { ...fromRegex(rows[j]), flags: [...fromRegex(rows[j]).flags, "AI 정리 누락 — 규칙 파서 결과"] };
  }
  return out;
}

// ---------- ② 판정 설명 ----------
const EXP_SCHEMA = {
  type: "object", additionalProperties: false, required: ["summary", "next_steps"],
  properties: {
    summary: { type: "string", description: "3~4문장. 판정 결과 전체를 학생에게 설명" },
    next_steps: { type: "array", items: { type: "string" }, description: "우선순위 순서의 준비 항목 2~4개, 각 한 문장" },
  },
};
const ExpZ = z.object({ summary: z.string(), next_steps: z.array(z.string()) });

const EXP_SYSTEM = `교환학생을 준비하는 부산대 학부생에게 판정 결과를 설명합니다.
판정(가능/조건부/불가)은 규칙으로 이미 정해졌습니다. 판정을 바꾸거나 새 판정을 내리지 말고, 주어진 사실만 근거로 설명합니다.
주어진 데이터에 없는 시험 일정, 점수 환산, 합격 가능성은 말하지 않습니다. 존댓말로 간결하게 씁니다.`;

export function templateExplain(student, judged, unis, sched) {
  const { counts, results } = judged;
  const weak = [...new Set(results.filter((x) => x.status !== "ok").flatMap((x) => x.rules.filter((r) => r.s !== "pass").map((r) => RULE[r.k])))];
  const summary = `${unis.length}개 대학 중 가능 ${counts.ok}곳, 조건부 ${counts.cond}곳, 불가 ${counts.no}곳입니다.` +
    (weak.length ? ` 주로 ${weak.join(", ")} 항목에서 보완이나 확인이 필요합니다.` : " 모든 규칙을 충족한 대학 위주로 지망을 정하면 됩니다.");
  const steps = [];
  if (weak.includes("어학")) steps.push("어학 기준이 부족한 대학이 있으면, 마감 전에 성적표가 나오는 시험 일정을 먼저 확인하세요.");
  if (weak.includes("전공")) steps.push("전공매칭 필수·권장 대학은 파견대학 과목 목록을 확인하세요.");
  steps.push(`1차 온라인 지원은 ${sched.start} ~ ${sched.end}입니다. 스마트학생지원시스템에서 직접 지원하세요.`);
  return { summary, next_steps: steps, source: "template" };
}

export async function explain(student, judged, unis, sched) {
  if (!aiEnabled()) return templateExplain(student, judged, unis, sched);
  const byCode = Object.fromEntries(unis.map((u) => [u.code, u]));
  const lines = judged.results.map((x) => {
    const u = byCode[x.code];
    const issues = x.rules.filter((r) => r.s !== "pass").map((r) => `${RULE[r.k]}: ${r.text}`).join(" / ") || "모든 규칙 충족";
    return `- [${{ ok: "가능", cond: "조건부", no: "불가" }[x.status]}] ${u.name} (${u.country}) — ${issues}`;
  }).join("\n");
  const user = `학생: ${student.dept}, 이수 ${student.sem}학기, 평점 ${student.gpa}/4.5, 희망 국가: ${student.countries.join(", ") || "없음"}
지원 일정: 온라인 지원 ${sched.start} ~ ${sched.end}, 서류 마감 ${sched.docs}
판정 결과 (가능 ${judged.counts.ok} / 조건부 ${judged.counts.cond} / 불가 ${judged.counts.no}):
${lines}`;
  try {
    const r = await askJSON({ system: EXP_SYSTEM, user, schema: EXP_SCHEMA, zodSchema: ExpZ, effort: "low", maxTokens: 4000 });
    return { ...r, source: "AI" };
  } catch (e) {
    console.error("[explain] AI 설명 실패, 템플릿 사용:", e.message);
    return templateExplain(student, judged, unis, sched);
  }
}
