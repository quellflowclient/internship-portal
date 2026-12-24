import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, createDb, createUser, setRole } from "./harness";

let db: PGlite;
let admin: string;
let student: string;
const hash = (c: string) => c.repeat(64);

beforeAll(async () => {
  db = await createDb();
  admin = await createUser(db, "mcp-admin@example.test");
  student = await createUser(db, "mcp-student@example.test");
  await setRole(db, admin, "admin", true, true);
  await setRole(db, student, "student");
});

describe("MCP OAuth server-only encrypted state", () => {
  it("rejects direct reads and writes from anonymous, student, and owner accounts", async () => {
    for (const user of [null, student, admin]) {
      await expect(asUser(db, user, () => db.query("select * from public.mcp_oauth_artifacts"))).rejects.toThrow(/permission denied/i);
      await expect(asUser(db, user, () => db.query("delete from public.mcp_oauth_artifacts"))).rejects.toThrow(/permission denied/i);
    }
  });

  it("allows service-role storage and grant indexing without exposing plaintext identifiers", async () => {
    await asService(db, () => db.query(`insert into public.mcp_oauth_artifacts (model,id_digest,payload_ciphertext,grant_digest,uid_digest)
      values ('AuthorizationCode',$1,repeat('ciphertext',4),$2,$3)`, [hash("a"), hash("b"), hash("c")]));
    const found = await asService(db, () => db.query<{ n: number }>("select count(*)::int as n from public.mcp_oauth_artifacts where grant_digest=$1", [hash("b")]));
    expect(found.rows[0].n).toBe(1);
  });

  it("rejects unprotected identifiers and short payloads", async () => {
    await expect(asService(db, () => db.query(`insert into public.mcp_oauth_artifacts (model,id_digest,payload_ciphertext)
      values ('Session','clear-token',repeat('ciphertext',4))`))).rejects.toThrow(/check constraint/i);
    await expect(asService(db, () => db.query(`insert into public.mcp_oauth_artifacts (model,id_digest,payload_ciphertext)
      values ('Session',$1,'short')`, [hash("d")]))).rejects.toThrow(/check constraint/i);
  });

  it("does not reset a consumed authorization code during an upsert", async () => {
    await asService(db, () => db.query("update public.mcp_oauth_artifacts set consumed_at=now() where model='AuthorizationCode' and id_digest=$1", [hash("a")]));
    await asService(db, () => db.query("select public.mcp_oauth_artifact_upsert('AuthorizationCode',$1,$2,$3,$4,null,null)", [hash("a"), "ciphertext".repeat(4), hash("b"), hash("c")]));
    const result = await asService(db, () => db.query<{ consumed: boolean }>("select consumed_at is not null as consumed from public.mcp_oauth_artifacts where model='AuthorizationCode' and id_digest=$1", [hash("a")]));
    expect(result.rows[0].consumed).toBe(true);
  });

  it("rejects reuse of an unexpired replay-detection identifier", async () => {
    const sql = "select public.mcp_oauth_artifact_upsert('ReplayDetection',$1,$2,null,null,null,now()+interval '1 hour')";
    await asService(db, () => db.query(sql, [hash("e"), "ciphertext".repeat(4)]));
    await expect(asService(db, () => db.query(sql, [hash("e"), "ciphertext".repeat(4)]))).rejects.toThrow(/replay detected/i);
  });

  it("limits new client registrations while allowing an existing client update", async () => {
    const sql = "select public.mcp_oauth_artifact_upsert('Client',$1,$2,null,null,null,null)";
    for (let i = 0; i < 20; i++) {
      await asService(db, () => db.query(sql, [i.toString(16).padStart(64, "0"), "ciphertext".repeat(4)]));
    }
    await expect(asService(db, () => db.query(sql, ["1".repeat(64), "ciphertext".repeat(4)]))).rejects.toThrow(/registration temporarily limited/i);
    await expect(asService(db, () => db.query(sql, ["0".repeat(64), "ciphertext".repeat(4)]))).resolves.toBeDefined();
  });
});
