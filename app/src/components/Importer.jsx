import { useState } from 'react'
import { sb, must, translateError } from '../lib/supabase'
import { toast } from '../lib/store'
import { iso, suggestUnit } from '../lib/util'
import { Icon } from './ui'

const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }
function toDate(v) {
  if (v == null || v === '') return null
  if (v instanceof Date) return iso(v)
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 86400000)); return iso(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) }
  const s = String(v).replace(/[*A]$/, '').replace(/\*/g, '').trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[-/ ](\d{2,4})/)
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return iso(new Date(y, MON[m[2].toLowerCase()], +m[1])) }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}
const pick = (row, keys) => {
  for (const k of Object.keys(row)) {
    const kk = k.toLowerCase().trim()
    if (keys.some((x) => kk === x || kk.includes(x))) return row[k]
  }
  return null
}

/** Parse an Excel/CSV schedule export (Primavera, MS Project, or a simple sheet). */
export async function parseSchedule(file) {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true })
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' })
  const out = []
  for (const r of rows) {
    const code = String(pick(r, ['activity id', 'task id', 'رمز', 'الرمز', 'code', 'id']) || '').trim()
    const name = String(pick(r, ['activity name', 'task name', 'اسم البند', 'البند', 'الاسم', 'name']) || '').trim()
    const s = toDate(pick(r, ['original start', 'planned start', 'start', 'بداية', 'البداية']))
    const f = toDate(pick(r, ['finish', 'planned finish', 'نهاية', 'النهاية']))
    if (!code || !name || !s || !f) continue
    out.push({
      code, name, start: s, finish: f < s ? s : f,
      wbs: String(pick(r, ['wbs', 'المجموعة', 'المرحلة']) || 'عام').trim() || 'عام',
      qty: Number(pick(r, ['quantity', 'الكمية', 'qty'])) || null,
      unit: String(pick(r, ['unit', 'الوحدة']) || '').trim(),
      weight: Number(pick(r, ['weight', 'الوزن'])) || null,
    })
  }
  return out
}

export async function importInto(projectId, items, existing = []) {
  const wbsNames = [...new Set(items.map((x) => x.wbs))]
  const known = must(await sb.from('wbs').select('*').eq('project_id', projectId))
  for (const [i, n] of wbsNames.entries()) {
    if (!known.find((w) => w.name === n || w.code === n)) {
      known.push(must(await sb.from('wbs').insert({ project_id: projectId, code: n.slice(0, 40), name: n, sort: known.length + i + 1 }).select().single()))
    }
  }
  const unitMap = { 'م2': 'm2', 'م²': 'm2', m2: 'm2', 'م3': 'm3', 'م³': 'm3', m3: 'm3', 'م.ط': 'm', m: 'm', 'طن': 'ton', ton: 'ton', 'عدد': 'no', no: 'no', 'نقطة': 'point' }
  const rows = items.map((x, i) => {
    const dur = Math.round((new Date(x.finish) - new Date(x.start)) / 86400000) + 1
    const prev = existing.find((a) => a.code === x.code)
    return {
      project_id: projectId, code: x.code, name: x.name, wbs_id: known.find((w) => w.name === x.wbs || w.code === x.wbs)?.id,
      planned_start: x.start, planned_finish: x.finish, baseline_start: prev?.baseline_start || x.start, baseline_finish: prev?.baseline_finish || x.finish,
      duration: dur, weight: x.weight || dur, unit: unitMap[x.unit] || suggestUnit(x.name) || '%', planned_qty: x.qty, sort: i + 1,
    }
  })
  for (let i = 0; i < rows.length; i += 200) must(await sb.from('activities').upsert(rows.slice(i, i + 200), { onConflict: 'project_id,code' }))
  return rows.length
}

export function ImportBox({ onParsed }) {
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  return (
    <div className="import">
      <label className="dropzone">
        <Icon n="up" s={26} />
        <b>استيراد جدول زمني (Excel أو CSV)</b>
        <small>تصدير Primavera P6 أو MS Project أو جدول بسيط بالأعمدة: الرمز، اسم البند، البداية، النهاية، المجموعة (اختياري)، الكمية والوحدة (اختياري)</small>
        <input type="file" accept=".xlsx,.xls,.csv" hidden disabled={busy} onChange={async (e) => {
          const f = e.target.files[0]; if (!f) return
          setBusy(true)
          try { const items = await parseSchedule(f); setInfo(`تمت قراءة ${items.length} بنداً من ${f.name}`); onParsed(items) }
          catch (err) { toast(translateError(err), 'bad') } finally { setBusy(false); e.target.value = '' }
        }} />
      </label>
      {info && <p className="small ok-t">{info}</p>}
    </div>
  )
}
