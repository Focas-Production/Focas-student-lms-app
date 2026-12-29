import { useEffect } from 'react'
import { levelName, mismatchText } from '../utils/levelMatch'

// The pop-up askClashConfirm() shows — see clashConfirm.js. One question, one
// short line per person.

const MAX_PER_PERSON = 3

// '…is already hosting "Title" (Room 1 · Track 1, 7:00 pm–10:00 pm)'
//   → 'Room 1 · Track 1, 7:00 pm–10:00 pm'
const whereOf = (text = '') => text.match(/"(?:.*)" \(([^()]*)\)\s*$/)?.[1] || text

// One row per person, the mentor first: { name, reasons: ['Inter student', 'Room 1 · Track 1, …'] }
function rowsOf(clashes) {
  const rows = new Map()
  for (const c of clashes) {
    const key = c.kind === 'host' ? 'host' : String(c.userId || c.name)
    const row = rows.get(key) || { host: c.kind === 'host', name: c.name || (c.kind === 'host' ? 'Mentor' : 'Student'), reasons: [] }
    row.reasons.push(c.kind === 'level' ? `${levelName(c.studentLevel)} student` : whereOf(c.text))
    rows.set(key, row)
  }
  return [...rows.values()].sort((a, b) => b.host - a.host)
}

export default function ClashCard({ clashes, message, context, onDone }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onDone(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDone])

  const all = clashes || []
  const levels = all.filter(c => c.kind === 'level')
  const onlyLevel = levels.length > 0 && levels.length === all.length
  const heading = onlyLevel
    ? (levels.length === 1 ? mismatchText(levels, levels[0].classLevel)
      : `${levels.length} students are not ${levelName(levels[0].classLevel)} students`)
    : levels.length ? 'Check before saving'
    : 'Already booked at this time'
  // One wrong-level student: the heading says it all.
  const rows = onlyLevel && levels.length === 1 ? [] : rowsOf(all)

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="clash-title"
        className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5">
        <p id="clash-title" className="text-base font-bold text-gray-900 break-words">{heading}</p>
        {context && <p className="text-xs text-gray-500 mt-1">{context}</p>}

        {rows.length > 0 && (
          <ul className="mt-3 max-h-[45vh] overflow-y-auto divide-y divide-gray-100 border-y border-gray-100">
            {rows.map((r, i) => (
              <li key={i} className="py-2 flex flex-col sm:flex-row sm:items-start sm:justify-between sm:gap-3 text-sm">
                <span className="font-medium text-gray-900 min-w-0 break-words">
                  {r.name}{r.host && <span className="font-normal text-gray-400"> (mentor)</span>}
                </span>
                <span className="text-red-600 text-xs leading-5 sm:text-right sm:shrink-0 sm:max-w-[60%]">
                  {r.reasons.slice(0, MAX_PER_PERSON).map((t, j) => <span key={j} className="block">{t}</span>)}
                  {r.reasons.length > MAX_PER_PERSON && <span className="block text-gray-400">+{r.reasons.length - MAX_PER_PERSON} more</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!all.length && <p className="mt-3 text-sm text-gray-600 whitespace-pre-line">{message}</p>}

        <div className="flex justify-end gap-2 mt-5">
          <button type="button" autoFocus onClick={() => onDone(false)}
            className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-gray-700 text-sm font-semibold hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-300">
            Don't save
          </button>
          <button type="button" onClick={() => onDone(true)}
            className="px-4 py-2 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
            Save anyway
          </button>
        </div>
      </div>
    </div>
  )
}
