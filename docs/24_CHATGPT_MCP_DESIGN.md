# ChatGPT MCP architecture

The portal exposes a custom MCP endpoint for its active admin and student accounts. It uses existing profiles, RLS, RPCs and business rules; it does not expose generic SQL or the service-role key to clients. Admin and student tools are explicitly registered by role. The initial implementation covers selected portal workflows, not every portal feature. Read and write access use the signed-in user's existing role, as requested by the owner.

ChatGPT connects using OAuth authorization code with S256 PKCE and consent against the existing portal session. Public access tokens are short-lived, scoped to `portal`, and bound to `/api/mcp` and the client. Client registrations allow only ChatGPT callbacks and are rate limited. Refresh tokens can be revoked. The MCP endpoint rechecks the active portal profile before granting tools.

The MCP bearer is never forwarded to Supabase. After verification, the server creates a separate 60-second token for an internal issuer with a separate signing key, preserving the verified portal subject and the `authenticated` database role. Supabase must trust only the internal issuer, never the public OAuth issuer. Existing RLS applies to each database request; the server-side storage adapter alone uses the service role to manage encrypted OAuth artifacts.

`MCP_ENABLED` defaults off. While disabled, the public MCP and OAuth endpoints return 404; the internal issuer discovery and public JWKS remain available to register trust. No signing private keys, storage keys, bearer tokens or session cookies may be returned to clients or logged.

## Release checks

Test OAuth discovery and PKCE, consent and account switching, resource/client/scope validation, refresh and revocation, encrypted artifact storage and role separation. Verify the internal issuer discovery and JWKS on the deployed domain; register only that issuer in Supabase third-party auth. Before enabling MCP, verify real student and admin identities against live RLS using the internal issuer, including rejection of the public MCP bearer by Supabase. Validate expected tools and writes, and verify ChatGPT connection after activation. Scope is limited to implemented tools; extend through explicit tools and existing authorization rules.
