import { createSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { Refusal } from "@/lib/domain/rules";
import { rateLimit } from "@/lib/server";

export const dynamic = "force-dynamic";

// Every reset request sends an email, so every request counts, whether or not
// the address belongs to anyone (25 December 2026). Before this, anyone could
// ask for reset emails for any address as often as they liked: a person's inbox
// could be flooded, and the sign-in service's own email allowance used up for
// everyone. The count is kept on the typed address, never on whether it is
// registered, so a refusal reads the same either way and cannot be used to find
// out who has an account. Like the sign-in limits (api/auth/login) it keeps one
// tight count per address and network address, a looser one per address for
// the day (so one stranger cannot use up a person's whole day of reset emails,
// and cannot block them for longer than the day), and a loose one per network
// address, because a hub or an institute puts many students behind one. The
// counts live in the same rate_limits table the sign-in limits use.
const resetLimits = [
  { key: (email: string, address: string) => `reset:${email}:${address}`, limit: 3, seconds: 900 },
  { key: (email: string) => `reset-account:${email}`, limit: 20, seconds: 86400 },
  { key: (_email: string, address: string) => `reset-address:${address}`, limit: 100, seconds: 900 },
];

export async function POST(request: Request) {
  try {
    if (!isSupabaseConfigured()) return Response.json({ error: "Authentication setup is not complete." }, { status: 503 });
    const origin = request.headers.get("origin");
    const siteOrigin = new URL(request.url).origin;
    if (origin && origin !== siteOrigin) return Response.json({ error: "This request is not allowed." }, { status: 403 });
    const body = await request.json() as { email?: string };
    const email = body.email?.trim().toLowerCase();
    // No address is longer than 254 characters; a longer one is not an address and would only make a long key.
    if (!email || email.length > 254) return Response.json({ error: "Enter your email address." }, { status: 400 });
    const address = (request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0] || "unknown").trim();
    try {
      for (const limit of resetLimits) await rateLimit(limit.key(email, address), limit.limit, limit.seconds);
    } catch (error) {
      // Only a refusal for too many requests is answered as one; a database that is down is an error, not a limit.
      if (!(error instanceof Refusal)) throw error;
      return Response.json({ error: "Too many reset requests. Wait a while and try again." }, { status: 429 });
    }
    const supabase = await createSupabaseServerClient();
    await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${siteOrigin}/auth/callback?next=/auth/update-password` });
    return Response.json({ ok: true, message: "If this email is registered, a reset link is on its way." });
  } catch (error: any) {
    console.error(JSON.stringify({ level: "error", route: "auth/reset", message: String(error?.message ?? error).slice(0, 500) }));
    return Response.json({ error: "Password reset is temporarily unavailable." }, { status: 500 });
  }
}
