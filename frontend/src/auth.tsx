import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export type AuthProviderKind = 'google' | 'email-local' | 'guest'

export interface AuthUser {
  sub: string
  name: string
  email: string
  picture?: string
  provider: AuthProviderKind
  /** True only when the Google ID token was verified by the backend API. */
  verified: boolean
  /** Raw Google Identity Services ID token (JWT), stored only for Google sign-ins. */
  credential?: string
  signedInAt: number
}

export interface GoogleCredentialResponse {
  credential: string
  select_by?: string
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string
    callback: (response: GoogleCredentialResponse) => void
    auto_select?: boolean
    cancel_on_tap_outside?: boolean
    context?: 'signin' | 'signup' | 'use'
  }) => void
  renderButton: (
    parent: HTMLElement,
    options: {
      theme?: 'outline' | 'filled_blue' | 'filled_black'
      size?: 'large' | 'medium' | 'small'
      type?: 'standard' | 'icon'
      shape?: 'rectangular' | 'pill' | 'circle' | 'square'
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
      logo_alignment?: 'left' | 'center'
      width?: number | string
    },
  ) => void
  prompt: () => void
  disableAutoSelect: () => void
  cancel: () => void
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId
      }
    }
  }
}

export const AUTH_STORAGE_KEY = 'drift-auth-user'
export const GOOGLE_CLIENT_ID = ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '').trim()
export const isGoogleConfigured = GOOGLE_CLIENT_ID.length > 0

interface JwtPayload {
  sub?: string
  name?: string
  given_name?: string
  email?: string
  picture?: string
  exp?: number
}

/** Safely decodes a Google ID token JWT payload with proper UTF-8 handling. */
export function decodeJwtPayload(token: string): JwtPayload | null {
  try {
    const parts = token.split('.')
    if (parts.length < 2) return null
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0))
    const json = new TextDecoder().decode(bytes)
    const parsed = JSON.parse(json) as JwtPayload
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export function readStoredAuthUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AuthUser> | null
    if (!parsed || typeof parsed.sub !== 'string' || !parsed.sub.trim()) return null
    if (parsed.provider !== 'google' && parsed.provider !== 'email-local' && parsed.provider !== 'guest') return null
    return {
      sub: parsed.sub,
      name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name : 'Drift User',
      email: typeof parsed.email === 'string' ? parsed.email : '',
      picture: typeof parsed.picture === 'string' ? parsed.picture : undefined,
      provider: parsed.provider,
      verified: parsed.provider === 'google' && parsed.verified === true,
      credential: typeof parsed.credential === 'string' ? parsed.credential : undefined,
      signedInAt: typeof parsed.signedInAt === 'number' ? parsed.signedInAt : Date.now(),
    }
  } catch {
    return null
  }
}

function writeStoredAuthUser(user: AuthUser | null): void {
  try {
    if (!user) {
      localStorage.removeItem(AUTH_STORAGE_KEY)
    } else {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user))
    }
  } catch {
    /* private browsing */
  }
}

function deriveNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? 'Founder'
  const cleaned = local.replace(/[._+-]+/g, ' ').trim()
  if (!cleaned) return 'Founder'
  return cleaned
    .split(/\s+/)
    .slice(0, 2)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

function waitForGsi(timeoutMs = 8000): Promise<GoogleAccountsId | null> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id)
  return new Promise(resolve => {
    const start = Date.now()
    const timer = window.setInterval(() => {
      if (window.google?.accounts?.id) {
        window.clearInterval(timer)
        resolve(window.google.accounts.id)
      } else if (Date.now() - start >= timeoutMs) {
        window.clearInterval(timer)
        resolve(null)
      }
    }, 100)
  })
}

async function verifyCredentialWithBackend(credential: string): Promise<{ verified: boolean; user?: { id: string; email: string; name: string; picture?: string } }> {
  const rawBase = import.meta.env.VITE_API_URL as string | undefined
  const base = rawBase ? rawBase.replace(/\/+$/, '') : ''
  const forceOffline = import.meta.env.VITE_OFFLINE_MODE === 'true'
  if (forceOffline) return { verified: false }
  try {
    const res = await fetch(`${base}/api/auth/google`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return { verified: false }
    const data = (await res.json()) as { verified?: boolean; user?: { id: string; email: string; name: string; picture?: string } }
    return { verified: Boolean(data.verified), user: data.user }
  } catch {
    return { verified: false }
  }
}

interface AuthContextValue {
  user: AuthUser | null
  googleConfigured: boolean
  googleReady: boolean
  signInWithGoogleCredential: (credential: string) => Promise<AuthUser | null>
  signInWithLocalEmail: (email: string) => AuthUser
  signInAsGuest: () => AuthUser
  signOut: () => void
  renderGoogleButton: (element: HTMLElement | null, options?: { theme?: 'outline' | 'filled_black'; width?: number }) => void
  googleError: string | null
  clearGoogleError: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(readStoredAuthUser)
  const [googleReady, setGoogleReady] = useState(false)
  const [googleError, setGoogleError] = useState<string | null>(null)

  const persistUser = useCallback((next: AuthUser | null) => {
    writeStoredAuthUser(next)
    setUser(next)
  }, [])

  const signInWithGoogleCredential = useCallback(
    async (credential: string): Promise<AuthUser | null> => {
      setGoogleError(null)
      const payload = decodeJwtPayload(credential)
      if (!payload?.sub) {
        setGoogleError('Google returned an unreadable credential. Please try again.')
        return null
      }

      // Immediately store the real Google Identity Services profile (backend verification pending)
      const initialUser: AuthUser = {
        sub: payload.sub,
        name: payload.name || payload.given_name || (payload.email ? deriveNameFromEmail(payload.email) : 'Google User'),
        email: payload.email || '',
        picture: payload.picture,
        provider: 'google',
        verified: false,
        credential,
        signedInAt: Date.now(),
      }
      persistUser(initialUser)

      // Opportunistically verify against POST /api/auth/google when backend is configured
      const check = await verifyCredentialWithBackend(credential)
      if (check.verified) {
        const verifiedUser: AuthUser = {
          ...initialUser,
          sub: check.user?.id || initialUser.sub,
          email: check.user?.email || initialUser.email,
          name: check.user?.name || initialUser.name,
          picture: check.user?.picture || initialUser.picture,
          verified: true,
        }
        persistUser(verifiedUser)
        return verifiedUser
      }
      return initialUser
    },
    [persistUser],
  )

  const signInWithLocalEmail = useCallback(
    (rawEmail: string): AuthUser => {
      const email = rawEmail.trim().toLowerCase()
      const localUser: AuthUser = {
        sub: `local:${email}`,
        name: deriveNameFromEmail(email),
        email,
        provider: 'email-local',
        verified: false,
        signedInAt: Date.now(),
      }
      persistUser(localUser)
      return localUser
    },
    [persistUser],
  )

  const signInAsGuest = useCallback((): AuthUser => {
    const guestUser: AuthUser = {
      sub: 'guest',
      name: 'Guest',
      email: '',
      provider: 'guest',
      verified: false,
      signedInAt: Date.now(),
    }
    persistUser(guestUser)
    return guestUser
  }, [persistUser])

  const signOut = useCallback(() => {
    persistUser(null)
    try {
      window.google?.accounts?.id?.disableAutoSelect()
    } catch {
      /* ignore if GSI not initialized */
    }
  }, [persistUser])

  useEffect(() => {
    if (!isGoogleConfigured) return
    let active = true
    void waitForGsi().then(gsi => {
      if (!active || !gsi) return
      try {
        gsi.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: response => {
            if (response?.credential) {
              void signInWithGoogleCredential(response.credential)
            }
          },
          auto_select: false,
          cancel_on_tap_outside: true,
          context: 'signin',
        })
        setGoogleReady(true)
      } catch (err) {
        console.warn('Google Identity Services init failed:', err)
        setGoogleError('Could not initialize Google Sign-In. Check your VITE_GOOGLE_CLIENT_ID.')
      }
    })
    return () => {
      active = false
    }
  }, [signInWithGoogleCredential])

  const renderGoogleButton = useCallback(
    (element: HTMLElement | null, options?: { theme?: 'outline' | 'filled_black'; width?: number }) => {
      if (!element || !isGoogleConfigured || !googleReady || !window.google?.accounts?.id) return
      try {
        element.innerHTML = ''
        window.google.accounts.id.renderButton(element, {
          theme: options?.theme ?? 'outline',
          size: 'large',
          type: 'standard',
          shape: 'rectangular',
          text: 'continue_with',
          logo_alignment: 'left',
          width: options?.width ?? 360,
        })
      } catch (err) {
        console.warn('Could not render Google button:', err)
      }
    },
    [googleReady],
  )

  const clearGoogleError = useCallback(() => setGoogleError(null), [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      googleConfigured: isGoogleConfigured,
      googleReady,
      signInWithGoogleCredential,
      signInWithLocalEmail,
      signInAsGuest,
      signOut,
      renderGoogleButton,
      googleError,
      clearGoogleError,
    }),
    [user, googleReady, signInWithGoogleCredential, signInWithLocalEmail, signInAsGuest, signOut, renderGoogleButton, googleError, clearGoogleError],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

export function userInitials(user: AuthUser): string {
  const source = user.name.trim() || user.email.trim() || 'D'
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

export function UserAvatar({ user, size = 24 }: { user: AuthUser; size?: number }) {
  const [imgFailed, setImgFailed] = useState(false)
  if (user.picture && !imgFailed) {
    return (
      <img
        src={user.picture}
        alt={user.name}
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="shrink-0 rounded-full border border-line object-cover"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full border border-rail bg-surface-2 font-mono text-[11px] font-medium text-ink"
      style={{ width: size, height: size }}
    >
      {userInitials(user)}
    </span>
  )
}
