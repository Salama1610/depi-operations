import test from 'node:test';
import assert from 'node:assert/strict';
import { graduation,validateContact,nextGig,can,risk,csvCell,policy } from '../lib/domain/rules.ts';
const gig=(value,status='Accepted')=>({status,gig_status:'Paid',currency:'USD',value});
test('graduation uses only accepted paid qualifying gigs',()=>{assert.equal(graduation([gig(5),gig(5),gig(5)]),'Graduated');assert.equal(graduation([gig(5),gig(5),gig(4)]),'2/3');assert.equal(graduation([gig(300,'Quality Review')]),'0/3');assert.equal(graduation([gig(300)]),'$300 Graduate');assert.equal(graduation([{...gig(300),gig_status:'Delivered'}]),'0/3');assert.equal(graduation([{...gig(300),currency:'EGP'}]),'0/3')});
test('non-USD graduation requires a stored approved conversion value',()=>{const egp={...gig(300),currency:'EGP'};assert.equal(graduation([egp]),'0/3');assert.equal(graduation([{...egp,usd_value:6}]),'1/3');assert.equal(graduation([{...egp,usd_value:300}]),'$300 Graduate')});
test('a contact needs an outcome and a next action; the comment and the screenshot are optional',()=>{const c={student_id:'S1',outcome:'Responded',next_action:'Check progress',owner:'U1',due:'2027-01-01',occurred_at:'2026-01-01',channel:'WhatsApp',notes:'Talked about the first gig'};validateContact(c);validateContact({...c,proof_id:'A1'});validateContact({...c,notes:''});validateContact({...c,notes:undefined});assert.throws(()=>validateContact({...c,notes:'x'.repeat(2001)}));for(const k of ['outcome','next_action','owner','due'])assert.throws(()=>validateContact({...c,[k]:''}));});
test('client activity rejects invalid skips and absent screenshots',()=>{assert.throws(()=>nextGig('Gig Opened','Paid',true));assert.throws(()=>nextGig('Delivered','Paid',false));nextGig('Delivered','Paid',true);assert.throws(()=>nextGig('Cancelled','Paid',true));});
test('admin is not implicitly a quality approver',()=>{assert.equal(can(['Operations Systems / Admin'],['Quality Member','Quality Lead']),false);assert.equal(can(['Operations Coordinator'],['Higher Board']),false)});
test('missing contact does not itself imply unresponsive',()=>{assert.equal(risk({last_contact:null,milestone:4},4,null,0,0).status,'At Risk');assert.equal(risk({last_contact:null,milestone:4},4,null,5,0).status,'Critical');});
test('spreadsheet export neutralizes formula injection',()=>assert.equal(csvCell('=HYPERLINK("x")'),'"\'=HYPERLINK(""x"")"'));
import {validatePolicy} from '../lib/domain/rules.ts';
import {accountPlaces} from '../lib/domain/account-places.ts';
import {verifyServiceLink,normalizeServiceSlots} from '../lib/domain/service-links.ts';
import { mergeKey, mergeProblem } from "../lib/domain/session-merge.ts";
test('policy rejects invalid percentages, inverted thresholds and fractional counts',()=>{assert.throws(()=>validatePolicy({target:110}));assert.throws(()=>validatePolicy({criticalAttendance:80,riskAttendance:70}));assert.throws(()=>validatePolicy({gigCount:2.5}));assert.throws(()=>validatePolicy({sessionMinutes:179.5}));assert.throws(()=>validatePolicy({unknown:5}));assert.equal(validatePolicy({contactDays:3}).contactDays,3)});
test('service links accept only direct service pages on the approved marketplaces',()=>{const k=verifyServiceLink('https://www.kafiil.com/service/123-arabic-%D8%AE%D8%AF%D9%85%D8%A9?utm_source=x#top');assert.equal(k.status,'Needs Review');assert.equal(k.normalizedUrl,'https://kafiil.com/service/123-arabic-%D8%AE%D8%AF%D9%85%D8%A9');assert.equal(k.serviceId,'123');const upgraded=verifyServiceLink('http://kafiil.com/service/123-service');assert.equal(upgraded.status,'Needs Review');assert.equal(upgraded.normalizedUrl,'https://kafiil.com/service/123-service');assert.equal(verifyServiceLink('http://example.com/service/123-service').status,'Failed');const nafezly=verifyServiceLink('https://nafezly.com/service/56713-%D8%AA%D8%B5%D9%85%D9%8A%D9%85-powerpoint');assert.equal(nafezly.status,'Needs Review');assert.equal(nafezly.platform,'Nafezly');assert.equal(nafezly.serviceId,'56713');assert.equal(verifyServiceLink('https://nafezly.com/about').status,'Failed');assert.equal(verifyServiceLink('https://example.com/service/123-service').status,'Failed');assert.equal(verifyServiceLink('https://127.0.0.1/service/123-service').status,'Failed');assert.equal(verifyServiceLink('https://khamsat.com/design/logo/987-logo-design').status,'Needs Review');assert.equal(verifyServiceLink('https://khamsat.com/design/logo/no-id').status,'Failed');});
test('service slots reject duplicates after tracking parameters are removed',()=>assert.throws(()=>normalizeServiceSlots(['https://kafiil.com/service/1-logo?x=1','https://kafiil.com/service/1-logo?x=2','https://nafezly.com/service/3-c']),/different/));

test('a student nobody has contacted yet is not at risk inside the first contact window',()=>{
  const p={...policy,contactDays:7,journeyDelayedLag:1,riskAttendance:70,criticalAttendance:50,failedAttempts:5,journeyCriticalLag:2};
  const day=86400000;
  // joined 3 days ago, on milestone, never contacted: nothing is late yet
  assert.equal(risk({last_contact:null,milestone:1,created_at:new Date(Date.now()-3*day).toISOString()},1,null,0,0,p).status,'Active');
  // joined 10 days ago, never contacted: the window has passed
  assert.equal(risk({last_contact:null,milestone:1,created_at:new Date(Date.now()-10*day).toISOString()},1,null,0,0,p).status,'At Risk');
  // no join date keeps the strict reading
  assert.equal(risk({last_contact:null,milestone:1},1,null,0,0,p).status,'At Risk');
});
test('three Kafiil or Nafezly links in any mix are required; other sites are optional and do not count',async()=>{const {serviceKey,serviceProgress,serviceCategory,linksPerCategory,minServiceLinks,maxServiceLinks}=await import('../lib/domain/service-links.ts');const n=(i)=>`https://nafezly.com/service/${i}-a`,k=(i)=>`https://kafiil.com/service/${i}-a`,h=(i)=>`https://khamsat.com/a/b/${i}-a`,o=(i)=>`https://www.behance.net/gallery/${i}/work`;assert.equal(minServiceLinks,3);assert.equal(maxServiceLinks,9);for(const [links,why] of [[[n(1),n(2),n(3)],'three Nafezly'],[[k(1),k(2),k(3)],'three Kafiil'],[[n(1),n(2),k(3)],'two Nafezly and one Kafiil'],[[n(1),k(2),k(3)],'one Nafezly and two Kafiil']])assert.equal(normalizeServiceSlots(links).length,3,why);assert.throws(()=>normalizeServiceSlots([n(1),k(2),h(3)]),/at least 3 Kafiil or Nafezly/,'Khamsat is Other and does not count');assert.throws(()=>normalizeServiceSlots([n(1),k(2),o(3),o(4),o(5)]),/at least 3 Kafiil or Nafezly/,'other sites do not count');assert.equal(normalizeServiceSlots([n(1),n(2),k(3),h(4),o(5)]).length,5,'other links ride along');assert.throws(()=>normalizeServiceSlots([k(1),k(2),k(3),k(4)]),/At most 3 Kafiil/);assert.throws(()=>normalizeServiceSlots([k(1),k(2),k(3),h(4),o(5),o(6),o(7)]),/At most 3 Other/);assert.throws(()=>normalizeServiceSlots([k(1),'https://kafiil.com/service/1-renamed',n(3),n(4)]),/different/,'a renamed slug is the same service');assert.throws(()=>normalizeServiceSlots([k(1),k(2),k(3),o(4),o(4)]),/different/,'the same other link twice');assert.equal(serviceCategory('Khamsat'),'Other');assert.equal(serviceCategory('External service'),'Other');assert.deepEqual(linksPerCategory([k(1),n(2),h(3),o(4)]),{Nafezly:1,Kafiil:1,Other:2});let p=serviceProgress(['Kafiil','Nafezly','Khamsat']);assert.equal(p.required,2);assert.equal(p.met,false);assert.equal(serviceProgress(['Kafiil','Kafiil','Kafiil']).met,true);assert.equal(verifyServiceLink(o(1),{open:true}).status,'Needs Review','any secure site is accepted in Other');assert.equal(verifyServiceLink('http://behance.net/x',{open:true}).status,'Failed','an other link must be https');assert.equal(serviceKey(verifyServiceLink('https://kafiil.com/service/77-old-name')),serviceKey(verifyServiceLink('https://www.kafiil.com/service/77-new-name?x=1')));});
test('coach payout: Outcome 300 a session plus 250 per graduate without purchases; Support 500 a session',async()=>{const {coachPayout}=await import('../lib/domain/payouts.ts');assert.deepEqual(coachPayout(['Outcome Coach','Outcome Coach','Outcome Coach'],2),{sessionsPay:900,bonus:500,total:1400,unpaidSessions:0});assert.deepEqual(coachPayout(['Support Coach','Support Coach'],5),{sessionsPay:1000,bonus:0,total:1000,unpaidSessions:0},'a Support coach has no graduate bonus');assert.equal(coachPayout(['Outcome Coach','Support Coach'],1).total,300+500+250,'each session at its own rate');assert.equal(coachPayout(['Provider Coach'],0).unpaidSessions,1,'a type with no rate is flagged');});

test('places left are counted by marketplace: two to a free account, one to a half-full one, none to a full, retired or unusable one',()=>{
  const acc=(platform,status,student,second,extra={})=>({platform,status,student_id:student,second:second?{student_id:'x'}:null,...extra});
  const rows=[
    acc('Kafeel','Available',null,false),            // free: 2
    acc('Kafeel','Available','S1',false),            // one student: 1
    acc('Kafeel','Available','S2',true),             // full: 0
    acc('Kafeel','Access Issue','S3',false),         // on the system, not usable
    acc('Kafeel','Blocked',null,false),              // on the system, not usable
    acc('Kafeel','Retired','S4',false),              // off the system
    acc('Kafeel','Available','S5',false,{active_assignment:'REQ1'}), // held for a request: not usable
    acc('Nafezly','Available','S6',false),
    acc('Nafezly','Available','S7',true),
    acc('Khamsat','Available',null,false),
  ];
  const [kafeel,nafezly]=accountPlaces(rows,['Kafeel','Nafezly']);
  assert.deepEqual(kafeel,{platform:'Kafeel',places:3,withPlace:2,empty:1,oneStudent:1,full:1,notUsable:3,retired:1,total:6});
  assert.deepEqual(nafezly,{platform:'Nafezly',places:1,withPlace:1,empty:0,oneStudent:1,full:1,notUsable:0,retired:0,total:2});
  assert.equal(accountPlaces([],['Kafeel'])[0].places,0);
});

test("a merge is one coach on two different groups at once, at any time that day", () => {
  assert.equal(mergeKey("C1", "2026-12-01"), "MRG-C1-2026-12-01");
  assert.equal(mergeProblem({ group_id: "G1" }, []), null, "nothing to merge with");
  assert.equal(mergeProblem({ group_id: "G1" }, [{ group_id: "G2" }, { group_id: "G3" }]), null);
  assert.match(mergeProblem({ group_id: "G1" }, [{ group_id: "G2" }, { group_id: "G1" }]), /itself/);
});

// ---- The automatic follow-ups (lib/domain/policy-actions.ts), 25 December 2026 ----
import { planPolicyActions } from "../lib/domain/policy-actions.ts";
import { programmeWeekEnd } from "../lib/domain/programme-week.ts";

// Saturday 26 December 2026, noon in Cairo: the programme week runs Friday 25 to Thursday 31.
const planAt = Date.parse("2026-12-26T10:00:00Z");
const planStudent = (id, extra = {}) => ({
  id, lifecycle: "Active", coordinator: "U-coord", supervisor: "U-sup", policy_id: "R5-v1",
  last_contact: null, contact_due: false, risk: { status: "Active", reasons: [] }, ...extra,
});
const noContact = "No valid contact in 7 days";

test("the programme week ends on Thursday at 23:59:59 in Cairo, winter and summer", () => {
  assert.equal(programmeWeekEnd("2026-12-26T10:00:00Z"), "2026-12-31T21:59:59.000Z", "Cairo is two hours ahead in winter");
  assert.equal(programmeWeekEnd("2026-12-25T00:30:00Z"), "2026-12-31T21:59:59.000Z", "Friday opens the week");
  assert.equal(programmeWeekEnd("2026-12-24T21:59:59Z"), "2026-12-24T21:59:59.000Z", "the last second of Thursday is still that week");
  assert.equal(programmeWeekEnd("2026-12-24T22:00:00Z"), "2026-12-31T21:59:59.000Z", "midnight in Cairo starts the next one");
  assert.equal(programmeWeekEnd("2026-07-08T10:00:00Z"), "2026-07-09T20:59:59.000Z", "Cairo is three hours ahead in summer");
  assert.equal(programmeWeekEnd(planAt), programmeWeekEnd(new Date(planAt)));
});

test("the week's contact task is due when the programme week ends, at normal priority", () => {
  const plan = planPolicyActions({ students: [planStudent("S1", { contact_due: true })], tasks: [], cases: [] }, planAt);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].category, "Contact");
  assert.equal(plan[0].title, "Contact the student this week");
  assert.equal(plan[0].priority, "Normal");
  assert.equal(plan[0].due, "2026-12-31T21:59:59.000Z", "Thursday 23:59:59 in Cairo, not 24 hours from the check");
  assert.ok(Date.parse(plan[0].due) > planAt + 24 * 3600000);
  // Run on Wednesday night, more than a day before the week ends, it is still that Thursday night.
  const midweek = planPolicyActions({ students: [planStudent("S1", { contact_due: true })], tasks: [], cases: [] }, Date.parse("2026-12-30T20:00:00Z"));
  assert.equal(midweek[0].due, "2026-12-31T21:59:59.000Z");
  // Run late on the Thursday itself, the coordinator still gets a full day.
  const late = planPolicyActions({ students: [planStudent("S1", { contact_due: true })], tasks: [], cases: [] }, Date.parse("2026-12-31T20:00:00Z"));
  assert.equal(late[0].due, "2027-01-01T20:00:00.000Z");
  // An open contact or follow-up task still stands in for a new one.
  for (const category of ["Contact", "Follow-up"])
    assert.deepEqual(planPolicyActions({ students: [planStudent("S1", { contact_due: true })], tasks: [{ student_id: "S1", status: "Open", category }], cases: [] }, planAt), []);
});

test("a student at risk only for missing contact gets the contact task, not a recovery plan as well", () => {
  const silent = planStudent("S1", { contact_due: true, risk: { status: "At Risk", reasons: [noContact] } });
  // The contact task is planned in this run: no second task for the same cause.
  assert.deepEqual(planPolicyActions({ students: [silent], tasks: [], cases: [] }, planAt).map((a) => a.category), ["Contact"]);
  // The contact task is already open: nothing more.
  assert.deepEqual(planPolicyActions({ students: [silent], tasks: [{ student_id: "S1", status: "Open", category: "Contact" }], cases: [] }, planAt), []);
  // Open and not yet due: still nothing more.
  assert.deepEqual(planPolicyActions({ students: [silent], tasks: [{ student_id: "S1", status: "Open", category: "Contact", due: "2026-12-31T21:59:59.000Z" }], cases: [] }, planAt), []);
  // Left open past its date: the missed contact is raised again as a recovery plan.
  const ignored = planPolicyActions({ students: [silent], tasks: [{ student_id: "S1", status: "Open", category: "Contact", due: "2026-12-24T21:59:59.000Z" }], cases: [] }, planAt);
  assert.deepEqual(ignored.map((a) => [a.category, a.priority]), [["Recovery", "High"]]);
  assert.equal(ignored[0].due, new Date(planAt + 24 * 3600000).toISOString());
  // Another reason beside it still gets its recovery plan, and the plan names both.
  const behind = planStudent("S2", { contact_due: true, risk: { status: "At Risk", reasons: ["Attendance 60%", noContact] } });
  const both = planPolicyActions({ students: [behind], tasks: [], cases: [] }, planAt);
  assert.deepEqual(both.map((a) => a.category), ["Recovery", "Contact"]);
  assert.equal(both[0].title, "Recovery plan: Attendance 60%; " + noContact);
  assert.equal(both[0].priority, "High");
  assert.equal(both[0].due, new Date(planAt + 24 * 3600000).toISOString());
  // A reason that is not the missing contact is never held back.
  const lagging = planStudent("S3", { risk: { status: "At Risk", reasons: ["1 milestone behind"] } });
  assert.deepEqual(planPolicyActions({ students: [lagging], tasks: [{ student_id: "S3", status: "Open", category: "Contact" }], cases: [] }, planAt).map((a) => a.category), ["Recovery"]);
  // With no contact task open or planned, the recovery plan is the one task for the cause.
  const done = planStudent("S4", { contact_due: true, risk: { status: "At Risk", reasons: [noContact] } });
  assert.deepEqual(planPolicyActions({ students: [done], tasks: [{ student_id: "S4", status: "Open", category: "Follow-up" }], cases: [] }, planAt).map((a) => a.category), ["Recovery"]);
  // A contact task that was closed does not count as open.
  assert.deepEqual(planPolicyActions({ students: [silent], tasks: [{ student_id: "S1", status: "Done", category: "Contact" }], cases: [] }, planAt).map((a) => a.category), ["Contact"]);
  // An open recovery plan is still not planned twice.
  assert.deepEqual(planPolicyActions({ students: [lagging], tasks: [{ student_id: "S3", status: "Open", category: "Recovery" }], cases: [] }, planAt), []);
});

test("a plan comes most urgent first: Critical cases, late reviews, recovery, then contact", () => {
  const students = [
    planStudent("S1", { contact_due: true }),
    planStudent("S2", { contact_due: true, risk: { status: "At Risk", reasons: ["Attendance 60%"] } }),
    planStudent("S3", { contact_due: true, risk: { status: "Critical", reasons: ["Two or more milestones behind"] } }),
    planStudent("S4", { risk: { status: "At Risk", reasons: ["1 milestone behind"] } }),
    planStudent("S5", { risk: { status: "Critical", reasons: ["Second evidence rejection"] } }),
    planStudent("S6", { lifecycle: "Withdrawn", contact_due: true, risk: { status: "Critical", reasons: ["x"] } }),
  ];
  const evidence = [{ id: "EV1", student_id: "S1", status: "Quality Review", stage_at: new Date(planAt - 72 * 3600000).toISOString() }];
  const staff = [{ id: "U-lead", active: 1, roles: JSON.stringify(["Quality Lead"]) }];
  const plan = planPolicyActions({ students, tasks: [], cases: [], evidence, staff }, planAt);
  assert.deepEqual(plan.map((a) => [a.kind, a.category || a.type, a.student_id]), [
    ["case", "Student", "S3"],
    ["case", "Student", "S5"],
    ["task", "SLA escalation", "S1"],
    ["task", "Recovery", "S2"],
    ["task", "Recovery", "S4"],
    ["task", "Contact", "S1"],
    ["task", "Contact", "S2"],
    ["task", "Contact", "S3"],
  ]);
  // A hundred contact tasks ahead of a Critical student in the list no longer push the case out of the first hundred.
  const crowd = [...Array(150)].map((_, i) => planStudent("C" + i, { contact_due: true }));
  const capped = planPolicyActions({ students: [...crowd, students[4]], tasks: [], cases: [] }, planAt).slice(0, 100);
  assert.equal(capped[0].kind, "case");
  assert.equal(capped[0].student_id, "S5");
});

test("the keys of automatic tasks and cases are the ones the original app writes", () => {
  const stage = new Date(planAt - 72 * 3600000).toISOString();
  const students = [
    planStudent("S1", { contact_due: true, last_contact: "2026-12-10T09:00:00.000Z", risk: { status: "At Risk", reasons: ["Attendance 60%"] } }),
    planStudent("S2", { contact_due: true, risk: { status: "Critical", reasons: ["Second evidence rejection"] } }),
  ];
  const tasks = [
    { student_id: "S1", status: "Done", category: "Contact", source: "policy-contact:S1:R5-v1:2026-12-01T09:00:00.000Z:0" },
    { student_id: "S1", status: "Done", category: "Recovery", source: "policy-recovery:S1:R5-v1:0" },
  ];
  const cases = [{ student_id: "S2", status: "Closed", source: "policy-critical:S2:R5-v1:0" }];
  const evidence = [{ id: "EV9", student_id: "S1", status: "Coordinator L1", stage_at: stage }];
  const plan = planPolicyActions({ students, tasks, cases, evidence, staff: [] }, planAt);
  assert.deepEqual(plan.map((a) => a.source), [
    "policy-critical:S2:R5-v1:1",
    `policy-sla:EV9:Coordinator L1:${stage}`,
    "policy-recovery:S1:R5-v1:1",
    "policy-contact:S1:R5-v1:2026-12-10T09:00:00.000Z:1",
    "policy-contact:S2:R5-v1:never:0",
  ]);
  // What is written with each key is unchanged apart from the contact task's date and priority.
  const byKey = Object.fromEntries(plan.map((a) => [a.source.split(":")[0], a]));
  const day = new Date(planAt + 24 * 3600000).toISOString();
  assert.deepEqual(byKey["policy-critical"], { kind: "case", student_id: "S2", owner: "U-sup", title: "Supervisor intervention: Second evidence rejection", type: "Student", severity: "S2 High", due: day, source: "policy-critical:S2:R5-v1:1" });
  assert.deepEqual(byKey["policy-sla"], { kind: "task", student_id: "S1", owner: "U-sup", title: "Escalate Coordinator L1 SLA breach: EV9", category: "SLA escalation", priority: "Urgent", due: day, source: `policy-sla:EV9:Coordinator L1:${stage}` });
  assert.deepEqual(byKey["policy-recovery"], { kind: "task", student_id: "S1", owner: "U-coord", title: "Recovery plan: Attendance 60%", category: "Recovery", priority: "High", due: day, source: "policy-recovery:S1:R5-v1:1" });
  // An escalation already written is not planned again.
  assert.equal(planPolicyActions({ students, tasks: [...tasks, { student_id: "S1", status: "Open", category: "SLA escalation", source: `policy-sla:EV9:Coordinator L1:${stage}` }], cases, evidence, staff: [] }, planAt).filter((a) => a.category === "SLA escalation").length, 0);
});
