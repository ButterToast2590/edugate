// Dates in Philippine time (the school's time zone), so the server's own time zone never matters
const TZ = 'Asia/Manila'

// 'YYYY-MM-DD' for a moment in time
const toPHDate = (date = new Date()) =>
  new Date(date).toLocaleDateString('en-CA', { timeZone: TZ })

const todayPH = () => toPHDate()
const currentYear = () => Number(todayPH().slice(0, 4))

// An academic year is over once the calendar reaches January 1 after its second year
const isYearOver = (firstYear) => currentYear() >= firstYear + 2

module.exports = { toPHDate, todayPH, currentYear, isYearOver }