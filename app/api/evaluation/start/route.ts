import { failure } from "@/lib/errors";
import { rateLimit } from "@/lib/server";
import { startDueEvaluation } from "@/lib/evaluation-server";

export const dynamic = "force-dynamic";

// The call that opens the staff evaluation at its scheduled time (00:00 on 1 January 2027, Cairo; 31 December 2026).
//
// Made by the Vercel cron at 22:00 UTC and by a one-off call at midnight, so the evaluation opens on time even if
// nobody has the app open. It needs no sign-in because it can only do what the schedule already says: before the
// time, after the evaluation has started, or once the Quality Lead has switched the start off, it does nothing, and
// what it replies is only whether it started one. The same start also runs when anyone opens the evaluation tab.
export async function GET() {
  try {
    await rateLimit("evaluation-start", 60, 60);
    const done = await startDueEvaluation();
    if (!done.started) console.log("evaluation automatic start: nothing to do (" + done.reason + ")");
    // The reason is a few plain words (not yet, already open, closed, switched off): it says why nothing started, and nothing about anyone.
    return Response.json({ ok: true, started: done.started, reason: done.reason }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e, "evaluation-start");
  }
}
