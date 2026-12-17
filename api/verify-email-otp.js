// Checks a 6-digit email code against the signed token issued by send-email-otp.
import { EMAIL_RE, signOtp, safeEqual } from './_emailOtp.js'

const MAX_ATTEMPTS = 5
const attempts = new Map() // best-effort, per server instance

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const email = String(req.body?.email || '').trim().toLowerCase()
  const otp = String(req.body?.otp || '').trim()
  const token = String(req.body?.token || '')
  if (!EMAIL_RE.test(email) || !token) return res.status(400).json({ error: 'Email, code and token are required' })
  if (!/^\d{6}$/.test(otp)) return res.status(400).json({ error: 'Enter the 6-digit code' })

  const [expStr, sig] = token.split('.')
  const exp = Number(expStr)
  if (!exp || !sig) return res.status(400).json({ error: 'Invalid code. Please request a new one.' })
  if (Date.now() > exp) return res.status(400).json({ error: 'This code has expired. Please request a new one.' })

  const used = (attempts.get(sig) || 0) + 1
  attempts.set(sig, used)
  if (attempts.size > 5000) attempts.clear()
  if (used > MAX_ATTEMPTS) return res.status(429).json({ error: 'Too many attempts. Please request a new code.' })

  if (!safeEqual(signOtp(email, exp, otp), sig)) {
    return res.status(400).json({ error: 'Incorrect code. Please check and try again.' })
  }
  attempts.delete(sig)
  return res.status(200).json({ success: true })
}
