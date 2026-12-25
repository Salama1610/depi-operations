// The team's own accounts sheet (the "Accounts" and "Not Active" tabs of
// Accounts.xlsx). Its usual layout, by position:
//   A Account (email) · B Password · C Coordinator · D Account on (platform)
//   E Active or Not · F Credits available · G Pending credit · H Comments
//   I (optional) a newer password, which wins when filled.
// Since 25 December 2026 a tab whose first row holds exactly these headings is
// read by heading, so a column added or moved in the workbook does not shift
// every value into the wrong field (a credit read as a state, a comment as a
// password). The headings must leave no doubt: each field once, and no other
// column that speaks of a password. Anything less, and every tab sent without
// a heading row, is read by position, A to I, exactly as before: a heading
// that is merely similar must never decide which cell is stored as the
// password, or put a password where a comment goes. The "Not Active" tab has
// no heading over its email column, so it is read by position.
// One account is one email on one platform, with the same stable id the first
// import used, so uploading the sheet again updates rather than duplicates.

export type SheetAccount = {
  id: string;
  label: string;
  platform: "Kafeel" | "Nafezly" | "Khamsat";
  status: "Available" | "Access Issue" | "Under Review";
  credits: number;
  pending: number;
  owner: string | null;
  comments: string | null;
  password: string;
  sheet: string;
};

export const accountSheetHeader = [
  "Account",
  "Password",
  "Coordinator",
  "Account on",
  "Active or Not",
  "Credits Available",
  "الرصيد المعلق",
  "Comments",
];

/** Where each field of an account is in a row: a cell index, or -1 when the tab does not have it. */
export type AccountColumns = { account: number; password: number; owner: number; platform: number; state: number; credits: number; pending: number; comments: number; newer: number };

/** The usual layout, A to I. */
export const accountColumnsByPosition: AccountColumns = { account: 0, password: 1, owner: 2, platform: 3, state: 4, credits: 5, pending: 6, comments: 7, newer: 8 };

const headerKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/[\s_\-]+/g, " ").trim();
// The headings each field goes by. "Account on" is the marketplace, not the account.
const HEADERS: Record<Exclude<keyof AccountColumns, "newer">, string[]> = {
  account: ["account", "accounts", "email", "e mail", "account email", "الحساب", "الايميل", "الإيميل"],
  password: ["password", "pass", "كلمة السر", "كلمة المرور", "الباسورد"],
  owner: ["coordinator", "owner", "المنسق"],
  platform: ["account on", "platform", "marketplace", "المنصة"],
  state: ["active or not", "status", "state", "الحالة"],
  credits: ["credits available", "credit available", "available credit", "available credits", "credits", "credit", "الرصيد المتاح", "الرصيد"],
  pending: ["الرصيد المعلق", "pending credit", "pending credits", "pending"],
  comments: ["comments", "comment", "notes", "ملاحظات"],
};

// A second password column goes by one of these and nothing looser.
const NEWER_HEADERS = ["new password", "newer password", "updated password", "password new", "password 2", "new pass", "كلمة السر الجديدة", "كلمة المرور الجديدة", "الباسورد الجديد"];
/** A heading that speaks of a password, in any wording. */
const saysPassword = (key: string) => /pass|كلمة|كلمه|باسورد|السر/.test(key);

/**
 * Where each field is, read from a tab's first row; null when the row is not
 * unmistakably the accounts headings, and the tab is read by position.
 *
 * Unmistakable means: no email in the row; each of the eight fields named by
 * exactly one known heading; at most one known "new password" heading; and no
 * other heading that speaks of a password ("Old password", "Recovery
 * Password"). Other columns the app does not know may sit anywhere. The newer
 * password is its known heading, or else the untitled column straight after
 * Comments when Comments is the last heading of the row, which is where the
 * usual layout keeps it. When neither places it (a heading after Comments the
 * app does not know, such as "Updated" over the newer passwords, or "Phone"
 * after an untitled one), the tab is read by position, A to I, as the original
 * did (25 December 2026): read by headings it would have dropped the newer
 * password and stored the older one.
 */
export function accountSheetColumns(firstRow: unknown[] | undefined | null): AccountColumns | null {
  const keys = (firstRow || []).map(headerKey);
  if (keys.some((k) => k.includes("@"))) return null;
  const columns: AccountColumns = { account: -1, password: -1, owner: -1, platform: -1, state: -1, credits: -1, pending: -1, comments: -1, newer: -1 };
  for (const field of Object.keys(HEADERS) as (keyof typeof HEADERS)[]) {
    const found = keys.flatMap((k, i) => (HEADERS[field].includes(k) ? [i] : []));
    if (found.length !== 1) return null;
    columns[field] = found[0];
  }
  const newer = keys.flatMap((k, i) => (NEWER_HEADERS.includes(k) ? [i] : []));
  if (newer.length > 1) return null;
  if (keys.some((k, i) => i !== columns.password && i !== newer[0] && saysPassword(k))) return null;
  const afterComments = columns.comments + 1;
  if (newer.length) columns.newer = newer[0];
  else if (keys.slice(afterComments).every((k) => !k)) columns.newer = afterComments;
  // Every column the original read (A to I) must have its place, the newer password included.
  else return null;
  return columns;
}

/** The app's account states that mean the account works, as the sheet's "Active" does. */
const WORKING = new Set(["Available", "Assigned", "Cooldown"]);
const stateGroup = (status: string) => (WORKING.has(status) ? "working" : status === "Under Review" ? "review" : "not working");

/**
 * Whether an account already in the app differs from its row in the sheet, in
 * state or in available credit (25 December 2026). The upload never changes an
 * existing account, so this is only told to the keeper. The sheet knows three
 * states and the app more, so states are compared by what they mean: Assigned
 * or Cooldown in the app is still "Active" in the sheet, and Blocked, Locked
 * or Retired agrees with "Not Active". Passwords are not compared.
 */
export function accountDifference(inApp: { status: string; credits: unknown }, inSheet: Pick<SheetAccount, "status" | "credits">) {
  const status = stateGroup(String(inApp.status || "")) !== stateGroup(inSheet.status);
  const credit = Math.abs(money(inApp.credits) - inSheet.credits) >= 0.005;
  return { status, credit, differs: status || credit };
}

const PLATFORM: Record<string, SheetAccount["platform"]> = {
  kafeel: "Kafeel",
  kafiil: "Kafeel",
  nafezly: "Nafezly",
  kamsat: "Khamsat",
  khamsat: "Khamsat",
};

export function money(value: unknown) {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(String(value).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

async function sha1(text: string) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The account id the first import gave this email on this platform. */
export async function accountId(email: string, platform: string) {
  return "ACC-" + platform.slice(0, 3).toUpperCase() + "-" + (await sha1(email)).slice(0, 10);
}

/**
 * Raw sheet rows (each an array of cell texts, header row included or not)
 * into accounts. Returns the accounts and what was skipped, by reason.
 * A heading row that leaves no doubt (accountSheetColumns) sets where the
 * fields are for the rows after it on the same tab; every other tab is read by
 * position. `layout` says which way each tab was read, for the keeper to see.
 */
export async function readAccountRows(rows: { sheet: string; cells: string[] }[]) {
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] || 0) + 1);
  const spell = new Map<string, string>();
  const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
  // Each row with the columns of its tab; header rows are taken out here.
  const columns = new Map<string, AccountColumns>();
  const layout = new Map<string, "headings" | "position">();
  const read: { sheet: string; cells: string[]; at: AccountColumns }[] = [];
  for (const { sheet, cells } of rows) {
    const first = !layout.has(sheet);
    const header = accountSheetColumns(cells);
    if (header) {
      columns.set(sheet, header);
      layout.set(sheet, "headings");
      continue;
    }
    if (first) layout.set(sheet, "position");
    // A tab's first row that speaks of a password and holds no email is its
    // heading row, though not one clear enough to read by: left out, not read as an account.
    if (first && !cells.some((c) => clean(c).includes("@")) && cells.some((c) => saysPassword(headerKey(c)))) continue;
    read.push({ sheet, cells, at: columns.get(sheet) || accountColumnsByPosition });
  }
  const cell = (cells: string[], index: number) => (index < 0 ? "" : clean(cells[index]));
  for (const { cells, at } of read) {
    const name = cell(cells, at.owner);
    if (name && (!spell.has(name.toLowerCase()) || /^[A-Z]/.test(name))) spell.set(name.toLowerCase(), name);
  }
  const out = new Map<string, SheetAccount>();
  let repeated = 0;
  for (const { sheet, cells, at } of read) {
    const email = cell(cells, at.account).toLowerCase();
    if (/password/i.test(cell(cells, at.password)) && !email.includes("@")) continue; // a header row the app did not recognise
    if (!email.includes("@")) {
      if (cells.some((c) => clean(c))) skip("row without an email");
      continue;
    }
    const platform = PLATFORM[cell(cells, at.platform).toLowerCase()];
    if (!platform) {
      skip("platform not Kafeel, Nafezly or Khamsat");
      continue;
    }
    const newer = cell(cells, at.newer);
    const password = newer || cell(cells, at.password);
    if (!password) {
      skip("no password");
      continue;
    }
    const state = cell(cells, at.state).toLowerCase();
    const status: SheetAccount["status"] = state === "active" ? "Available" : state === "not active" ? "Access Issue" : "Under Review";
    const owner = cell(cells, at.owner);
    const key = email + "|" + platform;
    const prev = out.get(key);
    if (prev) {
      repeated++;
      // The same account twice: the active row wins, otherwise the later one.
      if (prev.status === "Available" && status !== "Available") continue;
    }
    const pendingRaw = cell(cells, at.pending);
    out.set(key, {
      id: await accountId(email, platform),
      label: email,
      platform,
      status,
      credits: money(cell(cells, at.credits)),
      pending: pendingRaw === "-" ? 0 : money(pendingRaw),
      owner: owner ? spell.get(owner.toLowerCase()) || owner : null,
      comments: cell(cells, at.comments) || null,
      password,
      sheet,
    });
  }
  return { accounts: [...out.values()], skipped, repeated, layout: Object.fromEntries(layout) };
}
