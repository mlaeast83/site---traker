import { createClient } from '@supabase/supabase-js'

export const SUPABASE_URL = 'https://nwwsopsjpgfwbscbanep.supabase.co'
// Publishable (public) key — safe in the browser; all access is enforced by Row Level Security.
export const SUPABASE_KEY = 'sb_publishable_JiZolWn5uB_xEUIzZlyJOw_QzAxWlPQ'

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  db: { schema: 'site' },
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'site-tracker-auth' },
})

export const BUCKET = 'site-files'

/** Throw with a readable Arabic message when a query fails. */
export function must({ data, error }) {
  if (error) throw new Error(translateError(error))
  return data
}

export function translateError(e) {
  const m = e?.message || String(e)
  if (/row-level security/i.test(m)) return 'ليست لديك صلاحية لتنفيذ هذا الإجراء'
  if (/Invalid login credentials/i.test(m)) return 'البريد أو كلمة المرور غير صحيحة'
  if (/duplicate key/i.test(m)) return 'هذا السجل موجود مسبقاً'
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'تعذّر الاتصال بالخادم — تحقق من الإنترنت'
  if (/schema must be one of|Invalid schema/i.test(m)) return 'قاعدة البيانات غير مفعّلة للتطبيق بعد: أضف المخطط site في Exposed schemas بإعدادات Supabase'
  return m
}

export async function callAdmin(payload) {
  const { data: { session } } = await sb.auth.getSession()
  const res = await fetch(`${SUPABASE_URL}/functions/v1/site-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${session?.access_token}` },
    body: JSON.stringify(payload),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok || out.error) throw new Error(out.error || 'فشل الطلب')
  return out
}

/** Resize an image client-side and upload it; returns the storage path. */
export async function uploadPhoto(projectId, file, folder = 'photos') {
  let blob = file
  if (file.type.startsWith('image/')) {
    try {
      const bmp = await createImageBitmap(file)
      const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
      const c = document.createElement('canvas')
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
      blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8))
    } catch { /* keep original */ }
  }
  const ext = blob.type === 'application/pdf' ? 'pdf' : 'jpg'
  const path = `${projectId}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  must(await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg' }))
  return path
}

const urlCache = new Map()
export async function signedUrl(path) {
  if (urlCache.has(path)) return urlCache.get(path)
  const { data } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600)
  if (data?.signedUrl) urlCache.set(path, data.signedUrl)
  return data?.signedUrl
}
