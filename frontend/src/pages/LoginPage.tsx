import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../lib/api';
import { Button } from '../components/ui/Button';
import { Spinner } from '../components/ui/Spinner';

export function LoginPage() {
  const { user, loading } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!loading && user) {
      navigate('/dashboard', { replace: true });
    }
  }, [loading, user, navigate]);

  useEffect(() => {
    const oauthError = searchParams.get('error');
    if (oauthError) {
      showToast(`Google login failed: ${oauthError.replace(/_/g, ' ')}`, 'error');
    }
  }, [searchParams, showToast]);

  const handleGoogleLogin = () => {
    window.location.href = api.getGoogleAuthUrl();
  };

  const handleEmailSubmit = (e: FormEvent) => {
    e.preventDefault();
    showToast('Please sign in using "Login with Google" (real Google OAuth is required).', 'info');
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4">
      <div className="w-full max-w-[430px] rounded-2xl border border-[#EDEDED] bg-white px-8 py-10 shadow-2xs">
        <h1 className="mb-7 text-center text-[28px] font-bold tracking-tight text-[#111827]">
          Login
        </h1>

        <button
          type="button"
          onClick={handleGoogleLogin}
          className="flex w-full items-center justify-center gap-2.5 rounded-lg bg-[#E9F6EE] px-4 py-3 text-sm font-medium text-[#1F2937] transition-colors hover:bg-[#DCF0E4] cursor-pointer"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              fill="#4285F4"
            />
            <path
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              fill="#34A853"
            />
            <path
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              fill="#FBBC05"
            />
            <path
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              fill="#EA4335"
            />
          </svg>
          Login with Google
        </button>

        <div className="my-6 flex items-center gap-3">
          <div className="h-px flex-1 bg-[#F0F1F3]" />
          <span className="text-xs text-[#9CA3AF]">or sign up through email</span>
          <div className="h-px flex-1 bg-[#F0F1F3]" />
        </div>

        <form onSubmit={handleEmailSubmit} className="space-y-3.5">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email ID"
            className="w-full rounded-lg bg-[#F4F5F7] px-4 py-3 text-sm text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#05A644]/30"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-lg bg-[#F4F5F7] px-4 py-3 text-sm text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#05A644]/30"
          />
          <Button type="submit" variant="primary" size="lg" className="mt-2 w-full rounded-lg">
            Login
          </Button>
        </form>
      </div>
    </div>
  );
}
