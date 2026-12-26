// site-admin: account management for the Site Tracker app.
// Creates accounts / resets passwords on behalf of managers who hold
// the "members.manage" permission (or super admins). Uses the service role
// key that Supabase injects into Edge Functions — never exposed to clients.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const db = admin.schema("site");

    const jwt = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: who, error: whoErr } = await admin.auth.getUser(jwt);
    if (whoErr || !who?.user) return json({ error: "يجب تسجيل الدخول" }, 401);
    const callerId = who.user.id;

    const { data: me } = await db.from("profiles").select("is_super, active").eq("id", callerId).maybeSingle();
    const isSuper = !!(me?.is_super && me?.active);

    const canManage = async (projectId?: string | null) => {
      if (isSuper) return true;
      if (!projectId) return false;
      const { data: m } = await db.from("project_members").select("role").eq("project_id", projectId).eq("user_id", callerId).maybeSingle();
      if (!m) return false;
      const { data: rp } = await db.from("role_permissions").select("perm").eq("role", m.role).eq("perm", "members.manage").maybeSingle();
      return !!rp;
    };

    // a non-super manager may not act on another manager (prevents manager-vs-manager account takeover)
    const targetIsManager = async (projectId: string, userId: string) => {
      const { data: m } = await db.from("project_members").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle();
      if (!m) return false;
      const { data: rp } = await db.from("role_permissions").select("perm").eq("role", m.role).eq("perm", "members.manage").maybeSingle();
      return !!rp;
    };

    const body = await req.json();
    const action = body.action as string;

    // rate limit per manager: blunts abuse of account create / password reset
    const okRate = (await admin.schema("site_private").rpc("rate_hit", { p_bucket: `site-admin:${callerId}`, p_max: 20, p_window_secs: 60 })).data !== false;
    if (!okRate) return json({ error: "محاولات كثيرة، أعد المحاولة بعد قليل" }, 429);

    if (action === "create_user") {
      const { email, password, full_name, phone, whatsapp, job_title, project_id, role, trades, daily_report_required } = body;
      if (!(await canManage(project_id))) return json({ error: "ليست لديك صلاحية إدارة الفريق" }, 403);
      if (!email || !full_name) return json({ error: "البريد والاسم مطلوبان" }, 400);
      if (role === "admin" && !isSuper) return json({ error: "منح صلاحية المدير العام مقصور على أصحاب الصلاحيات المطلقة" }, 403);

      let userId: string | null = null;
      const created = await admin.auth.admin.createUser({
        email: String(email).trim().toLowerCase(),
        password: password || undefined,
        email_confirm: true,
        user_metadata: { full_name },
      });
      if (created.error) {
        // existing account (e.g. already a Maamar user): find and link it
        let page = 1;
        while (!userId && page < 20) {
          const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
          const hit = data?.users?.find((u) => u.email?.toLowerCase() === String(email).trim().toLowerCase());
          if (hit) userId = hit.id;
          if (!data || data.users.length < 200) break;
          page++;
        }
        if (!userId) return json({ error: created.error.message }, 400);
      } else {
        userId = created.data.user!.id;
      }

      const { error: pErr } = await db.from("profiles").upsert(
        { id: userId, full_name, phone: phone || null, whatsapp: whatsapp || phone || null, job_title: job_title || null },
        { onConflict: "id" },
      );
      if (pErr) return json({ error: pErr.message }, 400);

      if (project_id && role) {
        const { error: mErr } = await db.from("project_members").upsert(
          { project_id, user_id: userId, role, trades: trades || [], daily_report_required: !!daily_report_required },
          { onConflict: "project_id,user_id" },
        );
        if (mErr) return json({ error: mErr.message }, 400);
      }
      await db.from("audit_log").insert({ project_id, actor: callerId, action: "create_user", entity: "user", entity_id: userId, details: { email, role } });
      return json({ ok: true, user_id: userId, existed: !!created.error });
    }

    if (action === "reset_password") {
      const { user_id, password, project_id } = body;
      if (!password || String(password).length < 8) return json({ error: "كلمة المرور 8 أحرف على الأقل" }, 400);
      if (!(await canManage(project_id))) return json({ error: "ليست لديك صلاحية" }, 403);
      if (!isSuper) {
        const { data: tm } = await db.from("project_members").select("user_id").eq("project_id", project_id).eq("user_id", user_id).maybeSingle();
        if (!tm) return json({ error: "المستخدم ليس عضواً في هذا المشروع" }, 403);
        const { data: tp } = await db.from("profiles").select("is_super").eq("id", user_id).maybeSingle();
        if (tp?.is_super) return json({ error: "لا يمكن تغيير كلمة مرور صاحب صلاحيات مطلقة" }, 403);
        if (await targetIsManager(project_id, user_id)) return json({ error: "لا يمكنك تغيير كلمة مرور مدير آخر — يتولّاها صاحب صلاحيات مطلقة" }, 403);
      }
      const { error } = await admin.auth.admin.updateUserById(user_id, { password });
      if (error) return json({ error: error.message }, 400);
      await db.from("audit_log").insert({ project_id, actor: callerId, action: "reset_password", entity: "user", entity_id: user_id });
      return json({ ok: true });
    }

    if (action === "set_status") {
      if (!isSuper) return json({ error: "مقصور على أصحاب الصلاحيات المطلقة" }, 403);
      const { user_id, active, is_super } = body;
      const patch: Record<string, boolean> = {};
      if (typeof active === "boolean") patch.active = active;
      if (typeof is_super === "boolean") patch.is_super = is_super;
      const { error } = await db.from("profiles").update(patch).eq("id", user_id);
      if (error) return json({ error: error.message }, 400);
      if (active === true) { try { await admin.auth.admin.updateUserById(user_id, { ban_duration: "none" }); } catch (_e) { /* ignore */ } }
      return json({ ok: true });
    }

    if (action === "offboard_user") {
      const { user_id, project_id, ban } = body;
      if (user_id === callerId) return json({ error: "لا يمكنك فصل نفسك" }, 400);
      if (!isSuper) {
        if (!(await canManage(project_id))) return json({ error: "ليست لديك صلاحية" }, 403);
        const { data: tp } = await db.from("profiles").select("is_super").eq("id", user_id).maybeSingle();
        if (tp?.is_super) return json({ error: "لا يمكنك فصل صاحب صلاحيات مطلقة" }, 403);
        if (await targetIsManager(project_id, user_id)) return json({ error: "لا يمكنك فصل مدير آخر — يتولّاه صاحب صلاحيات مطلقة" }, 403);
      }
      // lock the account out of the site tracker immediately — every table's RLS gates on profiles.active
      const { error: e1 } = await db.from("profiles").update({ active: false }).eq("id", user_id);
      if (e1) return json({ error: e1.message }, 400);
      // remove project memberships; the person's entered data stays (restricted FKs preserve it)
      await db.from("project_members").delete().eq("user_id", user_id);
      // optional full lockout across every system that shares this login (use only for a complete company exit)
      if (ban === true) { try { await admin.auth.admin.updateUserById(user_id, { ban_duration: "876000h" }); } catch (_e) { /* ignore */ } }
      await db.from("audit_log").insert({ project_id: project_id || null, actor: callerId, action: "offboard_user", entity: "user", entity_id: user_id, details: { ban: !!ban } });
      return json({ ok: true });
    }

    if (action === "list_users") {
      if (!isSuper) return json({ error: "مقصور على أصحاب الصلاحيات المطلقة" }, 403);
      const emails = new Map<string, { email?: string; last?: string | null }>();
      for (let page = 1; page < 20; page++) {
        const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
        for (const u of data?.users || []) emails.set(u.id, { email: u.email, last: u.last_sign_in_at });
        if (!data || data.users.length < 200) break;
      }
      const { data: profs } = await db.from("profiles").select("*").order("created_at");
      const { data: mem } = await db.from("project_members").select("user_id, project_id, role");
      return json({ users: (profs || []).map((p) => ({ ...p, email: emails.get(p.id)?.email || null, last_sign_in_at: emails.get(p.id)?.last || null, memberships: (mem || []).filter((m) => m.user_id === p.id) })) });
    }

    if (action === "update_user") {
      const { user_id, project_id, full_name, phone, whatsapp, job_title, email, password } = body;
      if (!isSuper) {
        if (!(await canManage(project_id))) return json({ error: "ليست لديك صلاحية" }, 403);
        const { data: tm } = await db.from("project_members").select("user_id").eq("project_id", project_id).eq("user_id", user_id).maybeSingle();
        const { data: tp } = await db.from("profiles").select("is_super").eq("id", user_id).maybeSingle();
        if (!tm || tp?.is_super) return json({ error: "لا يمكنك تعديل هذا المستخدم" }, 403);
        if (await targetIsManager(project_id, user_id)) return json({ error: "لا يمكنك تعديل مدير آخر — يتولّاه صاحب صلاحيات مطلقة" }, 403);
      }
      const authPatch: Record<string, unknown> = {};
      if (email) { authPatch.email = String(email).trim().toLowerCase(); authPatch.email_confirm = true; }
      if (password) { if (String(password).length < 8) return json({ error: "كلمة المرور 8 أحرف على الأقل" }, 400); authPatch.password = password; }
      if (Object.keys(authPatch).length) {
        const { error } = await admin.auth.admin.updateUserById(user_id, authPatch);
        if (error) return json({ error: /already/i.test(error.message) ? "هذا البريد مستخدم لحساب آخر" : error.message }, 400);
      }
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries({ full_name, phone, whatsapp, job_title })) if (v !== undefined) patch[k] = v === "" ? null : v;
      if (patch.full_name === null) delete patch.full_name;
      if (Object.keys(patch).length) {
        const { error } = await db.from("profiles").update(patch).eq("id", user_id);
        if (error) return json({ error: error.message }, 400);
      }
      await db.from("audit_log").insert({ project_id: project_id || null, actor: callerId, action: "update_user", entity: "user", entity_id: user_id, details: { fields: [...Object.keys(patch), ...Object.keys(authPatch).filter((k) => k !== "password"), ...(password ? ["password"] : [])] } });
      return json({ ok: true });
    }

    return json({ error: "إجراء غير معروف" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
