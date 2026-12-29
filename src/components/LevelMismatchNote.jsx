import { mismatchText } from '../utils/levelMatch'

// Red line under a class with students of another level. Reads the server's
// `levelMismatch` ({ level, students }), so it looks the same before and after
// the class has ended. Renders nothing when everyone fits.
export default function LevelMismatchNote({ mismatch, className = '' }) {
  const students = mismatch?.students || []
  if (!students.length) return null
  return (
    <p title={students.map(s => s.name).join(', ')}
      className={`text-xs font-medium leading-snug break-words text-red-600 ${className}`}>
      ⚠ {mismatchText(students, mismatch.level)}
    </p>
  )
}
