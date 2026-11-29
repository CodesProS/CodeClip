// Browser-only accounts. There is no server, so accounts and the login
// session live in this browser's localStorage. Passwords are never stored:
// only a salted PBKDF2 hash, which is checked again at login.

export const USERS_KEY = "codeclip.users";
export const SESSION_KEY = "codeclip.session";
export const MIN_PASSWORD_LENGTH = 8;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function browserStorage() {
  return globalThis.localStorage;
}

function readJSON(storage, key, fallback) {
  try {
    const value = JSON.parse(storage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function toHex(bytes) {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashPassword(password, salt) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: encoder.encode(salt),
      iterations: 100000,
    },
    key,
    256,
  );
  return toHex(bits);
}

export function loadUsers(storage = browserStorage()) {
  const users = readJSON(storage, USERS_KEY, []);
  return Array.isArray(users) ? users : [];
}

function findUser(users, email) {
  const wanted = email.trim().toLowerCase();
  return users.find((user) => user.email === wanted);
}

function startSession(user, storage) {
  const session = { userId: user.id, name: user.name, email: user.email };
  storage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

export async function registerUser(
  { name, email, password, confirm },
  storage = browserStorage(),
) {
  if (!name.trim()) throw new Error("Enter your name.");
  if (!EMAIL_PATTERN.test(email.trim()))
    throw new Error("Enter a valid email address.");
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new Error(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    );
  if (password !== confirm) throw new Error("Passwords do not match.");

  const users = loadUsers(storage);
  if (findUser(users, email))
    throw new Error("An account with this email already exists. Log in instead.");

  const salt = crypto.randomUUID();
  const user = {
    id: crypto.randomUUID(),
    name: name.trim(),
    email: email.trim().toLowerCase(),
    salt,
    passwordHash: await hashPassword(password, salt),
    createdAt: Date.now(),
  };
  try {
    storage.setItem(USERS_KEY, JSON.stringify([...users, user]));
  } catch {
    throw new Error("This browser could not save your account.");
  }
  return startSession(user, storage);
}

export async function loginUser({ email, password }, storage = browserStorage()) {
  const user = findUser(loadUsers(storage), email);
  // Same message either way, so the form doesn't reveal which emails exist.
  const failed = new Error("Incorrect email or password.");
  if (!user) throw failed;
  if ((await hashPassword(password, user.salt)) !== user.passwordHash)
    throw failed;
  return startSession(user, storage);
}

// Returns the logged-in user, or null if the session is missing or its
// account no longer exists.
export function loadSession(storage = browserStorage()) {
  try {
    const session = readJSON(storage, SESSION_KEY, null);
    const user = session && loadUsers(storage).find((item) => item.id === session.userId);
    return user ? { userId: user.id, name: user.name, email: user.email } : null;
  } catch {
    return null;
  }
}

export function logout(storage = browserStorage()) {
  try {
    storage.removeItem(SESSION_KEY);
  } catch {
    // Nothing to clear.
  }
}
