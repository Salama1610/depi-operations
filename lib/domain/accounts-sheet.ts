// The team's own accounts sheet (the "Accounts" and "Not Active" tabs of
// Accounts.xlsx). Its usual layout, by position:
//   A Account (email) · B Password · C Coordinator · D Account on (platform)
//   E Active or Not · F Credits available · G Pending credit · H Comments
//   I (optional) a newer password, which wins when filled.
// Since 25 December 2026 a tab whose first row holds these headers is read by
// header, so a column added or moved in the workbook does not shift every
// value into the wrong field (a credit read as a state, a comment as a
// password). Rows sent without a header row are read by position, as before;
// the "Not Active" tab has no header over its email column, which is then the
// column just before Password.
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

/**
 * Where each field is, read from a tab's first row; null when the row is not a
 * header row, and the usual positions apply. A header row has a Password
 * heading, at least two more of the known headings, and no email in it.
 * A field whose heading the row lacks keeps its usual position when no known
 * heading sits there (the workbook as it is today reads the same as before),
 * and is left empty (-1) when one does: a known column is never read as two
 * fields. Two fields have no dependable heading: the email column, untitled on
 * the "Not Active" tab, is the untitled column just before Password; and the
 * newer password is a second heading that says password, or else the untitled
 * column straight after Comments.
 */
export function accountSheetColumns(firstRow: unknown[] | undefined | null): AccountColumns | null {
  const keys = (firstRow || []).map(headerKey);
  if (keys.some((k) => k.includes("@"))) return null;
  const find = (field: keyof typeof HEADERS) => keys.findIndex((k) => HEADERS[field].includes(k));
  const password = find("password");
  if (password < 0) return null;
  const columns: AccountColumns = {
    account: find("account"),
    password,
    owner: find("owner"),
    platform: find("platform"),
    state: find("state"),
    credits: find("credits"),
    pending: find("pending"),
    comments: find("comments"),
    newer: -1,
  };
  const known = (Object.keys(HEADERS) as (keyof typeof HEADERS)[]).filter((f) => f !== "password" && columns[f] >= 0).length;
  if (known < 2) return null;
  const taken = new Set(Object.values(columns).filter((i) => i >= 0));
  const place = (field: keyof AccountColumns, index: number) => {
    if (columns[field] >= 0 || index < 0 || taken.has(index)) return;
    columns[field] = index;
    taken.add(index);
  };
  if (password > 0 && !keys[password - 1]) place("account", password - 1);
  place("newer", keys.findIndex((k, i) => !taken.has(i) && /password|كلمة|باسورد/.test(k)));
  if (columns.comments >= 0 && !keys[columns.comments + 1]) place("newer", columns.comments + 1);
  for (const field of Object.keys(accountColumnsByPosition) as (keyof AccountColumns)[]) place(field, accountColumnsByPosition[field]);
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
 * A header row among the rows sets where the fields are for the rows after it
 * on the same tab; a tab sent without one is read by position.
 */
export async function readAccountRows(rows: { sheet: string; cells: string[] }[]) {
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] || 0) + 1);
  const spell = new Map<string, string>();
  const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
  // Each row with the columns of its tab; header rows are taken out here.
  const layout = new Map<string, AccountColumns>();
  const read: { sheet: string; cells: string[]; at: AccountColumns }[] = [];
  for (const { sheet, cells } of rows) {
    const header = accountSheetColumns(cells);
    if (header) {
      layout.set(sheet, header);
      continue;
    }
    read.push({ sheet, cells, at: layout.get(sheet) || accountColumnsByPosition });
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
  return { accounts: [...out.values()], skipped, repeated };
}
