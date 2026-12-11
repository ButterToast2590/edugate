import { auth } from './firebase'
import { createApiClient } from './lib/apiClient'

export const apiFetch = createApiClient({
  getCurrentUser: () => auth.currentUser,
})