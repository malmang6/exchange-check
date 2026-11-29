// 저장소: AIRTABLE_TOKEN + AIRTABLE_BASE_ID가 있으면 Airtable, 없으면 data/*.json 로컬 파일.
// 표 이름과 필드 이름은 scripts/setup-airtable.js가 만드는 것과 같다.
import fs from "node:fs/promises";
import path from "node:path";
import { testsToStr, strToTests } from "./rules.js";

const DATA = path.resolve(process.env.DATA_DIR || "data");
export const T = { uni: "대학", student: "학생", result: "판정 결과" };

// ---------- 공통 변환 ----------
const uniToFields = (u, status) => ({
  코드: u.code, 대학명: u.name, 국가: u.country, 언어: u.lang, 선발인원: u.seats,
  학점기준: u.gpa, 학기기준: u.sem, 어학기준: testsToStr(u.tests), 영역별조건: !!u.area,
  전공매칭: u.major, 전공분야: u.majorFields.join(", "), 자격기준원문: u.raw, 전공매칭원문: u.majorRaw || "",
  확인필요: (u.flags || []).join(" · "), 정리방식: u.source || "", 상태: status,
});
const fieldsToUni = (f) => ({
  code: f.코드, name: f.대학명, country: f.국가 || "", lang: f.언어 || "", seats: f.선발인원 || 0,
  gpa: f.학점기준 ?? null, sem: f.학기기준 ?? null, tests: strToTests(f.어학기준), area: !!f.영역별조건,
  major: f.전공매칭 || "제한없음", majorFields: String(f.전공분야 || "").split(/,\s*/).filter(Boolean),
  raw: f.자격기준원문 || "", majorRaw: f.전공매칭원문 || "", flags: String(f.확인필요 || "").split(" · ").filter(Boolean),
  source: f.정리방식 || "", status: f.상태,
});
const studentToFields = (s) => ({
  메일: s.email, 학과: s.dept, 이수학기: s.sem, 학점: s.gpa, 학사경고: !!s.warn,
  어학성적: JSON.stringify(s.tests.filter((t) => t.t)), 희망국가: s.countries.join(", "), 알림동의: !!s.consent,
  판정시각: s.judgedAt,
});
const fieldsToStudent = (f, id) => ({
  id, email: f.메일, dept: f.학과 || "", sem: f.이수학기 || 0, gpa: f.학점 || 0, warn: !!f.학사경고,
  tests: (() => { try { return JSON.parse(f.어학성적 || "[]"); } catch { return []; } })(),
  countries: String(f.희망국가 || "").split(/,\s*/).filter(Boolean), consent: !!f.알림동의, judgedAt: f.판정시각,
  resultMailAt: f.결과메일발송, remind7At: f.리마인더7일전발송, remind1At: f.리마인더1일전발송,
});
const resultToFields = (email, r, uni, sentAt) => ({
  키: `${email}|${r.code}`, 학생메일: email, 대학코드: r.code, 대학명: uni?.name || "",
  결과: { ok: "가능", cond: "조건부", no: "불가" }[r.status],
  이유: r.rules.map((x) => `[${x.s === "pass" ? "충족" : x.s === "cond" ? "확인" : "미충족"}] ${x.text}`).join("\n"),
  대안: r.alts.map((a) => `${a.h}: ${a.t}`).join("\n"),
  판정시각: sentAt,
});

// ---------- Airtable ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class AirtableStore {
  kind = "airtable";
  constructor(token, base) { this.token = token; this.base = base; }
  async req(method, table, { query = "", body } = {}) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await fetch(`https://api.airtable.com/v0/${this.base}/${encodeURIComponent(table)}${query}`, {
        method, headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 429) { await sleep(1000 * (attempt + 1)); continue; }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Airtable ${method} ${table} ${res.status}: ${json?.error?.message || json?.error?.type || res.statusText}`);
      await sleep(210); // 베이스당 초당 5회 제한
      return json;
    }
    throw new Error("Airtable 요청이 계속 제한되었습니다(429).");
  }
  async all(table, formula) {
    const out = []; let offset;
    do {
      const q = new URLSearchParams({ pageSize: "100" });
      if (formula) q.set("filterByFormula", formula);
      if (offset) q.set("offset", offset);
      const j = await this.req("GET", table, { query: "?" + q });
      out.push(...j.records); offset = j.offset;
    } while (offset);
    return out;
  }
  async createMany(table, fieldsList) {
    for (let i = 0; i < fieldsList.length; i += 10)
      await this.req("POST", table, { body: { typecast: true, records: fieldsList.slice(i, i + 10).map((fields) => ({ fields })) } });
  }
  async deleteMany(table, ids) {
    for (let i = 0; i < ids.length; i += 10)
      await this.req("DELETE", table, { query: "?" + ids.slice(i, i + 10).map((id) => "records[]=" + id).join("&") });
  }
  async getUniversities(status) {
    const recs = await this.all(T.uni, status ? `{상태}='${status}'` : undefined);
    return recs.map((r) => fieldsToUni(r.fields)).sort((a, b) => a.code.localeCompare(b.code));
  }
  async replaceUniversities(status, unis) {
    const old = await this.all(T.uni, `{상태}='${status}'`);
    await this.deleteMany(T.uni, old.map((r) => r.id));
    await this.createMany(T.uni, unis.map((u) => uniToFields(u, status)));
  }
  async findStudent(email) {
    const recs = await this.all(T.student, `{메일}='${email.replace(/'/g, "\\'")}'`);
    return recs[0] ? fieldsToStudent(recs[0].fields, recs[0].id) : null;
  }
  async saveStudent(s) {
    const prev = await this.findStudent(s.email);
    if (prev) await this.req("PATCH", T.student, { body: { typecast: true, records: [{ id: prev.id, fields: studentToFields(s) }] } });
    else await this.createMany(T.student, [studentToFields(s)]);
  }
  async markStudent(email, fields) {
    const prev = await this.findStudent(email);
    if (prev) await this.req("PATCH", T.student, { body: { typecast: true, records: [{ id: prev.id, fields }] } });
  }
  async listStudents() { return (await this.all(T.student)).map((r) => fieldsToStudent(r.fields, r.id)); }
  async replaceResults(email, results, unis, at) {
    const old = await this.all(T.result, `{학생메일}='${email.replace(/'/g, "\\'")}'`);
    await this.deleteMany(T.result, old.map((r) => r.id));
    const byCode = Object.fromEntries(unis.map((u) => [u.code, u]));
    await this.createMany(T.result, results.map((r) => resultToFields(email, r, byCode[r.code], at)));
  }
}

// ---------- 로컬 JSON (개발·시연용) ----------
class LocalStore {
  kind = "local";
  async read(name) { try { return JSON.parse(await fs.readFile(path.join(DATA, name + ".json"), "utf8")); } catch { return []; } }
  async write(name, v) { await fs.mkdir(DATA, { recursive: true }); await fs.writeFile(path.join(DATA, name + ".json"), JSON.stringify(v, null, 1)); }
  async getUniversities(status) {
    return (await this.read("universities")).filter((f) => !status || f.상태 === status).map(fieldsToUni).sort((a, b) => a.code.localeCompare(b.code));
  }
  async replaceUniversities(status, unis) {
    const keep = (await this.read("universities")).filter((f) => f.상태 !== status);
    await this.write("universities", [...keep, ...unis.map((u) => uniToFields(u, status))]);
  }
  async findStudent(email) { const f = (await this.read("students")).find((x) => x.메일 === email); return f ? fieldsToStudent(f, email) : null; }
  async saveStudent(s) {
    const all = await this.read("students"); const i = all.findIndex((x) => x.메일 === s.email);
    if (i >= 0) all[i] = { ...all[i], ...studentToFields(s) }; else all.push(studentToFields(s));
    await this.write("students", all);
  }
  async markStudent(email, fields) {
    const all = await this.read("students"); const i = all.findIndex((x) => x.메일 === email);
    if (i >= 0) { all[i] = { ...all[i], ...fields }; await this.write("students", all); }
  }
  async listStudents() { return (await this.read("students")).map((f) => fieldsToStudent(f, f.메일)); }
  async replaceResults(email, results, unis, at) {
    const byCode = Object.fromEntries(unis.map((u) => [u.code, u]));
    const keep = (await this.read("results")).filter((r) => r.학생메일 !== email);
    await this.write("results", [...keep, ...results.map((r) => resultToFields(email, r, byCode[r.code], at))]);
  }
}

export const store = process.env.AIRTABLE_TOKEN && process.env.AIRTABLE_BASE_ID
  ? new AirtableStore(process.env.AIRTABLE_TOKEN, process.env.AIRTABLE_BASE_ID)
  : new LocalStore();

// 선발요강 일정 (관리자 화면에서 수정, 로컬 파일에 저장)
const DEFAULT_SCHED = {
  start: process.env.APPLY_START || "2026-12-08", end: process.env.APPLY_END || "2026-12-17",
  docs: process.env.DOCS_END || "2026-12-18", lang: process.env.LANG_VALID_FROM || "2024-11-01",
};
export async function getSchedule() {
  try { return { ...DEFAULT_SCHED, ...JSON.parse(await fs.readFile(path.join(DATA, "schedule.json"), "utf8")) }; } catch { return DEFAULT_SCHED; }
}
export async function setSchedule(s) {
  await fs.mkdir(DATA, { recursive: true });
  await fs.writeFile(path.join(DATA, "schedule.json"), JSON.stringify(s, null, 1));
}
