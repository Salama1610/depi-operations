import { policy as baseline } from './rules.ts';
import { programmeWeekEnd } from './programme-week.ts';
export type PolicyAction={kind:'task'|'case';student_id:string;owner:string;title:string;category?:string;priority?:string;type?:string;severity?:string;due:string;source:string};

/**
 * The order a plan is carried out in, most urgent first (25 December 2026):
 * cases for Critical students, then review stages past their time, then
 * recovery plans, then the week's contact. Only the first hundred actions of
 * a run are written (lib/automation.ts), so a Critical case must not wait
 * behind a hundred contact tasks.
 */
function urgency(action:PolicyAction):number{
 if(action.kind==='case')return 0;
 if(action.category==='SLA escalation')return 1;
 if(action.category==='Recovery')return 2;
 return 3;
}

/**
 * Pure, replayable planning. Applying a plan is an authenticated service operation.
 *
 * Every `source` below is a key the original app writes too, on the same
 * database: it must stay exactly as it is, or the two would each create their
 * own copy of the same task or case.
 */
export function planPolicyActions(data:any,at=Date.now()):PolicyAction[]{
 const planned:PolicyAction[]=[];const tasks=data.tasks||[],cases=data.cases||[];
 const due=(hours:number)=>new Date(at+hours*3600000).toISOString();
 // Contact is weekly: the coordinator has until the programme week ends,
 // Thursday night in Cairo. The task used to be due in 24 hours, so it read as
 // overdue for six days of every week and overdue notices followed.
 const weekEnd=programmeWeekEnd(at);
 // Never less than a day: a check late on Thursday would otherwise hand out a
 // task that is overdue within the hour, and overdue all of the next week.
 const contactDue=Date.parse(weekEnd)-at<24*3600000?due(24):weekEnd;
 for(const s of data.students){if(s.lifecycle!=='Active')continue;
 const owned=tasks.filter((t:any)=>t.student_id===s.id);
 let contactPlanned=false;
 if(s.contact_due&&!owned.some((t:any)=>t.status==='Open'&&['Contact','Follow-up'].includes(t.category))){const previous=owned.filter((t:any)=>t.category==='Contact').length;contactPlanned=true;planned.push({kind:'task',student_id:s.id,owner:s.coordinator,title:'Contact the student this week',category:'Contact',priority:'Normal',due:contactDue,source:`policy-contact:${s.id}:${s.policy_id}:${s.last_contact||'never'}:${previous}`});}
 // One task for one cause: a student who is At Risk only because nobody has
 // contacted them already has the contact task, open or planned just above.
 // A recovery plan that says "No valid contact" would be the same job twice.
 // Any other reason (attendance, milestones) still gets its recovery plan.
 const reasons:string[]=s.risk.reasons||[];
 const onlyContact=reasons.length>0&&reasons.every((reason)=>String(reason).startsWith('No valid contact'));
 // In hand only until its date passes: a contact task left open past the end
 // of its week is no longer being done, and the recovery plan is how the
 // missed contact is raised again (High, 24 hours).
 const contactInHand=contactPlanned||owned.some((t:any)=>t.status==='Open'&&t.category==='Contact'&&!(t.due&&Date.parse(t.due)<at));
 if(s.risk.status==='At Risk'&&!(onlyContact&&contactInHand)&&!owned.some((t:any)=>t.status==='Open'&&t.category==='Recovery')){planned.push({kind:'task',student_id:s.id,owner:s.coordinator,title:'Recovery plan: '+reasons.join('; '),category:'Recovery',priority:'High',due:due(24),source:`policy-recovery:${s.id}:${s.policy_id}:${owned.filter((t:any)=>t.category==='Recovery').length}`});}
 if(s.risk.status==='Critical'&&!cases.some((c:any)=>c.student_id===s.id&&c.source?.startsWith('policy-critical:')&&c.status!=='Closed')){planned.push({kind:'case',student_id:s.id,owner:s.supervisor,title:'Supervisor intervention: '+reasons.join('; '),type:'Student',severity:'S2 High',due:due(24),source:`policy-critical:${s.id}:${s.policy_id}:${cases.filter((c:any)=>c.student_id===s.id&&c.source?.startsWith('policy-critical:')).length}`});}
 }
 for(const e of data.evidence||[]){const s=data.students.find((s:any)=>s.id===e.student_id);if(!s||s.lifecycle!=='Active')continue;const p=e.applied_policy||s.policy||baseline;const hours=e.status==='Coach Review'?p.coachHours:e.status==='Coordinator L1'?p.l1Hours:e.status==='Quality Review'?p.qualityHours:null;if(hours===null||at-Date.parse(e.stage_at)<=hours*3600000)continue;
 const source=`policy-sla:${e.id}:${e.status}:${e.stage_at}`;if(tasks.some((t:any)=>t.source===source))continue;
 const role=e.status==='Coordinator L1'?'Team Supervisor':e.status==='Quality Review'?'Quality Lead':null;
 const lead=role?(data.staff||[]).filter((u:any)=>u.active&&JSON.parse(u.roles).includes(role)).sort((a:any,b:any)=>a.id.localeCompare(b.id))[0]:null;
 planned.push({kind:'task',student_id:s.id,owner:(e.status==='Coordinator L1'?s.supervisor:null)||lead?.id||s.supervisor,title:`Escalate ${e.status} SLA breach: ${e.id}`,category:'SLA escalation',priority:'Urgent',due:due(24),source});
 }
 // Most urgent first; within one kind the students keep their order (the sort is stable).
 return planned.sort((a,b)=>urgency(a)-urgency(b));
}
