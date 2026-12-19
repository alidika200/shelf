import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Eye, EyeOff } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import {
  loginSchema,
  registerSchema,
  LIMITS,
  type LoginInput,
  type RegisterInput,
} from '@book-library/shared';
import { api, changeSession, RequestError } from './api';
import { Field, fieldProps, showFormError } from './components/Field';
import { BackLink } from './components/Feedback';
import './styles/auth.css';

type Mode = 'register' | 'login';

export default function AuthPage({ mode }: { mode: Mode }) {
  return <AuthForm key={mode} mode={mode} />;
}

function AuthForm({ mode }: { mode: Mode }) {
  const creating = mode === 'register';
  const client = useQueryClient();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [visible, setVisible] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    setError,
    getFieldState,
  } = useForm<RegisterInput | LoginInput>({
    resolver: zodResolver(creating ? registerSchema : loginSchema),
    mode: creating ? 'all' : 'onSubmit',
  });
  async function submit(input: RegisterInput | LoginInput) {
    try {
      const result = await ('firstName' in input ? api.register(input) : api.login(input));
      changeSession(client, result.user);
      if (creating) navigate('/', { replace: true, state: { welcome: true } });
      else navigate(state?.returnTo || '/', { replace: true });
    } catch (error) {
      if (error instanceof RequestError && error.problem.code === 'EMAIL_TAKEN') {
        setError('email', { type: 'server', message: error.message }, { shouldFocus: true });
      } else {
        showFormError(error, setError);
      }
    }
  }
  const firstNameError = getFieldState('firstName').error?.message;
  const lastNameError = getFieldState('lastName').error?.message;
  const action = creating ? 'Create account' : 'Sign in';
  return (
    <div className="wrap subpage">
      <title>{`${action} · Shelf`}</title>
      <BackLink />
      <div className="auth-layout">
        <div className="auth-art">
          <img src="/reading-hills.webp" alt="" />
        </div>
        <form className="auth-form" noValidate onSubmit={handleSubmit(submit)}>
          <h1>{creating ? 'Join Shelf' : 'Welcome back'}</h1>
          <p className="muted">
            {creating
              ? 'Your name will appear on reviews and book credits.'
              : 'Sign in to manage your books.'}
          </p>
          {creating && (
            <div className="name-fields">
              <Field id="firstName" label="First name" error={firstNameError}>
                <input
                  {...fieldProps('firstName', firstNameError)}
                  autoComplete="given-name"
                  maxLength={LIMITS.userName.max}
                  required
                  {...register('firstName')}
                />
              </Field>
              <Field id="lastName" label="Last name (optional)" error={lastNameError}>
                <input
                  {...fieldProps('lastName', lastNameError)}
                  autoComplete="family-name"
                  maxLength={LIMITS.userName.max}
                  {...register('lastName')}
                />
              </Field>
            </div>
          )}
          <Field id="email" label="Email address" error={errors.email?.message}>
            <input
              {...fieldProps('email', errors.email?.message)}
              type="email"
              autoComplete="email"
              maxLength={LIMITS.email.max}
              required
              {...register('email')}
            />
          </Field>
          <Field id="password" label="Password" error={errors.password?.message}>
            <div className="password">
              <input
                {...fieldProps('password', errors.password?.message)}
                type={visible ? 'text' : 'password'}
                autoComplete={creating ? 'new-password' : 'current-password'}
                required
                {...register('password')}
              />
              <button
                type="button"
                className="icon-button"
                onClick={() => setVisible((v) => !v)}
                aria-label={visible ? 'Hide password' : 'Show password'}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </div>
            {creating && (
              <small className="muted">Use at least {LIMITS.password.min} characters.</small>
            )}
          </Field>
          {errors.root && (
            <p className="field-error" role="alert">
              {errors.root.message}
            </p>
          )}
          <button className="button primary" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Please wait…' : action}
          </button>
          <p>
            {creating ? 'Already have an account?' : 'New to Shelf?'}{' '}
            <Link
              className="text-link"
              to={creating ? '/login' : '/register'}
              replace
              state={state}
            >
              {creating ? 'Sign in' : 'Create account'}
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
