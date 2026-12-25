import { failure } from "@/lib/errors";
import { env } from "@/lib/env";
import { actor, all, auditStmt, db, keepsAccounts, now, rateLimit, refuseDemo, stmt, uid } from "@/lib/server";
import { ensure } from "@/lib/domain/rules";
import { credentialKey, sealCredential } from "@/lib/domain/account-secrets";
import { accountDifference, readAccountRows } from "@/lib/domain/accounts-sheet";

export const dynamic = "force-dynamic";

// Upload of the team's own accounts sheet (lib/domain/accounts-sheet.ts),
// in place of a template. The first call (apply: false) only counts what
// would change; the second writes it.
//
// An upload only ADDS accounts (19 October 2026): an account the sheet lists
// that the app does not have yet is added with its opening credit and its
// sealed password. An account the app already has (the same email on the same
// marketplace) is left exactly as it is: its state, credit, coordinator,
// student and password are kept, whatever the sheet says, and it is counted.
// For the people who keep the accounts only. Passwords are never returned.
//
// The check (apply: false) also lists the accounts already in the app whose
// state or available credit differs from the sheet (25 December 2026), so the
// keeper can see where the two have drifted apart. It is a list to read:
// nothing about an existing account is changed, and passwords are not compared.

export async function POST(req: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    ensure(keepsAccounts(u), "The accounts sheet is uploaded by the people who keep the accounts.");
    await rateLimit("accounts-sheet:" + u.id, 10, 60);
    ensure(
      !req.headers.get("origin") || req.headers.get("origin") === new URL(req.url).origin,
      "Cross-site upload rejected.",
    );
    const x = await req.json();
    const rows = Array.isArray(x.rows) ? x.rows : [];
    ensure(rows.length > 0 && rows.length <= 3000, "Upload between 1 and 3,000 rows.");
    const read = await readAccountRows(
      rows.map((r: any) => ({ sheet: String(r.sheet || "").slice(0, 60), cells: (Array.isArray(r.cells) ? r.cells : []).slice(0, 20).map((c: any) => String(c ?? "").slice(0, 400)) })),
    );
    const key = await credentialKey(env.CREDENTIAL_ENCRYPTION_KEY);
    const inApp = new Map<string, any>((await all("SELECT id,status,credits FROM accounts")).map((a: any) => [a.id as string, a]));
    const live = new Set(inApp.keys());
    const differences: { label: string; platform: string; status_in_app: string; status_in_sheet: string; credit_in_app: number; credit_in_sheet: number }[] = [];
    // An account an earlier upload left without its password (a failure
    // partway) gets it now, rather than being skipped for good (12 November 2026).
    const sealedAlready = new Set((await all("SELECT account_id FROM account_secrets")).map((a: any) => a.account_id as string));
    const t = now();
    const n = { new: 0, already_in_app: 0, password_added: 0 };
    // Each account's statements stay together in one save.
    const units: any[][] = [];
    for (const a of read.accounts) {
      if (live.has(a.id)) {
        n.already_in_app++;
        const held = inApp.get(a.id);
        if (accountDifference(held, a).differs)
          differences.push({
            label: a.label,
            platform: a.platform,
            status_in_app: String(held.status || ""),
            status_in_sheet: a.status,
            credit_in_app: Number(held.credits || 0),
            credit_in_sheet: a.credits,
          });
        if (!sealedAlready.has(a.id) && a.password) {
          const sealed = await sealCredential(key, a.id, a.label, a.password);
          units.push([
            stmt(
              "INSERT INTO account_secrets(account_id,username,secret,iv,updated_by,updated_at) VALUES(?,?,?,?,?,?)",
              a.id, sealed.username, sealed.secret, sealed.iv, u.id, t,
            ),
          ]);
          n.password_added++;
        }
        continue;
      }
      n.new++;
      const sealed = await sealCredential(key, a.id, a.label, a.password);
      // The account first: its password row points at it.
      const unit = [
        stmt("INSERT INTO accounts(id,platform,label,status,credits,pending_credits,owner_name,comments) VALUES(?,?,?,?,?,?,?,?)", a.id, a.platform, a.label, a.status, a.credits, a.pending, a.owner, a.comments),
        stmt(
          "INSERT INTO account_secrets(account_id,username,secret,iv,updated_by,updated_at) VALUES(?,?,?,?,?,?)",
          a.id, sealed.username, sealed.secret, sealed.iv, u.id, t,
        ),
      ];
      if (a.credits > 0)
        unit.push(
          stmt(
            "INSERT INTO account_credit_ledger(id,account_id,delta,balance_after,reason,actor,created_at) VALUES(?,?,?,?,?,?,?)",
            uid("CR"), a.id, a.credits, a.credits, "Opening balance from the accounts sheet", u.id, t,
          ),
        );
      units.push(unit);
    }
    const ids = new Set(read.accounts.map((a) => a.id));
    const summary = {
      accounts: read.accounts.length,
      ...n,
      repeated_in_sheet: read.repeated,
      skipped: read.skipped,
      only_in_app: [...live].filter((id) => !ids.has(id)).length,
      differs_from_sheet: differences.length,
      // Which way each tab's columns were read: by its headings, or A to I by position.
      columns_read: read.layout,
    };
    if (x.apply === true) {
      // Saves of about 150 statements, each ending on an account boundary.
      let batch: any[] = [];
      for (const unit of units) {
        if (batch.length && batch.length + unit.length > 150) {
          await db().batch(batch);
          batch = [];
        }
        batch.push(...unit);
      }
      if (batch.length) await db().batch(batch);
      await auditStmt(u, "Accounts sheet uploaded", "accounts", { ...summary, skipped: undefined }).run();
    }
    // The list itself goes only with the check, for the keeper to download.
    return Response.json(
      { ok: true, applied: x.apply === true, summary, ...(x.apply === true ? {} : { differences }) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e: any) {
    return failure(e, "accounts-sheet");
  }
}
