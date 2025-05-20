import { api } from './api.ts'
import { setClientId, setToken } from './auth.ts'

export async function loginWithCredentials(clientId: string, clientSecret: string): Promise<void> {
  const result = await api.login(clientId, clientSecret)
  setToken(result.access_token, result.expires_in)
  setClientId(clientId)
}
