import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { sendTokenCreditConfirmationEmail } from '../lib/email'
import { sendProfileNudge } from '../lib/whatsapp'
import { computeProfileStrength } from '../lib/profileStrength'
import { getCandidateContacts } from '../lib/notifyCandidate'

const ADMIN_PASSWORD = 'SSU@Admin2026'

// A job post is live when it is switched on and has not passed its end date
// (same rule the corporate dashboard uses to split Active from Closed/Expired).
const isJdLive = (jd) => {
  const today = new Date().toISOString().split('T')[0]
  return !!jd.is_active && (!jd.end_date || jd.end_date >= today)
}

const TABS = ['Overview', 'Corporates', 'Job Posts', 'Candidates', 'CVs Sent', 'Tokens', 'Declines', 'AI Failures', 'WhatsApp Log', 'Email Log']

export default function AdminPanel() {
  const [authed, setAuthed] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState('Overview')
  const [loading, setLoading] = useState(false)

  // Data
  const [stats, setStats] = useState(null)
  const [corporates, setCorporates] = useState([])
  const [candidates, setCandidates] = useState([])
  const [interests, setInterests] = useState([])
  const [jds, setJds] = useState([])
  const [extractionFailures, setExtractionFailures] = useState([])
  const [whatsappLog, setWhatsappLog] = useState([])
  const [emailLog, setEmailLog] = useState([])
  const [nudgingFor, setNudgingFor] = useState(null)
  const [nudgeResult, setNudgeResult] = useState({}) // candidateId -> 'sent' | 'failed'

  const getMissingCandidateFields = (c) => computeProfileStrength(c).missing

  const handleNudgeCandidate = async (candidate) => {
    const { phone } = getCandidateContacts(candidate)
    if (!phone) return
    const { percent, missing } = computeProfileStrength(candidate)
    if (missing.length === 0) return
    setNudgingFor(candidate.id)
    try {
      const result = await sendProfileNudge(phone, 'there', percent, missing.join(', '))
      setNudgeResult(r => ({ ...r, [candidate.id]: result ? 'sent' : 'failed' }))
    } catch (e) {
      console.error('Nudge failed:', e)
      setNudgeResult(r => ({ ...r, [candidate.id]: 'failed' }))
    }
    setNudgingFor(null)
  }
  const [tokenModal, setTokenModal] = useState(null)
  const [tokenAmount, setTokenAmount] = useState('')
  const [addingTokens, setAddingTokens] = useState(false)
  const [searchCorp, setSearchCorp] = useState('')
  const [searchCand, setSearchCand] = useState('')
  const [searchJd, setSearchJd] = useState('')
  const [jdFilter, setJdFilter] = useState('active') // 'active' | 'closed' | 'all'
  const [confirmCloseAll, setConfirmCloseAll] = useState(false)
  const [closingAll, setClosingAll] = useState(false)
  const [jdActionMsg, setJdActionMsg] = useState('')

  useEffect(() => {
    if (authed) loadAll()
  }, [authed])

  const loadAll = async () => {
    setLoading(true)
    const [
      { data: cands },
      { data: corps },
      { data: ints },
      { data: jds },
      { data: failures },
      { data: waLog },
      { data: emLog }
    ] = await Promise.all([
      supabase.from('candidates').select('*').order('created_at', { ascending: false }),
      supabase.from('corporates').select('*').order('created_at', { ascending: false }),
      supabase.from('interests').select('*').order('created_at', { ascending: false }),
      supabase.from('jds').select('*').order('created_at', { ascending: false }),
      supabase.from('extraction_failures').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('whatsapp_send_log').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('email_send_log').select('*').order('created_at', { ascending: false }).limit(200)
    ])

    setCandidates(cands || [])
    setCorporates(corps || [])
    setInterests(ints || [])
    setJds(jds || [])
    setExtractionFailures(failures || [])
    setWhatsappLog(waLog || [])
    setEmailLog(emLog || [])

    const cvSent = (ints || []).filter(i => i.status === 'cv_sent').length
    const totalTokensUsed = (ints || []).filter(i => i.status !== 'saved').length

    setStats({
      candidates: (cands || []).length,
      corporates: (corps || []).filter(c => !c.parent_corporate_id).length,
      mandates: (jds || []).filter(isJdLive).length,
      interests: (ints || []).length,
      cvSent,
      totalTokensUsed,
      activeCandidates: (cands || []).filter(c => c.is_active).length,
    })
    setLoading(false)
  }

  const handleAddTokens = async () => {
    if (!tokenAmount || isNaN(tokenAmount)) return
    setAddingTokens(true)
    const newTokens = (tokenModal.tokens || 0) + parseInt(tokenAmount)
    await supabase.from('corporates').update({
      tokens: newTokens
    }).eq('id', tokenModal.id)

    setCorporates(prev => prev.map(c => c.id === tokenModal.id ? { ...c, tokens: newTokens } : c))

    // Confirm to the corporate that their tokens have landed — never blocks the credit itself on failure
    if (tokenModal.work_email) {
      sendTokenCreditConfirmationEmail(tokenModal.work_email, tokenModal.company_name, parseInt(tokenAmount), newTokens)
        .catch(e => console.error('Token confirmation email failed:', e))
    }

    setTokenModal(null)
    setTokenAmount('')
    setAddingTokens(false)
  }

  const handleToggleCorpActive = async (corp) => {
    await supabase.from('corporates').update({ is_active: !corp.is_active }).eq('id', corp.id)
    setCorporates(prev => prev.map(c => c.id === corp.id ? { ...c, is_active: !corp.is_active } : c))
  }

  const handleCloseJd = async (jd) => {
    setJdActionMsg('')
    const { error: err } = await supabase.from('jds').update({ is_active: false }).eq('id', jd.id)
    if (err) { setJdActionMsg('Could not close that post: ' + err.message); return }
    setJds(prev => prev.map(j => j.id === jd.id ? { ...j, is_active: false } : j))
  }

  const handleReopenJd = async (jd) => {
    setJdActionMsg('')
    const today = new Date().toISOString().split('T')[0]
    const updates = { is_active: true }
    // If it had already passed its end date, give it a fresh 10 days (same as the corporate dashboard)
    if (jd.end_date && jd.end_date < today) {
      const d = new Date(); d.setDate(d.getDate() + 10)
      updates.end_date = d.toISOString().split('T')[0]
    }
    const { error: err } = await supabase.from('jds').update(updates).eq('id', jd.id)
    if (err) { setJdActionMsg('Could not reopen that post: ' + err.message); return }
    setJds(prev => prev.map(j => j.id === jd.id ? { ...j, ...updates } : j))
  }

  const handleCloseAllJds = async () => {
    setClosingAll(true)
    setJdActionMsg('')
    const { data, error: err } = await supabase.from('jds').update({ is_active: false }).eq('is_active', true).select('id')
    if (err) {
      setJdActionMsg('Could not close the posts: ' + err.message)
    } else {
      const closedIds = new Set((data || []).map(r => r.id))
      setJds(prev => prev.map(j => closedIds.has(j.id) ? { ...j, is_active: false } : j))
      setJdActionMsg(`Closed ${closedIds.size} job post${closedIds.size === 1 ? '' : 's'}. You can reopen any of them from the Closed filter.`)
      setJdFilter('closed')
    }
    setConfirmCloseAll(false)
    setClosingAll(false)
  }

  const handleToggleCandActive = async (cand) => {
    await supabase.from('candidates').update({ is_active: !cand.is_active }).eq('id', cand.id)
    setCandidates(prev => prev.map(c => c.id === cand.id ? { ...c, is_active: !cand.is_active } : c))
  }

  // Login screen
  if (!authed) return (
    <div style={{ minHeight: '100vh', background: '#0A3D35', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: 'white', borderRadius: 16, padding: 32, width: '100%', maxWidth: 380 }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div style={{ fontSize: 28, marginBottom: 8 }}>🔐</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#0A3D35' }}>Admin Panel</div>
          <div style={{ fontSize: 13, color: '#6b7280', marginTop: 4 }}>StealthSideUp by StorySideUp</div>
        </div>
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#4b5563', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Password</label>
          <input
            type="password"
            style={{ width: '100%', border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '12px 14px', fontSize: 14, fontFamily: 'inherit', outline: 'none' }}
            value={password}
            onChange={e => setPassword(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && (password === ADMIN_PASSWORD ? setAuthed(true) : setError('Wrong password'))}
            placeholder="Enter admin password"
          />
        </div>
        {error && <div style={{ color: '#991b1b', fontSize: 13, marginBottom: 12 }}>{error}</div>}
        <button
          onClick={() => password === ADMIN_PASSWORD ? setAuthed(true) : setError('Wrong password')}
          style={{ width: '100%', background: '#0A3D35', color: 'white', border: 'none', borderRadius: 8, padding: '13px', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
          Login
        </button>
      </div>
    </div>
  )

  const filteredCorps = corporates.filter(c => !c.parent_corporate_id).filter(c =>
    c.company_name?.toLowerCase().includes(searchCorp.toLowerCase()) ||
    c.work_email?.toLowerCase().includes(searchCorp.toLowerCase())
  )

  const filteredCands = candidates.filter(c =>
    c.primary_function?.toLowerCase().includes(searchCand.toLowerCase()) ||
    (Array.isArray(c.current_industry) ? c.current_industry : [c.current_industry]).some(i => i?.toLowerCase().includes(searchCand.toLowerCase())) ||
    c.headline?.toLowerCase().includes(searchCand.toLowerCase())
  )

  const declineReasons = {}
  interests.filter(i => i.decline_reasons?.length).forEach(i => {
    i.decline_reasons.forEach(r => {
      declineReasons[r] = (declineReasons[r] || 0) + 1
    })
  })
  const sortedDeclines = Object.entries(declineReasons).sort((a, b) => b[1] - a[1])

  return (
    <div style={{ minHeight: '100vh', background: '#f9fafb', fontFamily: "'Segoe UI', -apple-system, sans-serif" }}>
      {/* Header */}
      <div style={{ background: '#0A3D35', color: 'white', padding: '16px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>StealthSideUp Admin</div>
          <div style={{ fontSize: 12, opacity: 0.6, marginTop: 2 }}>StorySideUp Internal</div>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <button onClick={loadAll} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 6, padding: '6px 12px', color: 'white', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
            🔄 Refresh
          </button>
          <button onClick={() => setAuthed(false)} style={{ background: 'none', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 6, padding: '6px 12px', color: 'white', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
            Logout
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ background: 'white', borderBottom: '1px solid #e5e7eb', padding: '0 24px', display: 'flex', gap: 0 }}>
        {TABS.map(tab => (
          <button key={tab} onClick={() => setActiveTab(tab)} style={{
            padding: '14px 20px', border: 'none', background: 'none', cursor: 'pointer',
            fontFamily: 'inherit', fontSize: 14, fontWeight: activeTab === tab ? 700 : 400,
            color: activeTab === tab ? '#0A3D35' : '#6b7280',
            borderBottom: activeTab === tab ? '2px solid #0A3D35' : '2px solid transparent',
          }}>{tab}</button>
        ))}
      </div>

      <div style={{ padding: '24px', maxWidth: 1200, margin: '0 auto' }}>
        {loading && <div style={{ textAlign: 'center', padding: 60, color: '#6b7280' }}>Loading...</div>}

        {/* OVERVIEW */}
        {!loading && activeTab === 'Overview' && stats && (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 16, marginBottom: 32 }}>
              {[
                { label: 'Total Candidates', value: stats.candidates, sub: `${stats.activeCandidates} active`, color: '#0A3D35' },
                { label: 'Total Corporates', value: stats.corporates, color: '#165D7B' },
                { label: 'Active Mandates', value: stats.mandates, color: '#7c3aed' },
                { label: 'Interests Expressed', value: stats.interests, color: '#FF9D52' },
                { label: 'CVs Sent', value: stats.cvSent, color: '#059669' },
                { label: 'Tokens Used', value: stats.totalTokensUsed, color: '#dc2626' },
              ].map(({ label, value, sub, color }) => (
                <div key={label} style={{ background: 'white', borderRadius: 12, padding: '20px', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb' }}>
                  <div style={{ fontSize: 32, fontWeight: 800, color }}>{value}</div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#374151', marginTop: 4 }}>{label}</div>
                  {sub && <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>{sub}</div>}
                </div>
              ))}
            </div>

            {/* Recent registrations */}
            <div style={{ background: 'white', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb', marginBottom: 24 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#374151', marginBottom: 16 }}>Recent Candidate Registrations</div>
              {candidates.slice(0, 5).map(c => (
                <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #f3f4f6', fontSize: 13 }}>
                  <div>
                    <span style={{ fontWeight: 600, color: '#374151' }}>{c.primary_function || '—'}</span>
                    <span style={{ color: '#9ca3af', marginLeft: 8 }}>{(Array.isArray(c.current_industry) ? c.current_industry.join(', ') : c.current_industry) || '—'} · {c.years_experience || '—'} yrs</span>
                  </div>
                  <div style={{ color: '#9ca3af' }}>{new Date(c.created_at).toLocaleDateString('en-IN')}</div>
                </div>
              ))}
            </div>

            <div style={{ background: 'white', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#374151', marginBottom: 16 }}>Recent Corporate Registrations</div>
              {corporates.slice(0, 5).map(c => (
                <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #f3f4f6', fontSize: 13 }}>
                  <div>
                    <span style={{ fontWeight: 600, color: '#374151' }}>{c.company_name}</span>
                    <span style={{ color: '#9ca3af', marginLeft: 8 }}>{c.work_email}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span style={{ background: '#EBF4F8', color: '#165D7B', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>{c.tokens || 0} tokens</span>
                    <span style={{ color: '#9ca3af' }}>{new Date(c.created_at).toLocaleDateString('en-IN')}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CORPORATES */}
        {!loading && activeTab === 'Corporates' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#374151' }}>{filteredCorps.length} Corporates</div>
              <input placeholder="Search by company or email..." value={searchCorp} onChange={e => setSearchCorp(e.target.value)}
                style={{ border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontFamily: 'inherit', outline: 'none', width: 280 }} />
            </div>
            <div style={{ background: 'white', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                    {['Company', 'Contact', 'Email', 'Tokens', 'Status', 'Actions'].map(h => (
                      <th key={h} style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: '#6b7280', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredCorps.map(corp => (
                    <tr key={corp.id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: '#374151' }}>{corp.company_name}</td>
                      <td style={{ padding: '12px 16px', color: '#6b7280' }}>{corp.contact_person}</td>
                      <td style={{ padding: '12px 16px', color: '#6b7280' }}>{corp.work_email}</td>
                      <td style={{ padding: '12px 16px' }}>
                        <span style={{ background: (corp.tokens || 0) <= 2 ? '#fee2e2' : '#EBF4F8', color: (corp.tokens || 0) <= 2 ? '#dc2626' : '#165D7B', padding: '3px 10px', borderRadius: 10, fontWeight: 700, fontSize: 12 }}>
                          {corp.tokens || 0}
                        </span>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <span style={{ background: corp.is_active ? '#d1fae5' : '#fee2e2', color: corp.is_active ? '#065f46' : '#991b1b', padding: '3px 10px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>
                          {corp.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button onClick={() => { setTokenModal(corp); setTokenAmount('') }}
                            style={{ background: '#0A3D35', color: 'white', border: 'none', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
                            + Tokens
                          </button>
                          <button onClick={() => handleToggleCorpActive(corp)}
                            style={{ background: corp.is_active ? '#fee2e2' : '#d1fae5', color: corp.is_active ? '#dc2626' : '#065f46', border: 'none', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
                            {corp.is_active ? 'Suspend' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* JOB POSTS */}
        {!loading && activeTab === 'Job Posts' && (() => {
          const corpName = (id) => corporates.find(c => c.id === id)?.company_name || '—'
          const liveCount = jds.filter(isJdLive).length
          const activeFlagCount = jds.filter(j => j.is_active).length
          const q = searchJd.toLowerCase()
          const shown = jds
            .filter(j => jdFilter === 'all' ? true : jdFilter === 'active' ? isJdLive(j) : !isJdLive(j))
            .filter(j => !q || j.role_title?.toLowerCase().includes(q) || j.function?.toLowerCase().includes(q) || corpName(j.corporate_id).toLowerCase().includes(q))
          const filterBtn = (key, label) => (
            <button key={key} onClick={() => setJdFilter(key)} style={{
              padding: '6px 14px', borderRadius: 16, border: '1px solid ' + (jdFilter === key ? '#0A3D35' : '#e5e7eb'),
              background: jdFilter === key ? '#0A3D35' : 'white', color: jdFilter === key ? 'white' : '#374151',
              fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit'
            }}>{label}</button>
          )
          return (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: '#374151' }}>Job Posts</div>
                  <div style={{ fontSize: 13, color: '#6b7280', marginTop: 4 }}>
                    {jds.length} total · {liveCount} live · {jds.length - liveCount} closed or expired
                  </div>
                </div>
                {!confirmCloseAll && (
                  <button
                    disabled={activeFlagCount === 0}
                    onClick={() => setConfirmCloseAll(true)}
                    style={{ background: activeFlagCount === 0 ? '#e5e7eb' : '#dc2626', color: activeFlagCount === 0 ? '#9ca3af' : 'white', border: 'none', borderRadius: 8, padding: '10px 16px', fontSize: 13, fontWeight: 700, cursor: activeFlagCount === 0 ? 'default' : 'pointer', fontFamily: 'inherit' }}>
                    Close all active posts ({activeFlagCount})
                  </button>
                )}
              </div>

              {confirmCloseAll && (
                <div style={{ background: '#fef2f2', border: '1.5px solid #fecaca', borderRadius: 10, padding: 16, marginBottom: 16 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#991b1b', marginBottom: 6 }}>
                    Close {activeFlagCount} active job post{activeFlagCount === 1 ? '' : 's'} across all corporates?
                  </div>
                  <div style={{ fontSize: 13, color: '#7f1d1d', lineHeight: 1.6, marginBottom: 12 }}>
                    New matching stops for these posts. Nothing is deleted: candidate interests and history stay on record, and each post can be reopened from the Closed filter here, or by the corporate from their dashboard.
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button disabled={closingAll} onClick={handleCloseAllJds} style={{ background: '#dc2626', color: 'white', border: 'none', borderRadius: 8, padding: '9px 16px', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                      {closingAll ? 'Closing…' : 'Yes, close all'}
                    </button>
                    <button disabled={closingAll} onClick={() => setConfirmCloseAll(false)} style={{ background: 'white', color: '#374151', border: '1px solid #d1d5db', borderRadius: 8, padding: '9px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {jdActionMsg && (
                <div style={{ background: jdActionMsg.startsWith('Closed') ? '#ecfdf5' : '#fef2f2', color: jdActionMsg.startsWith('Closed') ? '#065f46' : '#991b1b', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 16 }}>
                  {jdActionMsg}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
                {filterBtn('active', `Live (${liveCount})`)}
                {filterBtn('closed', `Closed / Expired (${jds.length - liveCount})`)}
                {filterBtn('all', `All (${jds.length})`)}
                <input
                  value={searchJd} onChange={e => setSearchJd(e.target.value)}
                  placeholder="Search role, function or company"
                  style={{ marginLeft: 'auto', border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '8px 12px', fontSize: 13, fontFamily: 'inherit', minWidth: 240 }} />
              </div>

              {shown.length === 0 ? (
                <div style={{ background: 'white', borderRadius: 12, padding: 40, textAlign: 'center', color: '#9ca3af' }}>No job posts here.</div>
              ) : (
                <div style={{ background: 'white', borderRadius: 12, border: '1px solid #e5e7eb', overflow: 'hidden' }}>
                  {shown.map(jd => {
                    const live = isJdLive(jd)
                    const status = live ? 'Live' : (!jd.is_active ? 'Closed' : 'Expired')
                    return (
                      <div key={jd.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '14px 18px', borderBottom: '1px solid #f3f4f6' }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 14, fontWeight: 700, color: '#1f2937' }}>{jd.role_title || 'Untitled'}</div>
                          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
                            {corpName(jd.corporate_id)} · {jd.function || '—'}{jd.seniority_level ? ` · ${jd.seniority_level}` : ''}
                            {jd.end_date ? ` · till ${new Date(jd.end_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                          <span style={{ background: live ? '#d1fae5' : '#f3f4f6', color: live ? '#065f46' : '#6b7280', padding: '3px 10px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>{status}</span>
                          {live ? (
                            <button onClick={() => handleCloseJd(jd)} style={{ background: '#fee2e2', color: '#dc2626', border: 'none', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>Close</button>
                          ) : (
                            <button onClick={() => handleReopenJd(jd)} style={{ background: '#d1fae5', color: '#065f46', border: 'none', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>Reopen</button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })()}

        {/* CANDIDATES */}
        {!loading && activeTab === 'Candidates' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#374151' }}>{filteredCands.length} Candidates</div>
              <input placeholder="Search by function, industry or headline..." value={searchCand} onChange={e => setSearchCand(e.target.value)}
                style={{ border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontFamily: 'inherit', outline: 'none', width: 320 }} />
            </div>
            <div style={{ background: 'white', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                    {['SSU ID', 'Function', 'Industry', 'Experience', 'CTC', 'Status', 'Registered', 'Alerts', 'Active', 'Nudge'].map(h => (
                      <th key={h} style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: '#6b7280', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredCands.map((c, i) => {
                    const missingFields = getMissingCandidateFields(c)
                    return (
                    <tr key={c.id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 700, color: '#165D7B', fontSize: 11 }}>SSU-{String(i + 1001)}</td>
                      <td style={{ padding: '12px 16px', color: '#374151', fontWeight: 600 }}>{c.primary_function || '—'}</td>
                      <td style={{ padding: '12px 16px', color: '#6b7280' }}>{(Array.isArray(c.current_industry) ? c.current_industry.join(', ') : c.current_industry) || '—'}</td>
                      <td style={{ padding: '12px 16px', color: '#6b7280' }}>{c.years_experience || '—'}</td>
                      <td style={{ padding: '12px 16px', color: '#6b7280' }}>{c.ctc_total ? (parseFloat(c.ctc_total) >= 100 ? `₹${(parseFloat(c.ctc_total)/100).toFixed(1)}Cr` : `₹${c.ctc_total}L`) : '—'}</td>
                      <td style={{ padding: '12px 16px', color: '#6b7280', fontSize: 11 }}>{c.job_search_status?.split('(')[0]?.trim() || '—'}</td>
                      <td style={{ padding: '12px 16px', color: '#9ca3af', fontSize: 11 }}>{new Date(c.created_at).toLocaleDateString('en-IN')}</td>
                      <td style={{ padding: '12px 16px', color: '#6b7280', fontSize: 11 }}>
                        {(() => { const ch = getCandidateContacts(c); return ch.viaWhatsApp && ch.viaEmail ? 'WhatsApp + Email' : ch.viaWhatsApp ? 'WhatsApp' : ch.viaEmail ? 'Email' : '—' })()}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <button onClick={() => handleToggleCandActive(c)}
                          style={{ background: c.is_active ? '#d1fae5' : '#fee2e2', color: c.is_active ? '#065f46' : '#991b1b', border: 'none', borderRadius: 6, padding: '4px 10px', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700 }}>
                          {c.is_active ? 'Active' : 'Paused'}
                        </button>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        {!getCandidateContacts(c).phone ? (
                          <span style={{ fontSize: 10.5, color: '#9ca3af' }}>No WhatsApp number</span>
                        ) : missingFields.length === 0 ? (
                          <span style={{ fontSize: 10.5, color: '#065f46' }}>Complete</span>
                        ) : nudgeResult[c.id] === 'sent' ? (
                          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#065f46' }}>✓ Sent</span>
                        ) : (
                          <button
                            onClick={() => handleNudgeCandidate(c)}
                            disabled={nudgingFor === c.id}
                            title={`Missing: ${missingFields.join(', ')}`}
                            style={{ fontSize: 10.5, fontWeight: 700, padding: '4px 10px', borderRadius: 6, border: '1px solid #92400e', background: 'white', color: '#92400e', cursor: 'pointer', fontFamily: 'inherit' }}>
                            {nudgingFor === c.id ? 'Sending...' : nudgeResult[c.id] === 'failed' ? 'Failed — retry' : 'Nudge'}
                          </button>
                        )}
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* CVS SENT */}
        {!loading && activeTab === 'CVs Sent' && (
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#374151', marginBottom: 6 }}>CVs Shared With Corporates</div>
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>Every CV a candidate has sent — recoverable here even if the recruiter's email was missed.</div>
            {interests.filter(i => i.status === 'cv_sent').length === 0 ? (
              <div style={{ color: '#9ca3af', fontSize: 13 }}>No CVs sent yet.</div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', background: 'white', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                <thead>
                  <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                    <th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, color: '#9ca3af', textTransform: 'uppercase' }}>Date</th>
                    <th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, color: '#9ca3af', textTransform: 'uppercase' }}>Candidate</th>
                    <th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, color: '#9ca3af', textTransform: 'uppercase' }}>Role</th>
                    <th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, color: '#9ca3af', textTransform: 'uppercase' }}>CV</th>
                  </tr>
                </thead>
                <tbody>
                  {interests.filter(i => i.status === 'cv_sent').map(i => {
                    const cand = candidates.find(c => c.id === i.candidate_id)
                    const jd = jds.find(j => j.id === i.jd_id)
                    return (
                      <tr key={i.id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                        <td style={{ padding: '10px 16px', fontSize: 12, color: '#6b7280' }}>{i.candidate_response_at ? new Date(i.candidate_response_at).toLocaleDateString('en-IN') : '—'}</td>
                        <td style={{ padding: '10px 16px', fontSize: 12, color: '#374151' }}>{cand?.headline || cand?.primary_function || '—'}</td>
                        <td style={{ padding: '10px 16px', fontSize: 12, color: '#374151' }}>{jd?.role_title || '—'}</td>
                        <td style={{ padding: '10px 16px' }}>
                          {i.cv_storage_path ? (
                            <button
                              onClick={async () => {
                                const { data, error } = await supabase.storage.from('candidate-cvs').createSignedUrl(i.cv_storage_path, 300)
                                if (data?.signedUrl) window.open(data.signedUrl, '_blank')
                                else alert('Could not generate download link: ' + (error?.message || 'Unknown error'))
                              }}
                              style={{ background: '#0A3D35', color: 'white', border: 'none', borderRadius: 6, padding: '5px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              Download
                            </button>
                          ) : (
                            <span style={{ fontSize: 11, color: '#9ca3af' }}>Not stored (sent before this feature)</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TOKENS */}
        {!loading && activeTab === 'Tokens' && (
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#374151', marginBottom: 16 }}>Token Management</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
              {corporates.filter(corp => !corp.parent_corporate_id).map(corp => (
                <div key={corp.id} style={{ background: 'white', borderRadius: 12, padding: '16px 20px', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: '#374151' }}>{corp.company_name}</div>
                      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>{corp.work_email}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 24, fontWeight: 800, color: (corp.tokens || 0) <= 2 ? '#dc2626' : '#0A3D35' }}>{corp.tokens || 0}</div>
                      <div style={{ fontSize: 10, color: '#9ca3af' }}>tokens</div>
                    </div>
                  </div>
                  <button onClick={() => { setTokenModal(corp); setTokenAmount('') }}
                    style={{ width: '100%', background: '#0A3D35', color: 'white', border: 'none', borderRadius: 7, padding: '9px', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                    + Add Tokens
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* DECLINES */}
        {!loading && activeTab === 'Declines' && (
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#374151', marginBottom: 6 }}>Decline Analytics</div>
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>Why candidates are not taking roles forward — visible only to you.</div>
            {sortedDeclines.length === 0 ? (
              <div style={{ background: 'white', borderRadius: 12, padding: 40, textAlign: 'center', color: '#9ca3af' }}>No decline data yet.</div>
            ) : (
              <div style={{ background: 'white', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb' }}>
                {sortedDeclines.map(([reason, count]) => (
                  <div key={reason} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: '1px solid #f3f4f6' }}>
                    <div style={{ fontSize: 13, color: '#374151' }}>{reason}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ width: 120, height: 6, background: '#f3f4f6', borderRadius: 3 }}>
                        <div style={{ width: `${(count / sortedDeclines[0][1]) * 100}%`, height: 6, background: '#FF9D52', borderRadius: 3 }} />
                      </div>
                      <span style={{ fontSize: 13, fontWeight: 700, color: '#374151', width: 24 }}>{count}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {!loading && activeTab === 'AI Failures' && (
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#374151', marginBottom: 6 }}>AI Extraction Failures</div>
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
              Every time CV or JD auto-fill fails and someone falls back to filling manually. Last 200 events.
            </div>
            {extractionFailures.length === 0 ? (
              <div style={{ background: 'white', borderRadius: 12, padding: 40, textAlign: 'center', color: '#9ca3af' }}>No failures logged yet — good sign.</div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 20 }}>
                  {['cv_prefill', 'jd_extraction', 'skill_autofill'].map(type => {
                    const count = extractionFailures.filter(f => f.extraction_type === type).length
                    return (
                      <div key={type} style={{ background: 'white', borderRadius: 12, padding: 16, textAlign: 'center', border: '1px solid #e5e7eb' }}>
                        <div style={{ fontSize: 24, fontWeight: 800, color: '#374151' }}>{count}</div>
                        <div style={{ fontSize: 11, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4 }}>
                          {type === 'cv_prefill' ? 'Candidate CV' : type === 'jd_extraction' ? 'JD Extraction' : 'Skill Auto-fill'}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div style={{ background: 'white', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
                  {extractionFailures.map(f => (
                    <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', borderBottom: '1px solid #f3f4f6', fontSize: 12.5 }}>
                      <div>
                        <span style={{ fontWeight: 700, color: '#374151' }}>{f.extraction_type}</span>
                        {f.file_type && <span style={{ color: '#9ca3af' }}> · {f.file_type}</span>}
                        {f.contact && <span style={{ color: '#9ca3af' }}> · {f.contact}</span>}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{
                          fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 10, textTransform: 'uppercase',
                          background: f.error_type === 'syntax_error' ? '#fef3c7' : '#fee2e2',
                          color: f.error_type === 'syntax_error' ? '#92400e' : '#991b1b'
                        }}>{f.error_type === 'syntax_error' ? 'AI response invalid' : 'other'}</span>
                        <span style={{ color: '#9ca3af', fontSize: 11 }}>{new Date(f.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {!loading && activeTab === 'WhatsApp Log' && (
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#374151', marginBottom: 6 }}>WhatsApp Send Log</div>
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
              Every notification attempt (welcome, match, CV reminder, weekly pulse, etc.), whether it actually succeeded, and Interakt's own response. Last 200 events.
            </div>
            {whatsappLog.length === 0 ? (
              <div style={{ background: 'white', borderRadius: 12, padding: 40, textAlign: 'center', color: '#9ca3af' }}>No sends logged yet.</div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginBottom: 20 }}>
                  <div style={{ background: 'white', borderRadius: 12, padding: 16, textAlign: 'center', border: '1px solid #e5e7eb' }}>
                    <div style={{ fontSize: 24, fontWeight: 800, color: '#065f46' }}>{whatsappLog.filter(w => w.success).length}</div>
                    <div style={{ fontSize: 11, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4 }}>Sent OK</div>
                  </div>
                  <div style={{ background: 'white', borderRadius: 12, padding: 16, textAlign: 'center', border: '1px solid #e5e7eb' }}>
                    <div style={{ fontSize: 24, fontWeight: 800, color: '#991b1b' }}>{whatsappLog.filter(w => !w.success).length}</div>
                    <div style={{ fontSize: 11, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4 }}>Failed</div>
                  </div>
                </div>
                <div style={{ background: 'white', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
                  {whatsappLog.map(w => (
                    <div key={w.id} style={{ padding: '10px 16px', borderBottom: '1px solid #f3f4f6', fontSize: 12.5 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <span style={{ fontWeight: 700, color: '#374151' }}>{w.template_name}</span>
                          {w.phone && <span style={{ color: '#9ca3af' }}> · {w.phone}</span>}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{
                            fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 10, textTransform: 'uppercase',
                            background: w.success ? '#d1fae5' : '#fee2e2',
                            color: w.success ? '#065f46' : '#991b1b'
                          }}>{w.success ? 'sent ok' : 'failed'}</span>
                          <span style={{ color: '#9ca3af', fontSize: 11 }}>{new Date(w.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </div>
                      {w.error_message && (
                        <div style={{ marginTop: 4, color: '#991b1b', fontSize: 11.5, fontFamily: 'monospace' }}>{w.error_message}</div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {!loading && activeTab === 'Email Log' && (
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#374151', marginBottom: 6 }}>Email Send Log</div>
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
              Every email attempt (CV to recruiter, welcome, low-token alert, password reset, etc.), whether it actually succeeded, and the real error when it didn't. Last 200 events.
            </div>
            {emailLog.length === 0 ? (
              <div style={{ background: 'white', borderRadius: 12, padding: 40, textAlign: 'center', color: '#9ca3af' }}>No sends logged yet.</div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginBottom: 20 }}>
                  <div style={{ background: 'white', borderRadius: 12, padding: 16, textAlign: 'center', border: '1px solid #e5e7eb' }}>
                    <div style={{ fontSize: 24, fontWeight: 800, color: '#065f46' }}>{emailLog.filter(w => w.success).length}</div>
                    <div style={{ fontSize: 11, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4 }}>Sent OK</div>
                  </div>
                  <div style={{ background: 'white', borderRadius: 12, padding: 16, textAlign: 'center', border: '1px solid #e5e7eb' }}>
                    <div style={{ fontSize: 24, fontWeight: 800, color: '#991b1b' }}>{emailLog.filter(w => !w.success).length}</div>
                    <div style={{ fontSize: 11, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4 }}>Failed</div>
                  </div>
                </div>
                <div style={{ background: 'white', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
                  {emailLog.map(w => (
                    <div key={w.id} style={{ padding: '10px 16px', borderBottom: '1px solid #f3f4f6', fontSize: 12.5 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <span style={{ fontWeight: 700, color: '#374151' }}>{w.email_type === 'cv_to_recruiter' ? 'CV to Recruiter' : 'Notification'}</span>
                          {w.recipient && <span style={{ color: '#9ca3af' }}> · {w.recipient}</span>}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{
                            fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 10, textTransform: 'uppercase',
                            background: w.success ? '#d1fae5' : '#fee2e2',
                            color: w.success ? '#065f46' : '#991b1b'
                          }}>{w.success ? 'sent ok' : 'failed'}</span>
                          <span style={{ color: '#9ca3af', fontSize: 11 }}>{new Date(w.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </div>
                      {w.error_message && (
                        <div style={{ marginTop: 4, color: '#991b1b', fontSize: 11.5, fontFamily: 'monospace' }}>{w.error_message}</div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Token Modal */}
      {tokenModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
          <div style={{ background: 'white', borderRadius: 16, padding: 28, width: '100%', maxWidth: 380 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#374151', marginBottom: 4 }}>Add Tokens</div>
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 20 }}>
              {tokenModal.company_name} · Current balance: <strong>{tokenModal.tokens || 0} tokens</strong>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#4b5563', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Tokens to add</label>
              <input type="number" min="1"
                style={{ width: '100%', border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '12px 14px', fontSize: 16, fontFamily: 'inherit', outline: 'none' }}
                placeholder="e.g. 25"
                value={tokenAmount}
                onChange={e => setTokenAmount(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAddTokens()}
              />
              {tokenAmount && !isNaN(tokenAmount) && (
                <div style={{ fontSize: 12, color: '#6b7280', marginTop: 6 }}>
                  New balance will be: <strong>{(tokenModal.tokens || 0) + parseInt(tokenAmount)} tokens</strong>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              {[5, 10, 25, 50].map(n => (
                <button key={n} onClick={() => setTokenAmount(String(n))}
                  style={{ flex: 1, background: tokenAmount === String(n) ? '#0A3D35' : '#f3f4f6', color: tokenAmount === String(n) ? 'white' : '#374151', border: 'none', borderRadius: 7, padding: '8px 4px', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                  +{n}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button onClick={() => { setTokenModal(null); setTokenAmount('') }}
                style={{ flex: 1, background: '#f3f4f6', color: '#374151', border: 'none', borderRadius: 8, padding: '12px', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                Cancel
              </button>
              <button onClick={handleAddTokens} disabled={addingTokens || !tokenAmount || isNaN(tokenAmount)}
                style={{ flex: 2, background: '#0A3D35', color: 'white', border: 'none', borderRadius: 8, padding: '12px', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', opacity: !tokenAmount ? 0.5 : 1 }}>
                {addingTokens ? 'Adding...' : 'Confirm & Add Tokens'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
