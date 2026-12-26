// site-report-ai: reads a submitted daily report's free text with Gemini and
// proposes cumulative progress % for the author's own schedule items. Proposals
// are inserted as PENDING progress entries (management approves them). Never
// moves the schedule on its own. Uses the service role; the Gemini key lives in
// site_private.app_settings('gemini_api_key').
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db = createClient(url, svc);
    const log = (level: string, message: string, detail: unknown = {}) =>
      db.from("sys_events").insert({ level, source: "report-ai", message, detail }).then(() => {}, () => {});

    const body = await req.json().catch(() => ({}));
    const reportId = body?.report_id as string | undefined;

    // must be a signed-in user (defence in depth even though the gateway verifies the JWT)
    const jwt = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: who } = await db.auth.getUser(jwt);
    if (!who?.user) return json({ error: "يجب تسجيل الدخول" }, 401);

    // rate limit: protects the Gemini key from cost abuse (OWASP LLM10 unbounded consumption)
    const limit = async (bucket: string, max: number, secs: number) =>
      (await db.schema("site_private").rpc("rate_hit", { p_bucket: bucket, p_max: max, p_window_secs: secs })).data !== false;
    if (!(await limit("report-ai:global", 40, 60)) || !(await limit(`report-ai:${who.user.id}`, 8, 60))) {
      await log("warn", "تجاوز حدّ الاستدعاء", { user: who.user.id });
      return json({ error: "محاولات كثيرة، حاول بعد قليل" }, 429);
    }

    const { data: key } = await db.schema("site_private").from("app_settings").select("value").eq("key", "gemini_api_key").maybeSingle();
    const GEMINI = key?.value;
    if (!GEMINI) { await log("error", "مفتاح Gemini غير مُهيّأ"); return json({ error: "no gemini key" }, 500); }

    // reports to process: one explicit, else recent unprocessed submitted/reviewed reports
    let q = db.from("daily_reports").select("*").is("ai_processed_at", null).in("status", ["submitted", "reviewed"]).order("report_date", { ascending: false }).limit(20);
    if (reportId) q = db.from("daily_reports").select("*").eq("id", reportId).limit(1);
    const { data: reports } = await q;
    if (!reports || !reports.length) return json({ ok: true, processed: 0 });

    let made = 0;
    for (const r of reports) {
      const text = [r.work_done, r.issues, r.next_day_plan, r.materials].filter(Boolean).join("\n");
      // the author's own, not-finished schedule items
      const { data: acts } = await db.from("v_activities").select("id, code, name, unit, planned_qty, actual_pct")
        .eq("project_id", r.project_id).eq("responsible_id", r.author_id).lt("actual_pct", 100);

      if (!text || !text.trim() || !acts || !acts.length) {
        await db.from("daily_reports").update({ ai_processed_at: new Date().toISOString() }).eq("id", r.id);
        continue;
      }

      const list = acts.map((a) => `${a.code}: ${a.name} (المنجز الحالي ${Math.round(Number(a.actual_pct))}%)`).join("\n");
      const prompt =
        `أنت مهندس متابعة تنفيذ. إليك نص تقرير يومي من مهندس الموقع، وقائمة البنود المسندة إليه في الجدول الزمني.\n` +
        `اقرأ النص وحدِّد البنود التي ذُكر إنجاز أو تقدّم فيها فقط. لكل بند مذكور، قدّر نسبة الإنجاز التراكمية الإجمالية حتى اليوم (0-100)،\n` +
        `ويجب أن تكون النسبة أكبر من أو تساوي المنجز الحالي المذكور بجانب البند. لا تُدرج أي بند لم يُذكر في النص.\n\n` +
        `البنود:\n${list}\n\nنص التقرير:\n"""${text}"""\n\n` +
        `أعِد JSON فقط بهذا الشكل بلا أي شرح: {"items":[{"code":"CODE","percent":NN,"reason":"سبب موجز"}]}`;

      const gr = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      });
      if (!gr.ok) { await log("error", "فشل نداء Gemini", { status: gr.status, body: (await gr.text()).slice(0, 400) }); continue; }
      const gj = await gr.json();
      let raw = gj?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      raw = raw.replace(/```json|```/g, "").trim();
      let items: any[] = [];
      try { items = JSON.parse(raw).items || []; } catch { await log("error", "رد Gemini غير صالح", { raw: raw.slice(0, 300) }); continue; }

      for (const it of items) {
        const a = acts.find((x) => x.code === String(it.code).trim());
        if (!a) continue;
        const pct = Math.max(0, Math.min(100, Math.round(Number(it.percent))));
        const cur = Math.round(Number(a.actual_pct));
        if (Number(a.planned_qty) > 0) continue;          // qty-based: can't infer quantity from text
        if (!(pct > cur)) continue;                        // no forward progress → skip
        const { error } = await db.from("progress_entries").insert({
          activity_id: a.id, project_id: r.project_id, entry_date: r.report_date,
          percent: pct, status: "pending", entered_by: r.author_id, report_id: r.id,
          notes: "اقتراح ذكاء من التقرير: " + (it.reason || "").toString().slice(0, 160),
        });
        if (!error) made++;
      }
      await db.from("daily_reports").update({ ai_processed_at: new Date().toISOString() }).eq("id", r.id);
    }
    return json({ ok: true, reports: reports.length, suggestions: made });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
