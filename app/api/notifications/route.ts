import { failure } from "@/lib/errors";
import { actor,all,stmt,rateLimit,lockedFor } from '@/lib/server';
import { ensure } from '@/lib/domain/rules';
// While the staff evaluation is open to everyone (1 January 2027) a real account reads only the evaluation's own notices.
export async function GET(){try{const u=await actor({whileLocked:true});await rateLimit('notifications:'+u.id,120,60);const only=await lockedFor(u)?" AND entity_type='evaluation'":'';return Response.json({notifications:await all('SELECT * FROM notifications WHERE recipient=?'+only+' ORDER BY created_at DESC LIMIT 100',u.id)});}catch(e:any){return failure(e,"notifications",{refusalStatus:403})}}
export async function POST(req:Request){try{const u=await actor({whileLocked:true});await rateLimit('notifications-write:'+u.id,120,60);ensure(!req.headers.get('origin')||req.headers.get('origin')===new URL(req.url).origin,'Cross-site action rejected.');const x=await req.json();await stmt('UPDATE notifications SET read_at=? WHERE id=? AND recipient=?',new Date().toISOString(),x.id,u.id).run();return Response.json({ok:true})}catch(e:any){return failure(e,"notifications")}}
