import { useState, useEffect, useMemo, useCallback } from 'react'
import { apiFetch } from '../../api'
import PdfViewer from '../../components/PdfViewer'

const TYPE_LABELS = {
  chapter_wise: 'Chapter-wise',
  segment_wise: 'Segment-wise',
  full_test:    'Full Test',
}
const ATTEMPT_KEY = 'active_test_attempt'

const uniq = (arr) => [...new Set(arr.filter(Boolean))]

// Make a mentor-entered link absolute so target="_blank" doesn't resolve it
// relative to the app. Returns '' for values that aren't a plausible URL.
function normalizeUrl(raw) {
  const u = (raw || '').trim()
  if (!u) return ''
  if (/^https?:\/\//i.test(u)) return u
  if (!u.includes('.')) return ''
  return `https://${u}`
}

// Answer sheet rules — mirrored by the server (testSeriesController): one PDF, ≤ 25 MB.
const PDF_MIME = 'application/pdf'
const MAX_PDF_BYTES = 25 * 1024 * 1024
const PDF_ONLY_MSG = 'Only PDF files are accepted — please scan your answer sheet into a single PDF'

// Returns an error string for a picked answer file, or '' when it's acceptable.
function validateAnswerPdf(file) {
  if (!file) return 'Please select your answer sheet PDF'
  const isPdf = /\.pdf$/i.test(file.name) && (!file.type || file.type === PDF_MIME)
  if (!isPdf) return PDF_ONLY_MSG
  if (file.size <= 0) return 'The selected file is empty'
  if (file.size > MAX_PDF_BYTES) return 'Your PDF exceeds the 25 MB limit'
  return ''
}

// PUT a file straight to its presigned R2 URL — bytes never touch our server.
// The presigned URL signs the Content-Type, so we must send exactly what the
// server signed for (`contentType`), not whatever the browser guessed.
async function putToR2(uploadUrl, file, contentType) {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': contentType || file.type || 'application/octet-stream' },
  })
  if (!res.ok) throw new Error(`Upload failed for ${file.name}`)
}

function StatusPill({ status }) {
  const map = {
    pending:   'bg-amber-100 text-amber-700',
    assigned:  'bg-amber-100 text-amber-700',
    completed: 'bg-emerald-100 text-emerald-700',
  }
  const label = status === 'completed' ? 'Completed' : 'Pending'
  return <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${map[status] || map.pending}`}>{label}</span>
}

export default function TestSeriesPage() {
  const [tab, setTab] = useState('take')   // 'take' | 'submissions'
  const [catalog, setCatalog] = useState([])
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState('')
  const [starting, setStarting] = useState(false)   // verifying attempts on "Start Test"
  const [startError, setStartError] = useState('')  // shown immediately if no attempts left

  // cascade selections
  const [type, setType] = useState('')
  const [level, setLevel] = useState('')
  const [subject, setSubject] = useState('')
  const [chapter, setChapter] = useState('')
  const [unit, setUnit] = useState('')
  const [fileId, setFileId] = useState('')

  // active attempt (persisted so a refresh resumes the timer)
  const [attempt, setAttempt] = useState(() => {
    try { return JSON.parse(localStorage.getItem(ATTEMPT_KEY)) || null } catch { return null }
  })

  const showToast = (msg) => { setToast(msg); setTimeout(() => setToast(''), 4000) }

  // Fetch the catalog (also refreshes per-paper attempt counts). Returns the fresh list.
  const loadCatalog = useCallback(async () => {
    try {
      const d = await apiFetch('/api/test-series/catalog')
      const list = d.catalog || []
      setCatalog(list)
      return list
    } catch {
      setCatalog([])
      return []
    }
  }, [])

  useEffect(() => { loadCatalog().finally(() => setLoading(false)) }, [loadCatalog])

  // ── cascade option lists ──
  const types    = useMemo(() => uniq(catalog.map(c => c.testSeriesType)), [catalog])
  const levels   = useMemo(() => uniq(catalog.filter(c => c.testSeriesType === type).map(c => c.level)), [catalog, type])
  const subjects = useMemo(() => uniq(catalog.filter(c => c.testSeriesType === type && c.level === level).map(c => c.subject)), [catalog, type, level])
  const chapters = useMemo(() => uniq(catalog.filter(c => c.testSeriesType === type && c.level === level && c.subject === subject).map(c => c.chapter)), [catalog, type, level, subject])
  const units    = useMemo(() => uniq(catalog.filter(c => c.testSeriesType === type && c.level === level && c.subject === subject && c.chapter === chapter).map(c => c.unit)), [catalog, type, level, subject, chapter])
  const files    = useMemo(() => catalog.filter(c => c.testSeriesType === type && c.level === level && c.subject === subject && c.chapter === chapter && (c.unit || '') === unit), [catalog, type, level, subject, chapter, unit])
  const selectedFile = useMemo(() => files.find(f => f.contentId === fileId) || null, [files, fileId])

  // reset descendants when an ancestor changes (also clear any stale start error)
  const onType    = v => { setStartError(''); setType(v); setLevel(''); setSubject(''); setChapter(''); setUnit(''); setFileId('') }
  const onLevel   = v => { setStartError(''); setLevel(v); setSubject(''); setChapter(''); setUnit(''); setFileId('') }
  const onSubject = v => { setStartError(''); setSubject(v); setChapter(''); setUnit(''); setFileId('') }
  const onChapter = v => { setStartError(''); setChapter(v); setUnit(''); setFileId('') }
  const onUnit    = v => { setStartError(''); setUnit(v); setFileId('') }
  const onFile    = v => { setStartError(''); setFileId(v) }

  const attemptsLeftOf = (f) =>
    f ? (f.attemptsLeft ?? Math.max(0, (f.attemptLimit ?? 1) - (f.attemptsUsed ?? 0))) : 0

  const beginAttempt = async (file) => {
    if (!file || starting) return
    setStarting(true); setStartError('')
    // Re-check against the server so a stale count can't push the student into a
    // timed test they can't submit. Show the error up-front — no need to wait.
    const fresh = await loadCatalog()
    setStarting(false)
    const current = fresh.find(f => f.contentId === file.contentId)
    if (!current) { setStartError('This test is no longer available.'); return }
    if (current.locked) { setStartError(current.lockedReason || 'This test is not included in your plan.'); return }
    if (attemptsLeftOf(current) <= 0) {
      const lim = current.attemptLimit ?? 1
      setStartError(lim === 1
        ? 'You have already submitted this test. Only one attempt is allowed.'
        : `You have reached the maximum of ${lim} attempts allowed for this test.`)
      return
    }
    // Starting a paper uses one test from the plan's allowance (if the plan
    // has one) — the server refuses here, before the timer starts.
    if (current.allowance && !current.started) {
      setStarting(true)
      try {
        await apiFetch('/api/test-series/start', { method: 'POST', body: JSON.stringify({ contentId: current.contentId }) })
      } catch (e) {
        setStarting(false)
        setStartError(e.message || 'Could not start this test. Please try again.')
        loadCatalog()
        return
      }
      setStarting(false)
    }
    const a = {
      contentId: current.contentId, fileName: current.fileName, level: current.level,
      subject: current.subject, chapter: current.chapter, unit: current.unit || '', durationMin: current.testDuration,
      totalMarks: current.totalMarks, startedAt: new Date().toISOString(),
    }
    localStorage.setItem(ATTEMPT_KEY, JSON.stringify(a))
    setAttempt(a)
  }

  const clearAttempt = () => { localStorage.removeItem(ATTEMPT_KEY); setAttempt(null) }

  const onSubmitted = () => {
    clearAttempt()
    setType(''); setLevel(''); setSubject(''); setChapter(''); setUnit(''); setFileId(''); setStartError('')
    loadCatalog()   // refresh attempt counts so the picker reflects the new usage
    showToast('✅ Answer sheet submitted! Your mentor will evaluate it soon.')
    setTab('submissions')
  }

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto">
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white text-sm px-4 py-2.5 rounded-xl shadow-lg max-w-[90vw] text-center">
          {toast}
        </div>
      )}

      <div className="mb-5">
        <h1 className="text-2xl font-bold text-gray-900">Test Series</h1>
        <p className="text-gray-400 text-sm mt-1">Take a timed test, then upload your handwritten answer sheet.</p>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-5">
        {[['take', 'Take a Test'], ['submissions', 'My Submissions']].map(([v, l]) => (
          <button key={v} onClick={() => setTab(v)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
              tab === v ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600 border border-gray-200 hover:border-gray-300'
            }`}>{l}</button>
        ))}
      </div>

      {/* Take-a-test stays in a narrow centered column; submissions use the full width */}
      {tab === 'take' && (
        <div className="max-w-xl">
          {attempt
            ? <AttemptView attempt={attempt} onCancel={clearAttempt} onSubmitted={onSubmitted} />
            : <CascadePicker
                loading={loading} catalog={catalog}
                types={types} levels={levels} subjects={subjects} chapters={chapters} units={units} files={files}
                type={type} level={level} subject={subject} chapter={chapter} unit={unit} fileId={fileId}
                onType={onType} onLevel={onLevel} onSubject={onSubject} onChapter={onChapter} onUnit={onUnit} setFileId={onFile}
                selectedFile={selectedFile} onStart={beginAttempt} starting={starting} startError={startError}
              />}
        </div>
      )}

      {tab === 'submissions' && <SubmissionsTable />}
    </div>
  )
}

// ───────────────────────── cascade picker ─────────────────────────
function Dropdown({ label, value, onChange, options, render, disabled, placeholder }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1.5">{label}</label>
      <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
        className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-400 disabled:bg-gray-50 disabled:text-gray-400">
        <option value="">{placeholder}</option>
        {options.map(o => {
          const { val, lab } = render ? render(o) : { val: o, lab: o }
          return <option key={val} value={val}>{lab}</option>
        })}
      </select>
    </div>
  )
}

function CascadePicker({ loading, catalog, types, levels, subjects, chapters, units, files,
  type, level, subject, chapter, unit, fileId, onType, onLevel, onSubject, onChapter, onUnit, setFileId, selectedFile, onStart, starting, startError }) {

  if (loading) return <div className="bg-white rounded-2xl p-8 text-center text-gray-400 text-sm">Loading test series…</div>
  if (!catalog.length) return (
    <div className="bg-white rounded-2xl p-8 text-center">
      <p className="text-gray-700 font-semibold mb-1">No test series available</p>
      <p className="text-gray-400 text-sm">Test series for your enrolled courses will appear here.</p>
    </div>
  )

  return (
    <div className="bg-white rounded-2xl shadow-sm p-5 space-y-4">
      <Dropdown label="Test Type" value={type} onChange={onType} options={types}
        render={o => ({ val: o, lab: TYPE_LABELS[o] || o })} placeholder="Select test type…" />

      <Dropdown label="Level" value={level} onChange={onLevel} options={levels}
        disabled={!type} placeholder="Select level…" />

      <Dropdown label="Subject" value={subject} onChange={onSubject} options={subjects}
        disabled={!level} placeholder="Select subject…" />

      <Dropdown label="Chapter" value={chapter} onChange={onChapter} options={chapters}
        disabled={!subject} placeholder="Select chapter…" />

      {units.filter(Boolean).length > 0 && (
        <Dropdown label="Unit / Part" value={unit} onChange={onUnit} options={units.filter(Boolean)}
          disabled={!chapter} placeholder="Select unit / part…" />
      )}

      <Dropdown label="Test Paper" value={fileId} onChange={setFileId} options={files}
        render={f => ({ val: f.contentId, lab: f.fileName })}
        disabled={!chapter || (units.filter(Boolean).length > 0 && !unit)} placeholder="Select test paper…" />

      {selectedFile && (() => {
        const attemptsLeft = selectedFile.attemptsLeft ?? Math.max(0, (selectedFile.attemptLimit ?? 1) - (selectedFile.attemptsUsed ?? 0))
        const exhausted = attemptsLeft <= 0
        const al = selectedFile.allowance
        const typeName = (TYPE_LABELS[selectedFile.testSeriesType] || 'test').toLowerCase()
        return (
          <div className={`flex items-center gap-4 rounded-xl px-4 py-3 text-sm ${exhausted ? 'bg-red-50' : 'bg-indigo-50'}`}>
            <div className="flex-1">
              <p className={`font-semibold ${exhausted ? 'text-red-900' : 'text-indigo-900'}`}>{selectedFile.fileName}</p>
              <p className={`text-xs mt-0.5 ${exhausted ? 'text-red-600' : 'text-indigo-600'}`}>
                Duration {selectedFile.testDuration} min · {selectedFile.totalMarks} marks
              </p>
              <p className={`text-xs mt-1 font-medium ${exhausted ? 'text-red-700' : 'text-indigo-700'}`}>
                {selectedFile.locked
                  ? selectedFile.lockedReason
                  : exhausted
                  ? ((selectedFile.attemptLimit ?? 1) === 1 ? 'Already submitted — no attempts left' : 'No attempts left for this test')
                  : `${attemptsLeft} of ${selectedFile.attemptLimit ?? 1} attempt${(selectedFile.attemptLimit ?? 1) !== 1 ? 's' : ''} remaining`}
              </p>
              {al && !selectedFile.locked && !selectedFile.started && (
                <p className="text-xs mt-1 text-indigo-600">
                  Your plan: {al.used} of {al.limit} {typeName} tests used for {selectedFile.subject}. Starting this one uses 1.
                </p>
              )}
            </div>
          </div>
        )
      })()}

      {startError && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700 font-medium">
          {startError}
        </div>
      )}

      <button disabled={!selectedFile || starting || (selectedFile.attemptsLeft ?? 1) <= 0} onClick={() => onStart(selectedFile)}
        className="w-full py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 transition-colors disabled:bg-gray-200 disabled:text-gray-400">
        {starting ? 'Checking…' : 'Start Test'}
      </button>
    </div>
  )
}

// ───────────────────────── attempt: instructions → timer → upload ─────────────────────────
function AttemptView({ attempt, onCancel, onSubmitted }) {
  const [agreed, setAgreed] = useState(false)
  const endTs = useMemo(() => new Date(attempt.startedAt).getTime() + attempt.durationMin * 60 * 1000, [attempt])
  const [now, setNow] = useState(Date.now())
  const [file, setFile] = useState(null)     // the single answer-sheet PDF
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [paper, setPaper] = useState(null)        // { blobUrl } for the question-paper viewer
  const [paperLoading, setPaperLoading] = useState(false)
  const [paperError, setPaperError] = useState('')

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Revoke the question-paper blob when the attempt view unmounts.
  useEffect(() => () => { if (paper?.blobUrl) URL.revokeObjectURL(paper.blobUrl) }, [paper])

  // Fetch the question paper (view-only PDF) so the student can read it while writing.
  const viewPaper = useCallback(async () => {
    if (paperLoading) return
    setPaperLoading(true); setPaperError('')
    try {
      const { url } = await apiFetch(`/api/test-series/question-paper/${attempt.contentId}`)
      const token = localStorage.getItem('student_token')
      const res = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
      if (!res.ok) throw new Error('Unable to open the question paper. Please try again.')
      setPaper({ blobUrl: URL.createObjectURL(await res.blob()) })
    } catch (e) {
      setPaperError(e.message || 'Question paper not available')
    } finally {
      setPaperLoading(false)
    }
  }, [attempt.contentId, paperLoading])

  // Has the admin opened submitting before the timer ends? Asked again every
  // minute and on returning to the tab, so the switch works in the middle of a
  // test. A failed check keeps the last answer; the server decides at submit.
  const [earlyAllowed, setEarlyAllowed] = useState(false)
  const checkEarly = useCallback(() => {
    apiFetch('/api/test-series/early-submit').then(d => setEarlyAllowed(d?.allowed === true)).catch(() => {})
  }, [])

  const closePaper = () => setPaper(p => { if (p?.blobUrl) URL.revokeObjectURL(p.blobUrl); return null })

  const remainingMs = Math.max(0, endTs - now)
  const timeUp = remainingMs <= 0
  const canSubmit = timeUp || earlyAllowed
  useEffect(() => {
    if (timeUp) return
    const onVisible = () => { if (document.visibilityState === 'visible') checkEarly() }
    checkEarly()
    const t = setInterval(onVisible, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [timeUp, checkEarly])
  const mm = String(Math.floor(remainingMs / 60000)).padStart(2, '0')
  const ss = String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, '0')

  // A picked file is validated immediately so the student sees "PDF only" before
  // the timer-gated submit, not after. Anything invalid is dropped from the input.
  const onPickFile = (e) => {
    const picked = e.target.files?.[0] || null
    const msg = validateAnswerPdf(picked)
    if (msg) { setFile(null); setError(msg); e.target.value = ''; return }
    setFile(picked); setError('')
  }

  const handleSubmit = useCallback(async () => {
    const msg = validateAnswerPdf(file)
    if (msg) { setError(msg); return }
    // Asked again at each step: the timer may end while the upload is running.
    const isEarly = () => Date.now() < endTs
    if (isEarly() && !window.confirm('The timer is still running. Submit your answer sheet now? You cannot change it after this.')) return
    setBusy(true); setError('')
    try {
      // 1. ask server for a presigned PUT url for the single PDF
      const { uploads } = await apiFetch('/api/test-series/presign-upload', {
        method: 'POST',
        body: JSON.stringify({
          contentId: attempt.contentId,
          early: isEarly(),
          files: [{ name: file.name, contentType: PDF_MIME, size: file.size }],
        }),
      })
      const u = uploads?.[0]
      if (!u?.uploadUrl) throw new Error('Could not prepare the upload. Please try again.')
      // 2. upload the PDF directly to R2 with the signed content type
      await putToR2(u.uploadUrl, file, u.contentType || PDF_MIME)
      // 3. record the submission with the resulting key
      await apiFetch('/api/test-series/submit', {
        method: 'POST',
        body: JSON.stringify({
          contentId: attempt.contentId,
          startedAt: attempt.startedAt,
          early: isEarly(),
          files: [{ key: u.key, name: u.name, size: u.size, contentType: u.contentType || PDF_MIME }],
        }),
      })
      onSubmitted()
    } catch (e) {
      setError(e.message || 'Submission failed')
      if (isEarly()) checkEarly()   // the exception may have just been switched off
    } finally {
      setBusy(false)
    }
  }, [file, attempt, endTs, onSubmitted, checkEarly])

  // Instruction screen (before Agree)
  if (!agreed) {
    return (
      <div className="bg-white rounded-2xl shadow-sm p-6">
        <div className="flex items-center gap-2 mb-4">
          <span className="text-2xl">📝</span>
          <h2 className="text-lg font-bold text-gray-900">Test Instructions</h2>
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800 space-y-2 mb-5">
          <p className="font-semibold">{attempt.fileName}</p>
          <ul className="list-disc list-inside space-y-1 text-amber-700">
            <li>Duration: <strong>{attempt.durationMin} minutes</strong></li>
            <li>Total marks: <strong>{attempt.totalMarks}</strong></li>
            <li>The timer starts as soon as you press <strong>I Agree</strong>.</li>
            <li>The <strong>question paper opens on screen</strong> as soon as the timer starts — read it there and write your answers on paper.</li>
            {earlyAllowed
              ? <li>You can <strong>upload and submit at any time</strong> — you do not need to wait for the timer to end.</li>
              : <li>The <strong>upload option unlocks only after the timer ends</strong>.</li>}
            <li>Upload <strong>exactly one PDF file</strong> (max 25 MB) as your answer sheet. Photos and other formats are not accepted — scan all your pages into a single PDF.</li>
          </ul>
        </div>
        <div className="flex gap-2">
          <button onClick={onCancel} className="flex-1 py-3 rounded-xl border border-gray-200 text-gray-600 font-semibold text-sm hover:bg-gray-50">
            Cancel
          </button>
          <button onClick={() => { setAgreed(true); viewPaper() }} className="flex-1 py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700">
            I Agree — Start Timer
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="bg-white rounded-2xl shadow-sm p-6">
      <div className="text-center mb-6">
        <p className="text-xs text-gray-400 font-medium mb-1">{attempt.subject} · {attempt.chapter}{attempt.unit ? ` · ${attempt.unit}` : ''}</p>
        <p className="text-sm font-semibold text-gray-700 mb-3">{attempt.fileName}</p>
        <div className={`inline-flex items-baseline gap-1 font-mono text-4xl font-bold ${timeUp ? 'text-emerald-600' : 'text-indigo-600'}`}>
          {timeUp ? 'Time up!' : <>{mm}<span className="text-2xl">:</span>{ss}</>}
        </div>
        <p className="text-xs text-gray-400 mt-2">
          {timeUp ? 'You can now upload your answer sheet.'
            : earlyAllowed ? 'Finished early? You can submit now, without waiting for the timer.'
            : 'Upload unlocks when the timer reaches 00:00.'}
        </p>

        <button onClick={viewPaper} disabled={paperLoading}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-50 text-indigo-700 font-semibold text-sm hover:bg-indigo-100 disabled:opacity-50">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.247m0-13C13.168 5.477 14.754 5 16.5 5c1.746 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.247" />
          </svg>
          {paperLoading ? 'Opening…' : 'View Question Paper'}
        </button>
        {paperError && <p className="text-xs text-red-500 mt-2">{paperError}</p>}
      </div>

      <fieldset disabled={!canSubmit} className={canSubmit ? '' : 'opacity-50 pointer-events-none'}>
        <label className="block text-xs font-semibold text-gray-600 mb-1.5">Answer sheet (one PDF, max 25 MB)</label>
        <input type="file" accept="application/pdf,.pdf" onChange={onPickFile}
          className="w-full text-sm text-gray-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-semibold file:text-sm" />
        <p className="text-[11px] text-gray-400 mt-1">Scan all your pages into a single PDF. Photos and other formats are not accepted.</p>
        {file && (
          <div className="mt-3 flex items-center justify-between text-xs bg-gray-50 rounded-lg px-3 py-2">
            <span className="truncate text-gray-700">📄 {file.name}</span>
            <span className="text-gray-400 flex-shrink-0 ml-2">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
          </div>
        )}
      </fieldset>

      {error && <p className="text-xs text-red-500 mt-3">{error}</p>}

      <div className="flex gap-2 mt-5">
        <button onClick={onCancel} disabled={busy}
          className="px-4 py-3 rounded-xl border border-gray-200 text-gray-600 font-semibold text-sm hover:bg-gray-50 disabled:opacity-50">
          Cancel
        </button>
        <button onClick={handleSubmit} disabled={!canSubmit || busy || !file}
          className="flex-1 py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 disabled:bg-gray-200 disabled:text-gray-400">
          {busy ? 'Uploading…' : 'Submit Answer Sheet'}
        </button>
      </div>

      {paper && (
        <PdfViewer blobUrl={paper.blobUrl} title={`${attempt.fileName} — Question Paper`} onClose={closePaper}
          badge={
            <span className={`font-mono text-sm font-bold px-2.5 py-1 rounded-lg ${timeUp ? 'bg-emerald-500/20 text-emerald-300' : 'bg-indigo-500/20 text-indigo-200'}`}>
              {timeUp ? 'Time up!' : `${mm}:${ss}`}
            </span>
          } />
      )}
    </div>
  )
}

// ───────────────────────── my submissions ─────────────────────────
function SubmissionsTable() {
  const [rows, setRows] = useState(null)
  const [result, setResult] = useState(null)   // completed submission opened in modal
  const [answer, setAnswer] = useState(null)    // { blobUrl, title } for the answer-key viewer
  const [answerLoadingId, setAnswerLoadingId] = useState(null)
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(10)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)

  useEffect(() => {
    setRows(null)
    apiFetch(`/api/test-series/my-submissions?page=${page}&limit=${limit}`)
      .then(d => { setRows(d.submissions || []); setTotal(d.total || 0); setTotalPages(d.totalPages || 1) })
      .catch(() => { setRows([]); setTotal(0); setTotalPages(1) })
  }, [page, limit])

  const onLimit = (v) => { setLimit(v); setPage(1) }
  const rangeStart = total === 0 ? 0 : (page - 1) * limit + 1
  const rangeEnd   = Math.min(page * limit, total)

  // Fetch the view-only answer key for a submitted test and open the PDF viewer.
  const openAnswerKey = async (r) => {
    setAnswerLoadingId(r._id)
    try {
      const { url } = await apiFetch(`/api/test-series/submission/${r._id}/answer-key`)
      const token = localStorage.getItem('student_token')
      const res = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
      if (!res.ok) throw new Error('Unable to open answer key')
      setAnswer({ blobUrl: URL.createObjectURL(await res.blob()), title: `${r.fileName} — Answer Key` })
    } catch {
      alert('Answer key is not available yet.')
    } finally {
      setAnswerLoadingId(null)
    }
  }
  const closeAnswer = () => {
    if (answer?.blobUrl) setTimeout(() => URL.revokeObjectURL(answer.blobUrl), 300)
    setAnswer(null)
  }

  if (rows === null) return <div className="bg-white rounded-2xl p-8 text-center text-gray-400 text-sm">Loading…</div>
  if (!rows.length) return (
    <div className="bg-white rounded-2xl p-8 text-center">
      <p className="text-gray-700 font-semibold mb-1">No submissions yet</p>
      <p className="text-gray-400 text-sm">Tests you submit will appear here with their status.</p>
    </div>
  )

  const AnswerBtn = ({ r, full }) => r.hasAnswerKey ? (
    <button onClick={(e) => { e.stopPropagation(); openAnswerKey(r) }} disabled={answerLoadingId === r._id}
      className={`${full ? 'w-full justify-center ' : ''}inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50`}>
      <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9 9a1 1 0 011-1h.01a1 1 0 010 2H11v3a1 1 0 11-2 0V9zm1-4a1 1 0 100 2 1 1 0 000-2z" clipRule="evenodd"/></svg>
      {answerLoadingId === r._id ? 'Loading…' : 'Answer Key'}
    </button>
  ) : (full ? <span className="text-xs text-gray-300">No answer key</span> : <span className="text-xs text-gray-300">—</span>)

  const marksCell = (r) => r.status === 'completed' && r.awardedMarks != null
    ? <span className="font-semibold text-emerald-700">{r.awardedMarks}/{r.totalMarks}</span>
    : <span>{r.totalMarks}</span>

  return (
    <>
      {/* Desktop / tablet — table */}
      <div className="hidden md:block bg-white rounded-2xl shadow-sm overflow-hidden">
        <table className="w-full text-sm table-fixed">
          <colgroup>
            <col className="w-[12%]" /><col className="w-[16%]" /><col className="w-[13%]" /><col className="w-[23%]" />
            <col className="w-[8%]" /><col className="w-[8%]" /><col className="w-[10%]" /><col className="w-[10%]" />
          </colgroup>
          <thead className="bg-gray-50 text-gray-500 text-xs">
            <tr>
              <th className="text-left font-semibold px-4 py-3">Level</th>
              <th className="text-left font-semibold px-4 py-3">Subject</th>
              <th className="text-left font-semibold px-4 py-3">Chapter</th>
              <th className="text-left font-semibold px-4 py-3">Paper</th>
              <th className="text-center font-semibold px-3 py-3">Duration</th>
              <th className="text-center font-semibold px-3 py-3">Marks</th>
              <th className="text-center font-semibold px-3 py-3">Status</th>
              <th className="text-center font-semibold px-3 py-3">Answer</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r._id} className={`border-t border-gray-50 align-middle ${r.status === 'completed' ? 'cursor-pointer hover:bg-gray-50' : ''}`}
                onClick={() => r.status === 'completed' && setResult(r)}>
                <td className="px-4 py-3 text-gray-600">{r.level || '—'}</td>
                <td className="px-4 py-3 text-gray-800 font-medium truncate" title={r.subject}>{r.subject}</td>
                <td className="px-4 py-3 text-gray-600 truncate" title={`${r.chapter || ''}${r.unit ? ' · ' + r.unit : ''}`}>
                  {r.chapter || '—'}
                  {r.unit && <span className="block text-[11px] text-indigo-500 truncate">{r.unit}</span>}
                </td>
                <td className="px-4 py-3 text-gray-600 truncate" title={r.fileName}>{r.fileName}</td>
                <td className="px-3 py-3 text-center text-gray-600 whitespace-nowrap">{r.testDuration}m</td>
                <td className="px-3 py-3 text-center text-gray-600 whitespace-nowrap">{marksCell(r)}</td>
                <td className="px-3 py-3 text-center"><StatusPill status={r.status} /></td>
                <td className="px-3 py-3 text-center"><AnswerBtn r={r} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile — cards */}
      <div className="md:hidden space-y-3">
        {rows.map(r => (
          <div key={r._id} onClick={() => r.status === 'completed' && setResult(r)}
            className={`bg-white rounded-2xl shadow-sm p-4 ${r.status === 'completed' ? 'cursor-pointer active:bg-gray-50' : ''}`}>
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="min-w-0">
                <p className="font-semibold text-gray-900 truncate" title={r.fileName}>{r.fileName}</p>
                <p className="text-xs text-gray-500 mt-0.5 truncate">{r.subject}{r.chapter ? ` · ${r.chapter}` : ''}{r.unit ? ` · ${r.unit}` : ''}</p>
              </div>
              <StatusPill status={r.status} />
            </div>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {r.level && <Chip>{r.level}</Chip>}
              <Chip>⏱ {r.testDuration}m</Chip>
              <Chip>💯 {marksCell(r)}</Chip>
            </div>
            <AnswerBtn r={r} full />
          </div>
        ))}
      </div>

      {/* Pagination */}
      {total > 0 && (
        <div className="flex items-center justify-between flex-wrap gap-3 mt-4">
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>Rows:</span>
            <select value={limit} onChange={e => onLimit(Number(e.target.value))}
              className="px-2 py-1 border border-gray-200 rounded-lg bg-white outline-none focus:ring-2 focus:ring-indigo-400">
              {[10, 20, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            <span className="ml-1">{rangeStart}–{rangeEnd} of {total}</span>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-gray-200 text-gray-600 bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed">
              ← Prev
            </button>
            <span className="text-xs text-gray-500">Page {page} of {totalPages}</span>
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-gray-200 text-gray-600 bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed">
              Next →
            </button>
          </div>
        </div>
      )}

      {result && <ResultModal sub={result} onClose={() => setResult(null)} />}
      {answer && <PdfViewer blobUrl={answer.blobUrl} title={answer.title} onClose={closeAnswer} />}
    </>
  )
}

function Chip({ children }) {
  return <span className="inline-flex items-center bg-gray-100 text-gray-600 text-xs font-medium px-2 py-1 rounded-lg">{children}</span>
}

function ResultModal({ sub, onClose }) {
  const openFile = async (key, inline) => {
    const win = window.open('', '_blank')   // opened synchronously so it isn't popup-blocked
    try {
      const q = `key=${encodeURIComponent(key)}${inline ? '&inline=1' : ''}`
      const { url } = await apiFetch(`/api/test-series/submission/${sub._id}/file?${q}`)
      if (win) win.location = url
      else window.location.href = url
    } catch { if (win) win.close() }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <h2 className="font-bold text-gray-900">Result</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700">✕</button>
        </div>
        <div className="px-5 py-4 space-y-4">
          <div className="text-center bg-emerald-50 rounded-xl py-4">
            <p className="text-3xl font-bold text-emerald-700">{sub.awardedMarks}/{sub.totalMarks}</p>
            <p className="text-xs text-emerald-600 mt-1">{sub.subject} · {sub.fileName}</p>
          </div>
          {sub.mentorNotes && (
            <div>
              <p className="text-xs font-semibold text-gray-500 mb-1">Mentor notes</p>
              <p className="text-sm text-gray-700 bg-gray-50 rounded-lg px-3 py-2 whitespace-pre-wrap">{sub.mentorNotes}</p>
            </div>
          )}
          {normalizeUrl(sub.reviewVideoUrl) && (
            <div>
              <p className="text-xs font-semibold text-gray-500 mb-1.5">Mentor review video</p>
              <a href={normalizeUrl(sub.reviewVideoUrl)} target="_blank" rel="noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 text-sm font-semibold bg-rose-50 text-rose-700 rounded-lg px-3 py-2.5 hover:bg-rose-100">
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h6a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V6zM14.553 7.106A1 1 0 0014 8v4a1 1 0 00.553.894l2 1A1 1 0 0018 13V7a1 1 0 00-1.447-.894l-2 1z"/></svg>
                Watch Review Video ↗
              </a>
            </div>
          )}
          {(sub.evaluatedFiles || []).length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-500 mb-1.5">Corrected answer sheet</p>
              <div className="space-y-2">
                {sub.evaluatedFiles.map(f => (
                  <div key={f.key} className="bg-gray-50 rounded-lg px-3 py-2">
                    <p className="text-sm text-gray-700 truncate mb-1.5" title={f.name}>{f.name}</p>
                    <div className="flex gap-2">
                      <button onClick={() => openFile(f.key, true)}
                        className="flex-1 inline-flex items-center justify-center gap-1 text-xs font-semibold bg-indigo-50 text-indigo-700 rounded-lg px-3 py-1.5 hover:bg-indigo-100">
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                        View
                      </button>
                      <button onClick={() => openFile(f.key, false)}
                        className="flex-1 inline-flex items-center justify-center gap-1 text-xs font-semibold bg-emerald-50 text-emerald-700 rounded-lg px-3 py-1.5 hover:bg-emerald-100">
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
                        Download
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
