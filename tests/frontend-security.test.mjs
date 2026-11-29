import assert from "node:assert/strict";
import { matchesSearch, normalizeSearch, personSearchText } from "../js/search.js";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { activityPercent } from "../js/activity-score.js";
import { recordedLearningMinutes, recordedArMinutes, formatLearningMinutes } from "../js/learning-duration.js";
import { scoreOverride } from "../js/lesson-score.js";
import { buildStudentActivityRecords, testRawScore } from "../js/student-activity-record.js";
import { analyticsScoreMatrix, scoreTerms, scoreLessons } from "./fixtures/analytics-score-matrix.js";
import { buildAnalyticsOverview } from "../js/analytics-overview.js";
import { buildPostTestHeatmap } from "../js/post-test-heatmap.js";
import { setLoadingState } from "../js/loading.js";
import { encodeView } from "../js/view-cache.js";
import { currentScheduledTerm, schoolTodayISO, teacherSectionSchedule, topicAvailability } from "../js/topic-availability.js";

const source = file => readFileSync(new URL(`../js/${file}`, import.meta.url), "utf8")
  .replace(/^import\s[\s\S]*?from\s+"[^"]+";\r?\n/gm, "").replace(/^export /gm, "");
const escapeHtml = vm.runInNewContext(source("teacher-view.js") + "\nescapeHtml;");
const adminFormatting = vm.runInNewContext(source("admin-view.js") + "\n({ formatAdminPercent, formatAdminGain });");
const attack = '<img src=x onerror="alert(1)"> & \' " <svg/onload=alert(2)>';
const record = (id, data) => ({ id, exists: () => true, data: () => data });
const snapshot = docs => ({ docs, size: docs.length, empty: !docs.length, forEach: callback => docs.forEach(callback) });

class Element {
  children = []; dataset = {}; style = {}; value = ""; textContent = ""; selectedIndex = 0;
  classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  _html = "";
  set innerHTML(value) { this._html = value; this.children = []; }
  get innerHTML() { return this._html; }
  get options() { return this.children; }
  get childNodes() { return this.children; }
  events = {};
  addEventListener(name, callback) { this.events[name] = callback; }
  setAttribute() {}
  removeAttribute() {}
  appendChild(child) { if (child.fragment) this.children.push(...child.children); else this.children.push(child); }
  replaceChildren(...children) { this.children=children; }
  insertAdjacentHTML(_, value) { this._html += value; }
  querySelectorAll(selector) { return this.children.filter(child => selector === ".student-row" && child.className === "student-row"); }
  html() { return this._html + this.children.map(child => child.html()).join(""); }
}

function page(file, report, resolveReport) {
  const elements = new Map();
  const element = key => { if (!elements.has(key)) elements.set(key, new Element()); return elements.get(key); };
  const termButtons = ["term_01", "term_02", "term_03"].map(term => Object.assign(new Element(), { dataset: { term } }));
  let authChanged, requested, controllerIndex = 0;
  const requests = [], controllers = [], revealed = [], quizRequests = [];
  let refreshQuizzes;
  const timing = { data: action => action(), render: action => action(), finish() {} };
  const context = vm.createContext({ console: { error() {} }, ...adminFormatting, escapeHtml, matchesSearch, normalizeSearch, personSearchText, activityPercent, buildStudentActivityRecords, testRawScore, buildPostTestHeatmap, buildAnalyticsOverview, AbortController, getHeatmapQuestions: async () => snapshot([]), heatmapCollection: (...args) => args, heatmapDatabase: () => ({}), setLoadingState, revealContent: groups => revealed.push(...groups.split(/\s+/)),
    initializeApp: () => ({}), getAuth: () => ({ currentUser: { uid: "teacher-a" } }), getFirestore: () => ({}),
    onAuthStateChanged: (_, callback) => { authChanged = callback; }, createPagePerformance: () => timing,
    initAdminIdleTimeout() {}, webProtectionEnabled: async () => false,
    getDashboardSummary: async () => report?.preparedSummary || { enabled: false },
    showTeacherView: async options => options.render(options.page.startsWith("dashboard-summary-") ? await options.load() : file === "dashboard.js" ? report.topicOverview || { sectionIds: (report.sections || []).map(row => row.classDoc.id),
      terms: [{id:'term_01',lessons:(report.curriculumSnap?.docs || []).map(row=>({id:row.id,title:row.data().title,isLocked:false,sectionSchedules:{}}))}] } : report),
    currentScheduledTerm, schoolTodayISO, teacherSectionSchedule, topicAvailability, recordedLearningMinutes, recordedArMinutes, formatLearningMinutes,
    setTimeout:()=>1,clearTimeout(){},
    closeQuizReview() {}, openQuizReview() {}, scoreOverride, closeLessonScoreEditor() {}, openLessonScoreEditor() {},
    warmScoreReportResources() {},
    installAnalyticsPrint: () => () => {},
    watchVisibleData: (_app, _user, refresh) => { refreshQuizzes = refresh; return () => {}; },
    requestQuizReview: async (_, input) => {
      quizRequests.push(input);
      if (input.action === "grading-summary") return { learners: 1, quizCount: 0, items: [] };
      return { quizzes: [{ id: "Q1", title: attack }, { id: "Q2", title: "Scheduled Quiz" }], items: input.studentIds.slice(0, 1).map(studentId => ({ quizId: "Q1", studentId, status: "graded", score: 2, maximum: 3 })) };
    },
    createTeacherReport: options => {
      const index = controllerIndex++; controllers.push(options);
      return { stop() {}, open: async input => { requested=input; requests.push({ index, ...input }); options.render(resolveReport ? await resolveReport(input, index) : report); } };
    },
    showAdminView: async options => { options.verified(); options.render(report); },
    getDocs: async () => snapshot([record("scan", { moduleName: attack })]),
    collection: (...args) => args, query: (...args) => args, orderBy: (...args) => args, limit: value => value,
    window: { location: {},addEventListener(){} },
    document: { getElementById: element, querySelector: element, querySelectorAll: selector => selector.endsWith(".term-tab-btn") ? termButtons : [], addEventListener() {},
      createElement: () => new Element(), createDocumentFragment: () => Object.assign(new Element(), { fragment: true }) }
  });
  const code = file === "student-score-summary.js" ? source(file).replaceAll('document.getElementById("score-" + id)', 'document.getElementById(id)').replaceAll("#score-studentGrid", "#studentGrid") : source(file);
  vm.runInContext(code, context);
  return { element, termButtons, context, requested:()=>requested, requests, controllers, revealed, quizRequests,
    refreshQuizzes: () => refreshQuizzes(),
    async render() { await authChanged({ uid: "teacher-a" }); await new Promise(setImmediate); } };
}

function assertTextOnly(html) {
  assert.ok(html.includes("&lt;img"), "untrusted text must still be displayed");
  assert.ok(html.includes("&quot;alert(1)&quot;"));
  assert.ok(!html.includes("<img src=x"), "database text must not create an image/event handler");
  assert.ok(!html.includes("<svg/onload"), "database text must not create an SVG/event handler");
}

test("report actions capture the selected scope and cancel before delivering a report after a term change", async () => {
  const app = page("student-score-summary.js", null, input => activityReportData(["A"], { termId: input.termId, count: 2 }));
  const prepared = [], delivered = [], previews = [];
  app.context.createScoreReportOutput = async options => { prepared.push(options); return { students: 2, pageCount: 3 }; };
  app.context.Blob = Blob;
  app.context.URL = { createObjectURL: () => "blob:report" };
  app.context.window.open = () => {
    const preview = { location: { replace: url => delivered.push(url) }, close() { this.closed = true; } };
    previews.push(preview);
    return preview;
  };
  await app.render();
  app.element("studentSearch").value = "Learner";
  await vm.runInContext('exportScoreReport("download")', app.context);
  assert.equal(prepared[0].sectionId, "A");
  assert.equal(prepared[0].termId, "term_01");
  assert.equal(prepared[0].search, "Learner");
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0], "blob:report");
  assert.match(app.element("scoreReportStatus").textContent, /print or save the report/);
  let finish;
  app.context.createScoreReportOutput = options => { prepared.push(options); return new Promise(resolve => { finish = resolve; }); };
  const pending = vm.runInContext('exportScoreReport("download")', app.context);
  assert.equal(app.element("downloadScoreReport").disabled, true);
  await app.termButtons[1].events.click();
  assert.equal(prepared.at(-1).signal.aborted, true);
  finish({ students: 2, pageCount: 3 });
  await pending;
  assert.equal(delivered.length, 1, "a report from the previous term cannot be delivered");
  assert.equal(previews[1].closed, true);
});

test("score editing requires the Edit scores button and saves the selected student, term, and topic", async () => {
  const data = activityReportData(["A"], { count: 1 });
  data.sections[0].students[0].studentDoc = record("S1", { displayName: attack });
  const app = page("student-score-summary.js", data);
  const editors = [], writes = [];
  app.context.openLessonScoreEditor = options => editors.push(options);
  app.context.doc = (_, ...parts) => ({ path: parts.join("/") });
  app.context.serverTimestamp = () => ({ $type: "serverTimestamp" });
  app.context.setDoc = async (reference, data, options) => writes.push({ reference, data, options });
  await app.render();
  const grid = app.element("#studentGrid tbody"), edit = app.element("editScores");
  assert.equal(edit.disabled, false);
  assert.doesNotMatch(grid.html(), /data-edit-score=/);
  await edit.events.click();
  assert.equal(edit.textContent, "Done editing");
  assert.match(grid.html(), /data-edit-score="activity"/);
  assert.match(grid.html(), /data-edit-score="pre"/);
  assert.match(grid.html(), /data-edit-score="post"/);
  assertTextOnly(grid.html());
  const report = vm.runInContext("lastReport", app.context);
  const button = { dataset: { editScore: "pre", student: report.sections[0].students[0].studentDoc.id, lesson: report.curriculumSnap.docs[0].id } };
  await grid.events.click({ target: { closest: selector => selector === "button[data-edit-score]" ? button : null } });
  assert.equal(editors.length, 1);
  assert.equal(editors[0].maximum, 5);
  assert.equal(writes.length, 0);
  await editors[0].onSave({ score: 0, maximum: 5 });
  assert.equal(writes[0].reference.path, `users/${button.dataset.student}/test_results/term_01/lessons/${button.dataset.lesson}`);
  assert.equal(writes[0].data.teacherScoreOverrides.pre.score, 0);
  assert.equal(writes[0].options.merge, true);
  await edit.events.click();
  assert.doesNotMatch(grid.html(), /data-edit-score=/);
});

function batchPage({rows=[],existing=[]}={}) {
  const elements=new Map(),calls=[],writes=[],imports=[],checkedIds=[],auth={currentUser:{uid:'teacher-a',id:'TEACH1000'}};let changed,finishCount,download;
  const element=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
  const count=new Promise(resolve=>{finishCount=resolve;});
  const cache={version:()=>0,put:(...args)=>writes.push(args),invalidate(){}};
  const context=vm.createContext({console:{error(){},warn(){},log(){}},Date,Map,Set,JSON,encodeView,setLoadingState, revealContent: () => {},escapeHtml,Blob,
    initializeApp:()=>({}),getAuth:()=>auth,getFirestore:()=>({}),onAuthStateChanged:(_,callback)=>{changed=callback;},
    prepareTeacherCache:()=>cache,showTeacherView:async options=>options.render(await options.load({})),
    getStudentPage:async options=>{calls.push(options);return options.includeTeacher?{teacherDoc:record('TEACH1000',{role:'teacher',sections:['Grade 6 – A','Grade 6 – B']}),classes:[record('A',{SectionName:'A'}),record('B',{SectionName:'B'})],counts:null}:options.status?{students:options.status==='active'?existing.map(row=>({classId:'A',studentDoc:record(row.id,row.data)})):[],cursor:null}:count;},
    getDocs:async()=>snapshot([]),checkStudentIds:async ids=>{checkedIds.push(...ids);return existing.map(row=>row.id);},
    doc:(_,collection,id)=>({path:collection+'/'+id}),collection:()=>({}),query:base=>base,where:()=>({}),serverTimestamp:()=>({$type:'serverTimestamp'}),
    setDoc:async(ref,data)=>imports.push({operation:'set',path:ref.path,data}),updateDoc:async(ref,data)=>imports.push({operation:'update',path:ref.path,data}),
    URL:{createObjectURL:blob=>{download=blob;return 'blob:template';},revokeObjectURL(){}},
    window:{location:{},XLSX:{read:()=>({Sheets:{sheet:rows},SheetNames:['sheet']}),utils:{sheet_to_json:sheet=>sheet}}},document:{getElementById:element,createElement:()=>Object.assign(new Element(),{click(){}})},alert:()=>assert.fail('unexpected import alert')
  });
  vm.runInContext(source('batch-upload.js'),context);
  return{element,auth,calls,writes,imports,checkedIds,download:()=>download,
    file:async(name='students.csv')=>{context.testFile={name,size:100,arrayBuffer:async()=>new ArrayBuffer(0)};await vm.runInContext('handleFileSelected(testFile)',context);},
    preview:()=>JSON.parse(vm.runInContext('JSON.stringify(previewData)',context)),
    edit:(index,field,value)=>{context.editValue=value;return vm.runInContext(`updateRowData(${index},${JSON.stringify(field)},editValue)`,context);},
    import:async()=>{await element('confirmPreviewBtn').events.click({stopPropagation(){}});await element('confirmImport').events.click();},
    load:async()=>{changed(auth.currentUser);for(let i=0;i<4;i++)await new Promise(setImmediate);},
    count:async()=>{finishCount({counts:[{classId:'A',active:1000,archived:20}]});for(let i=0;i<4;i++)await new Promise(setImmediate);}};
}

test('Batch Upload renders section choices before totals finish and requests counts only for the selected section',async()=>{
  const app=batchPage();await app.load();
  assert.equal(app.calls.length,2);assert.equal(app.calls[0].includeTeacher,true);assert.equal(app.calls[0].includeCounts,'cached');
  assert.equal(app.calls[1].sectionId,'A');assert.equal(app.calls[1].includeStudents,false);
  assert.equal(app.element('sectionSelect').children.length,2);assert.equal(app.element('sectionName').textContent,'Grade 6 – A');
  assert.equal(app.element('existingCount').textContent,'');const first=app.element('sectionSelect').children[0];
  await app.count();assert.equal(app.element('existingCount').textContent,'(1020 existing students)');
  assert.equal(app.element('sectionSelect').children[0],first,'a count update must not replace the dropdown');
  assert.equal(app.writes.length,1);
});

test('Batch Upload templates and validation preserve full middle names through the normal confirmation and import flow',async()=>{
  const app=batchPage({rows:[['First Name','Middle Name','Last Name','Student ID','Email'],['Ana','María José','Santos','123456789','ANA@example.test']]});await app.load();await app.file();
  assert.deepEqual(app.checkedIds,['0123456789']);assert.equal(app.preview()[0].fullName,'Ana María José Santos');assert.equal(app.preview()[0].isValid,true);
  assert.match(app.element('previewTableBody').html(),/data-field="middleName"/);
  app.element('dlCsv').onclick();assert.match(await app.download().text(),/^First Name,Middle Name,Last Name,Student ID,Email/);
  await app.import();assert.equal(app.imports.length,1);
  assert.equal(app.imports[0].data.middleName,'María José');assert.equal(app.imports[0].data.fullName,'Ana María José Santos');
  assert.equal(app.imports[0].data.middleInitial,'M.');assert.equal(app.imports[0].data.displayName,'Ana M. Santos');assert.equal(app.imports[0].data.classCode,'A');
});

test('middle initials block import until edited, while full compound names and no-middle-name students work',async()=>{
  const app=batchPage({rows:[['First Name','Middle Name','Last Name','Student ID','Email'],['Ana','M.','Santos','123456789','ana@example.test'],['Luis','','Reyes','123456788','luis@example.test']]});await app.load();await app.file('students.xlsx');
  assert.equal(app.preview()[0].isValid,false);assert.match(app.preview()[0].errors.join(' '),/full Middle Name|Middle Name must contain letters only/);assert.equal(app.preview()[1].isValid,true);
  app.edit(0,'middleName','De la Cruz');assert.equal(app.preview()[0].isValid,true);assert.equal(app.preview()[0].fullName,'Ana De la Cruz Santos');
  await app.import();assert.equal(app.imports.length,2);assert.equal(app.imports[1].data.middleName,'');assert.equal(app.imports[1].data.fullName,'Luis Reyes');
});

test('legacy templates keep an existing full middle name and claimed-account update behavior',async()=>{
  const app=batchPage({existing:[{id:'0123456789',data:{firstName:'Ana',middleName:'Reyes',lastName:'Santos',fullName:'Ana Reyes Santos',role:'student',classCode:'A',uid:'claimed-student',email:'original@example.test'}}],rows:[['First Name','Last Name','Student ID','Email'],['Ana','Santos','123456789','new-contact@example.test']]});await app.load();await app.file();
  assert.equal(app.preview()[0].middleName,'Reyes');assert.equal(app.preview()[0].isValid,false);
  app.edit(0,'allowUpdate',true);assert.equal(app.preview()[0].isValid,true);await app.import();
  assert.equal(app.imports[0].operation,'update');assert.equal(app.imports[0].data.fullName,'Ana Reyes Santos');assert.equal(app.imports[0].data.middleName,'Reyes');assert.equal(app.imports[0].data.email,undefined);
});

test('duplicate-name checking distinguishes full middle names but still rejects identical full names',async()=>{
  const app=batchPage({rows:[['First Name','Middle Name','Last Name','Student ID','Email'],['Ana','Reyes','Santos','123456789','ana@example.test'],['Ana','Cruz','Santos','123456788','ana2@example.test']]});await app.load();await app.file();
  assert.ok(app.preview().every(row=>row.isValid));app.edit(1,'middleName','Reyes');assert.ok(app.preview().every(row=>row.errors.includes('Duplicate Name in file')));
});

test('a late Batch Upload count cannot update another signed-in account',async()=>{
  const app=batchPage();await app.load();app.auth.currentUser={uid:'teacher-b'};await app.count();
  assert.equal(app.element('existingCount').textContent,'');assert.equal(app.writes.length,0);
});

test("dashboard names, sections, and lesson titles render as text rather than executable markup", async () => {
  const student = record("S1", { displayName: attack });
  const app = page("dashboard.js", { teacherName: "Teacher", total: 1, counts: [{ classId: "A", active: 1 }],
    sections: [{ classDoc: record("A", { SectionName: attack }), students: [{ studentDoc: student, results: [{ lessonsSnap: snapshot([record("lesson_01",{timestamp:"2026-10-27T00:00:00Z",isLessonCompleted:true})]) }] }] }],
    termSnap: record("term_01", { title: "Term 1" }), curriculumSnap: snapshot([record("lesson_01", { title: attack })]) });
  await app.render();
  assertTextOnly(app.element("studentTableBody").html());
  assertTextOnly(app.element("modulesContainer").html());
});

test("dashboard cards combine sections and terms while recent activity excludes unused accounts and sorts newest first",async()=>{
  const lesson=(id,pre,post,time,ar)=>record(id,{isPreTestCompleted:pre!==null,preTestScore:pre,preTestTotalQuestions:5,isPostTestCompleted:post!==null,postTestScore:post,postTestTotalQuestions:10,timestamp:time,arTimeMinutes:ar});
  const student=(id,name,results)=>({studentDoc:record(id,{displayName:name,updatedAt:"2099-01-01T00:00:00Z"}),results});
  const term=(termId,docs)=>({termId,lessonsSnap:snapshot(docs)});
  const app=page("dashboard.js",{teacherName:"Teacher",total:3,termSnap:record("term_01",{title:"Term 1"}),curriculumSnap:snapshot([]),sections:[
    {classDoc:record("A",{SectionName:"A"}),students:[student("S1","Older learner",[term("term_01",[lesson("lesson_01",1,3,"2026-10-20T00:00:00Z",10)]),term("term_03",[lesson("lesson_01",5,null,"2026-10-25T00:00:00Z",0)])]),student("S3","Never used app",[term("term_01",[])])]},
    {classDoc:record("C",{SectionName:"C"}),students:[student("S2","Newest learner",[term("term_02",[lesson("lesson_01",3,9,"2026-10-26T00:00:00Z",20)])])]}]});
  await app.render();
  assert.equal(app.requested().allTerms,true);assert.equal(app.requested().sectionId,"");
  assert.equal(app.element("studentCountVal").textContent,3);assert.equal(app.element("avgPreTestVal").textContent,"3/5");assert.equal(app.element("avgPostTestVal").textContent,"6/10");assert.equal(app.element("avgArTimeVal").textContent,"10 min");
  const html=app.element("studentTableBody").html();assert.doesNotMatch(html,/Never used app/);assert.ok(html.indexOf("Newest learner")<html.indexOf("Older learner"));assert.match(html,/Grade 6 – C/);
});

test('the dashboard follows a release to just one section from Term 2 to Term 3',async()=>{
  const term3Topic = {id:'lesson_01',title:'Released Term 3 topic',isLocked:false,sectionSchedules:{C:{isLocked:true,scheduledDate:''}}};
  const app=page('dashboard.js',{teacherName:'Teacher',total:1,sections:[{classDoc:record('A',{}),students:[{studentDoc:record('S1',{displayName:'Student'}),results:[{termId:'term_01',lessonsSnap:snapshot([record('lesson_01',{isPreTestCompleted:true,preTestScore:2,preTestTotalQuestions:5})])}]}]}],
    topicOverview:{sectionIds:['A','C'],terms:[
    {id:'term_02',lessons:[{id:'lesson_01',title:'Earlier topic',sectionSchedules:{A:{isLocked:false,scheduledDate:''}}}]},
    {id:'term_03',lessons:[term3Topic,{id:'lesson_02',title:'Still locked',sectionSchedules:{A:{isLocked:true,scheduledDate:''}}}]}]}});
  await app.render();
  assert.equal(app.element('currentTermHeader').textContent,'Current Term — Term 2');
  term3Topic.sectionSchedules.A = {isLocked:false,scheduledDate:''};
  await app.render();
  assert.equal(app.element('currentTermHeader').textContent,'Current Term — Term 3');
  assert.match(app.element('modulesContainer').html(),/Released Term 3 topic/);assert.match(app.element('modulesContainer').html(),/Available/);assert.match(app.element('modulesContainer').html(),/Upcoming/);
  assert.doesNotMatch(app.element('modulesContainer').html(),/Earlier topic/);
  assert.equal(app.element('avgPreTestVal').textContent,'2/5');assert.equal(app.requested().includeCurriculum,false);
});

test("dashboard orders activity before limiting rows and keeps earned zeroes",async()=>{
  const students=Array.from({length:30},(_,index)=>({studentDoc:record("S"+index,{displayName:"Learner "+index}),results:[{termId:"term_03",lessonsSnap:snapshot([record("lesson_01",{timestamp:new Date(Date.UTC(2026,9,index+1)).toISOString(),isPreTestCompleted:true,preTestScore:0,preTestTotalQuestions:5})])}]}));
  const app=page("dashboard.js",{teacherName:"Teacher",total:30,sections:[{classDoc:record("A",{SectionName:"A"}),students}],curriculumSnap:snapshot([])});await app.render();
  const rows=app.element("studentTableBody").children;assert.equal(rows.length,25);assert.match(rows[0].innerHTML,/Learner 29/);assert.doesNotMatch(app.element("studentTableBody").html(),/>Learner 0</);assert.equal(app.element("avgPreTestVal").textContent,"0/5");
});

test("dashboard excludes timestamp-only syncs and displays submitted activity markers", async () => {
  const student = (id, data) => ({ studentDoc: record(id, { displayName: id }),
    results: [{ lessonsSnap: snapshot([record("lesson_01", data)]) }] });
  const app = page("dashboard.js", { teacherName: "Teacher", total: 2, sections: [{
    classDoc: record("A", { SectionName: "A" }), students: [
      student("LoginOnly", { lastUpdated: "2026-11-07T04:02:00Z", lessonTimeMinutes: 0 }),
      student("Submitted", { activityCompletedAt: "2026-11-07T04:01:30Z" })
    ] }] });
  await app.render();
  assert.doesNotMatch(app.element("studentTableBody").html(), /LoginOnly/);
  assert.match(app.element("studentTableBody").html(), /Submitted/);
});

test("the prepared dashboard renders safe summaries without starting the full student report", async () => {
  const app = page("dashboard.js", { sections: [], preparedSummary: { enabled: true, ready: true, teacherName: "Teacher", summary: {
    total: 1000, sectionNames: ["A", "B"], preSum: 0, preCount: 1, postSum: 10, postCount: 1, arMinutes: 6000,
    recent: [{ id: "S1", name: attack, section: attack, preSum: 0, preCount: 1, postSum: 10, postCount: 1, arMinutes: 6, lastActive: Date.now() }] } } });
  await app.render();
  assert.equal(app.requested(), undefined);
  assert.equal(app.element("studentCountVal").textContent, 1000);
  assert.equal(app.element("avgPreTestVal").textContent, "0/5");
  assert.equal(app.element("avgArTimeVal").textContent, "6 min");
  assertTextOnly(app.element("studentTableBody").html());
});

test("dashboard keeps fractional AR time visible and distinguishes its total from the per-student average", async () => {
  const app = page("dashboard.js", { sections: [], preparedSummary: { enabled: true, ready: true, teacherName: "Teacher", summary: {
    total: 40, sectionNames: ["A"], preSum: 0, preCount: 0, postSum: 0, postCount: 0, arMinutes: 1,
    recent: [{ id: "S1", name: "Learner", section: "A", preSum: 0, preCount: 0, postSum: 0, postCount: 0, arMinutes: 0.25, lastActive: Date.now() }] } } });
  await app.render();
  assert.equal(app.element("avgArTimeVal").textContent, "<0.1 min");
  assert.match(app.element("arTimeHint").textContent, /^1 min total/);
  assert.match(app.element("studentTableBody").html(), /0.3 min/);
});

test("score summary names, sections, and topic titles cannot inject HTML into reports", async () => {
  const lesson = record("lesson_01", { isPreTestCompleted: true, preTestScore: 4, preTestTotalQuestions: 5,
    isPostTestCompleted: true, postTestScore: 9, postTestTotalQuestions: 10,
    activityScore: 3, activityTotalQuestions: 4 });
  const app = page("student-score-summary.js", { curriculumSnap: snapshot([record("lesson_01", { title: attack })]), termId: "term_01", total: 1, complete: true,
    classes: [record("A", { SectionName: attack })], counts: [{ classId: "A", active: 1 }],
    sections: [{ classDoc: record("A", { SectionName: attack }), students: [{ studentDoc: record("S1", { displayName: attack }),
      results: [{ termId: "term_01", lessonsSnap: snapshot([lesson]) }] }] }] });
  await app.render();
  assertTextOnly(app.element("#studentGrid tbody").html());
  assert.ok(app.element("#studentGrid tbody").html().includes("3/4"));
  assertTextOnly(app.element("scoreSummaryHead").html());
});

test("Analytics overview connects lesson averages, support links and grading counts to one selected scope", async () => {
  const app = page("analytics.js", null, input => {
    const data = activityReportData([input.sectionId === "first" ? "A" : input.sectionId], { termId: input.termId });
    const student = data.sections[0].students[0];
    student.studentDoc = record("S1", { displayName: attack });
    student.results[0].lessonsSnap = snapshot([record("lesson_01", { isPreTestCompleted: true, preTestScore: 0, preTestTotalQuestions: 5,
      isPostTestCompleted: true, postTestScore: 4, postTestTotalQuestions: 10, arTimeMinutes: 0, lessonTimeMinutes: 3 })]);
    return data;
  });
  await app.render();
  assert.match(app.element("analyticsMetrics").html(), /Average post-test.*40%/);
  assert.match(app.element("lessonComparison").html(), /Shared topic/);
  assert.match(app.element("learningTimeOverview").html(), /<th scope="col">AR average<\/th><th scope="col">Module average<\/th>/);
  assert.match(app.element("learningTimeOverview").html(), /<td>0 min<small>.*<td>3 min<small>/);
  assert.match(app.element("supportStudents").html(), /<th scope="col">Student<\/th>.*<th scope="col">Lesson to review<\/th>.*Post-test score/);
  assertTextOnly(app.element("supportStudents").html());
  assert.match(app.element("supportStudents").html(), /student-records.html\?student=S1/);
  assert.equal(app.quizRequests.at(-1).action, "grading-summary");
  assert.equal(app.quizRequests.at(-1).sectionId, "A");
  app.element("sectionFilter").value = "B";
  await app.element("sectionFilter").events.change(); await new Promise(setImmediate);
  await app.termButtons[1].events.click(); await new Promise(setImmediate);
  assert.equal(app.quizRequests.at(-1).sectionId, "B");
  assert.equal(app.quizRequests.at(-1).termId, "term_02");
});

function activityReportData(sectionIds = ["A", "B"], { termId = "term_01", classes = ["A", "B"], count = 1 } = {}) {
  const lesson = record("lesson_01", { title: "Shared topic" });
  return { termId, total: count * sectionIds.length, complete: true, curriculumSnap: snapshot([lesson]),
    classes: classes.map(id => record(id, { SectionName: "Section " + id })), counts: sectionIds.map(classId => ({ classId, active: count })),
    sections: sectionIds.map(id => ({ classDoc: record(id, { SectionName: "Section " + id }), students: Array.from({ length: count }, (_, index) => ({
      studentDoc: record(id + index, { displayName: "Learner " + id + " " + index }),
      results: [{ termId, lessonsSnap: snapshot([record("lesson_01", { isLessonCompleted: true, activityScore: 0, activityTotalQuestions: 10, lessonTimeMinutes: 2,
        isPreTestCompleted: true, preTestScore: 0, preTestTotalQuestions: 5, isPostTestCompleted: true, postTestScore: 8, postTestTotalQuestions: 10 })]) }]
    })) })) };
}

test("the score summary and quiz request use one section and term", async () => {
  const app = page("student-score-summary.js", null, input => activityReportData([input.sectionId === "first" ? "A" : input.sectionId], { termId: input.termId }));
  await app.render();
  assert.equal(app.quizRequests.at(-1).sectionId, "A");
  const filter = app.element("sectionFilter");
  const options = filter.children;
  filter.value = "B";
  await filter.events.change();
  await new Promise(setImmediate);
  assert.equal(filter.children, options);
  assert.equal(app.quizRequests.at(-1).sectionId, "B");
  assert.deepEqual(Array.from(app.quizRequests.at(-1).studentIds), ["B0"]);
  assertTextOnly(app.element("scoreSummaryHead").html());
  assert.match(app.element("scoreSummaryHead").html(), /colspan="2">Quiz.*Scheduled Quiz/s);
  assert.match(app.element("#studentGrid tbody").html(), /2\/3<\/td><td[^>]*>—<\/td>/);
  await app.refreshQuizzes();
  assert.equal(app.quizRequests.at(-1).sectionId, "B");
  assert.match(app.element("#studentGrid tbody").html(), /Learner B 0.*0\/10.*0\/5.*8\/10.*2\/3/s);
  assert.doesNotMatch(app.element("#studentGrid tbody").html(), /Learner A|%/);
});

test("all lessons and quiz scores appear together without another request", async () => {
  const data = activityReportData(["A"]);
  data.curriculumSnap = snapshot([record("lesson_01", { title: "Food Webs" }), record("lesson_02", { title: "Circulatory System" })]);
  const app = page("student-score-summary.js", data);
  await app.render();
  const header = app.element("scoreSummaryHead");
  assert.match(header.html(), /colspan="3">Food Webs/);
  assert.match(header.html(), /colspan="3">Circulatory System/);
  assert.match(header.html(), /score-quiz-column/);
  const grid = app.element("#studentGrid tbody");
  assert.match(grid.html(), /8\/10.*score-quiz-column/s);
  assert.equal((grid.html().match(/data-score-label="Activity"/g) || []).length, 2);
  assert.equal(app.requests.length, 1);
  assert.equal(app.quizRequests.length, 1);
});

test("Analytics places one student's individual scores in the correct lesson and category", async () => {
  const data = activityReportData(["A"]);
  data.curriculumSnap = snapshot([record("lesson_01", { title: "States of Matter" }), record("lesson_02", { title: "Physical and Chemical Changes" })]);
  const one = { activityScore: 3, activityTotalQuestions: 4, isPreTestCompleted: true, preTestScore: 0, preTestTotalQuestions: 5,
    isPostTestCompleted: true, postTestScore: 8, postTestTotalQuestions: 10 };
  const two = { activityScore: 6, activityTotalQuestions: 7, isPreTestCompleted: true, preTestScore: 2, preTestTotalQuestions: 5,
    isPostTestCompleted: true, postTestScore: 9, postTestTotalQuestions: 10 };
  data.sections[0].students[0].results = [
    { termId: "term_02", lessonsSnap: snapshot([record("lesson_01", { ...one, activityScore: 4, preTestScore: 5, postTestScore: 10 })]) },
    { termId: "term_01", lessonsSnap: snapshot([record("lesson_02", two), record("lesson_01", one)]) }
  ];
  const individual = buildStudentActivityRecords([data.curriculumSnap], data.sections, { term_01: "Term 1" }, ["term_01"]);
  assert.deepEqual(individual.map(row => {
    const learner = row.learners[0];
    return [row.title, `${learner.rawScore}/${learner.totalScore}`, `${learner.preTest.score}/${learner.preTest.total}`, `${learner.postTest.score}/${learner.postTest.total}`];
  }), [["States of Matter", "3/4", "0/5", "8/10"], ["Physical and Chemical Changes", "6/7", "2/5", "9/10"]]);
  const app = page("student-score-summary.js", data);
  await app.render();
  const cells = [...app.element("#studentGrid tbody").html().matchAll(/data-score-label="([^"]+)">([^<]*)<\/td>/g)]
    .map(([, category, score]) => [category, score]);
  assert.deepEqual(cells, [["Activity", "3/4"], ["Pre-test", "0/5"], ["Post-test", "8/10"],
    ["Activity", "6/7"], ["Pre-test", "2/5"], ["Post-test", "9/10"]]);
  assert.match(app.element("scoreSummaryHead").html(), /States of Matter.*Physical and Chemical Changes/s);
});

test("Analytics preserves raw scores, zeroes and missing cells across three terms and three student pages", async () => {
  const matrix = analyticsScoreMatrix();
  const app = page("student-score-summary.js", null, input => ({ termId: input.termId, total: matrix.roster.length, complete: true,
    curriculumSnap: matrix.curriculum(input.termId), classes: [record("A", { SectionName: "Section A" })],
    counts: [{ classId: "A", active: matrix.roster.length }],
    sections: [{ classDoc: record("A", { SectionName: "Section A" }), students: matrix.roster }] }));
  await app.render();
  let checked = 0;
  for (const [termIndex, termId] of scoreTerms.entries()) {
    if (termIndex) await app.termButtons[termIndex].events.click();
    await new Promise(setImmediate);
    const head = app.element("scoreSummaryHead").html();
    for (let lesson = 1; lesson <= scoreLessons.length; lesson++) assert.ok(head.includes(`${termId} Topic ${lesson}`));
    for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
      const rows = [...app.element("#studentGrid tbody").html().matchAll(/<tr class="student-row"[^>]*>([\s\S]*?)<\/tr>/g)];
      assert.equal(rows.length, pageIndex === 2 ? 3 : 25);
      for (const [offset, [, html]] of rows.entries()) {
        const index = pageIndex * 25 + offset;
        assert.ok(html.includes(`Matrix Student ${String(index).padStart(2, "0")}`));
        const cells = [...html.matchAll(/data-score-label="([^"]+)">([^<]*)<\/td>/g)].map(([, label, score]) => [label, score]);
        const expected = matrix.expected(termId, index).flatMap(scores => scores.map((score, category) => [["Activity", "Pre-test", "Post-test"][category], score]));
        assert.deepEqual(cells, expected, `${termId}, student ${index}, page ${pageIndex + 1}`);
        checked += cells.length;
      }
      assert.equal(app.element("analyticsNext").disabled, pageIndex === 2);
      if (pageIndex < 2) {
        app.element("analyticsNext").events.click();
        await new Promise(setImmediate);
      }
    }
    assert.equal(app.requested().termId, termId);
    if (termIndex) assert.equal(app.requested().refresh, false, "term changes reuse valid scoped caches; stale pages refresh through the report controller");
  }
  assert.equal(checked, 1908);
});

test("post-test heatmap escapes question text and switching loaded topics adds no report requests", async () => {
  const data = activityReportData(["A"]);
  data.curriculumSnap = snapshot([record("lesson_01", { title: "Topic One", postTest: [{ question: attack }, { question: "Second question" }] }), record("lesson_02", { title: "Topic Two", postTest: [{ question: "Another question" }] })]);
  data.sections[0].students[0].results[0].lessonsSnap = snapshot([
    record("lesson_01", { isPostTestCompleted: true, postTestScore: 1, postTestTotalQuestions: 2, postTestHeatmap: [false, true], postTestQuestionOrder: [1, 0] }),
    record("lesson_02", { isPostTestCompleted: true, postTestScore: 0, postTestTotalQuestions: 1, postTestHeatmap: [false], postTestQuestionOrder: [0] })
  ]);
  const app = page("analytics.js", data); await app.render();
  assert.equal(app.element("heatmapTopicFilter").value, "lesson_01");
  const chart = app.element("questionHeatmapRows").html();
  assertTextOnly(chart); assert.ok(chart.includes("0/1 wrong") && chart.includes("1/1 wrong"));
  assert.match(app.element("questionHeatmapStatus").textContent, /1 mapped/);
  const before = app.requests.length;
  app.element("heatmapTopicFilter").value = "lesson_02"; app.element("heatmapTopicFilter").events.change();
  assert.equal(app.requests.length, before);
  assert.match(app.element("questionHeatmapRows").html(), /Another question/);
  assert.match(app.element("questionHeatmapRows").html(), /100%/);
});

test("the heatmap explains why attempts with invalid question order cannot be shown", async () => {
  const data = activityReportData(["A"]);
  data.curriculumSnap = snapshot([record("lesson_01", { title: "Topic One", postTest: [{ question: "First question" }] })]);
  data.sections[0].students[0].results[0].lessonsSnap = snapshot([
    record("lesson_01", { isPostTestCompleted: true, postTestTotalQuestions: 1, postTestHeatmap: [false], postTestQuestionOrder: [1] })
  ]);
  const app = page("analytics.js", data); await app.render();
  assert.match(app.element("questionHeatmapRows").textContent, /lack a valid question order/);
  assert.doesNotMatch(app.element("questionHeatmapRows").html(), /0%/);
});

test("the summary includes all students and requests quizzes for the 25 visible rows", async () => {
  const data = activityReportData(["A"], { count: 30 });
  for (const student of data.sections[0].students.slice(24)) student.results = [];
  const app = page("student-score-summary.js", data);
  await app.render();
  const table = app.element("#studentGrid tbody");
  assert.match(table.html(), /Learner A 24[\s\S]*?<td[^>]*data-score-label="Activity">—<\/td>/);
  assert.equal(app.quizRequests.at(-1).studentIds.length, 25);
  assert.equal(app.element("analyticsPageStatus").textContent, "Showing 1–25 of 30 students");
  app.element("analyticsNext").events.click();
  assert.match(table.html(), /Learner A 29<span>/);
  assert.equal(app.quizRequests.at(-1).studentIds.length, 5);
  assert.equal(app.element("analyticsPageStatus").textContent, "Showing 26–30 of 30 students");
  assert.equal(app.requests.length, 1);
});

test("a term switch keeps the section and ignores an older report", async () => {
  let finishTerm;
  const app = page("student-score-summary.js", null, input => {
    const data = activityReportData([input.sectionId === "first" ? "A" : input.sectionId], { termId: input.termId });
    if (input.termId === "term_03") return new Promise(resolve => { finishTerm = () => resolve(data); });
    return data;
  });
  await app.render();
  const filter = app.element("sectionFilter");
  filter.value = "B";
  await filter.events.change();
  const termChange = app.termButtons[2].events.click();
  assert.match(app.element("#studentGrid tbody").html(), /colspan="2".*Loading scores/);
  finishTerm();
  await termChange;
  assert.equal(filter.value, "B");
  assert.equal(app.quizRequests.at(-1).termId, "term_03");
  const table = app.element("#studentGrid tbody").html();
  app.controllers[0].render(activityReportData(["B"], { termId: "term_01" }));
  assert.equal(app.element("#studentGrid tbody").html(), table);
});

test("the shared term and activity section drive completion rates without another report", async () => {
  const app = page("analytics.js", null, input => {
    const data = activityReportData([input.sectionId === "first" ? "A" : input.sectionId], { termId: input.termId, count: 2 });
    data.curriculumSnap = snapshot([record("lesson_01", { title: `Topic for ${input.termId}` })]);
    if (input.termId === "term_02" || input.sectionId === "B") {
      data.sections[0].students[0].results[0].lessonsSnap = snapshot([]);
    }
    return data;
  });
  await app.render();
  const topics = app.element("topicsContainer"), section = app.element("sectionFilter");
  assert.match(topics.html(), /100%.*Topic for term_01/s);
  await app.termButtons[1].events.click();
  assert.match(topics.html(), /50%.*Topic for term_02/s);
  assert.equal(app.element("questionHeatmapScope").textContent, "Term 2 · Section A");
  await app.termButtons[1].events.click();
  assert.equal(app.requests.length, 2, "the current term must not start a duplicate report");
  await app.termButtons[2].events.click();
  assert.match(topics.html(), /100%.*Topic for term_03/s);
  section.value = "B"; await section.events.change();
  assert.match(topics.html(), /50%.*Topic for term_03/s);
  assert.equal(app.element("topicCompletionScope").textContent, "Term 3 · Section B");
  assert.equal(app.element("questionHeatmapScope").textContent, "Term 3 · Section B");
  assert.equal(app.requests.length, 4, "completion and heatmap scope add no report request");
  const before = topics.html();
  app.controllers[0].render(activityReportData(["B"], { termId: "term_02" }));
  assert.equal(topics.html(), before, "late Term 2 results must not overwrite Term 3");
});

test("Topic Completion Rate displays 40% for two completed learners out of five and excludes incomplete work", async () => {
  const app = page("analytics.js", null, input => {
    const data = activityReportData(["A"], { termId: input.termId, count: 5 });
    data.curriculumSnap = snapshot([record("lesson_01", { title: "Completion sample" })]);
    const results = [
      { isLessonCompleted: true },
      { isARCompleted: true },
      { isLessonOpened: true, lessonTimeMinutes: 20, isLessonCompleted: false, isARCompleted: false },
      { isPreTestCompleted: true, preTestScore: 5, preTestTotalQuestions: 5,
        isPostTestCompleted: true, postTestScore: 10, postTestTotalQuestions: 10, activityScore: 100, activityTotalQuestions: 100 },
      null
    ];
    for (const [index, student] of data.sections[0].students.entries()) student.results = [
      { termId: input.termId, lessonsSnap: snapshot(results[index] ? [record("lesson_01", results[index])]
        : [record("lesson_02", { isLessonCompleted: true })]) },
      { termId: input.termId === "term_01" ? "term_03" : "term_01",
        lessonsSnap: snapshot([record("lesson_01", { isLessonCompleted: true })]) }
    ];
    const [topic] = buildStudentActivityRecords([data.curriculumSnap], data.sections, {}, [input.termId]);
    assert.equal(topic.learnerCount, 5, input.termId);
    assert.equal(topic.completedCount, 2, input.termId);
    assert.deepEqual(topic.learners.map(learner => learner.completed), [true, true, false, false, false]);
    return data;
  });
  await app.render();
  for (let term = 0; term < 3; term++) {
    if (term) await app.termButtons[term].events.click();
    assert.match(app.element("topicsContainer").html(), /<strong[^>]*>40%<\/strong>/);
    assert.match(app.element("topicsContainer").html(), /Completion sample/);
    assert.equal(app.element("topicCompletionScope").textContent, `Term ${term + 1} · Section A`);
  }
});

test("scan-history labels cannot execute markup saved from a scanned code", async () => {
  const app = page("sync-offline-results.js");
  await vm.runInContext('activeTeacherId = "T1"; loadRecentScans();', app.context);
  assertTextOnly(app.element("recentScansList").html());
});

test("teacher document IDs cannot break out of action-button attributes", async () => {
  const app = page("manage-teachers.js", { teachers: [{ id: attack, name: "Teacher", email: "teacher@example.test",
    subject: "Science", sections: ["A"], joined: "Today", active: true, students: 1, pre: 80, post: 90, hours: "0m" }] });
  await app.render();
  const html = app.element("teacherList").html();
  assertTextOnly(html);
  assert.ok(html.includes('data-delete-id="&lt;img'));
  assert.ok(html.includes('data-toggle-id="&lt;img'));
});

test("Add Teacher sends only the name and email and rejects numbers in names", async () => {
  const app = page("manage-teachers.js", { teachers: [] });
  await app.render();
  const values = { name: "Alex Reyes2", email: "new@example.test" }, created = [], messages = [];
  app.context.FormData = class { get(name) { return values[name]; } };
  app.context.createTeacher = async profile => { created.push(JSON.parse(JSON.stringify(profile))); return { id: "TEACH1002" }; };
  app.context.alert = message => messages.push(message);
  app.element("teacherForm").querySelector = () => ({ disabled: false });
  app.element("teacherForm").reset = () => {};
  app.element("teacherDialog").close = () => {};
  const submit = () => app.element("teacherForm").events.submit({ preventDefault() {} });
  await submit();
  assert.equal(created.length, 0);
  assert.match(messages[0], /Numbers are not allowed/);
  values.name = "Ma. José Niño O’Connor";
  await submit();
  assert.deepEqual(created, [{ name: values.name, email: values.email }]);
  assert.match(app.element("teacherList").html(), /Ma\. José Niño O’Connor/);
  const html = readFileSync(new URL("../manage-teachers.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /<input\b[^>]*name="(?:subject|sections)"/);
  assert.match(html, /name="name"[^>]*pattern=/);
  const namePattern = new RegExp("^(?:" + html.match(/name="name"[^>]*pattern="([^"]+)"/)[1] + ")$", "v");
  assert.equal(namePattern.test(values.name), true);
  assert.equal(namePattern.test("Alex Reyes2"), false);
});

test("Analytics searches names and IDs with the same rules as Student Records", async () => {
  const data = activityReportData(["A"], { count: 2 });
  data.sections[0].students[0].studentDoc = record("0026270123", { displayName: "Kurt S. Amor", middleName: "Maria Pilar" });
  const app = page("student-score-summary.js", data);
  await app.render();
  for (const query of ["  AMOR KURT S ", "0026270123", "MARIA PILAR"]) {
    app.element("studentSearch").value = query;
    app.element("studentSearch").events.input();
    assert.match(app.element("#studentGrid tbody").html(), /Kurt S\. Amor/);
    assert.doesNotMatch(app.element("#studentGrid tbody").html(), /No students match/);
  }
});

test("teacher search handles uppercase, extra spaces, ID and apostrophe variants", async () => {
  const app = page("manage-teachers.js", { teachers: [{ id: "TEACH1000", schoolId: "TEACH1000", name: "Maria O’Connor", email: "maria@example.test",
    subject: "Science", sections: ["Hydrogen"], joined: "Today", active: true, students: 1, pre: 80, post: 90, hours: "0m" }] });
  await app.render();
  for (const query of ["  O'CONNOR   MARIA ", "teach1000", "HYDROGEN MARIA"]) {
    app.element("teacherSearch").value = query;
    app.element("teacherSearch").events.input();
    assert.match(app.element("teacherList").html(), /Maria O’Connor/);
  }
});

function queuedScanner() {
  const app = page("sync-offline-results.js"), pending = new Map(), remote = new Map();
  const modal = app.element("qrResultModal");
  modal.showModal = () => { modal.open = true; };
  let connected = false, reads = 0;
  const storage = {
    createObjectStore: () => ({ createIndex() {} }),
    transaction() {
      const transaction = {};
      const operation = action => {
        const request = {};
        queueMicrotask(() => { request.result = action(); request.onsuccess?.(); queueMicrotask(() => transaction.oncomplete?.()); });
        return request;
      };
      transaction.objectStore = () => ({
        index: () => ({ getAll: (owner, maximum) => operation(() => [...pending.values()].filter(entry => entry.owner === owner).slice(0, maximum)) }),
        put: entry => operation(() => { pending.set(entry.key, structuredClone(entry)); return entry.key; }),
        delete: key => operation(() => pending.delete(key))
      });
      return transaction;
    }
  };
  Object.assign(app.context, {
    crypto: globalThis.crypto, navigator: { onLine: false },
    indexedDB: { open() {
      const request = {};
      queueMicrotask(() => { request.result = storage; request.onupgradeneeded?.(); request.onsuccess?.(); });
      return request;
    } },
    collection: (_, ...parts) => ({ path: parts.join("/") }),
    doc: (parent, ...parts) => ({ path: [parent.path, ...parts].filter(Boolean).join("/") }),
    getDoc: async reference => {
      reads++;
      if (!connected) throw new TypeError("Network unavailable");
      return { exists: () => remote.has(reference.path), data: () => remote.get(reference.path) };
    },
    setDoc: async (reference, values) => {
      if (!connected) throw new TypeError("Network unavailable");
      remote.set(reference.path, { ...remote.get(reference.path), ...values });
    },
    serverTimestamp: () => ({ $type: "serverTimestamp" })
  });
  vm.runInContext('activeTeacherId = "TEACH1000"; activeTeacherClassCode = "A";', app.context);
  remote.set("users/0026271000", { role: "student", classCode: "A" });
  return { ...app, pending, remote, reads: () => reads, connect() { connected = true; app.context.navigator.onLine = true; } };
}
const gradeQr = "0026271000|Student A|term_01lesson_01_Pre:60%_Post:80%";

test("offline grade scans persist until reconnect, preserve class assignment and reuse one history record on retry", async () => {
  const app = queuedScanner();
  app.context.gradeQr = gradeQr;
  assert.equal(await vm.runInContext("processScannedQR(gradeQr)", app.context), false);
  assert.equal(app.pending.size, 1);
  assert.equal(app.reads(), 0, "offline scanning must not wait for a database request");
  assert.match(app.element("modalSyncText").textContent, /Saved on this device/);
  assert.equal(app.remote.size, 1);
  const entry = structuredClone([...app.pending.values()][0]);
  app.connect();
  await vm.runInContext("flushPendingScans()", app.context);
  assert.equal(app.pending.size, 0);
  assert.equal(app.remote.get("users/0026271000").classCode, "A");
  const result = app.remote.get("users/0026271000/test_results/term_01/lessons/lesson_01");
  assert.equal(result.preTestScore, 3); assert.equal(result.postTestScore, 8);
  app.pending.set(entry.key, entry);
  await vm.runInContext("flushPendingScans()", app.context);
  assert.equal(app.pending.size, 0);
  assert.equal([...app.remote.keys()].filter(path => path.includes("/recent_scans/")).length, 1);
});

test("another teacher or a signed-out tab cannot replay queued QR results", async () => {
  const app = queuedScanner();
  app.pending.set("foreign", { key: "foreign", owner: "teacher-b", teacherId: "TEACH1001", text: gradeQr });
  app.connect();
  await vm.runInContext("flushPendingScans()", app.context);
  assert.equal(app.pending.size, 1); assert.equal(app.remote.size, 1);
  vm.runInContext("auth.currentUser = null;", app.context);
  await vm.runInContext("flushPendingScans()", app.context);
  assert.equal(app.pending.size, 1); assert.equal(app.remote.size, 1);
});

test("blocked device storage never claims an offline QR scan was saved", async () => {
  const app = queuedScanner();
  app.context.indexedDB = undefined;
  app.context.gradeQr = gradeQr;
  assert.equal(await vm.runInContext("processScannedQR(gradeQr)", app.context), false);
  assert.equal(app.pending.size, 0);
  assert.match(app.element("modalSyncText").textContent, /Not saved/);
});
