import { createTRPCClient, httpLink } from '@trpc/client'
import SuperJSON from 'superjson'

// Type-only import: no API code ends up in the web bundle
import type { AppRouter } from '@readtraining/api'

import { API_URL, authHeaders } from './auth'

// The API outside React (one call, its own request): what a public form's `send` in lib/forms.js uses, as the checkout's does
// (lib/checkout.js startCheckout). Pages use the React client (react.ts) for everything else.
export const apiClient = createTRPCClient<AppRouter>({
  links: [httpLink({ url: `${API_URL}/api/trpc`, transformer: SuperJSON, headers: authHeaders })],
})
