// site-outbox: prepares outgoing notifications for the Zapier workflow.
// Called hourly by Zapier with header `x-outbox-key` (secret kept in Supabase secrets + the Zapier connection).
// Returns ready-to-send emails (one digest per person) and one WhatsApp text for super admins,
// then marks the included notifications as sent. On Thursdays at 15:00 Tripoli it also adds the weekly report emails.
// push mode (keyless, used by the hourly timer) is rate-limited to once/120s so a leaked URL cannot be used to hammer the send path.
// A circuit breaker (stored in app_settings as breaker:zapier) stops pushing to a failing hook and half-opens after a cooldown.
import { createClient } from "jsr:@supabase/supabase-js@2";

const APP_URL = "https://mlaeast83.github.io/site---traker/";
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const tripoli = () => new Date(new Date().toLocaleString("en-US", { timeZone: "Africa/Tripoli" }));
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// default channel per alert kind (each person can override in the app: profiles.notify_prefs)
const WA_DEFAULT = new Set(["overdue", "task_overdue", "report_missing", "revision_pending", "task_blocked", "daily_summary", "progress_pending", "report_submitted", "report_late", "verify_late"]);
const wantEmail = (p: any, kind: string) => (p?.notify_prefs?.email?.[kind] ?? true) !== false;
const wantWa = (p: any, kind: string, sev: string) => p?.notify_prefs?.whatsapp?.[kind] ?? (WA_DEFAULT.has(kind) || sev === "danger");
const SEV: Record<string, [string, string]> = { danger: ["#dc2626", "عاجل"], warning: ["#d97706", "تنبيه"], success: ["#15803d", "تم"], info: ["#0f766e", "إشعار"] };

function link(n: { link?: string | null; project_id?: string | null }) {
  if (!n.project_id) return APP_URL;
  const [kind, id] = (n.link || "").replace("#", "").split("/");
  const map: Record<string, string> = { activity: `schedule?a=${id}`, task: `tasks?t=${id}`, report: `reports?r=${id}`, reports: "reports", revision: `revisions?r=${id}` };
  return `${APP_URL}#/p/${n.project_id}/${map[kind] || ""}`;
}

function shell(title: string, intro: string, body: string) {
  return `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#eef1ed;font-family:Tahoma,Arial,sans-serif;color:#10231f">
<div style="max-width:640px;margin:0 auto;padding:20px">
<div style="background:#0d2b27;color:#fff;border-radius:14px 14px 0 0;padding:18px 22px"><div style="font-size:13px;color:#9fc2b9">شغف للإعمار — متابعة التنفيذ</div><div style="font-size:20px;font-weight:bold;margin-top:4px">${esc(title)}</div></div>
<div style="background:#fff;border-radius:0 0 14px 14px;padding:18px 22px;border:1px solid #dfe5e1;border-top:0">
<p style="margin:0 0 14px;font-size:15px">${intro}</p>${body}
<p style="margin:18px 0 0"><a href="${APP_URL}" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:bold">فتح التطبيق</a></p>
<p style="font-size:12px;color:#6b7c77;margin-top:16px">رسالة آلية من نظام متابعة التنفيذ. يمكنك اختيار ما يصلك أو إيقافه من صفحة الإشعارات في التطبيق.</p></div></div></body></html>`;
}

Deno.serve(async (req) => {
  const key = Deno.env.get("OUTBOX_KEY");
  const url = new URL(req.url);
  const auth = (req.headers.get("authorization") || "").replace(/^(Bearer|Token|Basic)\s+/i, "");
  const given = [req.headers.get("x-outbox-key"), req.headers.get("x-api-key"), auth, url.searchParams.get("key")].map((v) => (v || "").trim());
  const authed = !!key && given.includes(key.trim());
  const body = await req.json().catch(() => ({}));
  // "push" mode (used by the hourly Zapier timer) needs no key: it only forwards the right messages to the
  // owner's private Zapier hook and answers with counts. Every other mode returns content and needs the key.
  const push = body?.mode === "push";
  if (!push && !authed) return json({ error: "unauthorized" }, 401);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const db = admin.schema("site");
  const dry = body?.dry_run === true;
  const logEvent = (level: string, source: string, message: string, detail: Record<string, unknown> = {}) =>
    db.from("sys_events").insert({ level, source, message, detail }).then(() => {}, () => {});
  const BKEY = "breaker:zapier";

  if (push) {
    const h = tripoli().getHours();
    if ((h < 7 || h > 20) && !(authed && body?.force)) return json({ skipped: "outside working hours" });
    // abuse guard: at most one real push per 120s, so a leaked URL cannot be used to hammer the send path
    if (!dry && !(authed && body?.force)) {
      const { data: lpRow } = await db.from("app_settings").select("value").eq("key", "last_push").maybeSingle();
      const last = lpRow?.value ? Date.parse(lpRow.value) : 0;
      if (Date.now() - last < 120000) return json({ skipped: "rate-limited" });
    }
  }

  // 1) refresh the alert engine first (rate-limited inside the database)
  await db.rpc("run_checks_if_stale");

  // 2) people + emails
  const { data: profiles } = await db.from("profiles").select("id, full_name, whatsapp, phone, is_super, active, notify_email, notify_whatsapp, notify_prefs");
  const emails = new Map<string, string>();
  for (let page = 1; page < 20; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    for (const u of data?.users || []) if (u.email) emails.set(u.id, u.email);
    if (!data || data.users.length < 200) break;
  }
  const { data: projects } = await db.from("projects").select("id, code, name, status");
  const pname = (id?: string | null) => projects?.find((p) => p.id === id)?.code || "";

  // 3) pending notifications (last 3 days, not yet emailed)
  const since = new Date(Date.now() - 3 * 86400000).toISOString();
  const { data: pend } = await db.from("notifications").select("*").is("sent_email_at", null).gte("created_at", since).order("id");
  const byUser = new Map<string, any[]>();
  for (const n of pend || []) { if (!byUser.has(n.user_id)) byUser.set(n.user_id, []); byUser.get(n.user_id)!.push(n); }

  const out: { to: string; subject: string; html: string; kind: string }[] = [];
  const sentIds: number[] = [];
  for (const [uid, all] of byUser) {
    sentIds.push(...all.map((n) => n.id)); // marked even when the person opted out, so they are not re-processed
    const p = profiles?.find((x) => x.id === uid);
    const to = emails.get(uid);
    const list = all.filter((n) => wantEmail(p, n.kind));
    if (!p || !p.active || !p.notify_email || !to || !list.length) continue;
    const urgent = list.filter((n) => n.severity === "danger").length;
    const rows = list.sort((a, b) => ["danger", "warning", "info", "success"].indexOf(a.severity) - ["danger", "warning", "info", "success"].indexOf(b.severity))
      .map((n) => { const [c, l] = SEV[n.severity] || SEV.info; return `<tr><td style="padding:10px 0;border-bottom:1px solid #eef1ed"><span style="display:inline-block;background:${c};color:#fff;border-radius:99px;padding:1px 9px;font-size:11px">${l}</span> <span style="font-size:12px;color:#6b7c77">${esc(pname(n.project_id))}</span><br><a href="${link(n)}" style="color:#10231f;font-weight:bold;text-decoration:none">${esc(n.title)}</a>${n.body ? `<br><span style="font-size:13px;color:#3d4f4a">${esc(n.body)}</span>` : ""}</td></tr>`; }).join("");
    out.push({
      kind: "digest", to,
      subject: `${urgent ? "⚠️ " : ""}متابعة التنفيذ: ${list.length} تنبيه جديد${urgent ? ` (${urgent} عاجل)` : ""}`,
      html: shell(`لديك ${list.length} تنبيه جديد`, `مرحباً ${esc(p.full_name)}، هذا ملخص ما يحتاج متابعتك في المشاريع:`, `<table style="width:100%;border-collapse:collapse">${rows}</table>`),
    });
  }

  // 4) WhatsApp text for super admins: urgent items not yet sent on WhatsApp
  const supers = (profiles || []).filter((p) => p.is_super && p.active && p.notify_whatsapp).map((p) => p.id);
  const { data: wa } = await db.from("notifications").select("*").is("sent_whatsapp_at", null).gte("created_at", since).in("user_id", supers.length ? supers : ["00000000-0000-0000-0000-000000000000"]).order("id");
  const seen = new Set<string>();
  const waItems = (wa || []).filter((n) => { const p = profiles?.find((x) => x.id === n.user_id); if (!wantWa(p, n.kind, n.severity)) return false; const k = n.title; if (seen.has(k)) return false; seen.add(k); return true; });
  const whatsapp_text = waItems.length
    ? `🔴 متابعة التنفيذ — ${waItems.length} تنبيه\n\n` + waItems.slice(0, 12).map((n) => `• [${pname(n.project_id)}] ${n.title}${n.body ? ` — ${n.body}` : ""}`).join("\n") + (waItems.length > 12 ? `\n… و${waItems.length - 12} أخرى` : "") + `\n\n${APP_URL}`
    : "";

  // 5) weekly report: Thursday from 15:00 Tripoli, once per week
  const now = tripoli();
  const wk = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()));
  const { data: lastWeekly } = await admin.schema("site").from("audit_log").select("id").eq("action", "weekly_email").eq("entity_id", wk).limit(1);
  const weeklyDue = (authed && body?.force_weekly === true) || (now.getDay() === 4 && now.getHours() >= 15 && !(lastWeekly || []).length);
  if (weeklyDue) {
    const { data: rp } = await db.from("role_permissions").select("role").eq("perm", "schedule.approve");
    const approverRoles = new Set((rp || []).map((r) => r.role));
    for (const pr of (projects || []).filter((p) => p.status === "active")) {
      const { data: acts } = await db.from("v_activities").select("code,name,weight,planned_pct,actual_pct,state,planned_start,planned_finish").eq("project_id", pr.id);
      if (!acts?.length) continue;
      const W = acts.reduce((s, a) => s + Number(a.weight), 0) || 1;
      const act = acts.reduce((s, a) => s + Number(a.weight) * Number(a.actual_pct), 0) / W;
      const pl = acts.reduce((s, a) => s + Number(a.weight) * Number(a.planned_pct), 0) / W;
      const late = acts.filter((a) => ["overdue", "late_start", "behind"].includes(a.state));
      const nextWeek = acts.filter((a) => a.state !== "completed" && a.planned_start <= ymd(new Date(now.getTime() + 10 * 86400000)) && a.planned_finish >= ymd(now));
      const { data: mem } = await db.from("project_members").select("user_id, role").eq("project_id", pr.id);
      const recips = new Set<string>([...(mem || []).filter((m) => approverRoles.has(m.role)).map((m) => m.user_id), ...supers]);
      const tbl = (rows: any[], cols: (a: any) => string) => rows.length ? `<table style="width:100%;border-collapse:collapse;font-size:13px">${rows.slice(0, 15).map((a) => `<tr><td style="padding:6px 0;border-bottom:1px solid #eef1ed">${cols(a)}</td></tr>`).join("")}</table>` : `<p style="color:#6b7c77">لا يوجد</p>`;
      const html = shell(`التقرير الأسبوعي — ${pr.name}`,
        `الإنجاز الفعلي <b>${act.toFixed(1)}%</b> مقابل <b>${pl.toFixed(1)}%</b> مخطط${act + 1 < pl ? ` — <b style="color:#dc2626">متأخر ${(pl - act).toFixed(1)} نقطة</b>` : " — وفق المخطط"} · مؤشر الأداء SPI ${(pl > 0 ? act / pl : 1).toFixed(2)}`,
        `<h3 style="font-size:15px;margin:16px 0 6px">بنود متأخرة (${late.length})</h3>${tbl(late, (a) => `<b>${esc(a.code)}</b> ${esc(a.name)} — فعلي ${Number(a.actual_pct).toFixed(0)}% / مخطط ${Number(a.planned_pct).toFixed(0)}%`)}
         <h3 style="font-size:15px;margin:16px 0 6px">البنود الجارية والقادمة (10 أيام)</h3>${tbl(nextWeek, (a) => `<b>${esc(a.code)}</b> ${esc(a.name)} — ${esc(a.planned_start)} ← ${esc(a.planned_finish)} — ${Number(a.actual_pct).toFixed(0)}%`)}
         <p style="margin-top:14px"><a href="${APP_URL}#/p/${pr.id}/weekly" style="color:#0f766e;font-weight:bold">التقرير الأسبوعي الكامل للطباعة / PDF ←</a></p>`);
      for (const uid of recips) {
        const to = emails.get(uid); const p = profiles?.find((x) => x.id === uid);
        if (to && p?.active && p.notify_email && wantEmail(p, "weekly_report")) out.push({ kind: "weekly", to, subject: `التقرير الأسبوعي — ${pr.code} — ${wk}`, html });
      }
    }
  }

  // 6) push mode: hand everything to the owner's Zapier hook; mark sent only if Zapier accepted it.
  //    A circuit breaker (app_settings breaker:zapier) trips after repeated failures so we stop
  //    hammering a down hook, and half-opens automatically after a cooldown to retry.
  let pushed = false;
  if (push && !dry) {
    if (!out.length && !whatsapp_text) return json({ ok: true, emails: 0, whatsapp: false });
    const { data: hookRow } = await db.from("app_settings").select("value").eq("key", "zapier_hook_url").maybeSingle();
    if (!hookRow?.value) { await logEvent("error", "outbox", "رابط Zapier غير مُهيّأ", {}); return json({ error: "zapier hook not configured" }, 500); }

    const { data: bRow } = await db.from("app_settings").select("value").eq("key", BKEY).maybeSingle();
    let br: { state: string; fails: number; open_until: string | null } = { state: "closed", fails: 0, open_until: null };
    try { if (bRow?.value) br = { ...br, ...JSON.parse(bRow.value) }; } catch { /* ignore */ }
    const nowMs = Date.now();
    const FAIL_LIMIT = 3, COOLDOWN_MS = 15 * 60000;
    // breaker open and still cooling down -> skip the outbound call; items stay pending for a later run
    if (br.state === "open" && br.open_until && nowMs < Date.parse(br.open_until)) {
      await logEvent("warn", "outbox", "الإرسال موقوف مؤقتاً (قاطع الدائرة مفتوح)", { open_until: br.open_until, fails: br.fails });
      return json({ skipped: "circuit-open", open_until: br.open_until });
    }

    const titles = waItems.map((n) => `[${pname(n.project_id)}] ${n.title}`);
    let wa_name = "";
    if (waItems.length) { wa_name = `🔴 ${waItems.length} تنبيه: `; for (const t of titles) { if ((wa_name + t).length > 280) { wa_name += "…"; break; } wa_name += t + " • "; } }
    const r: any = await fetch(hookRow.value, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emails_json: JSON.stringify(out), email_count: out.length, wa_name, wa_link: APP_URL }) })
      .catch((e) => ({ ok: false, status: 0, _err: String(e) }));

    if (!r.ok) {
      const fails = (br.fails || 0) + 1;
      const tripped = fails >= FAIL_LIMIT;
      const open_until = tripped ? new Date(nowMs + COOLDOWN_MS).toISOString() : br.open_until;
      await db.from("app_settings").upsert({ key: BKEY, value: JSON.stringify({ state: tripped ? "open" : "closed", fails, open_until }) }, { onConflict: "key" });
      await logEvent("error", "outbox", `فشل الإرسال إلى Zapier (${r.status || r._err || "خطأ"})`, { fails, tripped });
      return json({ error: `zapier hook returned ${r.status}`, breaker: tripped ? "open" : "closed", fails }, 502);
    }
    // success: reset the breaker if it had recorded any failures, log, and trim old events
    if (br.fails || br.state !== "closed") await db.from("app_settings").upsert({ key: BKEY, value: JSON.stringify({ state: "closed", fails: 0, open_until: null }) }, { onConflict: "key" });
    await logEvent("info", "outbox", `تم تسليم ${out.length} بريد إلى Zapier`, { emails: out.length, whatsapp: !!whatsapp_text, whatsapp_items: waItems.length });
    await db.from("sys_events").delete().lt("at", new Date(nowMs - 30 * 86400000).toISOString());
    pushed = true;
  }

  // 7) mark as sent (skipped on dry runs)
  if (!dry && (!push || pushed)) {
    const ts = new Date().toISOString();
    for (let i = 0; i < sentIds.length; i += 500) await db.from("notifications").update({ sent_email_at: ts }).in("id", sentIds.slice(i, i + 500));
    if (waItems.length || (wa || []).length) await db.from("notifications").update({ sent_whatsapp_at: ts }).in("id", (wa || []).map((n) => n.id));
    if (weeklyDue) await db.from("audit_log").insert({ action: "weekly_email", entity: "report", entity_id: wk, details: { count: out.filter((o) => o.kind === "weekly").length } });
    if (push && pushed) await db.from("app_settings").upsert({ key: "last_push", value: new Date().toISOString() }, { onConflict: "key" });
  }
  if (push) return json({ ok: true, emails: out.length, whatsapp: !!whatsapp_text, whatsapp_items: waItems.length, dry_run: dry });
  return json({ emails: out, email_count: out.length, whatsapp_text, has_whatsapp: !!whatsapp_text, dry_run: dry });
});

