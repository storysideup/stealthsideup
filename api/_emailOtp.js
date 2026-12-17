// Shared helpers for the email one-time-code endpoints. The leading underscore keeps
// Vercel from exposing this file as a public API route.
import crypto from 'crypto'

export const OTP_TTL_MS = 10 * 60 * 1000
export const EMAIL_RE = /^[^\s@,()<>;:"'\\]+@[^\s@,()<>;:"'\\]+\.[^\s@,()<>;:"'\\]+$/

// The signing key is derived from a secret that only exists on the server, so a code can
// only be validated by us. No new environment variable is needed.
const secretKey = () =>
  crypto.createHash('sha256').update('ssu-email-otp:' + (process.env.RESEND_API_KEY || '')).digest()

export const signOtp = (email, exp, code) =>
  crypto.createHmac('sha256', secretKey()).update(`${email}|${exp}|${code}`).digest('hex')

export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}
