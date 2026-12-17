import { sendMatchNotification } from './whatsapp'
import { sendCandidateInterestEmail } from './email'

// Works out which channels a candidate can be reached on and which ones they have chosen.
// Candidates created before the phone/email columns existed are handled from the old
// contact + contact_type fields.
export function getCandidateContacts(c) {
  const phone = c.phone
    || (c.contact_type === 'phone' ? String(c.contact || '').replace(/\D/g, '').slice(-10) : '')
    || ''
  const email = c.email || (c.contact_type === 'email' ? String(c.contact || '').trim().toLowerCase() : '') || ''

  let pref = c.alert_preference
  if (!['whatsapp', 'email', 'both'].includes(pref)) pref = phone ? 'whatsapp' : 'email'

  let viaWhatsApp = (pref === 'whatsapp' || pref === 'both') && !!phone
  let viaEmail = (pref === 'email' || pref === 'both') && !!email
  // If the chosen channel is not available, use whatever the candidate does have
  if (!viaWhatsApp && !viaEmail) { viaWhatsApp = !!phone; viaEmail = !phone && !!email }

  return { phone, email, pref, viaWhatsApp, viaEmail, canAlert: viaWhatsApp || viaEmail }
}

// Tells a candidate that a company has shown interest, on the channel(s) they chose.
// Resolves to true if at least one alert was delivered to the sending service.
export async function notifyCandidateOfInterest(candidate, function_, roleDetails) {
  const { phone, email, viaWhatsApp, viaEmail } = getCandidateContacts(candidate)
  const jobs = []
  if (viaWhatsApp) jobs.push(sendMatchNotification(phone, 'there', function_, roleDetails).then(r => !!r))
  if (viaEmail) jobs.push(sendCandidateInterestEmail(email, function_, roleDetails).then(r => !!(r && r.success)))
  const results = await Promise.all(jobs.map(p => p.catch(() => false)))
  return results.some(Boolean)
}
