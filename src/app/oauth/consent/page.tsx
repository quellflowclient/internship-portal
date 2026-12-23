import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

async function decide(form: FormData) {
  "use server";
  const session = await getSession();
  if (!session?.profile?.is_active || !["admin", "student"].includes(session.profile.role)) redirect("/no-access");
  const id = form.get("authorization_id");
  const decision = form.get("decision");
  if (typeof id !== "string" || !id || !["approve", "deny"].includes(String(decision))) throw new Error("Invalid authorization request");
  const supabase = await createClient();
  const result = decision === "approve" ? await supabase.auth.oauth.approveAuthorization(id) : await supabase.auth.oauth.denyAuthorization(id);
  if (result.error || !result.data?.redirect_url) throw new Error("Could not complete authorization");
  redirect(result.data.redirect_url);
}

export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string }> }) {
  const { authorization_id: id } = await searchParams;
  if (!id) return <main>Invalid authorization request.</main>;
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${id}`)}`);
  if (!session.profile?.is_active || !["admin", "student"].includes(session.profile.role)) redirect("/no-access");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) return <main>Authorization request expired or is invalid.</main>;
  if (!("authorization_id" in data)) redirect(data.redirect_url);
  return <main className="mx-auto max-w-xl p-8">
    <h1 className="text-2xl font-bold">Connect to Quellflow Internship Portal</h1>
    <p className="mt-4"><strong>{data.client.name}</strong> requests access to your portal account.</p>
    <p className="mt-2">Signed in as {session.profile.full_name} ({session.profile.role}). This connection can access and change portal information available to your account.</p>
    <p className="mt-2 break-all">Return address: {data.redirect_uri}</p>
    <form action={decide} className="mt-6 flex gap-3">
      <input type="hidden" name="authorization_id" value={id} />
      <button className="rounded bg-indigo-700 px-4 py-2 text-white" name="decision" value="approve">Allow</button>
      <button className="rounded border px-4 py-2" name="decision" value="deny">Deny</button>
    </form>
  </main>;
}
