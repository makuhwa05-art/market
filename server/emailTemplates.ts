function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeActionUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function wrapEmailLayout(params: {
  preheader: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string | null;
  footerNote?: string;
}): string {
  const safeCtaUrl = safeActionUrl(params.ctaUrl);
  const buttonBlock =
    params.ctaLabel && safeCtaUrl
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 18px 0;">
          <tr>
            <td style="border-radius:10px;background-color:#1877F2;">
              <a href="${escapeHtml(safeCtaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">
                ${escapeHtml(params.ctaLabel)}
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:0 0 16px 0;font-size:12px;line-height:1.5;color:#64748B;word-break:break-all;">
          If the button does not work, copy and open this link:<br/>
          <a href="${escapeHtml(safeCtaUrl)}" style="color:#1877F2;text-decoration:underline;">${escapeHtml(safeCtaUrl)}</a>
        </p>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(params.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F7FB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#14213D;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(params.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F7FB;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #E5EAF1;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#1877F2;padding:20px 28px;">
              <div style="font-size:20px;font-weight:800;letter-spacing:0.06em;color:#ffffff;">BLUEYAD</div>
              <div style="font-size:11px;font-weight:600;letter-spacing:0.12em;color:#DCEBFF;margin-top:2px;">CONNECT. DISCOVER. GROW.</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;font-weight:800;color:#14213D;">
                ${escapeHtml(params.heading)}
              </h1>
              ${params.bodyHtml}
              ${buttonBlock}
              ${
                params.footerNote
                  ? `<p style="margin:20px 0 0 0;padding-top:16px;border-top:1px solid #E5EAF1;font-size:12px;line-height:1.55;color:#64748B;">${escapeHtml(params.footerNote)}</p>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="background-color:#F7F9FC;padding:14px 28px;border-top:1px solid #E5EAF1;font-size:11px;color:#64748B;text-align:center;">
              &copy; ${new Date().getFullYear()} BLUEYAD &middot; Automated account notification
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildPasswordResetEmail(params: {
  name: string;
  resetUrl: string;
  resetCode: string;
  isAdmin?: boolean;
}): { subject: string; text: string; html: string } {
  const safeName = params.name.trim() || 'there';
  const roleLabel = params.isAdmin ? 'administrator ' : '';
  const subject = params.isAdmin
    ? 'BLUEYAD Admin Password Reset'
    : 'Reset your BLUEYAD password';

  const text = [
    `Hi ${safeName},`,
    '',
    `We received a request to reset your BLUEYAD ${roleLabel}password.`,
    '',
    `Reset link (valid for 2 hours):`,
    params.resetUrl,
    '',
    `Or paste this one-time recovery code:`,
    params.resetCode,
    '',
    'If you requested more than one reset email, please use only the newest one. If you did not request a password reset, you can safely ignore this email—your account remains secure.',
    '',
    '— BLUEYAD (CONNECT. DISCOVER. GROW.)',
  ].join('\n');

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Hi <strong>${escapeHtml(safeName)}</strong>,
    </p>
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      We received a request to reset your BLUEYAD ${escapeHtml(roleLabel)}password. Click the button below within the next <strong>2 hours</strong> to choose a new password. If you requested multiple emails, use only the most recent one.
    </p>
    <p style="margin:18px 0 8px 0;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748B;">
      One-Time Recovery Code
    </p>
    <div style="padding:12px 16px;background-color:#F7F9FC;border:1px dashed #CBD5E1;border-radius:10px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:13px;font-weight:700;color:#14213D;word-break:break-all;">
      ${escapeHtml(params.resetCode)}
    </div>`;

  const html = wrapEmailLayout({
    preheader: 'Use this link to reset your BLUEYAD password (expires in 2 hours).',
    heading: params.isAdmin ? 'Admin Password Reset' : 'Reset Your Password',
    bodyHtml,
    ctaLabel: 'Reset Password',
    ctaUrl: params.resetUrl,
    footerNote:
      'For your security, this link expires in 2 hours and can only be used once. If you did not request this reset, you can safely ignore this email.',
  });

  return { subject, text, html };
}

export function buildAccountRegisteredEmail(params: {
  name: string;
  email: string;
  loginUrl: string;
}): { subject: string; text: string; html: string } {
  const safeName = params.name.trim() || 'there';
  const subject = 'BLUEYAD Account Confirmation — Registration Received';

  const text = [
    `Hi ${safeName},`,
    '',
    `Thank you for creating your BLUEYAD account (${params.email}).`,
    '',
    'Your account has been received and is currently awaiting administrator approval before full platform access is unlocked.',
    'You will receive another confirmation email as soon as your account is approved.',
    '',
    `Sign in to check your account status anytime: ${params.loginUrl}`,
    '',
    '— BLUEYAD (CONNECT. DISCOVER. GROW.)',
  ].join('\n');

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Hi <strong>${escapeHtml(safeName)}</strong>,
    </p>
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Thank you for registering with BLUEYAD using <strong>${escapeHtml(params.email)}</strong>. We have confirmed your registration and placed your account in the review queue.
    </p>
    <div style="margin:18px 0;padding:14px 16px;background-color:#EAF3FF;border:1px solid #CFE2FF;border-radius:10px;font-size:13px;line-height:1.55;color:#1455B8;">
      <strong>Account Status:</strong> Pending administrator approval. You will receive an email confirmation as soon as your account is approved.
    </div>`;

  const html = wrapEmailLayout({
    preheader: 'We received your BLUEYAD account registration.',
    heading: 'Account Registration Confirmed',
    bodyHtml,
    ctaLabel: 'Open BLUEYAD',
    ctaUrl: params.loginUrl,
    footerNote:
      'If you did not create a BLUEYAD account with this email address, please ignore this message.',
  });

  return { subject, text, html };
}

export function buildAccountApprovedEmail(params: {
  name: string;
  loginUrl: string;
  reinstated?: boolean;
}): { subject: string; text: string; html: string } {
  const safeName = params.name.trim() || 'there';
  const subject = params.reinstated
    ? 'Your BLUEYAD Account Has Been Reinstated'
    : 'Your BLUEYAD Account Is Approved!';

  const text = [
    `Hi ${safeName},`,
    '',
    params.reinstated
      ? 'Great news — your BLUEYAD account has been reinstated. You can sign in and continue using the platform normally.'
      : 'Great news — your BLUEYAD account has been confirmed and approved by an administrator. You now have full access to Social, Singles, Jobs, Houses, Chat, and the Marketplace.',
    '',
    `Sign in now: ${params.loginUrl}`,
    '',
    'Tip: Add a clear profile photo so your posts and listings rank higher in feeds.',
    '',
    '— BLUEYAD (CONNECT. DISCOVER. GROW.)',
  ].join('\n');

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Hi <strong>${escapeHtml(safeName)}</strong>,
    </p>
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      ${
        params.reinstated
          ? 'Your BLUEYAD account has been reinstated by an administrator. You can now sign in and use all features normally.'
          : 'Your BLUEYAD account has been confirmed and approved! You now have full access to Social updates, Singles, Jobs, Houses, Chat, and the Marketplace.'
      }
    </p>
    <p style="margin:0 0 8px 0;font-size:13px;line-height:1.55;color:#475569;">
      Tip: Upload a clear profile photo in your account settings so your posts and listings appear higher in feeds.
    </p>`;

  const html = wrapEmailLayout({
    preheader: params.reinstated
      ? 'Your BLUEYAD account is active again.'
      : 'Your BLUEYAD account is approved and ready to use.',
    heading: params.reinstated ? 'Account Reinstated' : 'Welcome to BLUEYAD!',
    bodyHtml,
    ctaLabel: 'Sign In to BLUEYAD',
    ctaUrl: params.loginUrl,
    footerNote:
      'Need help? Reach out via the WhatsApp Support link on BLUEYAD. (The blue verified badge is a separate option available in Account Settings.)',
  });

  return { subject, text, html };
}

export function buildNotificationEmail(params: {
  title: string;
  message: string;
  appUrl?: string | null;
}): { subject: string; text: string; html: string } {
  const subject = `BLUEYAD: ${params.title}`;
  const text = `${params.title}\n\n${params.message}\n\n— BLUEYAD (CONNECT. DISCOVER. GROW.)`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.65;color:#334155;white-space:pre-line;">
      ${escapeHtml(params.message)}
    </p>`;

  const html = wrapEmailLayout({
    preheader: params.title,
    heading: params.title,
    bodyHtml,
    ctaLabel: params.appUrl ? 'Open BLUEYAD' : undefined,
    ctaUrl: params.appUrl || null,
  });

  return { subject, text, html };
}

export function buildTestEmail(params: {
  recipientName: string;
  providerLabel: string;
}): { subject: string; text: string; html: string } {
  const subject = 'BLUEYAD Test Email — Delivery Confirmed';
  const text = `Hi ${params.recipientName},\n\nThis is a test email from BLUEYAD confirming that outbound email delivery is working via ${params.providerLabel}.\n\nPassword reset and account confirmation emails are ready to send.\n\n— BLUEYAD`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Hi <strong>${escapeHtml(params.recipientName)}</strong>,
    </p>
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Outbound email delivery is working properly via <strong>${escapeHtml(params.providerLabel)}</strong>.
    </p>
    <p style="margin:0;font-size:13px;line-height:1.55;color:#475569;">
      Password reset links, registration confirmations, account approval notices, and profile photo reminders are ready to send.
    </p>`;

  const html = wrapEmailLayout({
    preheader: 'Your BLUEYAD email configuration is working.',
    heading: 'Email Delivery Verified',
    bodyHtml,
  });

  return { subject, text, html };
}

export function buildEmailVerificationEmail(params: {
  name: string;
  email: string;
  verifyUrl: string;
  verifyCode: string;
  expiresHours?: number;
}): { subject: string; text: string; html: string } {
  const safeName = params.name.trim() || 'there';
  const hours = params.expiresHours ?? 24;
  const subject = 'Verify your email address — BLUEYAD';

  const text = [
    `Hi ${safeName},`,
    '',
    `Welcome to BLUEYAD! Please verify your email address (${params.email}) to activate your account security status.`,
    '',
    `Verification link (valid for ${hours} hours):`,
    params.verifyUrl,
    '',
    `Or enter this 6-digit verification code in your account:`,
    params.verifyCode,
    '',
    'Note: Verifying your email confirms ownership of your email address. Official BLUEYAD verified badges are granted separately by administrators.',
    '',
    'If you did not create a BLUEYAD account, you can safely ignore this email.',
    '',
    '— BLUEYAD (CONNECT. DISCOVER. GROW.)',
  ].join('\n');

  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Hi <strong>${escapeHtml(safeName)}</strong>,
    </p>
    <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#334155;">
      Please confirm that <strong>${escapeHtml(params.email)}</strong> belongs to you by clicking the button below within the next <strong>${hours} hours</strong>.
    </p>
    <p style="margin:18px 0 8px 0;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748B;">
      6-Digit Verification Code
    </p>
    <div style="padding:14px 18px;background-color:#F7F9FC;border:1px dashed #CBD5E1;border-radius:10px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:22px;letter-spacing:0.28em;font-weight:800;color:#14213D;text-align:center;">
      ${escapeHtml(params.verifyCode)}
    </div>`;

  const html = wrapEmailLayout({
    preheader: `Verify your BLUEYAD email address (code ${params.verifyCode}).`,
    heading: 'Verify Your Email Address',
    bodyHtml,
    ctaLabel: 'Verify Email Address',
    ctaUrl: params.verifyUrl,
    footerNote: `This verification link expires in ${hours} hours and can only be used once. Email verification is separate from the official BLUEYAD verified badge awarded by administrators.`,
  });

  return { subject, text, html };
}

