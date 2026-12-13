import { useEffect, useState } from 'react'
import { Icon, Modal } from './ui'
import { toast } from '../lib/store'

export const APP_LINK = 'https://mlaeast83.github.io/site---traker/'
export const INSTALL_LINK = APP_LINK + 'install.html'
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)

/** Button in the top bar: installs the app (Chrome/Edge/Android) or shows how to (iPhone, other browsers). */
export function InstallButton() {
  const [, force] = useState(0)
  const [help, setHelp] = useState(false)
  useEffect(() => { const f = () => force((x) => x + 1); addEventListener('installable', f); return () => removeEventListener('installable', f) }, [])
  if (isStandalone()) return null
  const install = async () => {
    const p = window.__installPrompt
    if (!p) { setHelp(true); return }
    p.prompt()
    const r = await p.userChoice.catch(() => null)
    if (r?.outcome === 'accepted') toast('تم تثبيت التطبيق — ستجده على شاشتك الرئيسية')
    window.__installPrompt = null
  }
  return (
    <>
      <button className="btn sm install-btn" onClick={install}><Icon n="dl" s={16} />تثبيت التطبيق</button>
      {help && <InstallHelp onClose={() => setHelp(false)} />}
    </>
  )
}

export function InstallHelp({ onClose }) {
  return (
    <Modal title="تثبيت التطبيق على جهازك" onClose={onClose}>
      <div className="install-help">
        {isIOS() ? (
          <ol>
            <li>افتح الرابط في متصفح <b>Safari</b>.</li>
            <li>اضغط زر <b>المشاركة</b> (المربع والسهم للأعلى) أسفل الشاشة.</li>
            <li>اختر <b>إضافة إلى الشاشة الرئيسية</b> ثم <b>إضافة</b>.</li>
          </ol>
        ) : (
          <ol>
            <li>افتح الرابط في متصفح <b>Chrome</b> أو <b>Edge</b> (على الهاتف أو الكمبيوتر).</li>
            <li><b>على الهاتف:</b> اضغط القائمة ⋮ أعلى الشاشة ثم <b>تثبيت التطبيق</b> أو <b>إضافة إلى الشاشة الرئيسية</b>.</li>
            <li><b>على الكمبيوتر:</b> اضغط أيقونة التثبيت في يمين شريط العنوان، أو القائمة ⋮ ← <b>تثبيت متابعة التنفيذ</b>.</li>
          </ol>
        )}
        <p className="small muted">بعد التثبيت يفتح كتطبيق مستقل بأيقونته، دون شريط المتصفح، ويعمل حتى مع ضعف الشبكة في الموقع.</p>
        <ShareRow />
      </div>
    </Modal>
  )
}

export function inviteText({ name, email, password, role } = {}) {
  return [
    name ? `مرحباً ${name}،` : 'مرحباً،',
    'تمت إضافتك إلى تطبيق «متابعة التنفيذ» — شغف للإعمار' + (role ? ` بدور: ${role}` : '') + '.',
    '① لتثبيت التطبيق على هاتفك، افتح هذا الرابط وستظهر لك زر «تثبيت الآن» (خطوة واحدة):',
    INSTALL_LINK,
    email ? `② اسم الدخول: ${email}` : null,
    password ? `③ كلمة المرور المؤقتة: ${password}` : null,
    'افتح الرابط من المتصفح مباشرة؛ الصفحة ترشدك خطوة بخطوة حسب نوع هاتفك.',
  ].filter(Boolean).join('\n')
}

const isMobile = () => /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)

export function ShareRow({ text = inviteText(), phone }) {
  const num = (phone || '').replace(/\D/g, '')
  const q = `${num ? `phone=${num}&` : ''}text=${encodeURIComponent(text)}`
  // phones: wa.me opens the WhatsApp app. Computers: open the installed WhatsApp desktop app directly
  // (whatsapp://), because the wa.me page often fails to detect it and claims WhatsApp is not installed.
  const appLink = isMobile() ? `https://wa.me/${num}?text=${encodeURIComponent(text)}` : `whatsapp://send?${q}`
  const webLink = `https://web.whatsapp.com/send?${q}`
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast('نُسخت الرسالة') } catch { toast('تعذّر النسخ — انسخ النص يدوياً', 'warn') } }
  return (
    <div className="share-row">
      <a className="btn primary" href={appLink} target={isMobile() ? '_blank' : undefined} rel="noreferrer"><Icon n="link" s={16} />إرسال عبر واتساب</a>
      {!isMobile() && <a className="btn" href={webLink} target="_blank" rel="noreferrer">واتساب ويب</a>}
      <button type="button" className="btn" onClick={copy}><Icon n="report" s={16} />نسخ الرسالة</button>
      {navigator.share && <button type="button" className="btn ghost" onClick={() => navigator.share({ title: 'متابعة التنفيذ', text }).catch(() => {})}>مشاركة…</button>}
    </div>
  )
}
