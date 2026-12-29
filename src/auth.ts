import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { InventoryDatabase } from "./db/database.js";
import { utcNowIso } from "./models.js";

export type UserRole = "admin" | "governor" | "auditor" | "viewer";

export const VALID_ROLES: readonly UserRole[] = [
  "admin",
  "governor",
  "auditor",
  "viewer",
];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (VALID_ROLES as readonly string[]).includes(value);
}

export interface PublicUser {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuthPrincipal {
  user_id: string | null;
  email: string;
  display_name: string;
  role: UserRole;
  auth_source: "local_user" | "env_passcode";
  expires_at: string;
}

export interface LoginResult {
  token: string;
  user: AuthPrincipal;
}

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SCRYPT_KEY_LEN = 64;
const MIN_PASSWORD_LEN = 8;

export class AuthError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(plain, salt, SCRYPT_KEY_LEN).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = scryptSync(plain, salt, SCRYPT_KEY_LEN);
    const expected = Buffer.from(hashHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function constantTimeEquals(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

export class AuthService {
  readonly db: InventoryDatabase;

  constructor(db: InventoryDatabase) {
    this.db = db;
  }

  private getEnvPasscode(): string {
    return (process.env.ADMIN_PASSCODE ?? "").trim();
  }

  envAdminConfigured(): boolean {
    return this.getEnvPasscode().length > 0;
  }

  countActiveAdmins(): number {
    const row = this.db.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1")
      .get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  countUsers(): number {
    const row = this.db.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM users")
      .get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  requiresSetup(): boolean {
    if (this.envAdminConfigured()) {
      return false;
    }
    return this.countActiveAdmins() === 0;
  }

  getStatus(): {
    requires_setup: boolean;
    env_admin_configured: boolean;
    auth_mode: "env_override" | "setup_required" | "local_accounts";
  } {
    const envConfigured = this.envAdminConfigured();
    const setupNeeded = !envConfigured && this.countActiveAdmins() === 0;
    return {
      requires_setup: setupNeeded,
      env_admin_configured: envConfigured,
      auth_mode: envConfigured
        ? "env_override"
        : setupNeeded
          ? "setup_required"
          : "local_accounts",
    };
  }

  private createSession(params: {
    user_id: string | null;
    email: string;
    display_name: string;
    role: UserRole;
    auth_source: "local_user" | "env_passcode";
  }): LoginResult {
    this.pruneExpiredSessions();
    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

    this.db.sqlite
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, email, display_name, role, auth_source, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tokenHash,
        params.user_id,
        params.email,
        params.display_name,
        params.role,
        params.auth_source,
        now.toISOString(),
        expiresAt,
      );

    return {
      token,
      user: {
        user_id: params.user_id,
        email: params.email,
        display_name: params.display_name,
        role: params.role,
        auth_source: params.auth_source,
        expires_at: expiresAt,
      },
    };
  }

  pruneExpiredSessions(): void {
    this.db.sqlite
      .prepare("DELETE FROM sessions WHERE expires_at <= ?")
      .run(utcNowIso());
  }

  setupInitialAdmin(input: {
    email: string;
    display_name?: string;
    password: string;
  }): LoginResult {
    if (this.envAdminConfigured()) {
      throw new AuthError(
        "Workspace admin is managed by ADMIN_PASSCODE environment configuration.",
        409,
      );
    }

    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) {
      throw new AuthError("A valid email address is required.", 422);
    }
    const password = input.password ?? "";
    if (password.length < MIN_PASSWORD_LEN) {
      throw new AuthError(`Password must be at least ${MIN_PASSWORD_LEN} characters.`, 422);
    }
    const displayName = (input.display_name?.trim() || email.split("@")[0] || "Admin").slice(0, 80);

    const userId = randomUUID();
    const now = utcNowIso();
    const passwordHash = hashPassword(password);

    this.db.transaction(() => {
      const existingAdmins = this.db.sqlite
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1")
        .get() as { cnt: number };
      if (Number(existingAdmins?.cnt ?? 0) > 0) {
        throw new AuthError("Initial admin account has already been claimed.", 409);
      }
      this.db.sqlite
        .prepare(
          `INSERT INTO users (id, email, display_name, role, password_hash, is_active, created_at, updated_at)
           VALUES (?, ?, ?, 'admin', ?, 1, ?, ?)`,
        )
        .run(userId, email, displayName, passwordHash, now, now);
    });

    return this.createSession({
      user_id: userId,
      email,
      display_name: displayName,
      role: "admin",
      auth_source: "local_user",
    });
  }

  login(input: { email?: string; password: string }): LoginResult {
    const password = input.password ?? "";
    if (!password) {
      throw new AuthError("Password or passcode is required.", 422);
    }

    const envPasscode = this.getEnvPasscode();
    const emailRaw = (input.email ?? "").trim();

    // Configured environment passcode always overrides claimed fallback admin access
    if (envPasscode && constantTimeEquals(password, envPasscode)) {
      const email = emailRaw && isValidEmail(emailRaw)
        ? normalizeEmail(emailRaw)
        : "admin@workspace.local";
      return this.createSession({
        user_id: null,
        email,
        display_name: "Workspace Admin",
        role: "admin",
        auth_source: "env_passcode",
      });
    }

    if (!emailRaw) {
      throw new AuthError("Email and password are required.", 401);
    }

    const email = normalizeEmail(emailRaw);
    const row = this.db.sqlite
      .prepare(
        `SELECT id, email, display_name, role, password_hash, is_active
         FROM users WHERE email = ?`,
      )
      .get(email) as
      | {
          id: string;
          email: string;
          display_name: string;
          role: UserRole;
          password_hash: string;
          is_active: number;
        }
      | undefined;

    if (!row || !row.is_active) {
      throw new AuthError("Invalid email or password.", 401);
    }

    if (!verifyPassword(password, row.password_hash)) {
      throw new AuthError("Invalid email or password.", 401);
    }

    // If ADMIN_PASSCODE is configured, prevent old local fallback admin password from bypassing it
    if (envPasscode && row.role === "admin") {
      throw new AuthError("Admin sign-in requires the configured ADMIN_PASSCODE.", 401);
    }

    return this.createSession({
      user_id: row.id,
      email: row.email,
      display_name: row.display_name,
      role: row.role,
      auth_source: "local_user",
    });
  }

  verifyToken(rawToken: string): AuthPrincipal | null {
    if (!rawToken || rawToken.length < 16) return null;
    const tokenHash = sha256Hex(rawToken);
    const row = this.db.sqlite
      .prepare(
        `SELECT s.user_id, s.email, s.display_name, s.role, s.auth_source, s.expires_at, u.is_active, u.role AS live_role, u.display_name AS live_name
         FROM sessions s
         LEFT JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as
      | {
          user_id: string | null;
          email: string;
          display_name: string;
          role: UserRole;
          auth_source: "local_user" | "env_passcode";
          expires_at: string;
          is_active: number | null;
          live_role: UserRole | null;
          live_name: string | null;
        }
      | undefined;

    if (!row) return null;
    if (row.expires_at <= utcNowIso()) {
      this.db.sqlite.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      return null;
    }

    if (row.auth_source === "local_user") {
      if (!row.user_id || row.is_active !== 1) {
        this.db.sqlite.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
        return null;
      }
      return {
        user_id: row.user_id,
        email: row.email,
        display_name: row.live_name ?? row.display_name,
        role: row.live_role ?? row.role,
        auth_source: "local_user",
        expires_at: row.expires_at,
      };
    }

    // If ADMIN_PASSCODE was removed after login, invalidate stale env_passcode session
    if (!this.envAdminConfigured()) {
      this.db.sqlite.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      return null;
    }

    return {
      user_id: null,
      email: row.email,
      display_name: row.display_name,
      role: row.role,
      auth_source: "env_passcode",
      expires_at: row.expires_at,
    };
  }

  revokeToken(rawToken: string): void {
    if (!rawToken) return;
    this.db.sqlite
      .prepare("DELETE FROM sessions WHERE token_hash = ?")
      .run(sha256Hex(rawToken));
  }

  listUsers(): PublicUser[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, email, display_name, role, is_active, created_at, updated_at
         FROM users ORDER BY created_at ASC`,
      )
      .all() as Array<{
      id: string;
      email: string;
      display_name: string;
      role: UserRole;
      is_active: number;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      display_name: r.display_name,
      role: r.role,
      is_active: r.is_active === 1,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
  }

  createUser(input: {
    email: string;
    display_name: string;
    role: UserRole;
    password: string;
  }): PublicUser {
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) {
      throw new AuthError("A valid email address is required.", 422);
    }
    if (!isUserRole(input.role)) {
      throw new AuthError(`Invalid role. Expected one of: ${VALID_ROLES.join(", ")}`, 422);
    }
    if (!input.password || input.password.length < MIN_PASSWORD_LEN) {
      throw new AuthError(`Password must be at least ${MIN_PASSWORD_LEN} characters.`, 422);
    }
    const existing = this.db.sqlite
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(email) as { id: string } | undefined;
    if (existing) {
      throw new AuthError("A user with this email already exists.", 409);
    }

    const id = randomUUID();
    const displayName = (input.display_name.trim() || email.split("@")[0]).slice(0, 80);
    const now = utcNowIso();
    const hash = hashPassword(input.password);

    this.db.sqlite
      .prepare(
        `INSERT INTO users (id, email, display_name, role, password_hash, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, email, displayName, input.role, hash, now, now);

    return {
      id,
      email,
      display_name: displayName,
      role: input.role,
      is_active: true,
      created_at: now,
      updated_at: now,
    };
  }

  updateUserRole(userId: string, newRole: UserRole, actingUserId: string | null): PublicUser {
    if (!isUserRole(newRole)) {
      throw new AuthError(`Invalid role. Expected one of: ${VALID_ROLES.join(", ")}`, 422);
    }

    const row = this.db.sqlite
      .prepare(
        "SELECT id, email, display_name, role, is_active, created_at, updated_at FROM users WHERE id = ?",
      )
      .get(userId) as
      | {
          id: string;
          email: string;
          display_name: string;
          role: UserRole;
          is_active: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row) {
      throw new AuthError("User not found.", 404);
    }

    if (actingUserId && actingUserId === userId && newRole !== "admin") {
      throw new AuthError("You cannot remove admin privileges from your own account.", 409);
    }

    if (row.role === "admin" && newRole !== "admin" && !this.envAdminConfigured()) {
      if (this.countActiveAdmins() <= 1) {
        throw new AuthError("At least one active admin account is required.", 409);
      }
    }

    const now = utcNowIso();
    this.db.sqlite
      .prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?")
      .run(newRole, now, userId);

    this.db.sqlite
      .prepare("UPDATE sessions SET role = ? WHERE user_id = ?")
      .run(newRole, userId);

    return {
      id: row.id,
      email: row.email,
      display_name: row.display_name,
      role: newRole,
      is_active: row.is_active === 1,
      created_at: row.created_at,
      updated_at: now,
    };
  }

  deleteUser(userId: string, actingUserId: string | null): boolean {
    const row = this.db.sqlite
      .prepare("SELECT id, role FROM users WHERE id = ?")
      .get(userId) as { id: string; role: UserRole } | undefined;
    if (!row) {
      return false;
    }
    if (actingUserId && actingUserId === userId) {
      throw new AuthError("You cannot delete your own account.", 409);
    }
    if (row.role === "admin" && !this.envAdminConfigured() && this.countActiveAdmins() <= 1) {
      throw new AuthError("Cannot delete the last remaining admin account.", 409);
    }
    const result = this.db.sqlite.prepare("DELETE FROM users WHERE id = ?").run(userId);
    return Number(result.changes) > 0;
  }
}
