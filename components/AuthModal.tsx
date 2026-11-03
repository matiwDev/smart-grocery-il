import React, { useState } from 'react';
import { X } from 'lucide-react';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { supabase } from "@/utils/supabase";
import type { Dictionary } from '@/app/page';

export type AuthMode = 'SIGN_IN' | 'SIGN_UP' | 'NONE';

// For 5xx-class responses, supabase-js's AuthRetryableFetchError is built from
// JSON.stringify()-ing the raw (unparsed) fetch Response object rather than
// its body — which serializes to the literal string "{}", not a real message.
// That was surfacing verbatim in the error box (reported as a mysterious
// "red brackets" panel after sign-up) whenever the auth server hit a
// transient/infra failure (e.g. the confirmation email failing to send).
function rawErrorMessage(err: unknown): string | undefined {
  if (err instanceof Error && err.message.trim() && err.message.trim() !== '{}') {
    return err.message;
  }
  return undefined;
}

function getErrorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code)
    : undefined;
}

type AuthErrorContext = 'sign_in' | 'sign_up' | 'otp';

// Translates raw Supabase auth errors into clear, human copy without leaking
// whether a specific email/password was the wrong part of a sign-in attempt
// (see Bug fix session, Fix 1 — combining those keeps account enumeration
// no easier than before).
function getFriendlyAuthErrorMessage(err: unknown, lang: 'he' | 'en', context: AuthErrorContext): string {
  // The server couldn't send the verification email (e.g. the mail provider refused it).
  // Supabase reports this as a 5xx, which otherwise reads as "check your connection".
  const raw = rawErrorMessage(err) || '';
  if (getErrorCode(err) === 'unexpected_failure' && /email/i.test(raw) || /sending (confirmation|magic link|recovery)? ?email|error sending/i.test(raw)) {
    return lang === 'he'
      ? 'לא הצלחנו לשלוח את אימייל האימות כרגע. זו תקלה אצלנו, לא בחיבור שלכם. נסו שוב מאוחר יותר או פנו למי שהזמין אתכם.'
      : "We couldn't send the verification email right now. That's a problem on our side, not your connection. Please try later or contact whoever invited you.";
  }
  if (isAuthRetryableFetchError(err)) {
    return lang === 'he'
      ? 'משהו השתבש. בדקו את החיבור לאינטרנט ונסו שוב.'
      : 'Something went wrong. Please check your connection and try again.';
  }

  const code = getErrorCode(err);
  const message = rawErrorMessage(err) || '';

  if (context === 'otp' && (code === 'otp_expired' || /expired|invalid/i.test(message))) {
    return lang === 'he'
      ? 'הקוד לא תקין. בדקו אותו ונסו שוב, או בקשו קוד חדש.'
      : "That code didn't work. Please check and try again, or request a new one.";
  }

  if (context === 'sign_in') {
    if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
      return lang === 'he'
        ? 'יש לבדוק את תיבת האימייל שלכם לקבלת קוד אימות.'
        : 'Please check your email for a verification code.';
    }
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
      return lang === 'he'
        ? 'אימייל או סיסמה שגויים. נסו שוב.'
        : 'Incorrect email or password. Please try again.';
    }
  }

  return message || (lang === 'he' ? 'האימות נכשל.' : 'Authentication failed.');
}

  interface AuthModalProps {
    authMode: AuthMode;
    setAuthMode: (mode: AuthMode) => void;
    onAuthSuccess: (nickname: string) => void;
    t: Dictionary;
    lang: 'he' | 'en';
    dismissible?: boolean;
  }

export function AuthModal({ authMode, setAuthMode, onAuthSuccess, t, lang, dismissible = true }: AuthModalProps) {
  const [usernameInput, setUsernameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verificationNotice, setVerificationNotice] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [verificationCode, setVerificationCode] = useState('');

  if (authMode === 'NONE') return null;

  const isDev = process.env.NODE_ENV === 'development';

  const handleDevLogin = async () => {
    setErrorMsg('');
    setIsLoading(true);
    try {
      const res = await fetch('/api/dev/login', { method: 'POST' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Dev login failed');

      if (!supabase) throw new Error('Supabase client not configured');
      const { error } = await supabase.auth.signInWithPassword({
        email: body.email,
        password: body.password,
      });
      if (error) throw error;

      onAuthSuccess(body.nickname);
      setAuthMode('NONE');
    } catch (err: unknown) {
      console.error('Dev login error:', err);
      setErrorMsg(getFriendlyAuthErrorMessage(err, lang, 'sign_in'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setIsLoading(true);
    
    if (supabase) {
      try {
        const { data, error } = emailInput.trim()
          ? await supabase.auth.verifyOtp({
              email: emailInput.trim(),
              token: verificationCode.trim(),
              type: 'signup',
            })
          : await supabase.auth.verifyOtp({
              phone: phoneInput.trim(),
              token: verificationCode.trim(),
              type: 'sms',
            });

        if (error) throw error;

        if (data.session && data.user) {
          // Now that the session is live, auth.uid() satisfies the profiles RLS check
          const { error: profileError } = await supabase.from('profiles').upsert({
            id: data.user.id,
            email: emailInput.trim(),
            nickname: usernameInput.trim(),
            phone_number: phoneInput.trim(),
            avatar_url: 'https://res.cloudinary.com/djcksi74n/image/upload/v1782869112/Avatars_01_u3edkv.png',
          });
          if (profileError) throw profileError;

          onAuthSuccess(usernameInput.trim());
          setAuthMode('NONE');
        }
      } catch (err: unknown) {
        console.error('Verify OTP error:', err);
        setErrorMsg(getFriendlyAuthErrorMessage(err, lang, 'otp'));
      } finally {
        setIsLoading(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setVerificationNotice('');
    setIsLoading(true);

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(emailInput.trim())) {
      setErrorMsg('Please enter a valid email address / אנא הזן כתובת אימייל תקינה');
      setIsLoading(false);
      return;
    }

    if (authMode === 'SIGN_UP') {
      const phoneRegex = /^[0-9+\-\s()]{9,15}$/;
      if (!phoneRegex.test(phoneInput.trim())) {
        setErrorMsg('Please enter a valid phone number / אנא הזן מספר טלפון תקין');
        setIsLoading(false);
        return;
      }
    }

    if (passwordInput.length < 6 || !/[a-zA-Z]/.test(passwordInput) || !/[0-9]/.test(passwordInput)) {
      setErrorMsg('Password must be at least 6 characters with letters and numbers / הסיסמה חייבת להכיל לפחות 6 תווים הכוללים אותיות ומספרים');
      setIsLoading(false);
      return;
    }

    let userProfile = {
      nickname: usernameInput.trim(),
      email: authMode === 'SIGN_UP' ? emailInput.trim() : 'user@example.com',
      phone: authMode === 'SIGN_UP' ? phoneInput.trim() : '050-0000000',
      avatar: 'https://res.cloudinary.com/djcksi74n/image/upload/v1782869112/Avatars_01_u3edkv.png',
      id: '00000000-0000-0000-0000-000000000000'
    };

    if (authMode === 'SIGN_IN') {
       userProfile.email = emailInput.trim();
    }

    if (supabase) {
      try {
        if (authMode === 'SIGN_UP') {
          const { data: authData, error: authError } = await supabase.auth.signUp({
            email: emailInput.trim(),
            password: passwordInput.trim(),
            options: {
              data: {
                phone: phoneInput.trim(),
                nickname: usernameInput.trim()
              }
            }
          });
          
          if (authError) throw authError;

          // Email already registered: Supabase deliberately answers with a
          // normal-looking success (so emails can't be probed), sends NO code,
          // and returns a user with zero identities. Send them to sign in
          // instead of waiting for a code that never arrives.
          if (authData.user && (authData.user.identities?.length ?? 0) === 0) {
            setAuthMode('SIGN_IN');
            setErrorMsg(lang === 'he'
              ? 'האימייל הזה כבר רשום. התחבר עם הסיסמה שלך.'
              : 'This email is already registered. Sign in with your password instead.');
            setIsLoading(false);
            return;
          }

          if (authData.user) {
            userProfile.id = authData.user.id;

            if (!authData.session) {
              // No session yet (email confirmation required) — the profiles RLS check
              // needs auth.uid(), so the profile row is created after OTP verification instead.
              setVerificationNotice(t.verificationNotice || 'Please verify your email to log in');
              setIsVerifying(true);
              setIsLoading(false);
              return;
            }

            // Auto-confirm is enabled and we already have a session — safe to write now.
            const { error: profileError } = await supabase.from('profiles').upsert({
              id: authData.user.id,
              email: emailInput.trim(),
              nickname: usernameInput.trim(),
              phone_number: phoneInput.trim(),
              avatar_url: userProfile.avatar,
            });

            if (profileError) throw profileError;
          }
        } else {
          const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
            email: emailInput.trim(),
            password: passwordInput.trim(),
          });
          
          if (authError) throw authError;

          if (authData.user) {
            userProfile.id = authData.user.id;
            const { data: profile, error: profileError } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', authData.user.id)
              .single();
              
            if (profileError && profileError.code !== 'PGRST116') throw profileError;
            
            if (profile) {
              userProfile = {
                ...userProfile,
                nickname: profile.nickname || userProfile.nickname,
                phone: profile.phone_number || userProfile.phone,
                avatar: profile.avatar_url || userProfile.avatar,
              };
            }
          }
        }
        onAuthSuccess(userProfile.nickname);
        setAuthMode('NONE');
      } catch (err: unknown) {
        console.error('Auth error:', err);

        if (authMode === 'SIGN_IN') {
          setErrorMsg(getFriendlyAuthErrorMessage(err, lang, 'sign_in'));
        } else {
          const message = rawErrorMessage(err);
          if (getErrorCode(err) === '23505' && message?.includes('nickname')) {
            setErrorMsg('This Nickname is already taken inside your household / כינוי זה כבר תפוס בקבוצה זו');
          } else if (message && message.includes('already registered')) {
            setErrorMsg(message);
          } else {
            setErrorMsg(getFriendlyAuthErrorMessage(err, lang, 'sign_up'));
          }
        }
      } finally {
        setIsLoading(false);
      }
    } else {
      // Offline / no DB fallback
      onAuthSuccess(userProfile.nickname);
      setAuthMode('NONE');
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-start sm:items-center justify-center z-50 p-4">
      <div className="bg-[var(--color-bg-panel)] border border-[var(--color-border)] shadow-2xl rounded-3xl w-full max-w-md overflow-hidden relative flex flex-col max-h-[calc(100dvh-2rem)]">
        {dismissible && (
          <button
            onClick={() => setAuthMode('NONE')}
            className="absolute top-4 end-4 z-10 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors p-3 -m-3"
          >
            <X className="w-5 h-5" />
          </button>
        )}

        <div className="p-8 overflow-y-auto min-h-0 pb-[env(keyboard-inset-height,140px)]">
          <h2 className="text-2xl font-bold text-[var(--color-text-primary)] mb-6 text-center">
            {authMode === 'SIGN_IN' ? t.authModalTitleIn : t.authModalTitleUp}
          </h2>
          
          {errorMsg && (
            <div className="bg-[var(--color-danger)]/10 border border-[var(--color-danger)]/20 text-[var(--color-danger)] p-3 rounded-xl mb-4 text-sm text-center">
              {errorMsg}
            </div>
          )}

          {isDev && !isVerifying && (
            <button
              type="button"
              onClick={handleDevLogin}
              disabled={isLoading}
              className="w-full mb-4 bg-[var(--color-warning)]/10 hover:bg-[var(--color-warning)]/20 text-[var(--color-warning)] border border-[var(--color-warning)]/30 border-dashed rounded-xl py-2.5 text-sm font-semibold transition-colors disabled:opacity-50"
            >
              {isLoading ? '...' : '⚡ Dev Login (skips email, local only)'}
            </button>
          )}

          {isVerifying ? (
            <form onSubmit={handleVerify} className="space-y-4 mt-6">
              <div className="bg-[var(--color-success)]/10 border border-[var(--color-success)]/20 text-[var(--color-success)] p-3 rounded-xl mb-6 text-sm text-center font-medium">
                {verificationNotice}
              </div>
              
              <div>
                <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1 text-center">
                  {t.enterVerificationCode || "Enter 6-digit code"}
                </label>
                <input 
                  type="text" 
                  required
                  maxLength={6}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ''))}
                  className="w-full text-center tracking-widest text-2xl font-mono min-h-[56px] bg-[var(--color-bg-subtle)] border border-[var(--color-border)] rounded-xl px-4 py-3 text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--color-accent)] focus:ring-1 focus:ring-[var(--color-accent)] transition-all"
                  dir="ltr"
                />
              </div>
              
              <button 
                type="submit"
                disabled={isLoading || verificationCode.length !== 6}
                className="w-full bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-text)] font-bold py-3 rounded-xl transition-colors mt-6 shadow-lg shadow-[var(--color-accent)]/20 disabled:opacity-50"
              >
                {isLoading ? '...' : (t.verify || 'Verify')}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {authMode === 'SIGN_UP' && (
                 <div>
                   <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1">
                     {t.nicknameLabel}
                   </label>
                   <input 
                     type="text" 
                     required
                     value={usernameInput}
                     onChange={(e) => setUsernameInput(e.target.value)}
                     className="w-full min-h-[44px] bg-[var(--color-bg-subtle)] border border-[var(--color-border)] rounded-xl px-4 py-3 text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--color-accent)] focus:ring-1 focus:ring-[var(--color-accent)] transition-all"
                     dir="auto"
                   />
                 </div>
              )}
              
              <div>
                <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1">{t.emailLabel}</label>
                <input 
                  type="email" 
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  className="w-full min-h-[44px] bg-[var(--color-bg-subtle)] border border-[var(--color-border)] rounded-xl px-4 py-3 text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--color-accent)] focus:ring-1 focus:ring-[var(--color-accent)] transition-all"
                  dir="ltr"
                />
              </div>
              
              {authMode === 'SIGN_UP' && (
                 <div>
                   <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1">{t.phoneLabel}</label>
                   <input 
                     type="tel" 
                     required
                     placeholder={t.phonePlaceholder}
                     value={phoneInput}
                     onChange={(e) => setPhoneInput(e.target.value)}
                     className="w-full min-h-[44px] bg-[var(--color-bg-subtle)] border border-[var(--color-border)] rounded-xl px-4 py-3 text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--color-accent)] focus:ring-1 focus:ring-[var(--color-accent)] transition-all"
                     dir="ltr"
                   />
                 </div>
              )}
              
              <div>
                <label className="block text-sm font-medium text-[var(--color-text-muted)] mb-1">{t.passwordLabel}</label>
                <input 
                  type="password" 
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full min-h-[44px] bg-[var(--color-bg-subtle)] border border-[var(--color-border)] rounded-xl px-4 py-3 text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--color-accent)] focus:ring-1 focus:ring-[var(--color-accent)] transition-all"
                  dir="ltr"
                />
              </div>
              
              <button 
                type="submit"
                disabled={isLoading}
                className="w-full bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-text)] font-bold py-3 rounded-xl transition-colors mt-6 shadow-lg shadow-[var(--color-accent)]/20 disabled:opacity-50"
              >
                {isLoading ? '...' : t.submit}
              </button>
            </form>
          )}
          
          <div className="mt-6 text-center">
            <button 
              onClick={() => {
                setAuthMode(authMode === 'SIGN_IN' ? 'SIGN_UP' : 'SIGN_IN');
                setErrorMsg('');
              }}
              className="text-sm text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] transition-colors font-medium"
            >
              {authMode === 'SIGN_IN' ? t.switchToSignUp : t.switchToSignIn}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
