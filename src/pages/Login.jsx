import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import Footer from '../components/Footer';
import { requestLoginCode, verifyLoginCode } from '../utils/loginCode';

// Remembered between app launches: iOS may reload the home-screen app while
// the client switches to Mail to read the code.
const PENDING_KEY = 'remember_login_pending';
const PENDING_MS = 10 * 60 * 1000;

function loadPending() {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    return p && Date.now() - p.at < PENDING_MS ? p.email : '';
  } catch {
    return '';
  }
}

export default function Login() {
  const pendingEmail = loadPending();
  const [step, setStep] = useState(pendingEmail ? 'code' : 'email');
  const [email, setEmail] = useState(pendingEmail);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const { login, user } = useAuth();
  const navigate = useNavigate();

  // Redirect when user is set (after successful login or existing session)
  useEffect(() => {
    if (user) {
      localStorage.removeItem(PENDING_KEY);
      navigate(user.role === 'coach' ? '/coach' : '/dashboard', { replace: true });
    }
  }, [user, navigate]);

  const sendCode = async (address) => {
    await requestLoginCode(address);
    localStorage.setItem(PENDING_KEY, JSON.stringify({ email: address, at: Date.now() }));
    setStep('code');
    setCode('');
  };

  const handleEmail = async (e) => {
    e.preventDefault();
    const value = email.trim();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      if (value.includes('@')) {
        setEmail(value.toLowerCase());
        await sendCode(value.toLowerCase());
      } else {
        // Coach (and older test accounts): personal code, as before.
        await login(value);
      }
    } catch (err) {
      setError(value.includes('@') ? err.message : 'Invalid code. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCode = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      await verifyLoginCode(email.trim().toLowerCase(), code.trim());
      // Navigation happens via useEffect when user state updates
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError('');
    setInfo('');
    setLoading(true);
    try {
      await sendCode(email.trim().toLowerCase());
      setInfo('A new code is on its way.');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const otherEmail = () => {
    localStorage.removeItem(PENDING_KEY);
    setStep('email');
    setCode('');
    setError('');
    setInfo('');
  };

  const inputClass = 'w-full bg-forest-800 border border-forest-600 rounded-xl px-4 py-4 text-warm-white placeholder-earth-700 focus:outline-none focus:border-gold-500 focus:ring-1 focus:ring-gold-500/30 transition-all text-center text-lg';
  const spinner = (label) => (
    <span className="inline-flex items-center gap-2">
      <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
      {label}
    </span>
  );

  return (
    <div className="min-h-dvh flex flex-col bg-forest-900 px-4">
      <div className="flex-1 flex items-center justify-center">
        <div className="w-full max-w-sm animate-fade-in">
          {/* Logo area */}
          <div className="text-center mb-14">
            <div className="w-24 h-24 mx-auto mb-8 rounded-full overflow-hidden animate-pulse-glow border border-gold-500/20">
              <img src="/app-icon.png" alt="Remember" className="w-full h-full object-cover" />
            </div>
            <h1 className="text-5xl tracking-[0.2em] text-warm-white mb-3 gold-shimmer heading-brand">
              Remember
            </h1>
            <p className="text-earth-400 text-sm tracking-wide italic mb-1">
              Remember who you truly are
            </p>
            <p className="text-earth-600 text-xs tracking-widest uppercase mt-3">
              Men's Work · Check-in
            </p>
          </div>

          {/* Login form */}
          {step === 'email' ? (
            <form onSubmit={handleEmail} className="space-y-6">
              <div className="animate-slide-up stagger-1">
                <label className="block text-earth-400 text-xs uppercase tracking-wider mb-2">
                  Your Email
                </label>
                <input
                  type="text"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={inputClass}
                  autoFocus
                />
                <p className="text-earth-600 text-xs text-center mt-2">We'll email you a login code.</p>
              </div>

              {error && (
                <p className="text-red-400 text-sm text-center animate-fade-in">{error}</p>
              )}

              <div className="animate-slide-up stagger-2">
                <button
                  type="submit"
                  disabled={loading || !email.trim()}
                  className="w-full bg-gold-500 hover:bg-gold-400 disabled:opacity-40 text-forest-900 rounded-xl py-4 font-medium transition-all duration-300 hover:shadow-lg hover:shadow-gold-500/20"
                >
                  {loading ? spinner('Sending...') : 'Continue'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCode} className="space-y-6">
              <div className="animate-slide-up stagger-1">
                <label className="block text-earth-400 text-xs uppercase tracking-wider mb-2">
                  Your Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className={`${inputClass} tracking-[0.4em] font-mono`}
                  autoFocus
                />
                <p className="text-earth-500 text-xs text-center mt-2">
                  If <span className="text-earth-300 break-all">{email}</span> is invited, a code is on its way. It is valid for 10 minutes.
                </p>
              </div>

              {error && (
                <p className="text-red-400 text-sm text-center animate-fade-in">{error}</p>
              )}
              {info && !error && (
                <p className="text-earth-300 text-sm text-center animate-fade-in">{info}</p>
              )}

              <div className="animate-slide-up stagger-2 space-y-3">
                <button
                  type="submit"
                  disabled={loading || code.length !== 6}
                  className="w-full bg-gold-500 hover:bg-gold-400 disabled:opacity-40 text-forest-900 rounded-xl py-4 font-medium transition-all duration-300 hover:shadow-lg hover:shadow-gold-500/20"
                >
                  {loading ? spinner('Entering...') : 'Enter'}
                </button>
                <div className="flex justify-between text-xs">
                  <button type="button" onClick={resend} disabled={loading} className="text-gold-500/80 hover:text-gold-400 disabled:opacity-40">
                    Send a new code
                  </button>
                  <button type="button" onClick={otherEmail} disabled={loading} className="text-earth-500 hover:text-earth-300 disabled:opacity-40">
                    Use another email
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>

      <div className="animate-slide-up stagger-3">
        <Footer />
      </div>
    </div>
  );
}
