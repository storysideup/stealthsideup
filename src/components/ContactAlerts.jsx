import { useState } from 'react'
import { supabase } from '../lib/supabase'
import OtpBoxes from './OtpBoxes'
import { parseContact, findCandidate, sendCode, verifyCode } from '../lib/candidateAuth'
import { getCandidateContacts } from '../lib/notifyCandidate'

const emptyOtp = () => ['', '', '', '', '', '']
const fmtPhone = p => (p ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : '')

// "Contact & alerts" card: shows the candidate's mobile and email, lets them change either one
// (verified by a code sent to the new one), and lets them choose where alerts are sent.
export default function ContactAlerts({ candidate, onUpdate }) {
  const c = getCandidateContacts(candidate)
  const [editing, setEditing] = useState(null) // null | 'phone' | 'email'
  const [stage, setStage] = useState('input') // 'input' | 'code'
  const [value, setValue] = useState('')
  const [code, setCode] = useState(emptyOtp())
  const [token, setToken] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const persist = (updated) => {
    try { localStorage.setItem('ssu_candidate', JSON.stringify(updated)) } catch {}
    onUpdate && onUpdate(updated)
  }

  const choosePref = async (pref) => {
    setError(''); setNotice('')
    if ((pref === 'whatsapp' || pref === 'both') && !c.phone) { setError('Add a mobile number first to get WhatsApp alerts.'); return }
    if ((pref === 'email' || pref === 'both') && !c.email) { setError('Add an email address first to get email alerts.'); return }
    const { error: err } = await supabase.from('candidates').update({ alert_preference: pref }).eq('id', candidate.id)
    if (err) { setError('Could not save your choice. Please try again.'); return }
    persist({ ...candidate, alert_preference: pref })
    setNotice('Saved. Alerts will now go to ' + (pref === 'both' ? 'WhatsApp and email.' : pref === 'whatsapp' ? 'WhatsApp.' : 'email.'))
  }

  const startEdit = (kind) => {
    setEditing(kind); setStage('input'); setValue(''); setCode(emptyOtp()); setToken(null); setError(''); setNotice('')
  }
  const cancelEdit = () => { setEditing(null); setError('') }

  const sendChangeCode = async () => {
    setError('')
    const parsed = parseContact(value)
    if (!parsed || parsed.type !== editing) {
      setError(editing === 'phone' ? 'Enter a valid 10-digit Indian mobile number.' : 'Enter a valid email address.')
      return
    }
    if (parsed.value === (editing === 'phone' ? c.phone : c.email)) {
      setError('That is already your current ' + (editing === 'phone' ? 'mobile number.' : 'email address.'))
      return
    }
    setBusy(true)
    const existing = await findCandidate(parsed, value)
    if (existing && existing.id !== candidate.id) {
      setError('That ' + (editing === 'phone' ? 'number' : 'email address') + ' is already registered with another profile.')
      setBusy(false); return
    }
    const r = await sendCode(parsed)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setToken(r.token); setCode(emptyOtp()); setStage('code')
  }

  const verifyChange = async () => {
    setError('')
    const codeStr = code.join('')
    if (codeStr.length < 6) { setError('Enter the 6-digit code.'); return }
    const parsed = parseContact(value)
    setBusy(true)
    const v = await verifyCode(parsed, codeStr, token)
    if (!v.ok) { setError(v.error); setBusy(false); return }

    const updates = {}
    if (editing === 'phone') {
      updates.phone = parsed.value
      updates.contact = parsed.value
      updates.contact_type = 'phone'
    } else {
      updates.email = parsed.value
      if (!c.phone) { updates.contact = parsed.value; updates.contact_type = 'email' }
    }
    const { error: err } = await supabase.from('candidates').update(updates).eq('id', candidate.id)
    setBusy(false)
    if (err) { setError('Could not save the change: ' + err.message); return }

    try { if (updates.contact) localStorage.setItem('ssu_candidate_contact', updates.contact) } catch {}
    persist({ ...candidate, ...updates })
    setEditing(null)
    setNotice(editing === 'phone' ? 'Your mobile number has been updated.' : 'Your email address has been updated.')
  }

  const row = (kind, label, current) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--grey-100)' }}>
      <div>
        <div style={{ fontSize: 11, color: 'var(--grey-400)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
        <div style={{ fontSize: 14, color: current ? 'var(--grey-800, #1f2937)' : 'var(--grey-400)' }}>{current || 'Not added'}</div>
      </div>
      {editing !== kind && (
        <button type="button" className="btn-secondary btn-sm" style={{ width: 'auto' }} onClick={() => startEdit(kind)}>
          {current ? 'Change' : 'Add'}
        </button>
      )}
    </div>
  )

  const prefBtn = (key, label) => (
    <button key={key} type="button" className={`tag ${c.pref === key ? 'selected' : ''}`} onClick={() => choosePref(key)}>{label}</button>
  )

  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--teal)', marginBottom: 4 }}>CONTACT &amp; ALERTS</div>
      <div className="form-hint" style={{ marginBottom: 8 }}>You can log in with either your mobile number or your email.</div>

      {row('phone', 'Mobile (WhatsApp)', fmtPhone(c.phone))}
      {row('email', 'Email', c.email)}

      {editing && (
        <div style={{ background: 'var(--grey-50, #f9fafb)', borderRadius: 8, padding: 12, marginTop: 10 }}>
          {stage === 'input' ? (
            <>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                {editing === 'phone' ? 'New mobile number' : 'New email address'}
              </div>
              <input className="form-input" type={editing === 'phone' ? 'tel' : 'email'}
                placeholder={editing === 'phone' ? '+91 98765 43210' : 'your@email.com'}
                value={value} onChange={e => setValue(e.target.value)} />
              <div className="form-hint" style={{ margin: '6px 0 10px' }}>We will send a 6-digit code to verify it.</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn-primary btn-sm" style={{ width: 'auto' }} onClick={sendChangeCode} disabled={busy}>{busy ? 'Sending...' : 'Send code'}</button>
                <button type="button" className="btn-secondary btn-sm" style={{ width: 'auto' }} onClick={cancelEdit}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 13, marginBottom: 10 }}>Enter the 6-digit code sent to <strong>{value}</strong></div>
              <OtpBoxes idPrefix="ca-otp" value={code} onChange={setCode} />
              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                <button type="button" className="btn-primary btn-sm" style={{ width: 'auto' }} onClick={verifyChange} disabled={busy}>{busy ? 'Verifying...' : 'Verify and save'}</button>
                <button type="button" className="btn-secondary btn-sm" style={{ width: 'auto' }} onClick={sendChangeCode} disabled={busy}>Send code again</button>
                <button type="button" className="btn-secondary btn-sm" style={{ width: 'auto' }} onClick={cancelEdit}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}

      <div style={{ fontSize: 13, fontWeight: 600, margin: '14px 0 8px' }}>Where should we alert you when a company shows interest?</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {prefBtn('whatsapp', '📱 WhatsApp')}
        {prefBtn('email', '✉️ Email')}
        {prefBtn('both', 'Both')}
      </div>

      {error && <div className="error-msg" style={{ marginTop: 10 }}>{error}</div>}
      {notice && !error && <div style={{ marginTop: 10, fontSize: 12.5, color: '#065f46' }}>{notice}</div>}
    </div>
  )
}
