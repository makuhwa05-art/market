export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  barClass: string;
  textClass: string;
}

export function evaluatePasswordStrength(password: string, minLength = 6): PasswordStrengthResult {
  if (!password || password.length < minLength) {
    return {
      score: 0,
      label: 'Too short',
      barClass: 'bg-rose-500',
      textClass: 'text-rose-600',
    };
  }

  let points = 1;
  if (password.length >= 8) points += 1;
  if (password.length >= 12) points += 1;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNum = /\d/.test(password);
  const hasSym = /[^A-Za-z0-9]/.test(password);
  const variety = [hasUpper, hasLower, hasNum, hasSym].filter(Boolean).length;

  if (variety >= 2) points += 1;
  if (variety >= 3 && password.length >= 10) points += 1;

  if (points <= 1) {
    return { score: 1, label: 'Weak', barClass: 'bg-rose-500', textClass: 'text-rose-600' };
  }
  if (points === 2) {
    return { score: 2, label: 'Fair', barClass: 'bg-amber-500', textClass: 'text-amber-700' };
  }
  if (points === 3) {
    return { score: 3, label: 'Good', barClass: 'bg-[#1877F2]', textClass: 'text-[#1455B8]' };
  }
  return { score: 4, label: 'Strong', barClass: 'bg-emerald-500', textClass: 'text-emerald-700' };
}
