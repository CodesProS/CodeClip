import test from "node:test";
import assert from "node:assert/strict";
import {
  loadSession,
  loadUsers,
  loginUser,
  logout,
  registerUser,
} from "../src/lib/auth.js";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

const ada = {
  name: "Ada",
  email: "Ada@Wisc.edu",
  password: "correct horse",
  confirm: "correct horse",
};

test("registering stores a hash, never the password, and starts a session", async () => {
  const storage = memoryStorage();
  const session = await registerUser(ada, storage);
  assert.equal(session.email, "ada@wisc.edu");
  const [user] = loadUsers(storage);
  assert.equal(user.passwordHash.length, 64);
  assert.ok(!JSON.stringify(user).includes(ada.password));
  assert.deepEqual(loadSession(storage), session);
});

test("only registered accounts with the right password can log in", async () => {
  const storage = memoryStorage();
  await registerUser(ada, storage);
  logout(storage);
  assert.equal(loadSession(storage), null);
  await assert.rejects(
    loginUser({ email: "nobody@wisc.edu", password: "correct horse" }, storage),
    /Incorrect email or password/,
  );
  await assert.rejects(
    loginUser({ email: "ada@wisc.edu", password: "wrong password" }, storage),
    /Incorrect email or password/,
  );
  const session = await loginUser(
    { email: " ADA@wisc.edu ", password: "correct horse" },
    storage,
  );
  assert.equal(session.name, "Ada");
});

test("registration rejects duplicates and weak or mismatched passwords", async () => {
  const storage = memoryStorage();
  await registerUser(ada, storage);
  await assert.rejects(registerUser(ada, storage), /already exists/);
  await assert.rejects(
    registerUser({ ...ada, email: "sam@wisc.edu", password: "short", confirm: "short" }, storage),
    /at least 8/,
  );
  await assert.rejects(
    registerUser({ ...ada, email: "sam@wisc.edu", confirm: "different!" }, storage),
    /do not match/,
  );
  assert.equal(loadUsers(storage).length, 1);
});

test("a session for a deleted account is not accepted", async () => {
  const storage = memoryStorage();
  await registerUser(ada, storage);
  storage.setItem("codeclip.users", "[]");
  assert.equal(loadSession(storage), null);
});

test("each account loads only its own projects", async () => {
  const { loadProjects, projectsKey } = await import("../src/lib/storage.js");
  const storage = memoryStorage();
  const mine = loadProjects(storage, projectsKey("ada")).projects;
  mine[0].name = "Ada's notes";
  storage.setItem(projectsKey("ada"), JSON.stringify({ version: 2, projects: mine }));
  const theirs = loadProjects(storage, projectsKey("sam")).projects;
  assert.ok(theirs.every((project) => project.name !== "Ada's notes"));
  assert.equal(loadProjects(storage, projectsKey("ada")).projects[0].name, "Ada's notes");
});

test("projects saved before accounts go to the first account only", async () => {
  const { loadProjects, projectsKey, clearUnclaimedProjects, STORAGE_KEY } =
    await import("../src/lib/storage.js");
  const storage = memoryStorage();
  const old = loadProjects(storage).projects;
  old[0].name = "Old shared work";
  storage.setItem(STORAGE_KEY, JSON.stringify({ version: 2, projects: old }));
  const first = loadProjects(storage, projectsKey("ada"));
  assert.equal(first.adoptedUnclaimed, true);
  assert.equal(first.projects[0].name, "Old shared work");
  clearUnclaimedProjects(storage);
  const second = loadProjects(storage, projectsKey("sam"));
  assert.equal(second.adoptedUnclaimed, false);
  assert.notEqual(second.projects[0].name, "Old shared work");
});
