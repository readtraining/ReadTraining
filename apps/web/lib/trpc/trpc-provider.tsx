'use client'

import { useState } from 'react'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { httpBatchLink, loggerLink } from '@trpc/client'
import SuperJSON from 'superjson'

import { API_URL, authHeaders } from './auth'
import { api } from './react'

// A refusal or a bad request (4xx: not signed in, not allowed, not found) gives the same answer every time, and each refusal
// is written to the activity log, so only network and server errors are tried again (React Query's usual 3 times).
const retryUnlessRefused = (failures: number, error: unknown) => {
  const status = (error as { data?: { httpStatus?: number } } | null)?.data?.httpStatus
  return !(status && status >= 400 && status < 500) && failures < 3
}

export function TRPCProvider({ children }: { children: React.ReactNode }) {
  // networkMode 'always' (the journeys round, G2): with the browser offline a request fails at once with a network error, so every page's
  // own error state shows (the default, 'online', pauses it: not loading, no error and no data, and pages read nothing)
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: retryUnlessRefused, networkMode: 'always' }, mutations: { networkMode: 'always' } } }))
  const [trpcClient] = useState(() =>
    api.createClient({
      links: [
        loggerLink({ enabled: () => process.env.NODE_ENV === 'development' }),
        httpBatchLink({
          url: `${API_URL}/api/trpc`,
          // the API refuses a request with more than 20 calls in it (apps/api/src/index.mts MAX_BATCH)
          maxItems: 20,
          transformer: SuperJSON,
          headers: authHeaders,
        }),
      ],
    }),
  )

  return (
    <api.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </api.Provider>
  )
}
