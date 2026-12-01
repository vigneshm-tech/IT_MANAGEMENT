import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

/**
 * Sealing for the database passwords an agent needs.
 *
 * The portal is the only place a credential is edited, so it has to be able to
 * hand the password back to the agent that owns it. It is therefore encrypted,
 * not hashed — AES-256-GCM, with the key derived from the portal's own
 * environment (`AGENT_SECRET_KEY`, or `AUTH_SECRET` when nobody set the first).
 *
 * The sealed value is self-describing and versioned: `v1.<iv>.<tag>.<data>`,
 * all base64url. Rotating the environment key makes old values unreadable,
 * which is the correct outcome — re-enter the password rather than discover
 * later that a leaked ciphertext still works.
 */

const VERSION = "v1";
const SALT = "tasktornado.agent.db.v1";

function derivedKey(): Buffer {
  const secret = (process.env.AGENT_SECRET_KEY || process.env.AUTH_SECRET || "").trim();
  if (secret.length < 16) {
    throw new Error(
      "AGENT_SECRET_KEY (or AUTH_SECRET) is not set, so database passwords cannot be sealed.",
    );
  }
  return scryptSync(secret, SALT, 32);
}

export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derivedKey(), iv);
  const sealed = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    sealed.toString("base64url"),
  ].join(".");
}

/** Returns `null` when the value cannot be opened — a wrong key, not a crash. */
export function openSecret(sealed: string): string | null {
  const parts = (sealed || "").split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      derivedKey(),
      Buffer.from(parts[1], "base64url"),
    );
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    const opened = Buffer.concat([
      decipher.update(Buffer.from(parts[3], "base64url")),
      decipher.final(),
    ]);
    return opened.toString("utf8");
  } catch {
    return null;
  }
}

/** Whether this deployment can seal a password at all. */
export function secretsConfigured(): boolean {
  const secret = (process.env.AGENT_SECRET_KEY || process.env.AUTH_SECRET || "").trim();
  return secret.length >= 16;
}
