// How our quality team's verdicts attach to the latest gigs sheet (31 December
// 2026, the private version). A DRY RUN: it only reads, inside a read-only
// transaction, and prints counts. No names, no IDs, no emails, no links.
//
// Why: the review table is keyed on the proof link. When the portal changed a
// gig's proof link after our verdict, the screens that attached the verdict by
// proof link alone lost it (949 decided reviews on 31 December). The app now
// attaches by proof link first, else by gig ID once the portal has moved past
// the gig (lib/domain/portal-review reviewOfGigSql). This prints how many
// decided reviews attach each way, split by verdict and by the gig's portal
// stage, and where the open (Pending) reviews stand. Nothing is written; there
// is no --apply.
//
//   node scripts/qc-orphan-verdicts.mjs --credentials <private json with db_url_session>
//   node scripts/qc-orphan-verdicts.mjs --db-url <postgres url>
import { adminConnection, parseArgs, resolveDatabaseUrl } from "./supabase-env.mjs";

const args = parseArgs(process.argv.slice(2));
if (args.apply) throw new Error("This script only reads. There is nothing to apply.");
const sql = adminConnection(resolveDatabaseUrl(args, "session"));

// The portal stage of a sheet row, the rule of lib/domain/portal-figures portalGigStage.
const stage = `CASE
    WHEN lower(trim(coalesce(z.status,''))) = 'approved' THEN 'approved'
    WHEN lower(trim(coalesce(z.status,''))) = 'rejected' THEN 'rejected'
    WHEN lower(trim(coalesce(nullif(trim(z.trainer_status),''), z.provider_status, ''))) = 'approved' THEN 'auditor'
    ELSE 'coach' END`;

// The stage nearest our hands among a proof's rows: coach, auditor, approved, rejected.
const nearest = (col) => `CASE min(CASE ${col} WHEN 'coach' THEN 0 WHEN 'auditor' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END)
    WHEN 0 THEN 'coach' WHEN 1 THEN 'auditor' WHEN 2 THEN 'approved' WHEN 3 THEN 'rejected' END`;

try {
  const out = await sql.begin("read only", async (tx) => {
    const batch = await tx.unsafe("SELECT batch_id FROM portal_uploads WHERE sheet='gigs' AND status='Active' ORDER BY committed_at DESC LIMIT 1");
    if (!batch.length) return null;
    const id = batch[0].batch_id;
    const rows = await tx.unsafe(
      `WITH g AS (
         SELECT z.portal_gig_id, z.proof_key, ${stage} AS stage FROM portal_gigs z WHERE z.batch_id = $1
       ), k AS (
         SELECT proof_key, ${nearest("stage")} AS stage FROM g GROUP BY proof_key
       ), i AS (
         SELECT portal_gig_id, ${nearest("stage")} AS stage FROM g GROUP BY portal_gig_id
       )
       SELECT r.status AS verdict,
              k.stage AS key_stage,
              i.stage AS gig_stage,
              count(*)::int AS n
       FROM portal_gig_reviews r
       LEFT JOIN k ON k.proof_key = r.proof_key
       LEFT JOIN i ON i.portal_gig_id = r.portal_gig_id
       GROUP BY 1, 2, 3`,
      [id],
    );
    const sheetRows = await tx.unsafe("SELECT count(*)::int AS n FROM portal_gigs WHERE batch_id = $1", [id]);
    return { rows, sheetRows: sheetRows[0].n };
  });
  if (!out) {
    console.log("No active gigs sheet: nothing to compare.");
  } else {
    const decided = [];
    const open = [];
    for (const r of out.rows) {
      if (r.verdict === "Approved" || r.verdict === "Rejected") {
        // The app's rule: the proof key first; else the gig ID once the portal is past the coach.
        const attached = r.key_stage
          ? "by proof key"
          : r.gig_stage && r.gig_stage !== "coach"
            ? "by gig id only"
            : r.gig_stage === "coach"
              ? "to nothing (gig waits for the coach with a new proof)"
              : "to nothing (gig not in the sheet)";
        decided.push({ verdict: r.verdict, attached, portal_stage: r.key_stage || r.gig_stage || "not in sheet", reviews: r.n });
      } else {
        // An open review's place, the rule of lib/domain/qc-numbers pendingPlace.
        const place = r.key_stage ? (r.key_stage === "coach" ? "waiting" : "settled (by proof key)") : r.gig_stage ? (r.gig_stage === "coach" ? "waiting (by gig id)" : "settled (by gig id: the fix)") : "not in sheet";
        open.push({ status: r.verdict, place, reviews: r.n });
      }
    }
    const sum = (list, keys) => {
      const m = new Map();
      for (const x of list) {
        const key = keys.map((k) => x[k]).join(" | ");
        m.set(key, (m.get(key) || 0) + x.reviews);
      }
      return [...m.entries()].sort().map(([k, n]) => ({ group: k, reviews: n }));
    };
    console.log(`Latest gigs sheet: ${out.sheetRows} rows.`);
    console.log("\nDecided reviews, how they attach to the sheet:");
    console.table(sum(decided, ["verdict", "attached"]));
    console.log("\nDecided reviews, by how they attach and the gig's portal stage:");
    console.table(sum(decided, ["verdict", "attached", "portal_stage"]));
    console.log("\nOpen reviews, where they stand:");
    console.table(sum(open, ["status", "place"]));
    console.log("\nRead only: nothing was written.");
  }
} finally {
  await sql.end({ timeout: 5 });
}
