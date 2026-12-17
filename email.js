import { logEmailSend } from './logEmailSend'

const sendEmail = async (to, subject, html) => {
  try {
    const response = await fetch('/api/send-notification-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, subject, html })
    })
    const data = await response.json()
    if (!response.ok) {
      console.error('Email send failed:', subject, data.error)
      logEmailSend({ emailType: 'notification', recipient: to, success: false, errorMessage: data.error })
      return data
    }
    logEmailSend({ emailType: 'notification', recipient: to, success: true })
    return data
  } catch (e) {
    console.error('Email error:', e)
    logEmailSend({ emailType: 'notification', recipient: to, success: false, errorMessage: e.message || String(e) })
  }
}

const wrap = (title, bodyHtml) => `
<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
  <div style="background: #0A3D35; padding: 24px; border-radius: 10px 10px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 20px;">${title}</h1>
    <p style="color: rgba(255,255,255,0.7); margin: 6px 0 0; font-size: 14px;">StealthSideUp by StorySideUp</p>
  </div>
  <div style="background: white; padding: 24px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 10px 10px;">
    ${bodyHtml}
  </div>
</div>
`

export const sendCorporateWelcomeEmail = (email, name, tokenCount) =>
  sendEmail(email, 'Welcome to StealthSideUp', wrap('Welcome to StealthSideUp',
    `<p style="color:#374151;font-size:14px;line-height:1.6;">Hi ${name},</p>
     <p style="color:#374151;font-size:14px;line-height:1.6;">Your account is ready. You have <strong>${tokenCount} free tokens</strong> to express interest in matched candidate profiles, valid for 30 days.</p>
     <p style="color:#6b7280;font-size:12px;line-height:1.6;margin-top:20px;">Log in at stealthsideup.com to post your first search.</p>`
  ))

export const sendLowTokenAlertEmail = (email, name, tokenCount) =>
  sendEmail(email, 'You are running low on StealthSideUp tokens', wrap('Low Token Balance',
    `<p style="color:#374151;font-size:14px;line-height:1.6;">Hi ${name},</p>
     <p style="color:#374151;font-size:14px;line-height:1.6;">You have <strong>${tokenCount} tokens</strong> remaining. Top up to keep expressing interest in matched candidates.</p>`
  ))

export const sendPasswordResetEmail = (email, resetLink) =>
  sendEmail(email, 'Reset your StealthSideUp password', wrap('Reset Your Password',
    `<p style="color:#374151;font-size:14px;line-height:1.6;">We received a request to reset your StealthSideUp password.</p>
     <p style="margin:20px 0;"><a href="${resetLink}" style="background:#0A3D35;color:white;padding:10px 20px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600;">Reset Password</a></p>
     <p style="color:#6b7280;font-size:12px;line-height:1.6;">This link expires in 1 hour. If you didn't request this, you can safely ignore this email — your password won't be changed.</p>`
  ))

export const sendTokenCreditConfirmationEmail = (email, companyName, tokensAdded, newBalance) =>
  sendEmail(email, 'Your StealthSideUp tokens have been added', wrap('Tokens Added',
    `<p style="color:#374151;font-size:14px;line-height:1.6;">Hi ${companyName || 'there'},</p>
     <p style="color:#374151;font-size:14px;line-height:1.6;">Payment confirmed — <strong>${tokensAdded} tokens</strong> have been added to your account. Your new balance is <strong>${newBalance} tokens</strong>.</p>
     <p style="color:#6b7280;font-size:12px;line-height:1.6;margin-top:20px;">Log in at stealthsideup.com to start expressing interest in matched candidates.</p>`
  ))

const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const sendCandidateWelcomeEmail = (email) =>
  sendEmail(email, 'Welcome to StealthSideUp', wrap('Your profile is live',
    `<p style="color:#374151;font-size:14px;line-height:1.6;">Hi there,</p>
     <p style="color:#374151;font-size:14px;line-height:1.6;">Thank you for registering on StealthSideUp. Your anonymous profile is now live, and we will match it against client mandates in the background.</p>
     <p style="color:#374151;font-size:14px;line-height:1.6;">When a company shows interest in your profile, we will let you know here, and you decide whether to take it forward. Nobody gets your details without your consent.</p>
     <p style="color:#6b7280;font-size:12px;line-height:1.6;margin-top:20px;">You can log in any time at stealthsideup.com with your registered mobile number or email.</p>`
  ))

export const sendCandidateInterestEmail = (email, function_, roleDetails) =>
  sendEmail(email, 'A company is interested in your StealthSideUp profile', wrap('A company is interested in you',
    `<p style="color:#374151;font-size:14px;line-height:1.6;">Hi there,</p>
     <p style="color:#374151;font-size:14px;line-height:1.6;">A company has shown interest in your profile for this opportunity: <strong>${esc(roleDetails)}</strong>${function_ ? ` (${esc(function_)})` : ''}.</p>
     <p style="color:#374151;font-size:14px;line-height:1.6;">Please log in at <a href="https://stealthsideup.com" style="color:#0A3D35;font-weight:600;">stealthsideup.com</a>, open My Profile and sign in with your registered mobile number or email, to see the details and say yes or no. Nothing is shared with the company unless you agree.</p>`
  ))
