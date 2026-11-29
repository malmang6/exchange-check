// Airtable 베이스에 표 3개(대학 / 학생 / 판정 결과)를 만든다. 이미 있는 표는 건너뛴다.
// 필요: AIRTABLE_TOKEN (scope: data.records:read, data.records:write, schema.bases:read, schema.bases:write), AIRTABLE_BASE_ID
const token = process.env.AIRTABLE_TOKEN, base = process.env.AIRTABLE_BASE_ID;
if (!token || !base) { console.error("AIRTABLE_TOKEN과 AIRTABLE_BASE_ID를 설정하세요."); process.exit(1); }

const text = (name) => ({ name, type: "singleLineText" });
const long = (name) => ({ name, type: "multilineText" });
const num = (name, precision = 0) => ({ name, type: "number", options: { precision } });
const check = (name) => ({ name, type: "checkbox", options: { icon: "check", color: "greenBright" } });
const select = (name, choices) => ({ name, type: "singleSelect", options: { choices: choices.map((c) => ({ name: c })) } });
const when = (name) => ({ name, type: "dateTime", options: { dateFormat: { name: "iso" }, timeFormat: { name: "24hour" }, timeZone: "Asia/Seoul" } });

const TABLES = [
  { name: "대학", description: "교환지 리스트. AI 정리 + 관리자 확인", fields: [
    text("코드"), text("대학명"), text("국가"), text("언어"), num("선발인원"), num("학점기준", 2), num("학기기준"),
    text("어학기준"), check("영역별조건"), select("전공매칭", ["제한없음", "권장", "필수"]), text("전공분야"),
    long("자격기준원문"), long("전공매칭원문"), long("확인필요"), text("정리방식"), select("상태", ["검수대기", "공개"]),
  ] },
  { name: "학생", description: "학생 입력 + 메일 발송 기록", fields: [
    text("메일"), text("학과"), num("이수학기"), num("학점", 2), check("학사경고"), long("어학성적"), text("희망국가"),
    check("알림동의"), when("판정시각"), when("결과메일발송"), when("리마인더7일전발송"), when("리마인더1일전발송"),
  ] },
  { name: "판정 결과", description: "학생 × 대학 판정. 결과는 규칙으로 결정", fields: [
    text("키"), text("학생메일"), text("대학코드"), text("대학명"), select("결과", ["가능", "조건부", "불가"]),
    long("이유"), long("대안"), when("판정시각"),
  ] },
];

const call = async (method, url, body) => {
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${j?.error?.message || j?.error?.type || res.statusText}`);
  return j;
};

const meta = `https://api.airtable.com/v0/meta/bases/${base}/tables`;
const existing = new Set((await call("GET", meta)).tables.map((t) => t.name));
for (const t of TABLES) {
  if (existing.has(t.name)) { console.log(`- '${t.name}' 표가 이미 있어 건너뜁니다. 필드 이름이 README와 같은지 확인하세요.`); continue; }
  await call("POST", meta, t);
  console.log(`✓ '${t.name}' 표를 만들었습니다 (${t.fields.length}개 필드).`);
}
