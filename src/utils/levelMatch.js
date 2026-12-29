// "Foundation student in an Intermediate class" — the client copy of
// server/utils/levelMismatch.js, for warning while the class is still being
// planned. The server checks again on save. Keep in step with it (and with the
// same file in the other web app).

// `subject` is { _id, level }. Returns the student's level when it is the wrong
// one for this subject, else null. Unknown levels never count, and a paper
// picked for the student by name is right for them whatever its level.
export function wrongLevel(student, subject) {
  if (!student?.caLevel || !subject?.level || student.caLevel === subject.level) return null
  if ((student.caSubjects || []).some(id => String(id) === String(subject._id))) return null
  return student.caLevel
}

// Every warning uses this one short sentence, so all screens read the same.
const SHORT = { Intermediate: 'Inter' }
export const levelName = (level) => SHORT[level] || level

// "an Inter student" / "a Final student"
const aStudent = (level) => `${/^[AEIOU]/.test(levelName(level)) ? 'an' : 'a'} ${levelName(level)} student`

// "Arun is not an Inter student" / "Arun, Divya are not Inter students" /
// "12 students are not Inter students"
export function mismatchText(students, classLevel) {
  if (students.length === 1) return `${students[0].name} is not ${aStudent(classLevel)}`
  const who = students.length > 2 ? `${students.length} students` : students.map(s => s.name).join(', ')
  return `${who} are not ${levelName(classLevel)} students`
}
