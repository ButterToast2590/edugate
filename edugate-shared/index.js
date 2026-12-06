const messages = require('./messages')
const errors = require('./errors')
const validate = require('./validate')

module.exports = {
  ...messages,
  ...errors,
  ...validate,
}
