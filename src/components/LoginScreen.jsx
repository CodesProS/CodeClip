import { useState } from "react";
import { loginUser, MIN_PASSWORD_LENGTH, registerUser } from "../lib/auth";

const EMPTY_FORM = { name: "", email: "", password: "", confirm: "" };

export default function LoginScreen({ onLogin }) {
  const [mode, setMode] = useState("login"); // "login" | "register"
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const registering = mode === "register";

  function update(field) {
    return (event) => {
      setForm((current) => ({ ...current, [field]: event.target.value }));
      setError("");
    };
  }

  function switchMode(next) {
    setMode(next);
    setForm((current) => ({ ...EMPTY_FORM, email: current.email }));
    setError("");
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const session = registering
        ? await registerUser(form)
        : await loginUser(form);
      onLogin(session);
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
    }
  }

  return (
    <main id="main" tabIndex={-1} className="login">
      <section className="login__card" aria-labelledby="login-title">
        <div className="brand login__brand">
          <span className="brand__mark" aria-hidden="true">
            &lt;/&gt;
          </span>
          <strong>CodeClip</strong>
        </div>
        <h1 id="login-title">{registering ? "Create account" : "Log in"}</h1>
        <p className="login__subtitle">
          {registering
            ? "Register to start turning tutorials into editable code."
            : "Welcome back. Log in to see your projects."}
        </p>
        <form className="stack" onSubmit={submit} noValidate>
          {registering && (
            <label className="field">
              Name
              <input
                autoComplete="name"
                autoFocus
                value={form.name}
                onChange={update("name")}
              />
            </label>
          )}
          <label className="field">
            Email
            <input
              type="email"
              autoComplete="email"
              autoFocus={!registering}
              value={form.email}
              onChange={update("email")}
              placeholder="you@wisc.edu"
            />
          </label>
          <label className="field">
            Password
            <input
              type="password"
              autoComplete={registering ? "new-password" : "current-password"}
              value={form.password}
              onChange={update("password")}
            />
          </label>
          {registering && (
            <label className="field">
              Confirm password
              <input
                type="password"
                autoComplete="new-password"
                value={form.confirm}
                onChange={update("confirm")}
              />
            </label>
          )}
          {registering && (
            <p className="hint">
              Use at least {MIN_PASSWORD_LENGTH} characters.
            </p>
          )}
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button
            className="button button--primary login__submit"
            type="submit"
            disabled={busy}
          >
            {busy ? "Please wait…" : registering ? "Create account" : "Log in"}
          </button>
        </form>
        <p className="login__switch">
          {registering ? "Already have an account?" : "New to CodeClip?"}{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => switchMode(registering ? "login" : "register")}
          >
            {registering ? "Log in" : "Create an account"}
          </button>
        </p>
        <p className="hint login__note">
          Accounts are saved in this browser only. Your password is stored as a
          secure hash, never as plain text.
        </p>
      </section>
    </main>
  );
}
