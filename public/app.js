(function () {
"use strict";
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ls = { get(k, d) { try { const v = localStorage.getItem("xchg2:" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
             set(k, v) { try { localStorage.setItem("xchg2:" + k, JSON.stringify(v)); } catch {} } };

const PH = { TOEFL: "예: 84", IELTS: "예: 6.5", TOEIC: "예: 850", JLPT: "예: N2", HSK: "예: 5", DELF: "예: B2", DELE: "예: B1", GOETHE: "예: B2" };
const DEPTS = ["경영학과","경제학과","무역학부","국어국문학과","영어영문학과","일어일문학과","중어중문학과","불어불문학과","독어독문학과","사회학과","심리학과","정치외교학과","기계공학부","전기공학과","전자공학과","정보컴퓨터공학부","화공생명공학과","물리학과","화학과","해양학과","환경공학과","지구환경시스템학부"];
const SAMPLE_STUDENT = { dept: "경영학과", sem: 4, gpa: 3.4, warn: false, tests: [{ t: "TOEFL", score: "84", date: "2025-09-14" }], countries: ["미국", "캐나다", "네덜란드", "독일"], email: "", consent: true };
const ST = { ok: "가능", cond: "조건부", no: "불가" };
const ICON = { pass: "✓", cond: "!", fail: "✕" };

let pub = { sched: null, universities: [], tests: {}, mode: {} };
let student = ls.get("student", SAMPLE_STUDENT);
let last = ls.get("last", null); // 마지막 판정 응답
let drafts = [];

async function api(method, url, body, isForm) {
  const headers = {};
  const tok = ls.get("adminToken", "");
  if (url.startsWith("/api/admin") && tok) headers["x-admin-token"] = tok;
  if (body && !isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { method, headers, body: isForm ? body : body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || `요청 실패 (${res.status})`), { status: res.status });
  return j;
}
function busy(btn, on, label) { btn.setAttribute("aria-busy", on ? "true" : "false"); btn.disabled = on; if (label) btn.textContent = label; }

// ---------- 날짜 ----------
const day = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const fmtD = (s) => { const d = day(s); return (d.getMonth() + 1) + "월 " + d.getDate() + "일(" + "일월화수목금토"[d.getDay()] + ")"; };
const addDays = (s, n) => { const d = day(s); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const dleft = (s) => Math.round((day(s) - today()) / 864e5);

function renderDday() {
  const s = pub.sched; if (!s) return;
  const n = dleft(s.end);
  $("#ddayBox").innerHTML = '<b>' + (n > 0 ? "D-" + n : n === 0 ? "D-DAY" : "마감") + '</b><span><small>1차 온라인 지원 마감</small><b style="font-size:1rem;font-family:var(--font);color:var(--fg)">' + esc(fmtD(s.end)) + '</b><small>서류 제출 ' + esc(fmtD(s.docs)) + '까지</small></span>';
}

// ---------- ① 입력 ----------
function buildForm() {
  $("#deptList").innerHTML = DEPTS.map((d) => '<option value="' + esc(d) + '">').join("");
  const tOpts = '<option value="">시험 선택</option>' + Object.entries(pub.tests).map(([k, v]) => '<option value="' + k + '">' + esc(v) + "</option>").join("");
  $("#tests").innerHTML = [0, 1, 2].map((i) => '<div class="testrow">' +
    '<label class="field"><span>시험 ' + (i + 1) + '</span><select id="t' + i + '">' + tOpts + "</select></label>" +
    '<label class="field"><span>점수·등급</span><input type="text" id="s' + i + '"></label>' +
    '<label class="field"><span>응시일</span><input type="date" id="d' + i + '"></label></div>').join("");
  [0, 1, 2].forEach((i) => $("#t" + i).addEventListener("change", () => { $("#s" + i).placeholder = PH[$("#t" + i).value] || ""; }));
}
function renderCountryChips() {
  const cs = [...new Set(pub.universities.map((u) => u.country))].sort((a, b) => a.localeCompare(b, "ko"));
  $("#countryChips").innerHTML = cs.map((c, i) => '<label class="chip"><input type="checkbox" id="cc' + i + '" value="' + esc(c) + '"' + (student.countries.includes(c) ? " checked" : "") + ">" + esc(c) + "</label>").join("") || '<span class="muted">공개된 교환지가 없습니다.</span>';
}
function fillForm(st) {
  $("#dept").value = st.dept; $("#sem").value = st.sem; $("#gpa").value = st.gpa;
  $(st.warn ? "#warnYes" : "#warnNo").checked = true;
  [0, 1, 2].forEach((i) => { const x = st.tests[i] || { t: "", score: "", date: "" }; $("#t" + i).value = x.t; $("#s" + i).value = x.score; $("#d" + i).value = x.date; $("#s" + i).placeholder = PH[x.t] || ""; });
  $("#email").value = st.email || ""; $("#consent").checked = !!st.consent;
  renderCountryChips();
}
function readForm() {
  return {
    dept: $("#dept").value.trim(), sem: $("#sem").value, gpa: $("#gpa").value, warn: $("#warnYes").checked,
    tests: [0, 1, 2].map((i) => ({ t: $("#t" + i).value, score: $("#s" + i).value.trim(), date: $("#d" + i).value })),
    countries: $$("#countryChips input:checked").map((x) => x.value), email: $("#email").value.trim(), consent: $("#consent").checked,
  };
}

// ---------- ② 결과 ----------
function renderResults() {
  if (!last) { $("#list").innerHTML = '<div class="empty panel">아직 판정하지 않았습니다. <a href="#input">내 정보 입력</a>에서 판정하기를 누르세요.</div>'; $("#tally").innerHTML = ""; $("#who").innerHTML = ""; $("#explain").hidden = true; return; }
  const c = last.counts, st = last.student, R = last.rules;
  $("#tally").innerHTML = '<div class="t-ok"><b>' + c.ok + '</b><span>가능</span></div><div class="t-cond"><b>' + c.cond + '</b><span>조건부</span></div><div class="t-no"><b>' + c.no + '</b><span>불가</span></div>';
  const ts = st.tests.filter((x) => x.t && x.score);
  $("#who").innerHTML = '<dl><dt>학과</dt><dd>' + esc(st.dept) + '</dd><dt>이수</dt><dd class="mono">' + esc(st.sem) + '학기</dd><dt>평점</dt><dd class="mono">' + Number(st.gpa).toFixed(2) + ' / 4.5</dd><dt>학사경고</dt><dd>' + (st.warn ? "있음" : "없음") + '</dd><dt>어학</dt><dd>' + (ts.length ? ts.map((x) => esc((pub.tests[x.t] || x.t) + " " + x.score)).join("<br>") : "없음") + '</dd><dt>희망</dt><dd>' + (st.countries.length ? esc(st.countries.join(", ")) : "전체") + "</dd></dl>";
  const ex = last.explanation;
  $("#explain").hidden = false;
  $("#explain").innerHTML = '<div class="actions" style="justify-content:space-between"><h3>판정 요약과 준비 순서</h3><span class="ai-tag">' + (ex.source === "AI" ? "AI 작성 · 판정은 규칙으로 결정" : "자동 문구") + '</span></div><p>' + esc(ex.summary) + '</p><ol class="steps-ol">' + ex.next_steps.map((s) => "<li>" + esc(s) + "</li>").join("") + "</ol>";
  const sf = ($("#statusFilter input:checked") || {}).value || "all";
  const only = $("#onlyHope").checked && st.countries.length;
  const order = { ok: 0, cond: 1, no: 2 };
  const rows = last.results.filter((x) => (sf === "all" || x.status === sf) && (!only || st.countries.includes(x.uni.country)))
    .sort((a, b) => { const ha = st.countries.includes(a.uni.country) ? 0 : 1, hb = st.countries.includes(b.uni.country) ? 0 : 1; return ha - hb || order[a.status] - order[b.status] || a.code.localeCompare(b.code); });
  $("#list").innerHTML = rows.length ? rows.map((x) => cardHTML(x, st, R)).join("") : '<div class="empty panel">조건에 맞는 대학이 없습니다. 필터를 바꿔 보세요.</div>';
  renderMail();
}
function cardHTML(x, st, R) {
  const u = x.uni, hope = st.countries.includes(u.country);
  return '<article class="card ' + x.status + '"><div class="stripe" aria-hidden="true"></div><div class="body">' +
    '<div class="head"><div style="min-width:0"><div class="code">' + esc(u.code) + (hope ? " · 희망 국가" : "") + "</div><h3>" + esc(u.name) + "</h3>" +
    '<div class="meta"><span>' + esc(u.country) + "</span><span>" + esc(u.lang) + "</span><span>선발 " + u.seats + "명</span><span>전공매칭 " + esc(u.major) + "</span></div></div>" +
    '<span class="pill ' + x.status + '">' + ST[x.status] + "</span></div>" +
    '<ul class="rules">' + x.rules.map((r) => '<li class="' + r.s + '"><span class="i">' + ICON[r.s] + "</span><span><b>" + esc(R[r.k]) + "</b> · " + esc(r.text) + "</span></li>").join("") + "</ul>" +
    (x.alts.length ? '<div class="alt">' + x.alts.map((a) => "<div><b>" + esc(a.h) + "</b> · " + esc(a.t) + "</div>").join("") + "</div>" : "") +
    '<details class="raw"><summary>자격기준 원문 보기</summary><p>' + esc(u.raw) + (u.majorRaw ? "<br>전공매칭: " + esc(u.majorRaw) : "") + "</p></details></div></article>";
}
function renderMail() {
  const s = last.sched, st = last.student, on = st.consent;
  $("#mailPreview").textContent = "제목: " + last.mail.subject + "\n\n" + last.mail.text;
  const mask = st.email.replace(/^(.{2}).*(@.*)$/, "$1***$2");
  const items = [{ d: "판정 직후", t: "결과 요약 메일" }, { d: addDays(s.end, -7), t: "마감 7일 전 리마인더" }, { d: addDays(s.end, -1), t: "마감 1일 전 리마인더" }, { d: s.end, t: "1차 온라인 지원 마감", noMail: true }];
  $("#timeline").innerHTML = (on ? "" : '<li><span class="d">—</span><span class="err">알림 미동의 상태라 메일을 보내지 않습니다.</span></li>') + items.map((i) => {
    const isDate = i.d.includes("-"), past = isDate && dleft(i.d) < 0;
    return '<li><span class="d">' + esc(isDate ? i.d.slice(5).replace("-", "/") : i.d) + '</span><span class="' + (past ? "past" : "") + '">' + esc(i.t) + (on && !i.noMail ? " → " + esc(mask) : "") + "</span></li>";
  }).join("");
  const ms = { sent: "결과 메일을 보냈습니다.", outbox: "메일 서버가 설정되지 않아 메일을 실제로 보내지 않고 서버에 기록만 했습니다.", skipped: "알림에 동의하지 않아 메일을 보내지 않았습니다.", error: "메일을 보내지 못했습니다. 잠시 후 다시 판정해 보세요." }[last.mailStatus] || "";
  $("#mailNote").textContent = ms + " 실제 지원은 스마트학생지원시스템에서 직접 하세요.";
}

// ---------- ③ 관리자 ----------
function renderBadges() {
  const m = pub.mode;
  $("#modeBadges").innerHTML = [
    ["AI 정리·설명", m.ai, m.ai ? "Claude" : "꺼짐 · 규칙 파서"],
    ["저장소", m.store === "airtable", m.store === "airtable" ? "Airtable" : "서버 로컬 파일"],
    ["메일", m.mail === "smtp", m.mail === "smtp" ? "SMTP 발송" : "발송 안 함 · 기록만"],
  ].map(([k, on, v]) => '<span class="badge ' + (on ? "on" : "off") + '">' + esc(k) + ": " + esc(v) + "</span>").join("");
  $("#storeNote").textContent = m.store === "airtable" ? "아래 3개 표에 저장하고 있습니다." : "Airtable이 연결되지 않아 서버의 data 폴더에 같은 구조로 저장하고 있습니다.";
}
function renderReview() {
  const opts = (v) => ["제한없음", "권장", "필수"].map((o) => "<option" + (v === o ? " selected" : "") + ">" + o + "</option>").join("");
  $("#reviewBody").innerHTML = drafts.length ? drafts.map((u, i) => '<tr class="' + (u.flags.length ? "flag" : "") + '">' +
    '<td><input type="checkbox" data-i="' + i + '" data-f="checked" id="rk' + i + '"' + (u.checked ? " checked" : "") + "></td>" +
    '<td class="mono">' + esc(u.code) + "<br><span class=\"ai-tag\">" + esc(u.source || "") + "</span></td>" +
    "<td><b>" + esc(u.name) + '</b><br><span class="muted">' + esc(u.country) + "</span>" + (u.flags.length ? '<br><span class="flagtxt">' + esc(u.flags.join(" · ")) + "</span>" : "") + "</td>" +
    "<td>" + esc(u.lang) + "</td>" +
    '<td><input type="number" id="rs' + i + '" data-i="' + i + '" data-f="seats" value="' + esc(u.seats) + '" min="0" style="width:60px"></td>' +
    '<td><input type="number" id="rg' + i + '" data-i="' + i + '" data-f="gpa" value="' + esc(u.gpa ?? "") + '" step="0.01" min="0" max="4.5" style="width:72px"></td>' +
    '<td><input type="number" id="rm' + i + '" data-i="' + i + '" data-f="sem" value="' + esc(u.sem ?? "") + '" min="0" max="12" style="width:64px"></td>' +
    '<td><input type="text" id="rt' + i + '" data-i="' + i + '" data-f="testsText" value="' + esc(u.testsText) + '" style="min-width:200px"></td>' +
    '<td><input type="checkbox" id="ra' + i + '" data-i="' + i + '" data-f="area"' + (u.area ? " checked" : "") + "></td>" +
    '<td><select id="rj' + i + '" data-i="' + i + '" data-f="major">' + opts(u.major) + "</select>" +
    '<input type="text" id="rf' + i + '" data-i="' + i + '" data-f="majorFields" value="' + esc(u.majorFields.join(", ")) + '" placeholder="분야" style="margin-top:4px;min-width:120px"></td>' +
    '<td class="rawc">' + esc(u.raw) + (u.majorRaw ? "<br>전공매칭: " + esc(u.majorRaw) : "") + "</td></tr>").join("")
    : '<tr><td colspan="11" class="muted" style="padding:20px">검수할 명단이 없습니다. 엑셀을 올리면 정리 결과가 여기에 나옵니다.</td></tr>';
}
function renderLog(rows) {
  $("#log").innerHTML = rows.length ? rows.map((l) => { const d = new Date(l.at); const t = String(d.getMonth() + 1).padStart(2, "0") + "/" + String(d.getDate()).padStart(2, "0") + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    return '<li><span class="t">' + t + '</span><span><span class="agent">' + esc(l.agent) + "</span>" + esc(l.msg) + "</span></li>"; }).join("") : '<li class="muted">아직 기록이 없습니다.</li>';
}
async function loadAdmin() {
  try {
    const s = await api("GET", "/api/admin/state");
    $("#tokenBox").hidden = !s.tokenRequired;
    drafts = s.drafts.map((u) => ({ ...u, checked: !u.flags.length }));
    renderReview(); renderLog(s.log);
    $("#fileInfo").textContent = drafts.length ? `검수 대기 ${drafts.length}건 · 공개 중 ${s.published.length}건` : `공개 중 ${s.published.length}건`;
  } catch (e) {
    if (e.status === 401) { $("#tokenBox").hidden = false; $("#fileInfo").textContent = "관리자 토큰을 입력하세요."; }
    else $("#fileInfo").textContent = e.message;
  }
}
async function sendFile(file) {
  const fd = new FormData(); fd.append("file", file);
  $("#fileInfo").textContent = `${file.name} 정리 중… 대학 수에 따라 1~2분 걸릴 수 있습니다.`;
  try { await api("POST", "/api/admin/upload", fd, true); await loadAdmin(); }
  catch (e) { $("#fileInfo").textContent = e.message; }
}

// ---------- 라우팅 ----------
const VIEWS = ["input", "result", "admin"];
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "input";
  VIEWS.forEach((x) => { $("#v-" + x).hidden = x !== v; });
  $$("nav.steps a").forEach((a) => a.setAttribute("aria-current", a.dataset.view === v ? "page" : "false"));
  if (v === "result") renderResults();
  if (v === "admin") loadAdmin();
}

async function loadPublic() {
  pub = await api("GET", "/api/public");
  renderDday(); renderBadges();
  $("#sStart").value = pub.sched.start; $("#sEnd").value = pub.sched.end; $("#sDocs").value = pub.sched.docs; $("#sLang").value = pub.sched.lang;
  $("#sampleNote").hidden = !pub.universities.some((u) => u.raw && /Northgate State University/.test(u.name));
}

async function start() {
  try { await loadPublic(); } catch (e) { $("#formErr").textContent = "서버에 연결하지 못했습니다: " + e.message; }
  buildForm(); fillForm(student);

  $("#form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#submitBtn"); const st = readForm();
    student = st; ls.set("student", st);
    busy(btn, true, "판정 중…"); $("#formErr").textContent = "";
    try {
      const r = await api("POST", "/api/judge", st);
      last = { ...r, student: st }; ls.set("last", last);
      location.hash = "#result";
    } catch (err) { $("#formErr").textContent = err.message; }
    finally { busy(btn, false, "판정하기"); }
  });
  $("#resetBtn").addEventListener("click", () => { student = JSON.parse(JSON.stringify(SAMPLE_STUDENT)); fillForm(student); $("#formErr").textContent = ""; });
  $("#statusFilter").addEventListener("change", renderResults);
  $("#onlyHope").addEventListener("change", renderResults);
  $("#copyMail").addEventListener("click", () => {
    const b = $("#copyMail"); const txt = $("#mailPreview").textContent;
    const sel = () => { const r = document.createRange(); r.selectNodeContents($("#mailPreview")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); b.textContent = "선택됨 · 직접 복사하세요"; };
    try { navigator.clipboard.writeText(txt).then(() => { b.textContent = "복사했습니다"; setTimeout(() => (b.textContent = "메일 내용 복사"), 1600); }, sel); } catch { sel(); }
  });

  // 관리자
  $("#adminToken").value = ls.get("adminToken", "");
  $("#adminToken").addEventListener("change", () => { ls.set("adminToken", $("#adminToken").value); loadAdmin(); });
  $("#reviewBody").addEventListener("change", (e) => {
    const el = e.target, i = +el.dataset.i, f = el.dataset.f; if (isNaN(i) || !f) return;
    const u = drafts[i];
    if (f === "checked" || f === "area") u[f] = el.checked;
    else if (f === "majorFields") u.majorFields = el.value.split(/[,·/]\s*/).map((x) => x.trim()).filter(Boolean);
    else u[f] = el.value;
  });
  $("#checkAll").addEventListener("click", () => { drafts.forEach((u) => (u.checked = true)); renderReview(); });
  $("#publish").addEventListener("click", async () => {
    const ok = drafts.filter((u) => u.checked);
    if (!ok.length) { $("#fileInfo").textContent = "확인한 대학이 없습니다. 확인 칸을 체크하세요."; return; }
    const btn = $("#publish"); busy(btn, true);
    try {
      const r = await api("POST", "/api/admin/publish", { universities: ok });
      $("#fileInfo").textContent = `${r.published}건 공개 완료. 기존 학생 판정을 다시 계산합니다.`;
      await loadPublic(); renderCountryChips(); await loadAdmin();
    } catch (e) { $("#fileInfo").textContent = e.message; }
    finally { busy(btn, false); }
  });
  $("#loadSample").addEventListener("click", async () => {
    const btn = $("#loadSample"); busy(btn, true); $("#fileInfo").textContent = "예시 원문 정리 중…";
    try { await api("POST", "/api/admin/sample"); await loadAdmin(); } catch (e) { $("#fileInfo").textContent = e.message; }
    finally { busy(btn, false); }
  });
  $("#saveSched").addEventListener("click", async () => {
    try {
      pub.sched = await api("PUT", "/api/admin/schedule", { start: $("#sStart").value, end: $("#sEnd").value, docs: $("#sDocs").value, lang: $("#sLang").value });
      renderDday(); $("#schedInfo").textContent = "저장했습니다."; loadAdmin();
    } catch (e) { $("#schedInfo").textContent = e.message; }
  });
  $("#file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) sendFile(f); e.target.value = ""; });
  const drop = $("#drop");
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) sendFile(f); });

  window.addEventListener("hashchange", route);
  route();
}
start();
})();
