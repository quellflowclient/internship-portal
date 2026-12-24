-- Storage for the portal's own OAuth provider adapter. Authenticated users,
-- including portal admins, cannot query this table through the Data API.
-- The server must store authenticated encrypted payloads and keyed digests;
-- never place access tokens, refresh tokens, codes, or secrets in clear text.
create table public.mcp_oauth_artifacts (
  model text not null check (char_length(model) between 1 and 80),
  id_digest text not null check (id_digest ~ '^[0-9a-f]{64}$'),
  payload_ciphertext text not null check (char_length(payload_ciphertext) between 32 and 131072),
  grant_digest text check (grant_digest is null or grant_digest ~ '^[0-9a-f]{64}$'),
  uid_digest text check (uid_digest is null or uid_digest ~ '^[0-9a-f]{64}$'),
  user_code_digest text check (user_code_digest is null or user_code_digest ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (model, id_digest)
);

create index mcp_oauth_artifacts_grant_idx on public.mcp_oauth_artifacts (grant_digest) where grant_digest is not null;
create unique index mcp_oauth_artifacts_uid_idx on public.mcp_oauth_artifacts (model, uid_digest) where uid_digest is not null;
create unique index mcp_oauth_artifacts_user_code_idx on public.mcp_oauth_artifacts (model, user_code_digest) where user_code_digest is not null;
create index mcp_oauth_artifacts_expiry_idx on public.mcp_oauth_artifacts (expires_at) where expires_at is not null;
create index mcp_oauth_clients_created_idx on public.mcp_oauth_artifacts (created_at) where model = 'Client';

alter table public.mcp_oauth_artifacts enable row level security;
revoke all on table public.mcp_oauth_artifacts from public, anon, authenticated;
grant select, insert, update, delete on table public.mcp_oauth_artifacts to service_role;

-- Keep an already-consumed token consumed on upsert; only expired replay
-- detection keys may be reused. This is security invoker, not definer.
create function public.mcp_oauth_artifact_upsert(
  p_model text, p_id_digest text, p_ciphertext text, p_grant_digest text,
  p_uid_digest text, p_user_code_digest text, p_expires_at timestamptz
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  -- Dynamic registration is public. Bound writes across all serverless instances
  -- in one transaction; updates to an existing client are not registrations.
  if p_model = 'Client' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('portal_mcp_client_registration'));
    if not exists (select 1 from public.mcp_oauth_artifacts where model = p_model and id_digest = p_id_digest)
       and (select count(*) from public.mcp_oauth_artifacts where model = 'Client' and created_at > now() - interval '10 minutes') >= 20 then
      raise exception 'OAuth client registration temporarily limited' using errcode = 'P0001';
    end if;
  end if;
  insert into public.mcp_oauth_artifacts as stored
    (model,id_digest,payload_ciphertext,grant_digest,uid_digest,user_code_digest,expires_at)
  values (p_model,p_id_digest,p_ciphertext,p_grant_digest,p_uid_digest,p_user_code_digest,p_expires_at)
  on conflict (model,id_digest) do update set
    payload_ciphertext = excluded.payload_ciphertext,
    grant_digest = excluded.grant_digest,
    uid_digest = excluded.uid_digest,
    user_code_digest = excluded.user_code_digest,
    expires_at = excluded.expires_at,
    updated_at = now()
  where p_model <> 'ReplayDetection' or stored.expires_at <= now();
  if not found then raise exception 'OAuth replay detected' using errcode = '23505'; end if;
end $$;

revoke all on function public.mcp_oauth_artifact_upsert(text,text,text,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.mcp_oauth_artifact_upsert(text,text,text,text,text,text,timestamptz) to service_role;

comment on table public.mcp_oauth_artifacts is 'Encrypted server-only state for the portal OAuth provider; no ordinary user or administrator has direct access.';
