// 판정 규칙 엔진. 숫자 비교는 전부 여기서 결정하고, AI는 이 결과를 바꾸지 않는다.

export const CEFR = ["A1", "A2", "B1", "B2", "C1", "C2"];
const cefr = (v) => CEFR.indexOf(String(v).toUpperCase().trim());

export const TESTS = {
  TOEFL: { label: "TOEFL iBT", val: (v) => parseFloat(v), fmt: (v) => String(v) },
  IELTS: { label: "IELTS", val: (v) => parseFloat(v), fmt: (v) => String(v) },
  TOEIC: { label: "TOEIC", val: (v) => parseFloat(v), fmt: (v) => String(v) },
  JLPT: { label: "JLPT", val: (v) => { const m = String(v).match(/[1-5]/); return m ? 6 - +m[0] : NaN; }, fmt: (v) => "N" + (6 - v) },
  HSK: { label: "HSK", val: (v) => { const m = String(v).match(/[1-6]/); return m ? +m[0] : NaN; }, fmt: (v) => v + "급" },
  DELF: { label: "DELF/DALF", val: cefr, fmt: (v) => CEFR[v] },
  DELE: { label: "DELE", val: cefr, fmt: (v) => CEFR[v] },
  GOETHE: { label: "Goethe/TestDaF", val: cefr, fmt: (v) => CEFR[v] },
};
export const TEST_KEYS = Object.keys(TESTS);
export const reqText = (r) => TESTS[r.t].label + " " + TESTS[r.t].fmt(r.min);
const SHORT = { TOEFL: "TOEFL", IELTS: "IELTS", TOEIC: "TOEIC", JLPT: "JLPT", HSK: "HSK", DELF: "DELF", DELE: "DELE", GOETHE: "Goethe" };

// "TOEFL 80, IELTS 6.5" <-> [{t,min}]
export function testsToStr(ts) {
  return ts.map((q) => SHORT[q.t] + " " + TESTS[q.t].fmt(q.min).replace("급", "")).join(", ");
}
export function strToTests(s) {
  const out = [];
  String(s || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean).forEach((p) => {
    const m = p.match(/^(TOEFL|IELTS|TOEIC|JLPT|HSK|DELF|DALF|DELE|GOETHE|TESTDAF)\s*(?:IBT)?\s*(.+)$/i);
    if (!m) return;
    let t = m[1].toUpperCase();
    if (t === "DALF") t = "DELF";
    if (t === "TESTDAF") t = "GOETHE";
    const v = TESTS[t].val(m[2]);
    if (!isNaN(v) && v >= 0) out.push({ t, min: v });
  });
  return out;
}

// 규칙 기반 원문 파서. AI 정리의 교차 확인용이자, API 키가 없을 때의 대체 수단.
export function parseCriteria(raw) {
  const s = String(raw || "");
  const out = { gpa: null, sem: null, tests: [], area: false, flags: [] };
  let m = s.match(/(\d\.\d{1,2})\s*\/\s*4\.5/) || s.match(/(?:학점|평점|GPA)\s*[:：]?\s*(\d\.\d{1,2})/i);
  if (m) out.gpa = +m[1]; else out.flags.push("학점 기준 없음");
  m = s.match(/(\d{1,2})\s*학기\s*(?:이상)?\s*(?:이수)?/);
  if (m) out.sem = +m[1];
  else if ((m = s.match(/(\d)\s*학년\s*(?:이상)?/))) out.sem = (+m[1] - 1) * 2;
  else out.flags.push("학기 기준 없음");
  const pats = [
    ["TOEFL", /TOEFL\s*(?:iBT)?\s*[:：]?\s*(\d{2,3})/i], ["IELTS", /IELTS\s*[:：]?\s*(\d(?:\.\d)?)/i],
    ["TOEIC", /TOEIC\s*[:：]?\s*(\d{3})/i], ["JLPT", /JLPT\s*(N[1-5])/i], ["HSK", /HSK\s*([1-6])\s*급?/i],
    ["DELF", /(?:DELF|DALF)\s*([ABC][12])/i], ["DELE", /DELE\s*([ABC][12])/i],
    ["GOETHE", /(?:Goethe|TestDaF|괴테)\s*(?:-?Zertifikat)?\s*([ABC][12])/i],
  ];
  for (const [t, re] of pats) {
    const mm = s.match(re);
    if (mm) { const v = TESTS[t].val(mm[1]); if (!isNaN(v) && v >= 0) out.tests.push({ t, min: v }); }
  }
  out.area = /영역별|각\s*영역|섹션별|sub-?score|band/i.test(s);
  if (!out.tests.length && !/어학\s*(?:면제|불필요|없음)/.test(s)) out.flags.push("어학 기준을 찾지 못함");
  if (/면접|추천서|포트폴리오|별도/.test(s)) out.flags.push("추가 요건 확인");
  return out;
}
export function parseMajor(v) {
  const s = String(v || "").trim();
  const type = /필수/.test(s) ? "필수" : /권장/.test(s) ? "권장" : "제한없음";
  const fields = s.replace(/^(필수|권장|제한없음)\s*[:：]?\s*/, "").split(/[,·/、]\s*/).map((x) => x.trim()).filter(Boolean);
  return { type, fields: type === "제한없음" ? [] : fields };
}

// ---------- 날짜 ----------
export const todayStr = (tz = "Asia/Seoul") => new Date().toLocaleDateString("sv-SE", { timeZone: tz });
const toDate = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const fmtD = (s) => { const d = toDate(s); return (d.getUTCMonth() + 1) + "월 " + d.getUTCDate() + "일(" + "일월화수목금토"[d.getUTCDay()] + ")"; };

// ---------- 판정 ----------
export const RULE = { 1: "학사경고", 2: "학점", 3: "이수 학기", 4: "어학", 5: "전공" };

function validTests(st, sched) {
  const today = todayStr();
  return (st.tests || []).filter((x) => x.t && TESTS[x.t] && x.score !== "").map((x) => {
    const v = TESTS[x.t].val(x.score);
    const inRange = !!x.date && x.date >= sched.lang && x.date <= today;
    return { ...x, v, inRange, bad: isNaN(v) || v < 0 };
  });
}

function judgeOne(st, u, all, sched) {
  const r = [];
  r.push(st.warn
    ? { k: 1, s: "fail", text: "직전학기 학사경고가 있어 공통 지원자격을 충족하지 않습니다." }
    : { k: 1, s: "pass", text: "직전학기 학사경고 없음" });

  if (u.gpa == null) r.push({ k: 2, s: "cond", text: "학점 기준이 원문에서 확인되지 않았습니다. 원문을 확인하세요." });
  else if (st.gpa < u.gpa) r.push({ k: 2, s: "fail", text: `학점 ${st.gpa.toFixed(2)} / 기준 ${u.gpa.toFixed(2)} 이상 (${(u.gpa - st.gpa).toFixed(2)} 부족)` });
  else r.push({ k: 2, s: "pass", text: `학점 ${st.gpa.toFixed(2)} ≥ 기준 ${u.gpa.toFixed(2)}` });

  if (u.sem == null) r.push({ k: 3, s: "cond", text: "학년 기준이 원문에서 확인되지 않았습니다." });
  else if (st.sem < u.sem) r.push({ k: 3, s: "fail", text: `이수 ${st.sem}학기 / 기준 ${u.sem}학기 이상` });
  else r.push({ k: 3, s: "pass", text: `이수 ${st.sem}학기 ≥ 기준 ${u.sem}학기` });

  const mine = validTests(st, sched);
  if (!u.tests.length) r.push({ k: 4, s: "pass", text: "어학 기준 없음 (원문 확인 권장)" });
  else {
    let met = null; const gaps = []; const stale = [];
    for (const q of u.tests) {
      for (const h of mine.filter((x) => x.t === q.t && !x.bad)) {
        if (!h.inRange) { stale.push(TESTS[q.t].label); continue; }
        if (h.v >= q.min) { if (!met) met = { q, h }; } else gaps.push({ q, h });
      }
    }
    const opts = u.tests.map(reqText).join(" 또는 ");
    if (met) {
      const txt = `${TESTS[met.q.t].label} ${TESTS[met.q.t].fmt(met.h.v)} ≥ 기준 ${TESTS[met.q.t].fmt(met.q.min)}`;
      r.push(u.area ? { k: 4, s: "cond", area: true, text: txt + ". 단, 영역별 최소 점수 조건이 있어 원문 확인이 필요합니다." } : { k: 4, s: "pass", text: txt });
    } else {
      let txt;
      if (gaps.length) {
        const g = gaps[0]; const isNum = ["TOEFL", "IELTS", "TOEIC"].includes(g.q.t);
        txt = `${TESTS[g.q.t].label} ${TESTS[g.q.t].fmt(g.h.v)} / 기준 ${TESTS[g.q.t].fmt(g.q.min)}` + (isNum ? ` (${+(g.q.min - g.h.v).toFixed(1)}점 부족)` : " (등급 부족)");
      } else if (stale.length) txt = `${stale[0]} 성적의 응시일이 인정 기간(${sched.lang.replace(/-/g, ".")} 이후) 밖입니다.`;
      else txt = `요구 시험(${opts}) 성적이 없습니다.`;
      r.push({ k: 4, s: "cond", text: `${txt} 인정 시험: ${opts}` });
    }
  }

  if (u.major === "제한없음") r.push({ k: 5, s: "pass", text: "전공 제한 없음" });
  else {
    const hit = u.majorFields.some((f) => f && st.dept.includes(f.replace(/학과|학부|계열/g, "")));
    r.push({ k: 5, s: "cond", text: `전공매칭 ${u.major} (${u.majorFields.join(", ") || "분야 미기재"}). ${hit ? "학과가 해당 분야로 보이지만" : "학과가 해당 분야와 달라 보입니다."} 최종 판단은 파견대학이 합니다.` });
  }

  const status = r.some((x) => x.s === "fail") ? "no" : r.some((x) => x.s === "cond") ? "cond" : "ok";
  return { code: u.code, status, rules: r, alts: alternatives(st, u, r, all, sched) };
}

function quickOK(st, u, sched) {
  if (st.warn) return false;
  if (u.gpa != null && st.gpa < u.gpa) return false;
  if (u.sem != null && st.sem < u.sem) return false;
  if (!u.tests.length) return true;
  const mine = validTests(st, sched).filter((x) => x.inRange && !x.bad);
  return u.tests.some((q) => mine.some((x) => x.t === q.t && x.v >= q.min));
}
function pickAlts(st, u, all, fn) {
  const rank = (a) => a.country === u.country ? 0 : st.countries.includes(a.country) ? 1 : a.lang.split("/").some((l) => u.lang.includes(l)) ? 2 : 3;
  return all.filter((o) => o.code !== u.code && fn(o)).sort((a, b) => rank(a) - rank(b) || b.seats - a.seats).slice(0, 3);
}
function alternatives(st, u, r, all, sched) {
  const a = []; const by = (k) => r.find((x) => x.k === k);
  const nm = (l) => l.map((o) => `${o.name} (${o.country})`).join(", ");
  const ok = (o) => quickOK(st, o, sched);
  if (by(1).s === "fail") a.push({ h: "다음 모집", t: "학사경고가 해소된 다음 학기에 다음 모집(2027-2학기 파견 선발 등)에 지원할 수 있습니다. 국제처 공지를 확인하세요." });
  if (by(2).s === "fail") { const l = pickAlts(st, u, all, ok); a.push({ h: "학점 기준이 맞는 대학", t: l.length ? nm(l) : "현재 조건으로 학점·어학을 함께 충족하는 다른 대학이 없습니다. 학점 기준이 낮은 대학을 원문에서 확인하세요." }); }
  if (by(3).s === "fail") a.push({ h: "다음 모집", t: `이수 학기가 ${u.sem}학기 이상이 되는 다음 모집에 지원할 수 있습니다. ${u.sem - st.sem}학기를 더 이수한 뒤 지원하세요.` });
  if (by(4).s === "cond" && !by(4).area) {
    a.push({ h: "재응시", t: `온라인 지원 마감 ${fmtD(sched.end)} 전에 성적표가 나오는 시험 일정으로 재응시하세요. 성적 발표까지 걸리는 기간을 꼭 확인하세요.` });
    if (by(2).s !== "fail" && by(3).s !== "fail") { const l = pickAlts(st, u, all, ok); if (l.length) a.push({ h: "지금 성적으로 가능한 대학", t: nm(l) }); }
  }
  if (by(4).area) a.push({ h: "영역별 점수 확인", t: "성적표의 영역별 점수를 원문 기준과 대조하세요. 규칙으로 판정하지 않은 조건입니다." });
  if (by(5).s === "cond") a.push({ h: "전공 확인", t: "전공매칭 안내를 확인하고, 수강 가능 과목은 파견대학 홈페이지에서 확인하세요. 최종 판단은 파견대학이 합니다." });
  return a;
}

export function judgeAll(student, unis, sched) {
  const results = unis.map((u) => judgeOne(student, u, unis, sched));
  const counts = { ok: 0, cond: 0, no: 0 };
  results.forEach((x) => counts[x.status]++);
  return { results, counts };
}
