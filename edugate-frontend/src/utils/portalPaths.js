const PORTAL_PATHS = {
  student: '/student',
  admin: '/admin',
  faculty: '/school-personnel',
  cashier: '/cashier',
}

export function getPortalPathForRole(role) {
  return Object.prototype.hasOwnProperty.call(PORTAL_PATHS, role)
    ? PORTAL_PATHS[role]
    : null
}
