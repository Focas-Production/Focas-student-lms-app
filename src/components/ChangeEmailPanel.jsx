import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../api'

// Profile → Add / Change email.
// Step 1: type the new address → server mails a 6-digit code to it.
// Step 2: type the code → only then does the account email change.
// Server side: services/emailChangeService.js (cooldown, hourly cap, 5 tries).

const EMAIL_HINT = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

// 45 → "45s", 2497 → "42 min" (the hourly cap can mean a long wait)
function waitText(sec) {
  return sec > 90 ? `${Math.ceil(sec / 60)} min` : `${sec}s`
}

export default function ChangeEmailPanel({ currentEmail, onDone, onCancel }) {
  const [step, setStep]       = useState('email')   // 'email' | 'code'
  const [email, setEmail]     = useState('')
  const [sentTo, setSentTo]   = useState('')
  const [code, setCode]       = useState('')
  const [busy, setBusy]       = useState(false)
  const [error, setError]     = useState('')
  const [cooldown, setCooldown] = useState(0)       // seconds until "Resend" is allowed
  const codeRef = useRef(null)

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const t = setTimeout(() => {
      setCooldown(c => c - 1)
      // the server's "Please wait Ns…" text is stale once the countdown ends
      if (cooldown === 1) setError(e => (e.startsWith('Please wait') ? '' : e))
    }, 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  useEffect(() => { if (step === 'code') codeRef.current?.focus() }, [step])

  async function sendCode(target) {
    const clean = target.trim().toLowerCase()
    if (!EMAIL_HINT.test(clean)) { setError('Please enter a valid email address.'); return }
    if (currentEmail && clean === currentEmail.toLowerCase()) { setError('This is already your email.'); return }
    setBusy(true); setError('')
    try {
      const d = await apiFetch('/api/auth/email/send-code', { method: 'POST', body: JSON.stringify({ email: clean }) })
      setSentTo(d.email)
      setCode('')
      setStep('code')
      setCooldown(d.resendInSec || 60)
    } catch (err) {
      setError(err.message)
      if (err.data?.retryAfter) setCooldown(err.data.retryAfter)
    } finally {
      setBusy(false)
    }
  }

  async function verify(e) {
    e?.preventDefault()
    if (!/^\d{6}$/.test(code)) { setError('Enter the 6-digit code from the email.'); return }
    setBusy(true); setError('')
    try {
      const d = await apiFetch('/api/auth/email/verify', { method: 'POST', body: JSON.stringify({ code }) })
      onDone(d.email)
    } catch (err) {
      setError(err.message)
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  function cancel() {
    if (step === 'code') apiFetch('/api/auth/email/pending', { method: 'DELETE' }).catch(() => {})
    onCancel()
  }

  return (
    <div className="px-4 pb-4 pt-1">
      <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
        {step === 'email' ? (
          // noValidate: show our own message, not the browser's pop-up bubble
          <form noValidate onSubmit={e => { e.preventDefault(); sendCode(email) }}>
            <label className="text-xs font-medium text-gray-600" htmlFor="new-email">
              {currentEmail ? 'New email address' : 'Email address'}
            </label>
            <input id="new-email" type="email" inputMode="email" autoComplete="email" autoFocus
              value={email} onChange={e => { setEmail(e.target.value); setError('') }}
              placeholder="you@example.com" maxLength={254}
              className="mt-1 w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-lg outline-none focus:border-indigo-400" />
            <p className="text-[11px] text-gray-500 mt-1.5">We'll email a 6-digit code to this address to confirm it's yours.</p>
            {error && <p className="text-xs text-red-500 mt-1.5">{error}</p>}
            <div className="flex gap-2 mt-3 justify-end">
              <button type="button" onClick={cancel}
                className="px-4 py-1.5 text-sm text-gray-500 border border-gray-200 bg-white rounded-lg">Cancel</button>
              <button type="submit" disabled={busy || !email.trim() || cooldown > 0}
                className="px-4 py-1.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg disabled:opacity-60">
                {busy ? 'Sending…' : cooldown > 0 ? `Wait ${waitText(cooldown)}` : 'Send code'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={verify}>
            <p className="text-xs text-gray-600">
              Enter the 6-digit code sent to <span className="font-semibold text-gray-900 break-all">{sentTo}</span>.
              <span className="text-gray-400"> Check spam if you don't see it.</span>
            </p>
            <input ref={codeRef} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
              value={code} onChange={e => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError('') }}
              placeholder="••••••"
              className="mt-2 w-full px-3 py-2 text-center text-lg tracking-[0.5em] font-semibold bg-white border border-gray-200 rounded-lg outline-none focus:border-indigo-400" />
            {error && <p className="text-xs text-red-500 mt-1.5">{error}</p>}
            <div className="flex items-center justify-between mt-2 text-xs">
              <button type="button" onClick={() => { setStep('email'); setError('') }}
                className="text-gray-500 hover:text-indigo-600">Change email</button>
              <button type="button" onClick={() => sendCode(sentTo)} disabled={busy || cooldown > 0}
                className="text-indigo-600 font-medium disabled:text-gray-400">
                {cooldown > 0 ? `Resend in ${waitText(cooldown)}` : 'Resend code'}
              </button>
            </div>
            <div className="flex gap-2 mt-3 justify-end">
              <button type="button" onClick={cancel}
                className="px-4 py-1.5 text-sm text-gray-500 border border-gray-200 bg-white rounded-lg">Cancel</button>
              <button type="submit" disabled={busy || code.length !== 6}
                className="px-4 py-1.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg disabled:opacity-60">
                {busy ? 'Verifying…' : 'Verify & save'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
