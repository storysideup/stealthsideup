import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { logEmailSend } from '../lib/logEmailSend'
import ContactAlerts from '../components/ContactAlerts'
import { parseContact, findCandidate, sendCode, verifyCode, contactForSharing } from '../lib/candidateAuth'

export default function CandidateProfile({ onNavigate }) {
  const [step, setStep] = useState(() => {
    try {
      const saved = localStorage.getItem('ssu_candidate')
      return saved ? 2 : 0
    } catch { return 0 }
  })
  const [contact, setContact] = useState(() => {
    try { return localStorage.getItem('ssu_candidate_contact') || '' } catch { return '' }
  })
  const [otp, setOtp] = useState(['','','','','',''])
  const [emailToken, setEmailToken] = useState(null) // signed token for an emailed login code
  const [candidate, setCandidate] = useState(() => {
    try {
      const saved = localStorage.getItem('ssu_candidate')
      return saved ? JSON.parse(saved) : null
    } catch { return null }
  })
  const [interests, setInterests] = useState([])
  const [intelligence, setIntelligence] = useState(null)
  const [decliningInterest, setDecliningInterest] = useState(null)
  const [declineReasons, setDeclineReasons] = useState([])
  const [declineOther, setDeclineOther] = useState('')
  const [acceptingInterest, setAcceptingInterest] = useState(null)
  const [cvFile, setCvFile] = useState(null)
  const [candidateNote, setCandidateNote] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  // Compute Career Intelligence whenever candidate data becomes available
  // (covers both fresh OTP login and resumed sessions from localStorage)
  useEffect(() => {
    if (!candidate) return

    // Fetch fresh interests on every mount, not just after a fresh OTP verification —
    // a returning candidate using a cached session was previously stuck seeing whatever
    // interests existed at their last fresh login, since only handleVerifyOtp fetched them.
    const refreshInterests = async () => {
      const { data } = await supabase
        .from('interests')
        .select('*, jds(*), corporates(*)')
        .eq('candidate_id', candidate.id)
        .order('created_at', { ascending: false })
      setInterests(data || [])
    }
    refreshInterests()

    const computeIntelligence = async () => {
      const result = { function: candidate.primary_function }

      // 1. Market pay comparison — peers with the same primary function AND a similar
      // experience band, so a 4-year candidate isn't compared against 20+ year CXOs
      // in the same function, which was producing meaninglessly wide ranges before.
      const SENIORITY_BANDS = [{ min: 0, max: 5 }, { min: 5, max: 12 }, { min: 12, max: 20 }, { min: 20, max: Infinity }]
      const myBand = SENIORITY_BANDS.find(b => candidate.years_experience >= b.min && candidate.years_experience < b.max) || SENIORITY_BANDS[0]

      let peerQuery = supabase
        .from('candidates')
        .select('ctc_total')
        .eq('primary_function', candidate.primary_function)
        .eq('is_active', true)
        .not('ctc_total', 'is', null)
        .gte('years_experience', myBand.min)
      if (myBand.max !== Infinity) peerQuery = peerQuery.lt('years_experience', myBand.max)
      const { data: peers } = await peerQuery
      result.experienceBandLabel = myBand.max === Infinity ? `${myBand.min}+ years` : `${myBand.min}-${myBand.max} years`

      const ctcValues = (peers || []).map(p => p.ctc_total).filter(v => v > 0).sort((a, b) => a - b)
      if (ctcValues.length >= 3 && candidate.ctc_total > 0) {
        result.marketMin = ctcValues[Math.floor(ctcValues.length * 0.25)]
        result.marketMax = ctcValues[Math.floor(ctcValues.length * 0.75)]
        result.myCtc = candidate.ctc_total
        result.ctcValues = ctcValues.length
        const below = ctcValues.filter(v => v <= candidate.ctc_total).length
        result.ctcPercentile = Math.round((below / ctcValues.length) * 100)
      }

      // 2. Demand signal — active JDs posted for this function in the last 7 days
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const { data: recentJds } = await supabase
        .from('jds')
        .select('must_have_skills')
        .eq('function', candidate.primary_function)
        .eq('is_active', true)
        .gte('created_at', sevenDaysAgo)

      result.totalSearches = recentJds?.length || 0

      // 3. Skill gap — skills frequently required in those JDs but missing from this candidate's profile
      if (recentJds?.length > 0) {
        const skillCounts = {}
        recentJds.forEach(jd => {
          (jd.must_have_skills || []).forEach(skill => {
            skillCounts[skill] = (skillCounts[skill] || 0) + 1
          })
        })
        const candidateSkills = new Set((candidate.skill_keywords || []).map(s => s.toLowerCase()))
        result.missingSkills = Object.entries(skillCounts)
          .filter(([skill]) => !candidateSkills.has(skill.toLowerCase()))
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([skill, count]) => ({ skill, count }))
      }

      // 4. Profile strength — simple weighted completeness check
      const fieldChecks = [
        { key: 'headline', label: 'a headline', filled: !!candidate.headline?.trim() },
        { key: 'ctc_total', label: 'your current CTC', filled: !!candidate.ctc_total },
        { key: 'skill_tree', label: 'skill ratings', filled: Object.keys(candidate.skill_tree || {}).length > 0 },
        { key: 'career_history', label: 'career history', filled: (candidate.career_history || []).length > 0 },
        { key: 'preferred_locations', label: 'preferred locations', filled: (candidate.preferred_locations?.cities || []).length > 0 },
        { key: 'notice_period', label: 'notice period', filled: !!candidate.notice_period },
        { key: 'languages', label: 'languages', filled: (candidate.languages || []).length > 0 },
      ]
      const filledCount = fieldChecks.filter(f => f.filled).length
      result.profileStrength = Math.round((filledCount / fieldChecks.length) * 100)
      result.missingFields = fieldChecks.filter(f => !f.filled).map(f => f.label)

      setIntelligence(result)
    }

    computeIntelligence().catch(e => console.error('Intelligence computation failed:', e))
  }, [candidate])

  const handleSendOtp = async () => {
    setError('')
    const parsed = parseContact(contact)
    if (!parsed) { setError('Enter your registered mobile number or email'); return }
    if (parsed.type === 'invalid') { setError('Enter a valid 10-digit mobile number or a valid email address'); return }
    setLoading(true)
    const data = await findCandidate(parsed, contact)
    if (!data) { setError('No profile found with this mobile number or email. Please register first.'); setLoading(false); return }

    const sent = await sendCode(parsed)
    if (!sent.ok) { setError(sent.error); setLoading(false); return }
    setEmailToken(sent.token)
    setCandidate(data)
    setOtp(['','','','','',''])
    setLoading(false); setStep(1)
  }

  const handleVerifyOtp = async () => {
    const code = otp.join('')
    if (code.length < 6) { setError('Enter the 6-digit OTP'); return }
    if (!candidate) { setError('Session expired — please go back and enter your mobile number or email again.'); return }
    setLoading(true); setError('')

    const timeout = setTimeout(() => {
      setLoading(false)
      setError('Taking too long — please try again.')
    }, 12000)

    try {
      const verified = await verifyCode(parseContact(contact), code, emailToken)
      if (!verified.ok) {
        clearTimeout(timeout)
        setError(verified.error || 'Incorrect or expired code')
        setLoading(false)
        return
      }

      const { data: interestData } = await supabase
        .from('interests')
        .select('*, jds(*), corporates(*)')
        .eq('candidate_id', candidate.id)
        .order('created_at', { ascending: false })
      setInterests(interestData || [])
      localStorage.setItem('ssu_candidate', JSON.stringify(candidate))
      localStorage.setItem('ssu_candidate_contact', contact)
    } catch(e) {
      console.error('Verify error:', e)
      clearTimeout(timeout)
      setError('Could not verify OTP. Please check your connection and try again.')
      setLoading(false)
      return
    }

    clearTimeout(timeout)
    setLoading(false)
    setStep(2)
  }

  const handleOtpChange = (idx, val) => {
    if (!/^\d*$/.test(val)) return
    const next = [...otp]; next[idx] = val.slice(-1)
    setOtp(next)
    if (val && idx < 5) document.getElementById(`potp-${idx + 1}`)?.focus()
  }

  const handleRespond = async (interestId, response) => {
    if (response === 'not_interested') {
      setDecliningInterest(interestId)
      return
    }
    if (response === 'interested') {
      setAcceptingInterest(interestId)
      return
    }
    setLoading(true)
    await supabase.from('interests').update({
      status: response,
      candidate_response_at: new Date().toISOString()
    }).eq('id', interestId)
    const { data } = await supabase.from('interests').select('*, jds(*), corporates(*)').eq('candidate_id', candidate.id).order('created_at', { ascending: false })
    setInterests(data || [])
    setLoading(false)
  }

  const handleDeclineSubmit = async () => {
    setLoading(true)
    const reasons = declineOther ? [...declineReasons, 'Other: ' + declineOther] : declineReasons
    await supabase.from('interests').update({
      status: 'not_interested',
      candidate_response_at: new Date().toISOString(),
      decline_reasons: reasons
    }).eq('id', decliningInterest)
    setDecliningInterest(null)
    setDeclineReasons([])
    setDeclineOther('')
    const { data } = await supabase.from('interests').select('*, jds(*), corporates(*)').eq('candidate_id', candidate.id).order('created_at', { ascending: false })
    setInterests(data || [])
    setLoading(false)
  }

  const toggleDeclineReason = (reason) => {
    setDeclineReasons(prev => prev.includes(reason) ? prev.filter(r => r !== reason) : [...prev, reason])
  }

  const handleSendCV = async () => {
    if (!cvFile) { setSendError('Please upload your CV to proceed'); return }
    setSending(true); setSendError('')
    try {
      const interest = interests.find(i => i.id === acceptingInterest)
      const recruiterEmail = interest?.jds?.recruiter_email

      // Convert CV to base64
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(cvFile)
      })

      // Send via our API
      const response = await fetch('/api/send-cv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recruiterEmail,
          candidateProfile: {
            id: candidate.id,
            headline: candidate.headline,
            years_experience: candidate.years_experience,
            primary_function: candidate.primary_function,
            current_industry: candidate.current_industry,
            ctc_total: candidate.ctc_total,
            notice_period: candidate.notice_period,
          },
          jd: { title: interest?.jds?.role_title, function: interest?.jds?.function },
          company: interest?.jds?.stealth_mode ? 'Confidential' : interest?.corporates?.company_name,
          note: candidateNote,
          cvBase64: base64,
          cvName: cvFile.name,
          contactShared: contactForSharing(candidate)
        })
      })

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        // No recruiter email on file for this JD (exactly what happened with the Manager
        // Total Rewards case) shows up clearly here now, instead of only being
        // discoverable by manually checking the JD's stored recruiter_email.
        logEmailSend({
          emailType: 'cv_to_recruiter',
          recipient: recruiterEmail,
          success: false,
          errorMessage: !recruiterEmail ? 'No recruiter email on file for this JD' : (errData.error || 'Failed to send')
        })
        throw new Error('Failed to send')
      }
      logEmailSend({ emailType: 'cv_to_recruiter', recipient: recruiterEmail, success: true })

      // Also store the CV in Supabase Storage — so it's recoverable platform-side
      // even if the recruiter's email is missed, bounces, or gets filtered as spam
      let cvStoragePath = null
      try {
        const storagePath = `${acceptingInterest}/${cvFile.name}`
        const { error: uploadErr } = await supabase.storage
          .from('candidate-cvs')
          .upload(storagePath, cvFile, { upsert: true })
        if (!uploadErr) cvStoragePath = storagePath
        else console.error('CV storage upload failed:', uploadErr)
      } catch (e) {
        console.error('CV storage upload error:', e)
      }

      // Update interest status
      await supabase.from('interests').update({
        status: 'cv_sent',
        candidate_response_at: new Date().toISOString(),
        candidate_contact_shared: contactForSharing(candidate),
        candidate_message: candidateNote,
        cv_storage_path: cvStoragePath
      }).eq('id', acceptingInterest)

      setAcceptingInterest(null)
      setCvFile(null)
      setCandidateNote('')
      const { data } = await supabase.from('interests').select('*, jds(*), corporates(*)').eq('candidate_id', candidate.id).order('created_at', { ascending: false })
      setInterests(data || [])
    } catch (e) {
      setSendError('Something went wrong. Please try again.')
    }
    setSending(false)
  }

  const handleToggleActive = async () => {
    const newStatus = !candidate.is_active
    await supabase.from('candidates').update({ is_active: newStatus }).eq('id', candidate.id)
    setCandidate(c => ({ ...c, is_active: newStatus }))
  }

  const handleLogout = () => {
    try {
      localStorage.removeItem('ssu_candidate')
      localStorage.removeItem('ssu_candidate_contact')
    } catch {}
    setStep(0); setCandidate(null); setInterests([])
  }

  const handleExportData = () => {
    const lines = Object.entries(candidate || {})
      .filter(([key]) => !['id', 'password_hash'].includes(key))
      .map(([key, value]) => `${key}: ${value === null || value === undefined ? '—' : Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : value}`)
      .join('\n')
    const content = `Your StealthSideUp data\nExported: ${new Date().toLocaleString('en-IN')}\n\n${lines}`
    const blob = new Blob([content], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `stealthsideup-my-data-${new Date().toISOString().split('T')[0]}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleDeleteAccount = async () => {
    setDeletingAccount(true); setDeleteError('')
    try {
      const { data: myInterests } = await supabase.from('interests').select('id, cv_storage_path').eq('candidate_id', candidate.id)
      const paths = (myInterests || []).map(i => i.cv_storage_path).filter(Boolean)
      if (paths.length) {
        await supabase.storage.from('candidate-cvs').remove(paths)
      }
      await supabase.from('interests').delete().eq('candidate_id', candidate.id)
      const { error: delErr } = await supabase.from('candidates').delete().eq('id', candidate.id)
      if (delErr) throw delErr
      try {
        localStorage.removeItem('ssu_candidate')
        localStorage.removeItem('ssu_candidate_contact')
      } catch {}
      setStep(0); setCandidate(null); setInterests([])
    } catch (e) {
      setDeleteError('Something went wrong deleting your account. Please try again, or email privacy@storysideup.com.')
      setDeletingAccount(false)
    }
  }

  const statusBadge = (status, interest) => {
    const map = {
      'notified': { label: 'Awaiting your response', cls: 'badge-yellow' },
      'cv_pending': { label: 'CV due — 48hrs', cls: 'badge-yellow' },
      'cv_sent': { label: 'CV Sent ✓', cls: 'badge-green' },
      'interested': { label: 'You said Yes', cls: 'badge-green' },
      'not_interested': { label: 'You declined', cls: 'badge-grey' },
      'saved': { label: 'Saved by company', cls: 'badge-teal' },
      'no_response': { label: 'No response', cls: 'badge-grey' },
    }
    const s = map[status] || { label: status, cls: 'badge-grey' }
    return <span className={`badge ${s.cls}`}>{s.label}</span>
  }

  const getDeadlineHours = (interest) => {
    if (interest.status !== 'cv_pending' || !interest.candidate_response_at) return null
    const yesAt = new Date(interest.candidate_response_at)
    const deadline = new Date(yesAt.getTime() + 48 * 60 * 60 * 1000)
    const hoursLeft = Math.max(0, Math.floor((deadline - new Date()) / (1000 * 60 * 60)))
    return hoursLeft
  }

  // Step 0 — Enter contact
  if (step === 0) return (
    <div className="page">
      <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--teal)', marginBottom: 6 }}>My Profile</h2>
      <p style={{ color: 'var(--grey-600)', fontSize: 14, lineHeight: 1.6, marginBottom: 24 }}>
        Enter your registered mobile number or email to view your profile, see matched roles, and manage your responses.
      </p>
      <div className="form-group">
        <label className="form-label">Registered mobile number or email</label>
        <input className="form-input" type="text" inputMode="email" autoCapitalize="none" placeholder="+91 98765 43210 or your@email.com"
          value={contact} onChange={e => setContact(e.target.value)} />
      </div>
      {error && <div className="error-msg">{error}</div>}
      <button className="btn-primary" onClick={handleSendOtp} disabled={loading}>
        {loading ? 'Looking up your profile...' : 'Send code →'}
      </button>
      <div className="mt-4">
        <button className="btn-secondary" onClick={() => onNavigate('register')}>
          New here? Register →
        </button>
      </div>
    </div>
  )

  // Step 1 — OTP
  if (step === 1) return (
    <div className="page">
      <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--teal)', marginBottom: 6 }}>Verify OTP</h2>
      <p style={{ color: 'var(--grey-600)', fontSize: 14, marginBottom: 20 }}>Enter the 6-digit code sent to {contact}</p>
      <div className="otp-container">
        {otp.map((d, i) => (
          <input key={i} id={`potp-${i}`} className="otp-input" type="tel" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={1} value={d}
            onChange={e => handleOtpChange(i, e.target.value)}
            onKeyDown={e => { if (e.key === 'Backspace' && !d && i > 0) document.getElementById(`potp-${i-1}`)?.focus() }} />
        ))}
      </div>
      <div className="form-hint" style={{ textAlign: 'center', marginBottom: 20 }}></div>
      {error && <div className="error-msg">{error}</div>}
      <button className="btn-primary" onClick={handleVerifyOtp} disabled={loading}>
        {loading ? 'Verifying...' : 'View My Profile →'}
      </button>
    </div>
  )

  // Step 2 but candidate missing — fallback instead of blank screen
  if (step === 2 && !candidate) {
    return (
      <div className="page" style={{ textAlign: 'center', paddingTop: 60 }}>
        <div style={{ fontSize: 14, color: 'var(--grey-600)', marginBottom: 20 }}>
          Something went wrong loading your profile. Please try logging in again.
        </div>
        <button className="btn-primary" onClick={() => { setStep(0); setCandidate(null); try { localStorage.removeItem('ssu_candidate') } catch {} }}>
          Log In Again
        </button>
      </div>
    )
  }

  // Step 2 — Dashboard
  if (step === 2 && candidate) {
    const activeInterests = interests.filter(i => i.status === 'notified')
    const respondedInterests = interests.filter(i => i.status !== 'notified' && i.status !== 'saved')
    const savedInterests = interests.filter(i => i.status === 'saved')

    const currentInterest = decliningInterest ? interests.find(i => i.id === decliningInterest) : null
    const isStealthDecline = currentInterest?.jds?.stealth_mode

    const DECLINE_REASONS_BASE = [
      'Compensation seems below my expectations',
      'Role seniority does not feel right for where I am',
      'Industry does not match what I am looking for',
      'Location does not work for me',
      'Not ready to make a move right now',
      'Already in conversations elsewhere',
      'Not the right time personally',
      'Need more information before deciding',
    ]
    const DECLINE_REASONS_NON_STEALTH = [
      'Heard mixed things about this company work culture',
      'Not interested in this company',
    ]
    const allDeclineReasons = isStealthDecline ? DECLINE_REASONS_BASE : [...DECLINE_REASONS_BASE, ...DECLINE_REASONS_NON_STEALTH]

    // YES FLOW — CV upload screen
    const acceptingInterestData = acceptingInterest ? interests.find(i => i.id === acceptingInterest) : null
    if (acceptingInterest && acceptingInterestData) return (
      <div className="page">
        <h2 style={{ fontSize: 18, fontWeight: 800, color: 'var(--teal)', marginBottom: 6 }}>Send Your CV</h2>
        <p style={{ fontSize: 13, color: 'var(--grey-600)', lineHeight: 1.6, marginBottom: 12 }}>
          You are expressing interest in a role at <strong style={{ color: 'var(--teal)' }}>
            {acceptingInterestData.jds?.stealth_mode ? 'a confidential company' : (acceptingInterestData.corporates?.company_name || 'this company')}
          </strong>.
        </p>
        <div style={{ background: '#fff8f0', border: '1.5px solid var(--orange-border)', borderRadius: 10, padding: '12px 14px', marginBottom: 20, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <span style={{ fontSize: 18, flexShrink: 0 }}>⏰</span>
          <div style={{ fontSize: 13, color: '#4b5563', lineHeight: 1.6 }}>
            <strong style={{ color: 'var(--orange)' }}>You have 48 hours</strong> to upload and send your CV. After that this opportunity will expire and the match will be closed.
          </div>
        </div>

        {/* CV Upload */}
        <div className="form-group">
          <label className="form-label">Your CV <span className="required">*</span></label>
          <label style={{
            display: 'block', border: cvFile ? '2px solid var(--teal)' : '2px dashed var(--grey-300)',
            borderRadius: 10, padding: '20px', textAlign: 'center', cursor: 'pointer',
            background: cvFile ? 'var(--teal-light)' : 'white'
          }}>
            <input type="file" accept=".pdf,.doc,.docx" onChange={e => setCvFile(e.target.files?.[0] || null)} style={{ display: 'none' }} />
            {cvFile ? (
              <div>
                <div style={{ fontSize: 24, marginBottom: 6 }}>✅</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--teal)' }}>{cvFile.name}</div>
                <div style={{ fontSize: 11, color: 'var(--grey-400)', marginTop: 4 }}>Tap to change</div>
              </div>
            ) : (
              <div>
                <div style={{ fontSize: 28, marginBottom: 8 }}>📄</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--teal)', marginBottom: 4 }}>Tap to upload your CV</div>
                <div style={{ fontSize: 11, color: 'var(--grey-400)' }}>PDF or Word · Max 5MB</div>
              </div>
            )}
          </label>
        </div>

        {/* Optional note */}
        <div className="form-group">
          <label className="form-label">A note for the recruiter (optional)</label>
          <textarea className="form-textarea" style={{ minHeight: 70 }} maxLength={150}
            placeholder="Why are you interested in this role? 150 chars max."
            value={candidateNote} onChange={e => setCandidateNote(e.target.value)} />
          <div className="form-hint" style={{ textAlign: 'right' }}>{candidateNote.length}/150</div>
        </div>

        <div className="card" style={{ background: 'var(--orange-light)', borderColor: 'var(--orange-border)', marginBottom: 20 }}>
          <div style={{ fontSize: 12, color: 'var(--grey-600)', lineHeight: 1.6 }}>
            📧 Your CV and contact details will be sent directly to the recruiter. StorySideUp will also receive a copy to support your introduction.
          </div>
        </div>

        {sendError && <div className="error-msg">{sendError}</div>}

        <button className="btn-primary" onClick={handleSendCV} disabled={sending || !cvFile}>
          {sending ? 'Sending...' : 'Send CV & Express Interest →'}
        </button>
        <div className="mt-4">
          <button className="btn-secondary" onClick={() => { setAcceptingInterest(null); setCvFile(null); setCandidateNote('') }}>← Back</button>
        </div>
      </div>
    )

    if (decliningInterest) return (
      <div className="page">
        <h2 style={{ fontSize: 18, fontWeight: 800, color: 'var(--teal)', marginBottom: 6 }}>Help us understand</h2>
        <p style={{ fontSize: 13, color: 'var(--grey-600)', lineHeight: 1.6, marginBottom: 20 }}>
          Your feedback is completely anonymous and never shared with the company. It helps us improve matches for you and others.
        </p>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--grey-600)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 }}>
          Why are you not taking this forward? <span style={{ color: 'var(--grey-400)', fontWeight: 400, textTransform: 'none' }}>(select all that apply)</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
          {allDeclineReasons.map(reason => (
            <button key={reason} type="button"
              onClick={() => toggleDeclineReason(reason)}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px',
                border: declineReasons.includes(reason) ? '2px solid var(--teal)' : '1.5px solid var(--grey-200)',
                borderRadius: 8, background: declineReasons.includes(reason) ? 'var(--teal-light)' : 'white',
                cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left'
              }}>
              <div style={{
                width: 16, height: 16, borderRadius: 3, flexShrink: 0,
                border: declineReasons.includes(reason) ? '5px solid var(--teal)' : '2px solid var(--grey-300)',
                background: 'white'
              }} />
              <span style={{ fontSize: 13, color: declineReasons.includes(reason) ? 'var(--teal)' : 'var(--grey-800)', fontWeight: declineReasons.includes(reason) ? 600 : 400 }}>{reason}</span>
            </button>
          ))}
        </div>
        <div className="form-group">
          <label className="form-label">Other reason</label>
          <input className="form-input" placeholder="Tell us more (optional)..."
            value={declineOther} onChange={e => setDeclineOther(e.target.value)} />
        </div>
        <div style={{ background: 'var(--teal-light)', border: '1px solid var(--teal-border)', borderRadius: 10, padding: '12px 14px', marginBottom: 20 }}>
          <p style={{ fontSize: 12, color: 'var(--grey-600)', lineHeight: 1.6, margin: 0 }}>
            💡 Not sure about this role but open to guidance? StorySideUp offers personalised career support — coaching, search assistance, and role advisory. We can help you find what you are actually looking for.
          </p>
        </div>
        <button className="btn-primary" onClick={handleDeclineSubmit} disabled={loading || (declineReasons.length === 0 && !declineOther)}>
          {loading ? 'Submitting...' : 'Submit Feedback'}
        </button>
        <div className="mt-4">
          <button className="btn-secondary" onClick={() => { setDecliningInterest(null); setDeclineReasons([]) }}>Cancel</button>
        </div>
      </div>
    )

    return (
      <div className="page">
        {/* Profile header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
          <div>
            <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--teal)', marginBottom: 4 }}>My Profile</h2>
            <div style={{ fontSize: 13, color: 'var(--grey-400)' }}>SSU-{candidate.id.slice(0,8).toUpperCase()}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: 'var(--grey-400)', marginBottom: 4 }}>Profile status</div>
            <button type="button" onClick={handleToggleActive} style={{
              padding: '5px 12px', borderRadius: 6, border: 'none', cursor: 'pointer',
              fontFamily: 'inherit', fontSize: 12, fontWeight: 700,
              background: candidate.is_active ? 'var(--teal-light)' : 'var(--grey-100)',
              color: candidate.is_active ? 'var(--teal)' : 'var(--grey-400)'
            }}>
              {candidate.is_active ? '● Active' : '○ Paused'}
            </button>
          </div>
        </div>

        {/* Profile summary */}
        <div className="card card-teal" style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--teal)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>Your Anonymous Profile</div>
          {[
            { label: 'Function', value: candidate.primary_function },
            { label: 'Experience', value: candidate.years_experience ? candidate.years_experience + ' years' : '—' },
            { label: 'Current Industry', value: (() => {
              const raw = candidate.current_industry?.length ? candidate.current_industry : candidate.freelance_sector
              if (!raw) return '—'
              return Array.isArray(raw) ? raw.join(', ') : raw
            })() },
            { label: 'Current CTC', value: candidate.ctc_total ? '₹' + candidate.ctc_total + 'L' : '—' },
            { label: 'Job Status', value: candidate.job_search_status || '—' },
            { label: 'Skills', value: candidate.skill_tree?.length ? candidate.skill_tree.length + ' area' + (candidate.skill_tree.length > 1 ? 's' : '') : '—' },
          ].map(({ label, value }) => (
            <div key={label} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--teal-border)', fontSize: 13 }}>
              <span style={{ color: 'var(--grey-600)' }}>{label}</span>
              <span style={{ fontWeight: 600, color: 'var(--grey-800)', maxWidth: '60%', textAlign: 'right' }}>{value}</span>
            </div>
          ))}
          <div style={{ marginTop: 10, fontSize: 13, fontStyle: 'italic', color: 'var(--grey-600)', lineHeight: 1.5 }}>
            "{candidate.headline || 'No headline added'}"
          </div>
        </div>

        {/* Stats bar */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 24 }}>
          {[
            { label: 'Matched', value: interests.length, color: 'var(--teal)' },
            { label: 'Awaiting', value: activeInterests.length, color: 'var(--orange)' },
            { label: 'Said Yes', value: interests.filter(i => i.status === 'interested').length, color: '#065f46' },
          ].map(({ label, value, color }) => (
            <div key={label} style={{ flex: 1, background: 'var(--grey-50)', border: '1px solid var(--grey-200)', borderRadius: 10, padding: '12px 8px', textAlign: 'center' }}>
              <div style={{ fontSize: 22, fontWeight: 800, color }}>{value}</div>
              <div style={{ fontSize: 11, color: 'var(--grey-400)', marginTop: 2 }}>{label}</div>
            </div>
          ))}
        </div>

        {/* CAREER INTELLIGENCE */}
        {intelligence && (
          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--grey-400)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 }}>
              Your Career Intelligence
            </div>

            {/* 1. Market Pay */}
            {intelligence.marketMin && intelligence.myCtc > 0 && (
              <div className="card" style={{ marginBottom: 10, borderLeft: '3px solid var(--teal)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--teal)', marginBottom: 6 }}>💰 How your CTC compares to the market</div>
                <div style={{ fontSize: 13, color: 'var(--grey-600)', lineHeight: 1.7 }}>
                  {intelligence.function} professionals with similar experience ({intelligence.experienceBandLabel}) on StealthSideUp are earning between <strong>₹{intelligence.marketMin}L–₹{intelligence.marketMax}L</strong>.
                  {intelligence.ctcPercentile < 90
                    ? ` Your current CTC of ₹${intelligence.myCtc}L is ${intelligence.ctcPercentile < 100 ? 'below' : 'at'} market median — you may be undervalued.`
                    : ` Your current CTC of ₹${intelligence.myCtc}L is at or above market median.`}
                </div>
                {intelligence.ctcValues < 5 && (
                  <div style={{ fontSize: 11, color: 'var(--grey-400)', marginTop: 4 }}>Based on limited data — will improve as more professionals register.</div>
                )}
              </div>
            )}

            {/* 2. Demand Signal */}
            <div className="card" style={{ marginBottom: 10, borderLeft: '3px solid var(--orange)' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--orange)', marginBottom: 6 }}>📊 Demand for your profile this week</div>
              <div style={{ fontSize: 13, color: 'var(--grey-600)', lineHeight: 1.7 }}>
                {intelligence.totalSearches === 0
                  ? `No new ${intelligence.function} searches were posted this week. Your profile is active and will be matched as new searches come in.`
                  : `${intelligence.totalSearches} new search${intelligence.totalSearches > 1 ? 'es were' : ' was'} posted for ${intelligence.function} professionals this week. Your profile is being matched against ${intelligence.totalSearches > 1 ? 'all of them' : 'it'}.`}
              </div>
            </div>

            {/* 3. Skill Gap */}
            {(intelligence.missingSkills?.length > 0) && (
              <div className="card" style={{ marginBottom: 10, borderLeft: '3px solid #7c3aed' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#7c3aed', marginBottom: 6 }}>🎯 Skills companies are asking for</div>
                <div style={{ fontSize: 13, color: 'var(--grey-600)', lineHeight: 1.7, marginBottom: 8 }}>
                  Companies hiring in your function frequently ask for skills not yet on your profile:
                </div>
                {(intelligence.missingSkills || []).map(({ skill, count }) => (
                  <div key={skill} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--grey-100)' }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--grey-800)' }}>{skill}</span>
                    <span style={{ fontSize: 11, color: 'var(--grey-400)' }}>asked in {count} search{count > 1 ? 'es' : ''}</span>
                  </div>
                ))}
                <div style={{ fontSize: 11, color: 'var(--grey-400)', marginTop: 8 }}>Add these to your profile to improve your match rate.</div>
              </div>
            )}

            {/* 4. Profile Strength */}
            {(intelligence.profileStrength !== undefined && intelligence.profileStrength < 100) && (
              <div className="card" style={{ marginBottom: 10, borderLeft: '3px solid #059669' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#059669', marginBottom: 8 }}>✅ Profile strength — {intelligence.profileStrength}%</div>
                <div style={{ background: 'var(--grey-100)', borderRadius: 4, height: 6, marginBottom: 10 }}>
                  <div style={{ background: intelligence.profileStrength >= 80 ? '#059669' : intelligence.profileStrength >= 50 ? 'var(--orange)' : '#ef4444', height: 6, borderRadius: 4, width: `${intelligence.profileStrength}%`, transition: 'width 0.5s' }} />
                </div>
                {(intelligence.missingFields?.length > 0) && (
                  <div style={{ fontSize: 13, color: 'var(--grey-600)', lineHeight: 1.7 }}>
                    Adding <strong>{(intelligence.missingFields || []).join(', ')}</strong> will significantly improve how many roles you match to.
                  </div>
                )}
                <button className="btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => onNavigate('edit-profile')}>
                  Complete My Profile →
                </button>
              </div>
            )}

            {intelligence.profileStrength === 100 && (
              <div className="card" style={{ marginBottom: 10, borderLeft: '3px solid #059669', background: '#f0fdf4' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#059669' }}>✅ Profile is 100% complete — great work!</div>
              </div>
            )}
          </div>
        )}

        {/* Roles awaiting response */}
        {activeInterests.length > 0 && (
          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--orange)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 }}>
              Awaiting Your Response ({activeInterests.length})
            </div>
            {activeInterests.map(interest => (
              <div key={interest.id} className="card" style={{ borderColor: '#f5c4a3', marginBottom: 10 }}>
                <div className="flex-between" style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--grey-800)' }}>
                    {interest.jds?.stealth_mode ? (
                      <span>A company in <strong>{interest.jds?.industry || interest.corporates?.industry || 'your sector'}</strong></span>
                    ) : (
                      <span>{interest.corporates?.company_name || 'A company'}</span>
                    )}
                  </div>
                  {statusBadge(interest.status)}
                </div>
                <div style={{ fontSize: 13, color: 'var(--grey-600)', marginBottom: 4 }}>
                  {interest.jds?.seniority_level} · {interest.jds?.function}
                </div>
                {interest.jds?.location && (
                  <div style={{ fontSize: 12, color: 'var(--grey-400)', marginBottom: 4 }}>📍 {interest.jds?.location}</div>
                )}
                {(interest.jds?.ctc_fixed_min || interest.jds?.ctc_fixed_max) && (
                  <div style={{ fontSize: 12, color: 'var(--grey-400)', marginBottom: 10 }}>
                    💰 ₹{interest.jds?.ctc_fixed_min}L – ₹{interest.jds?.ctc_fixed_max}L fixed
                    {interest.jds?.ctc_variable ? ' + ' + interest.jds?.ctc_variable : ''}
                  </div>
                )}
                {interest.jds?.role_context && (
                  <div style={{ fontSize: 12, color: 'var(--grey-600)', lineHeight: 1.6, marginBottom: 10, padding: '8px 10px', background: 'var(--grey-50)', borderRadius: 6 }}>
                    {interest.jds?.role_context}
                  </div>
                )}

                {/* Why this matched */}
                <div style={{ background: 'var(--teal-light)', border: '1px solid var(--teal-border)', borderRadius: 7, padding: '8px 12px', marginBottom: 12 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--teal)', marginBottom: 5, textTransform: 'uppercase', letterSpacing: 0.4 }}>Why this matched you</div>
                  <div style={{ fontSize: 12, color: 'var(--grey-600)', lineHeight: 1.7 }}>
                    {[
                      candidate?.primary_function === interest.jds?.function && `Your function (${candidate?.primary_function}) matches this role`,
                      candidate?.current_industry?.length > 0 && `Your ${candidate.current_industry.join(' / ')} background is relevant`,
                      candidate?.years_experience && `Your ${candidate?.years_experience} years of experience fits the seniority level`,
                      candidate?.notice_period && interest.jds?.max_notice_period && `Your notice period is within their requirement`,
                    ].filter(Boolean).map((reason, i) => (
                      <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginBottom: 2 }}>
                        <span style={{ color: 'var(--teal)', flexShrink: 0 }}>✓</span>
                        <span>{reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
                {interest.jds?.stealth_mode && (
                  <div style={{ fontSize: 12, color: 'var(--grey-600)', background: '#f3f4f6', borderRadius: 6, padding: '8px 10px', marginBottom: 12 }}>
                    🕵️ This company posted in stealth mode. If you say yes, their name will be revealed to you — and only then will you decide whether to share your contact.
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn-primary btn-sm" onClick={async () => {
                    // Mark as cv_pending first
                    await supabase.from('interests').update({
                      status: 'cv_pending',
                      candidate_response_at: new Date().toISOString()
                    }).eq('id', interest.id)
                    handleRespond(interest.id, 'interested')
                  }}>
                    Yes, I'm interested
                  </button>
                  <button className="btn-secondary btn-sm" onClick={() => handleRespond(interest.id, 'not_interested')}>
                    Not for me
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Past responses */}
        {respondedInterests.length > 0 && (
          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--grey-400)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 }}>
              Past Responses ({respondedInterests.length})
            </div>
            {respondedInterests.map(interest => (
              <div key={interest.id} className="card" style={{ marginBottom: 8 }}>
                <div className="flex-between" style={{ marginBottom: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--grey-800)' }}>
                    {interest.jds?.stealth_mode ? 'Confidential Company' : (interest.corporates?.company_name || 'A company')}
                  </div>
                  {statusBadge(interest.status)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--grey-400)' }}>
                  {interest.jds?.seniority_level} · {interest.jds?.function}
                  {interest.jds?.location ? ' · ' + interest.jds?.location : ''}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* No activity yet */}
        {interests.length === 0 && (
          <div className="card" style={{ textAlign: 'center', padding: 32 }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>📭</div>
            <div style={{ fontWeight: 700, color: 'var(--grey-800)', marginBottom: 6 }}>No matches yet</div>
            <p style={{ fontSize: 13, color: 'var(--grey-600)', lineHeight: 1.6 }}>
              Your profile is active and being matched against live JDs. When a company expresses interest, it will appear here, and we will alert you on the channel you chose.
            </p>
          </div>
        )}

        {/* Contact details and where alerts are sent */}
        <div className="divider" />
        <ContactAlerts candidate={candidate} onUpdate={setCandidate} />

        {/* Edit profile link */}
        <button className="btn-secondary" onClick={() => onNavigate('edit-profile')}>
          Edit My Profile
        </button>

        {/* Privacy & Data */}
        <div className="divider" />
        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--grey-400)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 }}>Privacy &amp; Data</div>

        <button className="btn-secondary" onClick={handleExportData} style={{ marginBottom: 8 }}>
          ⬇ Download My Data
        </button>
        <button className="btn-secondary" onClick={handleLogout} style={{ marginBottom: 8 }}>
          Log Out
        </button>

        {!confirmingDelete ? (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: '8px 0', textDecoration: 'underline' }}
          >
            Delete My Account
          </button>
        ) : (
          <div style={{ background: '#fef2f2', border: '1.5px solid #fecaca', borderRadius: 10, padding: 14, marginTop: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#991b1b', marginBottom: 6 }}>Permanently delete your account?</div>
            <p style={{ fontSize: 12.5, color: '#7f1d1d', lineHeight: 1.6, marginBottom: 12 }}>
              This deletes your profile, your CVs on file, and your interest history, permanently. This can't be undone. If you'd rather just stop receiving new matches, use "Paused" above instead of deleting.
            </p>
            {deleteError && <div className="error-msg" style={{ marginBottom: 10 }}>{deleteError}</div>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn-secondary btn-sm" onClick={handleDeleteAccount} disabled={deletingAccount}
                style={{ background: '#dc2626', color: 'white', border: 'none' }}>
                {deletingAccount ? 'Deleting...' : 'Yes, delete permanently'}
              </button>
              <button className="btn-secondary btn-sm" onClick={() => { setConfirmingDelete(false); setDeleteError('') }} disabled={deletingAccount}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  return null
}
