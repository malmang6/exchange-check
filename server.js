import express from "express";
import multer from "multer";
import cron from "node-cron";
import XLSX from "xlsx";
import path from "node:path";
import { store, getSchedule, setSchedule } from "./lib/store.js";
import { organizeRows, aiEnabled } from "./lib/ai.js";
import { mailEnabled } from "./lib/mailer.js";
import { judgeStudent, rejudgeAll, runReminders, getLog, log } from "./lib/agent.js";
import { TESTS, strToTests, testsToStr, RULE } from "./lib/rules.js";
import { SAMPLE_RAW } from "./lib/sample.js";

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.resolve("public")));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: e.message }); });

// ---------- ① 명단 정리 ----------
const CC = { 미국: "US", 캐나다: "CA", 영국: "GB", 독일: "DE", 프랑스: "FR", 네덜란드: "NL", 스웨덴: "SE", 오스트리아: "AT", 스페인: "ES", 일본: "JP", 중국: "CN", 대만: "TW", 베트남: "VN", 싱가포르: "SG", 호주: "AU", 이탈리아: "IT", 핀란드: "FI", 덴마크: "DK", 노르웨이: "NO", 벨기에: "BE", 스위스: "CH", 체코: "CZ", 폴란드: "PL", 헝가리: "HU", 멕시코: "MX", 브라질: "BR", 홍콩: "HK", 태국: "TH", 말레이시아: "MY", 인도네시아: "ID", 필리핀: "PH", 뉴질랜드: "NZ", 러시아: "RU", 튀르키예: "TR", 아일랜드: "IE", 포르투갈: "PT", 리투아니아: "LT", 라트비아: "LV", 에스토니아: "EE", 몽골: "MN", 카자흐스탄: "KZ", 우즈베키스탄: "UZ", 인도: "IN", 칠레: "CL", 아르헨티나: "AR", 콜롬비아: "CO", 페루: "PE", 그리스: "GR", 루마니아: "RO", 슬로바키아: "SK", 슬로베니아: "SI", 크로아티아: "HR", 아이슬란드: "IS", 이스라엘: "IL" };

async function organizeAndStoreDrafts(rawRows, source) {
  const rows = rawRows.map(([name, country, lang, seats, raw, majorRaw]) => ({
    name: String(name || "").trim(), country: String(country || "").trim(), lang: String(lang || "").trim(),
    seats: +seats || 0, raw: String(raw || ""), majorRaw: String(majorRaw || ""),
  })).filter((r) => r.name);
  await log("명단 정리", `${source}에서 ${rows.length}건을 받았습니다. ${aiEnabled() ? "Claude로" : "규칙 파서로(AI 키 없음)"} 정리합니다.`);
  const parsed = await organizeRows(rows, (m) => log("명단 정리", m));
  const seq = {};
  const unis = rows.map((r, i) => {
    const c = CC[r.country] || "XX"; seq[c] = (seq[c] || 0) + 1;
    return { ...r, ...parsed[i], code: `${c}-${String(seq[c]).padStart(2, "0")}` };
  });
  await store.replaceUniversities("검수대기", unis);
  await log("명단 정리", `${unis.length}건 정리 완료. 확인 필요 ${unis.filter((u) => u.flags.length).length}건 → 관리자 검수 대기`);
  return unis;
}

function readSheet(buf) {
  const wb = XLSX.read(buf, { type: "buffer" });
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
  const HDR = { name: /대학|university|기관/i, country: /국가|country/i, lang: /언어|language/i, seats: /인원|정원|quota|slot/i, raw: /자격|기준|요건|requirement|특이/i, major: /전공/i };
  const hi = aoa.findIndex((r) => r.some((c) => HDR.name.test(String(c))) && r.some((c) => HDR.country.test(String(c))));
  if (hi < 0) throw new Error("'대학명'과 '국가' 열을 찾지 못했습니다. 첫 줄에 열 이름을 넣어 주세요.");
  const h = aoa[hi].map(String); const col = {};
  const find = (re, not = -1) => h.findIndex((c, i) => i !== not && re.test(c));
  col.name = find(HDR.name); col.country = find(HDR.country); col.lang = find(HDR.lang); col.seats = find(HDR.seats);
  col.raw = find(/자격|요건|requirement/i); if (col.raw < 0) col.raw = find(/기준|특이/i);
  col.major = find(/전공\s*매칭|매칭|major/i, col.raw);
  return aoa.slice(hi + 1).filter((r) => String(r[col.name] || "").trim())
    .map((r) => ["name", "country", "lang", "seats", "raw", "major"].map((k) => (col[k] >= 0 ? r[col[k]] : "")));
}

// ---------- 공개 API ----------
const publicUni = (u) => ({ code: u.code, name: u.name, country: u.country, lang: u.lang, seats: u.seats, major: u.major, majorFields: u.majorFields, raw: u.raw, majorRaw: u.majorRaw });

app.get("/api/public", wrap(async (_req, res) => {
  const [unis, sched] = await Promise.all([store.getUniversities("공개"), getSchedule()]);
  res.json({
    sched, universities: unis.map(publicUni),
    tests: Object.fromEntries(Object.entries(TESTS).map(([k, v]) => [k, v.label])),
    mode: { ai: aiEnabled(), store: store.kind, mail: mailEnabled() ? "smtp" : "outbox" },
  });
}));

function validateStudent(b) {
  const errs = [];
  const s = {
    dept: String(b.dept || "").trim(), sem: parseInt(b.sem, 10), gpa: parseFloat(b.gpa), warn: !!b.warn,
    tests: (Array.isArray(b.tests) ? b.tests : []).slice(0, 3).map((t) => ({ t: TESTS[t?.t] ? t.t : "", score: String(t?.score || "").trim(), date: /^\d{4}-\d{2}-\d{2}$/.test(t?.date) ? t.date : "" })),
    countries: (Array.isArray(b.countries) ? b.countries : []).map(String).slice(0, 60),
    email: String(b.email || "").trim().toLowerCase(), consent: !!b.consent,
  };
  if (!s.dept) errs.push("학과를 입력하세요.");
  if (isNaN(s.sem) || s.sem < 0 || s.sem > 16) errs.push("이수 학기를 입력하세요.");
  if (isNaN(s.gpa) || s.gpa < 0 || s.gpa > 4.5) errs.push("평점은 0~4.5 사이로 입력하세요.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email)) errs.push("메일 주소를 정확히 입력하세요. 판정 결과를 저장하는 데 씁니다.");
  s.tests.forEach((t, i) => { if (t.t && t.score) { const v = TESTS[t.t].val(t.score); if (isNaN(v) || v < 0) errs.push(`시험 ${i + 1} 점수 형식을 확인하세요.`); if (!t.date) errs.push(`시험 ${i + 1} 응시일을 입력하세요.`); } });
  return { errs, s };
}

app.post("/api/judge", wrap(async (req, res) => {
  const { errs, s } = validateStudent(req.body || {});
  if (errs.length) return res.status(400).json({ error: errs[0] });
  const out = await judgeStudent(s);
  const byCode = Object.fromEntries(out.unis.map((u) => [u.code, publicUni(u)]));
  res.json({
    counts: out.judged.counts, results: out.judged.results.map((r) => ({ ...r, uni: byCode[r.code] })),
    explanation: out.expl, mail: out.mail, mailStatus: out.mailStatus, sched: out.sched, rules: RULE,
  });
}));

// ---------- 관리자 API ----------
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const admin = (req, res, next) => {
  if (!ADMIN_TOKEN || req.get("x-admin-token") === ADMIN_TOKEN) return next();
  res.status(401).json({ error: "관리자 토큰이 맞지 않습니다." });
};
const adminUni = (u) => ({ ...u, testsText: testsToStr(u.tests) });

app.get("/api/admin/state", admin, wrap(async (_req, res) => {
  const [drafts, published, logRows] = await Promise.all([store.getUniversities("검수대기"), store.getUniversities("공개"), getLog()]);
  res.json({ drafts: drafts.map(adminUni), published: published.map(adminUni), log: logRows.slice(0, 40), tokenRequired: !!ADMIN_TOKEN });
}));
app.post("/api/admin/upload", admin, upload.single("file"), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "파일이 없습니다." });
  let rows; try { rows = readSheet(req.file.buffer); } catch (e) { return res.status(400).json({ error: e.message }); }
  const unis = await organizeAndStoreDrafts(rows, req.file.originalname);
  res.json({ drafts: unis.map(adminUni) });
}));
app.post("/api/admin/sample", admin, wrap(async (_req, res) => {
  const unis = await organizeAndStoreDrafts(SAMPLE_RAW, "예시 원문");
  res.json({ drafts: unis.map(adminUni) });
}));
app.post("/api/admin/publish", admin, wrap(async (req, res) => {
  const list = Array.isArray(req.body?.universities) ? req.body.universities : [];
  if (!list.length) return res.status(400).json({ error: "공개할 대학이 없습니다. 확인 칸을 체크하세요." });
  const unis = list.map((u) => ({
    code: String(u.code), name: String(u.name), country: String(u.country || ""), lang: String(u.lang || ""), seats: +u.seats || 0,
    gpa: u.gpa === "" || u.gpa == null ? null : +u.gpa, sem: u.sem === "" || u.sem == null ? null : +u.sem,
    tests: strToTests(u.testsText), area: !!u.area, major: ["필수", "권장"].includes(u.major) ? u.major : "제한없음",
    majorFields: (Array.isArray(u.majorFields) ? u.majorFields : String(u.majorFields || "").split(/,\s*/)).filter(Boolean),
    raw: String(u.raw || ""), majorRaw: String(u.majorRaw || ""), flags: [], source: String(u.source || "") + "+관리자 확인",
  }));
  await store.replaceUniversities("공개", unis);
  await store.replaceUniversities("검수대기", []);
  await log("명단 정리", `관리자 확인 ${unis.length}건을 공개했습니다.`);
  res.json({ published: unis.length });
  rejudgeAll().then((n) => log("판정·대안", `명단 공개에 따라 학생 ${n}명을 다시 판정했습니다.`)).catch((e) => log("판정·대안", "재판정 실패: " + e.message));
}));
app.put("/api/admin/schedule", admin, wrap(async (req, res) => {
  const cur = await getSchedule(); const next = { ...cur };
  for (const k of ["start", "end", "docs", "lang"]) if (/^\d{4}-\d{2}-\d{2}$/.test(req.body?.[k])) next[k] = req.body[k];
  await setSchedule(next);
  await log("판정·대안", "선발요강 일정을 바꿨습니다. 마감일·리마인더 날짜를 다시 계산합니다.");
  res.json(next);
}));
app.post("/api/admin/run-reminders", admin, wrap(async (req, res) => {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.date) ? req.body.date : undefined;
  res.json({ sent: await runReminders(day) });
}));

// ---------- 시작 ----------
async function seedIfEmpty() {
  if ((await store.getUniversities("공개")).length || process.env.SEED_SAMPLE === "0") return;
  const { parseCriteria, parseMajor } = await import("./lib/rules.js");
  const seq = {};
  const unis = SAMPLE_RAW.map(([name, country, lang, seats, raw, majorRaw]) => {
    const c = CC[country] || "XX"; seq[c] = (seq[c] || 0) + 1;
    const p = parseCriteria(raw), m = parseMajor(majorRaw);
    return { code: `${c}-${String(seq[c]).padStart(2, "0")}`, name, country, lang, seats, raw, majorRaw, gpa: p.gpa, sem: p.sem, tests: p.tests, area: p.area, major: m.type, majorFields: m.fields, flags: [], source: "예시" };
  });
  await store.replaceUniversities("공개", unis);
  await log("명단 정리", `공개된 명단이 없어 시연용 예시 ${unis.length}건을 넣었습니다.`);
}

cron.schedule(process.env.REMINDER_CRON || "0 9 * * *", () => runReminders().catch((e) => log("메일 알림", "리마인더 작업 실패: " + e.message)), { timezone: "Asia/Seoul" });

const PORT = +(process.env.PORT || 3000);
seedIfEmpty().catch((e) => console.error("예시 데이터 준비 실패:", e.message)).finally(() => {
  app.listen(PORT, () => console.log(`판정기 서버 http://localhost:${PORT}  (AI: ${aiEnabled() ? "Claude" : "끔"}, 저장: ${store.kind}, 메일: ${mailEnabled() ? "SMTP" : "outbox"}, 관리자 토큰: ${ADMIN_TOKEN ? "설정됨" : "없음"})`));
});
