import { createSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { db, rateLimit, stmt } from "@/lib/server";

export const dynamic = "force-dynamic";

// A first password is the national ID, which has a predictable shape, so
// guessing is slowed. Only wrong passwords count (12 November 2026): counting
// every attempt let anyone lock a person out by trying their email 40 times.
// The tight limit is per account and network address, so one stranger cannot
// shut the owner out from elsewhere; a looser one per account caps guessing
// spread over many addresses.
//
// 25 November 2026: several students were told "Too many sign-in attempts"
// having tried once. Two things could do it and both are fixed: every sign-in,
// successful ones too, counted against its network address (120 in 15 minutes),
// and a hub, an institute or a mobile carrier puts hundreds of students behind
// one address; and any answer from the sign-in service that was not a success
// counted as a wrong password, so a service that was busy cost each person a
// strike on every retry. Now only a wrong password counts, an address has a
// loose count of wrong passwords of its own, and a busy service is told apart.
const failureLimits = [
  { key: (email: string, address: string) => `login-fail:${email}:${address}`, limit: 10, seconds: 900 },
  { key: (email: string) => `login-fail-account:${email}`, limit: 100, seconds: 86400 },
  // Wrong passwords from one address, for any accounts: loose, because a whole hub shares it.
  { key: (_email: string, address: string) => `login-fail-address:${address}`, limit: 300, seconds: 900 },
];

const bucketId = (key: string, seconds: number) => `${key}:${Math.floor(Date.now() / (seconds * 1000))}`;

async function tooManyFailures(email: string, address: string) {
  const rows = await Promise.all(
    failureLimits.map((f) => stmt("SELECT count FROM rate_limits WHERE id=?", bucketId(f.key(email, address), f.seconds)).first() as Promise<any>),
  );
  return rows.some((row, i) => Number(row?.count || 0) >= failureLimits[i].limit);
}

async function countFailure(email: string, address: string) {
  await db().batch(
    failureLimits.map((f) => {
      const bucket = Math.floor(Date.now() / (f.seconds * 1000));
      return stmt(
        "INSERT INTO rate_limits(id,count,expires_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1",
        `${f.key(email, address)}:${bucket}`,
        new Date((bucket + 2) * f.seconds * 1000).toISOString(),
      );
    }),
  );
}

export async function POST(request: Request) {
  try {
    if (!isSupabaseConfigured()) return Response.json({ error: "Authentication setup is not complete." }, { status: 503 });
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "This request is not allowed." }, { status: 403 });
    const body = await request.json() as { email?: string; password?: string };
    const email = body.email?.trim().toLowerCase();
    if (!email || !body.password || body.password.length > 256) return Response.json({ error: "Enter your email and password." }, { status: 400 });
    const address = (request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0] || "unknown").trim();
    const tooMany = { error: "Too many sign-in attempts. Wait 15 minutes and try again, or reset your password." };
    try {
      // Only a flood guard per network address (successful sign-ins count too): a whole hub or carrier
      // signs in from one, so it is far above any real class; wrong passwords have their own limits.
      await rateLimit("login-address:" + address, 1500, 900);
    } catch {
      return Response.json(tooMany, { status: 429 });
    }
    if (await tooManyFailures(email, address)) return Response.json(tooMany, { status: 429 });
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: body.password });
    // The national ID is the password; changing it is up to the person.
    if (error || !data.user) {
      const status = Number((error as any)?.status) || 0;
      const code = String((error as any)?.code || "");
      // The sign-in service busy, refusing, or not answering is not a wrong password: it is not counted
      // against the person, and they are told to wait rather than that their password is wrong (25 November 2026).
      if (error && (status === 429 || status >= 500 || status === 0)) {
        console.warn(JSON.stringify({ level: "warn", route: "auth/login", event: "sign-in service busy", status, code, email, address }));
        return Response.json({ error: "Sign-in is busy. Wait a minute and try again." }, { status: status === 429 ? 429 : 503 });
      }
      // Only a wrong password feeds the limits; any other refusal (an unconfirmed email, say) does not.
      if (!error || code === "invalid_credentials") await countFailure(email, address);
      // A failed sign-in is in the logs, so a run of them can be seen (12 November 2026).
      console.warn(JSON.stringify({ level: "warn", route: "auth/login", event: "sign-in failed", status, code, email, address }));
      return Response.json({ error: "Email or password is incorrect." }, { status: 401 });
    }
    // In the logs too, kept out of the audit trail so it does not crowd
    // each person's own history.
    console.info(JSON.stringify({ level: "info", route: "auth/login", event: "signed in", email, address }));
    return Response.json({ ok: true, redirect: "/" });
  } catch (error: any) {
    console.error(JSON.stringify({ level: "error", route: "auth/login", message: String(error?.message ?? error).slice(0, 500) }));
    return Response.json({ error: "Sign-in is temporarily unavailable. Please try again." }, { status: 500 });
  }
}
