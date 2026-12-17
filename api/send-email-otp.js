// Sends a 6-digit one-time code to an email address via Resend and returns a signed token.
// The token does not contain the code; it can only be checked by verify-email-otp.
import crypto from 'crypto'
import { OTP_TTL_MS, EMAIL_RE, signOtp } from './_emailOtp.js'

const COOLDOWN_MS = 30 * 1000
const lastSent = new Map() // best-effort, per server instance

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const email = String(req.body?.email || '').trim().toLowerCase()
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address' })

  const RESEND_KEY = process.env.RESEND_API_KEY
  if (!RESEND_KEY) return res.status(500).json({ error: 'Email service not configured' })

  const now = Date.now()
  if (now - (lastSent.get(email) || 0) < COOLDOWN_MS) {
    return res.status(429).json({ error: 'Please wait about 30 seconds before asking for another code.' })
  }

  const code = String(crypto.randomInt(100000, 1000000))
  const exp = now + OTP_TTL_MS
  const sig = signOtp(email, exp, code)

  const html = `
<div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto;">
  <div style="background: #0A3D35; padding: 20px 24px; border-radius: 10px 10px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 18px;">Your StealthSideUp verification code</h1>
  </div>
  <div style="background: white; padding: 24px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 10px 10px;">
    <p style="color:#374151;font-size:14px;line-height:1.6;">Use this code to verify your email address on StealthSideUp:</p>
    <p style="font-size:30px;font-weight:800;letter-spacing:6px;color:#0A3D35;margin:16px 0;">${code}</p>
    <p style="color:#6b7280;font-size:12px;line-height:1.6;">The code is valid for 10 minutes. If you did not ask for it, you can safely ignore this email.</p>
  </div>
</div>`

  try {
    const emailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${RESEND_KEY}` },
      body: JSON.stringify({
        from: 'StealthSideUp <noreply@storysideup.com>',
        to: [email],
        subject: `${code} is your StealthSideUp verification code`,
        html
      })
    })
    if (!emailResponse.ok) {
      console.error('Resend OTP error:', await emailResponse.text())
      return res.status(500).json({ error: 'Could not send the code. Please try again.' })
    }
    lastSent.set(email, now)
    if (lastSent.size > 2000) lastSent.clear()
    return res.status(200).json({ success: true, token: `${exp}.${sig}` })
  } catch (e) {
    return res.status(500).json({ error: 'Could not send the code: ' + (e.message || 'Unknown error') })
  }
}
