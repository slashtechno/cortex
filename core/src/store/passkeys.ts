// Passkey rows: a credential's public key and signature counter, the address it works on, and the owner's label.
import type { Database } from "bun:sqlite";
import { newId } from "./db.ts";

export type Passkey = {
  id: string;
  credentialId: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
  transports: string[];
  name: string;
  rpId: string;
  createdAt: number;
  lastUsedAt: number | null;
};

type Row = { id: string; credential_id: string; public_key: Uint8Array; counter: number; transports: string; name: string; rp_id: string; created_at: number; last_used_at: number | null };

const SELECT = "SELECT id, credential_id, public_key, counter, transports, name, rp_id, created_at, last_used_at FROM passkeys";
const fromRow = (r: Row): Passkey => ({
  id: r.id,
  credentialId: r.credential_id,
  publicKey: new Uint8Array(r.public_key),
  counter: r.counter,
  transports: JSON.parse(r.transports),
  name: r.name,
  rpId: r.rp_id,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

export function createPasskeyRows(db: Database, now: () => number) {
  return {
    addPasskey(p: { credentialId: string; publicKey: Uint8Array; counter: number; transports: string[]; name: string; rpId: string }): string {
      const id = newId("k");
      db.run("INSERT INTO passkeys (id, home_id, credential_id, public_key, counter, transports, name, rp_id, created_at) VALUES (?, 'home', ?, ?, ?, ?, ?, ?, ?)", [
        id,
        p.credentialId,
        p.publicKey,
        p.counter,
        JSON.stringify(p.transports),
        p.name,
        p.rpId,
        now(),
      ]);
      return id;
    },

    /** Newest first; only those for `rpId` when given. */
    passkeys(rpId?: string): Passkey[] {
      const rows = rpId ? db.query<Row, [string]>(`${SELECT} WHERE rp_id = ? ORDER BY created_at DESC`).all(rpId) : db.query<Row, []>(`${SELECT} ORDER BY created_at DESC`).all();
      return rows.map(fromRow);
    },

    passkeyByCredential(credentialId: string): Passkey | null {
      const r = db.query<Row, [string]>(`${SELECT} WHERE credential_id = ?`).get(credentialId);
      return r ? fromRow(r) : null;
    },

    usePasskey(id: string, counter: number) {
      db.run("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?", [counter, now(), id]);
    },

    /** False when there is no such passkey. */
    renamePasskey(id: string, name: string): boolean {
      return db.run("UPDATE passkeys SET name = ? WHERE id = ?", [name, id]).changes > 0;
    },

    deletePasskey(id: string): boolean {
      return db.run("DELETE FROM passkeys WHERE id = ?", [id]).changes > 0;
    },

    /** Returns how many were removed. */
    deletePasskeys(): number {
      return db.run("DELETE FROM passkeys").changes;
    },
  };
}
