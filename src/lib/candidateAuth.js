import { supabase } from './supabase'

// Shared helpers for anything that needs to identify a candidate by mobile number or email:
// registration, login, edit profile, and changing contact details.

export const EMAIL_RE = /^[^\s@,()<>;:"'\\]+@[^\s@,()<>;:"'\\]+\.[^\s@,()<>;:"'\\]+$/

// Turns whatever the person typed into { type: 'phone' | 'email' | 'invalid', value }.
// Phone values are the last 10 digits, email values are lower-cased.
export function parseContact(input) {
  const v = String(input || '').trim()
  if (!v) return null
  if (v.includes('@')) {
    const email = v.toLowerCase()
    return EMAIL_RE.test(email) ? { type: 'email', value: email } : { type: 'invalid', value: v }
  }
  const digits = v.replace(/\D/g, '')
  if (digits.length === 10 || (digits.length === 12 && digits.startsWith('91'))) {
    return { type: 'phone', value: digits.slice(-10) }
  }
  return { type: 'invalid', value: v }
}

// Finds a candidate by mobile or email. Falls back to the old single "contact" column so
// nothing breaks for profiles created before the phone/email columns existed.
export async function findCandidate(parsed, rawInput) {
  if (!parsed || parsed.type === 'invalid') return null
  const column = parsed.type === 'email' ? 'email' : 'phone'
  const { data, error } = await supabase.from('candidates').select('*').eq(column, parsed.value).limit(1)
  if (!error && data && data.length) return data[0]

  const legacyValues = parsed.type === 'email'
    ? [parsed.value, String(rawInput || '').trim()]
    : [String(rawInput || '').trim(), parsed.value]
  for (const v of legacyValues.filter(Boolean)) {
    const { data: legacy } = await supabase.from('candidates').select('*').eq('contact', v).limit(1)
    if (legacy && legacy.length) return legacy[0]
  }
  return null
}

// Sends a one-time code by SMS (mobile) or email. Returns { ok, error, token }.
// The token is only needed for email codes and must be passed back to verifyCode.
export async function sendCode(parsed) {
  try {
    const isEmail = parsed.type === 'email'
    const response = await fetch(isEmail ? '/api/send-email-otp' : '/api/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isEmail ? { email: parsed.value } : { contact: parsed.value })
    })
    const data = await response.json()
    if (!response.ok) return { ok: false, error: data.error || 'Could not send the code' }
    return { ok: true, token: data.token || null }
  } catch (e) {
    return { ok: false, error: 'Could not send the code. Please check your connection and try again.' }
  }
}

// Checks the code the person typed. Returns { ok, error }.
export async function verifyCode(parsed, code, token) {
  try {
    const isEmail = parsed.type === 'email'
    const response = await fetch(isEmail ? '/api/verify-email-otp' : '/api/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isEmail ? { email: parsed.value, otp: code, token } : { contact: parsed.value, otp: code })
    })
    const data = await response.json()
    if (!response.ok) return { ok: false, error: data.error || 'Incorrect or expired code' }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: 'Could not verify the code. Please check your connection and try again.' }
  }
}

// What a recruiter receives when a candidate agrees to share contact details.
export function contactForSharing(candidate) {
  const parts = []
  const phone = candidate.phone || (candidate.contact_type === 'phone' ? candidate.contact : '')
  const email = candidate.email || (candidate.contact_type === 'email' ? candidate.contact : '')
  if (phone) parts.push(phone)
  if (email) parts.push(email)
  return parts.length ? parts.join(' | ') : (candidate.contact || '')
}
