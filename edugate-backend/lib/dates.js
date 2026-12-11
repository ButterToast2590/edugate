const TZ = 'Asia/Manila'

const toPHDate = (date = new Date()) =>
  new Date(date).toLocaleDateString('en-CA', { timeZone: TZ })

const todayPH = () => toPHDate()
const currentYear = () => Number(todayPH().slice(0, 4))

const isYearOver = (firstYear) => currentYear() >= firstYear + 2

module.exports = { toPHDate, todayPH, currentYear, isYearOver }