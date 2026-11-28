import { type FormEvent, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  completeGoogleCallback,
  forgotPassword,
  getAuthProviders,
  getGoogleAuthorizeUrl,
  loginWithEmail,
  resendEmailOtp,
  resetPassword,
  signupWithEmail,
  supabaseCallback,
  verifyEmailOtp,
  type AuthProviders,
} from "../api/authApi";
import { saveAuthToken } from "../api/axios";
import { linkGoogleAccount, linkSupabaseGoogle } from "../api/profileApi";
import { Icon } from "../components/ui/Icon";
import { Notice, requestError } from "../components/ui/Workspace";

type AuthMode = "login" | "signup" | "verify" | "forgot" | "operator";

export function GoogleCallbackPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const supaToken = hashParams.get("access_token");
    const code = params.get("code");
    const state = params.get("state");
    const oauthError = params.get("error") || hashParams.get("error");
    const oauthErrDesc = params.get("error_description") || hashParams.get("error_description");
    if (oauthError) {
      setError(`Google sign-in declined: ${oauthErrDesc || oauthError}`);
      return;
    }

    if (supaToken) {
      const mode = params.get("mode") || sessionStorage.getItem("google_oauth_mode") || "login";
      sessionStorage.removeItem("google_oauth_mode");
      if (mode === "link") {
        linkSupabaseGoogle(supaToken)
          .then(() => {
            onAuthenticated();
            navigate("/portfolio", { replace: true });
          })
          .catch((err) => setError(requestError(err, "Could not link Google account via Supabase.")));
      } else {
        supabaseCallback(supaToken)
          .then((res) => {
            saveAuthToken(res.access_token, true);
            onAuthenticated();
            navigate("/", { replace: true });
          })
          .catch((err) => setError(requestError(err, "Could not complete Supabase Google sign-in.")));
      }
      return;
    }

    if (!code || !state) {
      setError("Missing Google OAuth token or authorization code.");
      return;
    }
    const mode = state.split(":")[0];
    const redirectUri = `${window.location.origin}/auth/google/callback`;
    if (mode === "link") {
      linkGoogleAccount({ code, state, redirect_uri: redirectUri })
        .then(() => {
          onAuthenticated();
          navigate("/portfolio", { replace: true });
        })
        .catch((err) => setError(requestError(err, "Could not link Google account.")));
    } else {
      completeGoogleCallback({ code, state, redirect_uri: redirectUri })
        .then((res) => {
          saveAuthToken(res.access_token, true);
          onAuthenticated();
          navigate("/", { replace: true });
        })
        .catch((err) => setError(requestError(err, "Could not complete Google sign-in.")));
    }
  }, [location.hash, location.search, navigate, onAuthenticated]);

  return (
    <div className="auth-shell">
      <section className="panel auth-card">
        <div className="panel-head">
          <div>
            <h1>{error ? "Google Sign-In Failed" : "Signing in with Google…"}</h1>
            <p>{error ? "Return to sign in and try again." : "Verifying your Google account with Delta Research."}</p>
          </div>
        </div>
        {error ? (
          <div className="stack">
            <Notice kind="error">{error}</Notice>
            <button type="button" onClick={() => navigate("/", { replace: true })}>
              Back to Sign In
            </button>
          </div>
        ) : (
          <div className="skeleton" aria-hidden="true"><i /><i /><i /></div>
        )}
      </section>
    </div>
  );
}

export default function AuthPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [opToken, setOpToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [devOtp, setDevOtp] = useState("");
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [resetStep, setResetStep] = useState<"email" | "confirm">("email");

  useEffect(() => {
    getAuthProviders()
      .then((res) => setProviders(res))
      .catch(() => setProviders(null));
  }, []);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    setDevOtp("");
    try {
      const res = await loginWithEmail({ email, password });
      saveAuthToken(res.access_token, true);
      onAuthenticated();
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status?: number; data?: { needs_verification?: boolean; dev_otp?: string; detail?: string } } };
      if (axiosErr?.response?.status === 403 && axiosErr.response.data?.needs_verification) {
        setMode("verify");
        setInfo("Verify your email with the 6-digit OTP to activate sign-in.");
        if (axiosErr.response.data.dev_otp) setDevOtp(axiosErr.response.data.dev_otp);
      } else {
        setError(requestError(err, "Invalid email or password."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSignup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    setDevOtp("");
    try {
      const res = await signupWithEmail({ name, email, password });
      setMode("verify");
      setInfo(res.message);
      if (res.dev_otp) setDevOtp(res.dev_otp);
    } catch (err) {
      setError(requestError(err, "Could not create your account."));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await verifyEmailOtp({ email, otp });
      saveAuthToken(res.access_token, true);
      onAuthenticated();
    } catch (err) {
      setError(requestError(err, "Invalid or expired OTP code."));
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    setBusy(true);
    setError("");
    setDevOtp("");
    try {
      const res = await resendEmailOtp(email);
      setInfo(res.message || "Sent a fresh 6-digit verification OTP to your email.");
      if (res.dev_otp) setDevOtp(res.dev_otp);
    } catch (err) {
      setError(requestError(err, "Could not resend OTP."));
    } finally {
      setBusy(false);
    }
  }

  async function handleForgot(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    setDevOtp("");
    try {
      if (resetStep === "email") {
        const res = await forgotPassword(email);
        setResetStep("confirm");
        setInfo("Enter the 6-digit reset code sent to your email along with a new password.");
        if (res.dev_otp) setDevOtp(res.dev_otp);
      } else {
        const res = await resetPassword({ email, otp, new_password: newPassword });
        saveAuthToken(res.access_token, true);
        onAuthenticated();
      }
    } catch (err) {
      setError(requestError(err, "Could not reset password."));
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogle() {
    setBusy(true);
    setError("");
    try {
      sessionStorage.setItem("google_oauth_mode", "login");
      const { url } = await getGoogleAuthorizeUrl(`${window.location.origin}/auth/google/callback`, "login");
      window.location.assign(url);
    } catch (err) {
      sessionStorage.removeItem("google_oauth_mode");
      setError(requestError(err, "Google OAuth is not configured yet. Enable Google provider in Supabase Dashboard."));
      setBusy(false);
    }
  }

  function handleOperator(e: FormEvent) {
    e.preventDefault();
    if (!opToken.trim()) return;
    saveAuthToken(opToken.trim(), false);
    onAuthenticated();
  }

  return (
    <div className="auth-shell">
      <section className="panel auth-card">
        <div className="auth-brand">
          <Icon name="brand" width="24" height="24" />
          <div>
            <h1>Delta Research Terminal</h1>
            <p>7-Year BTC Options Backtesting, Automation &amp; Live Delta Portfolio</p>
          </div>
        </div>

        <div className="auth-highlights" aria-label="Platform capabilities">
          <span className="pill">7Y BTC Options Replay</span>
          <span className="pill">1m Portfolio Tracking</span>
          <span className="pill">Supabase Auth &amp; Vault</span>
        </div>

        {(mode === "login" || mode === "signup") && (
          <>
            <div className="mode-tabs auth-tabs" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                className={mode === "login" ? "tab-pill is-active" : "tab-pill"}
                onClick={() => { setMode("login"); setError(""); setInfo(""); setDevOtp(""); }}
              >
                Sign In
              </button>
              <button
                type="button"
                className={mode === "signup" ? "tab-pill is-active" : "tab-pill"}
                onClick={() => { setMode("signup"); setError(""); setInfo(""); setDevOtp(""); }}
              >
                Create Account
              </button>
            </div>

            <button
              type="button"
              className="secondary google-btn"
              disabled={busy}
              onClick={() => void handleGoogle()}
            >
              <span>G</span>
              <span>
                {providers?.enabled
                  ? "Continue with Google"
                  : providers?.supabase_configured
                    ? "Continue with Google (Enable provider in Supabase)"
                    : "Continue with Google (Configure OAuth)"}
              </span>
            </button>

            <div className="auth-divider"><span>or with email</span></div>
          </>
        )}

        {error && <Notice kind="error">{error}</Notice>}
        {info && <Notice kind="info">{info}</Notice>}
        {devOtp && (
          <Notice kind="success">
            SMTP not configured — local development OTP code: <strong>{devOtp}</strong>
          </Notice>
        )}

        {mode === "login" && (
          <form className="form" onSubmit={(e) => void handleLogin(e)}>
            <label>
              Email address
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            <label>
              Password
              <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter password" />
            </label>
            <div className="actions spread">
              <button type="button" className="link" onClick={() => { setMode("forgot"); setResetStep("email"); setError(""); setInfo(""); setDevOtp(""); }}>
                Forgot password?
              </button>
              <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign In"}</button>
            </div>
          </form>
        )}

        {mode === "signup" && (
          <form className="form" onSubmit={(e) => void handleSignup(e)}>
            <label>
              Full name
              <input type="text" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Amit Kumar" />
            </label>
            <label>
              Email address
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            <label>
              Password (min 8 characters)
              <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Create a strong password" />
            </label>
            <div className="actions end">
              <button type="submit" disabled={busy}>{busy ? "Creating account…" : "Sign Up & Send Email OTP"}</button>
            </div>
          </form>
        )}

        {mode === "verify" && (
          <form className="form" onSubmit={(e) => void handleVerify(e)}>
            <p className="hint">Verifying <strong>{email}</strong></p>
            <label>
              6-digit Email OTP
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="123456"
              />
            </label>
            <div className="actions spread">
              <button type="button" className="secondary" disabled={busy} onClick={() => void handleResend()}>
                Resend OTP
              </button>
              <div className="actions">
                <button type="button" className="ghost" onClick={() => setMode("login")}>Back</button>
                <button type="submit" disabled={busy}>{busy ? "Verifying…" : "Verify & Sign In"}</button>
              </div>
            </div>
          </form>
        )}

        {mode === "forgot" && (
          <form className="form" onSubmit={(e) => void handleForgot(e)}>
            <label>
              Email address
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            {resetStep === "confirm" && (
              <>
                <label>
                  6-digit Email OTP
                  <input type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={otp} onChange={(e) => setOtp(e.target.value)} />
                </label>
                <label>
                  New password
                  <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                </label>
              </>
            )}
            <div className="actions spread">
              <button type="button" className="ghost" onClick={() => setMode("login")}>Back to Sign In</button>
              <button type="submit" disabled={busy}>
                {busy ? "Working…" : resetStep === "email" ? "Send Reset OTP" : "Reset Password"}
              </button>
            </div>
          </form>
        )}

        {mode === "operator" && (
          <form className="form" onSubmit={handleOperator}>
            <label>
              Workspace Operator Token (CLI / API_TOKEN)
              <input type="password" required value={opToken} onChange={(e) => setOpToken(e.target.value)} autoComplete="off" />
            </label>
            <div className="actions spread">
              <button type="button" className="ghost" onClick={() => setMode("login")}>Back</button>
              <button type="submit">Activate Operator Session</button>
            </div>
          </form>
        )}

        {mode !== "operator" && (
          <div className="auth-footer">
            <button type="button" className="link" onClick={() => { setMode("operator"); setError(""); setInfo(""); }}>
              <Icon name="lock" width="13" height="13" /> Use Workspace Operator Token directly
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
