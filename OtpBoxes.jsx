// Six single-digit boxes for entering a one-time code. Used by registration, login and
// the contact-change flow so that all of them behave the same way.
export default function OtpBoxes({ idPrefix, value, onChange }) {
  const handle = (idx, val) => {
    if (!/^\d*$/.test(val)) return
    const next = [...value]
    next[idx] = val.slice(-1)
    onChange(next)
    if (val && idx < value.length - 1) document.getElementById(`${idPrefix}-${idx + 1}`)?.focus()
  }
  return (
    <div className="otp-container">
      {value.map((d, i) => (
        <input key={i} id={`${idPrefix}-${i}`} className="otp-input" type="tel" inputMode="numeric"
          pattern="[0-9]*" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={1} value={d}
          onChange={e => handle(i, e.target.value)}
          onKeyDown={e => { if (e.key === 'Backspace' && !d && i > 0) document.getElementById(`${idPrefix}-${i - 1}`)?.focus() }} />
      ))}
    </div>
  )
}
