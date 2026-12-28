import { failure } from "@/lib/errors";
import { env } from "@/lib/env";
import { actor, all, coordinatorAccountSql, keepsAccounts, permit, stmt, auditStmt, db, uid, now, rateLimit, scopeSql, refuseDemo } from "@/lib/server";
import { can, ensure } from "@/lib/domain/rules";
import { credentialKey, credentialKeyConfigured, openCredential, sealCredential } from "@/lib/domain/account-secrets";
import { resealLegacyCredentials } from "@/lib/credential-reseal";

export const dynamic = "force-dynamic";

const custodians = ["Higher Board", "Operations Systems / Admin"];

/**
 * Whether this person may see the credential for this account.
 *
 * A custodian may always. Anyone else must be responsible for a group that is
 * currently using the account: coordinators and supervisors need the login to
 * run the work, and that is the whole point of the account pool. The check is
 * done in SQL against the same scope rule the rest of the workspace uses, so a
 * coordinator cannot reach another team's accounts.
 */
async function mayReveal(u: any, accountId: string) {
  // Custodians, and the people who keep the accounts (the Service Team's
  // supervisor and Project Operations), who also store the passwords.
  if (can(u.roles, custodians) || keepsAccounts(u)) return true;
  if (!can(u.roles, ["Project Operations", "Operations Coordinator", "Team Supervisor"])) return false;
  // The coordinator who works the account signs in to it: the coordinator of
  // its student's group, or the one it is assigned to before it has a student (13 November 2026).
  if (can(u.roles, ["Operations Coordinator"])) {
    const own = coordinatorAccountSql(u);
    const mine = await stmt(`SELECT a.id FROM accounts a WHERE a.id=? AND ${own.sql}`, accountId, ...own.args).first();
    if (mine) return true;
  }
  const scope = scopeSql(u, "g", null);
  const row = await stmt(
    `SELECT n.id FROM account_assignments n JOIN groups g ON g.id=n.group_id WHERE n.account_id=? AND ${scope.sql} LIMIT 1`,
    accountId,
    ...scope.args,
  ).first();
  return Boolean(row);
}

/**
 * Every password this person may open, for the Accounts list, where each one
 * sits next to its email with a copy button (decided 10 Oct 2026, replacing
 * the one-at-a-time Sign-in with a stated purpose). The same people as before:
 * the account keepers see all of them; a coordinator the accounts assigned to
 * them; a coordinator, supervisor or Project Operations the accounts a group
 * of theirs is using, while the account is open for use. One audit entry
 * records each listing.
 */
async function listCredentials(u: any) {
  const keeper = can(u.roles, custodians) || keepsAccounts(u);
  ensure(keeper || can(u.roles, ["Project Operations", "Operations Coordinator", "Team Supervisor"]), "Your staff role does not show account passwords.");
  let rows: any[];
  if (keeper) {
    rows = await all("SELECT s.* FROM account_secrets s JOIN accounts a ON a.id=s.account_id");
  } else {
    const scope = scopeSql(u, "g", null);
    const own = can(u.roles, ["Operations Coordinator"]) ? coordinatorAccountSql(u) : { sql: "0=1", args: [] as string[] };
    rows = await all(
      `SELECT s.* FROM account_secrets s JOIN accounts a ON a.id=s.account_id
       WHERE a.status NOT IN ('Retired','Blocked','Under Review')
         AND (${own.sql}
              OR EXISTS (SELECT 1 FROM account_assignments n JOIN groups g ON g.id=n.group_id WHERE n.account_id=a.id AND ${scope.sql}))`,
      ...own.args,
      ...scope.args,
    );
  }
  const key = await credentialKey(env.CREDENTIAL_ENCRYPTION_KEY);
  const out: Record<string, { username: string; password: string }> = {};
  for (const row of rows) {
    try {
      out[row.account_id] = await openCredential(key, row.account_id, row);
    } catch {
      // A credential sealed with an older key stays hidden rather than failing the list.
    }
  }
  // One row per person per ten minutes: the list is a passive read that a screen
  // repeats (every reload fetched it and wrote a row, 13,077 of 54,711 rows by
  // 28 December 2026), so who looked and when stays in the log without drowning
  // it. A deliberate reveal of one password is still a row each time, below.
  const recent: any = await stmt(
    "SELECT 1 AS seen FROM audit_events WHERE actor=? AND action=? AND created_at>=? LIMIT 1",
    u.id,
    "Account passwords listed",
    new Date(Date.now() - 10 * 60000).toISOString(),
  ).first();
  if (!recent) await auditStmt(u, "Account passwords listed", "accounts", { count: Object.keys(out).length }).run();
  return Response.json({ credentials: out }, { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } });
}

export async function POST(req: Request) {
  try {
    const u = await actor();
    refuseDemo(u);
    await rateLimit("credentials:" + u.id, 12, 60);
    ensure(
      !req.headers.get("origin") || req.headers.get("origin") === new URL(req.url).origin,
      "Cross-site credential access rejected.",
    );
    const x = await req.json();
    if (x.action === "list") return await listCredentials(u);
    ensure(
      x.account_id && typeof x.purpose === "string" && x.purpose.trim().length >= 10,
      "Account and a meaningful access purpose are required.",
    );
    const a: any = await stmt("SELECT * FROM accounts WHERE id=?", x.account_id).first();
    ensure(a, "Account not found.");

    if (x.action === "set_reference") {
      permit(u, custodians);
      ensure(
        typeof x.reference === "string" && /^[A-Za-z0-9_/-]{1,160}$/.test(x.reference) && !x.reference.includes(".."),
        "Use a vault path containing letters, digits, slashes, hyphens or underscores.",
      );
      await db().batch([
        stmt("UPDATE accounts SET secret_ref=? WHERE id=?", x.reference, a.id),
        auditStmt(u, "Credential reference updated", a.id, { configured: true }, null, uid("REQ"), x.purpose),
      ]);
      return Response.json({ ok: true });
    }

    // Store the marketplace login itself, encrypted. This is the path that
    // replaces the credential columns of the old operations spreadsheet.
    if (x.action === "set_credential") {
      ensure(can(u.roles, custodians) || keepsAccounts(u), "Passwords are saved by the people who keep the accounts.");
      const username = String(x.username ?? "").trim();
      const password = String(x.password ?? "");
      ensure(username.length >= 3 && username.length <= 320, "Enter the marketplace username.");
      ensure(password.length >= 6 && password.length <= 400, "Enter the marketplace password.");
      const sealed = await sealCredential(await credentialKey(env.CREDENTIAL_ENCRYPTION_KEY), a.id, username, password);
      await db().batch([
        stmt(
          `INSERT INTO account_secrets(account_id,username,secret,iv,updated_by,updated_at) VALUES(?,?,?,?,?,?)
           ON CONFLICT(account_id) DO UPDATE SET username=excluded.username,secret=excluded.secret,iv=excluded.iv,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
          a.id,
          sealed.username,
          sealed.secret,
          sealed.iv,
          u.id,
          now(),
        ),
        auditStmt(u, "Marketplace credential stored", a.id, { stored: true }, null, uid("REQ"), x.purpose),
      ]);
      return Response.json({ ok: true });
    }

    if (x.action === "report_exposure") {
      permit(u, [...custodians, "Project Operations", "Operations Coordinator", "Team Supervisor"]);
      ensure(await mayReveal(u, a.id), "This account is not used by a group you are responsible for.");
      await db().batch([
        stmt(
          "INSERT INTO cases(id,title,type,severity,status,owner,due,source,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
          uid("CASE"),
          "Credential exposure: " + a.id,
          "Account",
          "S1 Critical",
          "Open",
          u.id,
          new Date(Date.now() + 3600000).toISOString(),
          uid("exposure"),
          now(),
        ),
        stmt("UPDATE accounts SET status='Blocked' WHERE id=? AND status<>'Retired'", a.id),
        auditStmt(u, "Credential exposure reported", a.id, { severity: "S1 Critical" }, null, uid("REQ"), x.purpose),
      ]);
      return Response.json({ ok: true });
    }

    ensure(x.action === "reveal", "Unsupported credential operation.");
    ensure(await mayReveal(u, a.id), "This account is not used by a group you are responsible for.");
    ensure(
      !["Retired", "Blocked", "Under Review"].includes(a.status),
      "Credential access is blocked for this account state.",
    );
    await auditStmt(u, "Credential access requested", a.id, { purpose: x.purpose }).run();

    // Preferred path: the credential this workspace holds, encrypted at rest.
    const stored: any = await stmt("SELECT * FROM account_secrets WHERE account_id=?", a.id).first();
    if (stored) {
      const key = await credentialKey(env.CREDENTIAL_ENCRYPTION_KEY);
      const opened = await openCredential(key, a.id, stored);
      await auditStmt(u, "Credential access granted", a.id, {
        purpose: x.purpose,
        display_seconds: 30,
        source: "workspace",
      }).run();
      await resealLegacyCredentials(u, key);
      return Response.json(
        { username: opened.username, password: opened.password, expires_in: 30 },
        { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
      );
    }

    // Fallback: an external vault, for organizations that keep credentials there.
    ensure(
      env.VAULT_URL && env.VAULT_TOKEN,
      credentialKeyConfigured(env.CREDENTIAL_ENCRYPTION_KEY)
        ? "No credential is stored for this account yet."
        : "Store the marketplace credential, or connect the approved credential vault, before retrieving it.",
    );
    ensure(a.secret_ref, "No vault reference is configured for this account.");
    const base = new URL(env.VAULT_URL!);
    ensure(base.protocol === "https:" && !base.username && !base.password, "Vault endpoint must use HTTPS.");
    const url = new URL(base.href);
    url.pathname = url.pathname.replace(/\/$/, "") + "/" + a.secret_ref.split("/").map(encodeURIComponent).join("/");
    const r = await fetch(url, {
      headers: { Authorization: "Bearer " + env.VAULT_TOKEN, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    ensure(r.ok, "The vault refused the credential request.");
    ensure(Number(r.headers.get("content-length") || 0) <= 16000, "Vault response is too large.");
    const body = await r.text();
    ensure(body.length <= 16000, "Vault response is too large.");
    const v = JSON.parse(body);
    ensure(
      typeof v.username === "string" && typeof v.password === "string",
      "The vault response must contain username and password fields.",
    );
    await auditStmt(u, "Credential access granted", a.id, {
      purpose: x.purpose,
      display_seconds: 30,
      source: "vault",
    }).run();
    return Response.json(
      { username: v.username, password: v.password, expires_in: 30 },
      { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
    );
  } catch (e: any) {
    return failure(e, "credentials", { headers: { "Cache-Control": "no-store" } });
  }
}
