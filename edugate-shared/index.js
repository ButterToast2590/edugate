const messages = require('./messages')
const errors = require('./errors')
const validate = require('./validate')
const catalog = require('./catalog')

module.exports = {
  ...messages,
  ...errors,
  ...validate,
  ...catalog,
}
