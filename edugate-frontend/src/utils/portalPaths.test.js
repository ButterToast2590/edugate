import test from 'node:test'
import assert from 'node:assert/strict'
import { getPortalPathForRole } from './portalPaths.js'

test('faculty role uses the School Personnel route', () => {
  assert.equal(getPortalPathForRole('faculty'), '/school-personnel')
})

test('known roles retain their portal routes and unknown roles have no route', () => {
  assert.equal(getPortalPathForRole('student'), '/student')
  assert.equal(getPortalPathForRole('admin'), '/admin')
  assert.equal(getPortalPathForRole('cashier'), '/cashier')
  assert.equal(getPortalPathForRole('unknown'), null)
  assert.equal(getPortalPathForRole('constructor'), null)
})
