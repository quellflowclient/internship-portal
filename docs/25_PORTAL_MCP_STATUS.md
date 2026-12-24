# MCP operations

The portal MCP feature is disabled unless `MCP_ENABLED=true`. Its encrypted storage migration is `20261224063642_mcp_oauth_artifacts.sql`. Server-only configuration requires `MCP_OAUTH_ISSUER`, `MCP_OAUTH_SIGNING_JWKS`, `MCP_DATABASE_SIGNING_JWK`, `MCP_OAUTH_COOKIE_KEY`, `MCP_OAUTH_STORAGE_KEY`, and `MCP_OAUTH_INDEX_KEY`. Use separate keys for the public and internal issuers; never commit or log them.

For the production portal, the intended public issuer is `https://internship.quellflow.online/api/oauth`. The only issuer that Supabase must trust is `https://internship.quellflow.online/api/mcp-identity`. Verify its HTTPS discovery document and JWKS before registering it in Authentication > Third-Party Auth. Do not register the public issuer. Supabase CLI does not currently support custom third-party OIDC registration.

Set `MCP_ENABLED=true` only after the issuer trust, real-user RLS isolation, and OAuth flow have been verified. A production setting change requires a redeploy. Turn the flag off and redeploy to stop new connections and tool calls; remove the third-party trust if needed, and separately revoke grants/rotate keys as appropriate. Signed access tokens can otherwise remain valid until their short expiry.

No generic database tool, unrestricted SQL, or service-role secret is offered through the MCP interface. The published tool set is deliberately limited and should grow only through reviewed role-appropriate actions and tests.
