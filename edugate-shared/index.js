const messages = require('./messages')
const errors = require('./errors')
const validate = require('./validate')
const catalog = require('./catalog')
const schedule = require('./schedule')

module.exports = {
  ...messages,
  ...errors,
  ...validate,
  ...catalog,
  ...schedule,
}
