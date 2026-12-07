import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { log } from './logger.js';

let transporter = null;
if (env.hasSmtp) {
  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function layout(title, bodyHtml) {
  // Brand: charcoal and safety yellow (yellow only as a fill, never as text on white), small radii.
  return `<!doctype html><html><body style="margin:0;background:#f3f2ef;font-family:Inter,Arial,sans-serif;color:#1c1c1a">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dedbd3;border-radius:8px;overflow:hidden">
  <tr><td style="background:#1c1c1a;padding:16px 28px;border-bottom:4px solid #f2b705">
  <span style="font-family:Archivo,Arial,sans-serif;font-size:18px;font-weight:800;color:#ffffff;letter-spacing:.02em">LOCALFIX</span></td></tr>
  <tr><td style="padding:28px">
  <h1 style="font-family:Archivo,Arial,sans-serif;font-size:21px;line-height:1.3;margin:0 0 16px">${title}</h1>
  <div style="font-size:15px;line-height:1.6">${bodyHtml}</div>
  <p style="font-size:12px;line-height:1.5;color:#5f5c55;margin:28px 0 0;padding-top:16px;border-top:1px solid #e8e6e0">You received this email because of activity on your LocalFix account. If this was not you, you can ignore it.</p>
  </td></tr></table></td></tr></table></body></html>`;
}

function button(rawHref, label) {
  const href = esc(rawHref);
  return `<p style="margin:24px 0"><a href="${href}" style="background:#f2b705;color:#1c1c1a;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:700;display:inline-block">${label}</a></p>
  <p style="font-size:13px;color:#52525b">Or paste this link into your browser:<br><span style="word-break:break-all">${href}</span></p>`;
}

// Reserved domains (RFC 2606/6761): the demo accounts use them. Mail to them can never arrive and
// only produces bounces in the sender's inbox, so it is printed instead of sent.
const UNDELIVERABLE = /@([^@]+\.)?(test|example|invalid|localhost)$|@example\.(com|org|net)$/i;

export async function sendMail({ to, subject, text, html }) {
  if (transporter && UNDELIVERABLE.test(String(to).trim())) {
    if (!env.isTest) log('mail').debug({ to, subject }, 'skipped a reserved-domain address');
    return { delivered: false, skipped: true };
  }
  if (!transporter) {
    if (!env.isTest) console.log(`\n[mail] (no SMTP configured, printing instead)\nTo: ${to}\nSubject: ${subject}\n${text}\n`);
    return { delivered: false };
  }
  try {
    await transporter.sendMail({ from: env.MAIL_FROM, to, subject, text, html });
    return { delivered: true };
  } catch (err) {
    log('mail').error({ err: err.message }, 'failed to send');
    return { delivered: false };
  }
}

export function verificationEmail(user, link) {
  return {
    to: user.email,
    subject: 'Confirm your LocalFix email address',
    text: `Hi ${user.name},\n\nConfirm your email address to start using LocalFix:\n${link}\n\nThe link is valid for 24 hours.`,
    html: layout(
      'Confirm your email',
      `<p>Hi ${esc(user.name)},</p><p>Confirm your email address to start using LocalFix. The link is valid for 24 hours.</p>${button(link, 'Confirm email')}`
    ),
  };
}

export function resetEmail(user, link) {
  return {
    to: user.email,
    subject: 'Reset your LocalFix password',
    text: `Hi ${user.name},\n\nUse this link to choose a new password:\n${link}\n\nThe link is valid for 1 hour. If you did not ask for this, ignore this email.`,
    html: layout(
      'Reset your password',
      `<p>Hi ${esc(user.name)},</p><p>Use the button below to choose a new password. The link is valid for 1 hour.</p>${button(link, 'Choose a new password')}`
    ),
  };
}

/** Email copy of an in-app notification, sent only to people who asked for email in their settings. */
export function notificationEmail(user, { title, body, link }) {
  return {
    to: user.email,
    subject: `LocalFix: ${title}`,
    text: `Hi ${user.name},

${title}
${body}
${
  link
    ? `
Open: ${link}
`
    : ''
}
You can change which emails you get in Settings > Notifications.`,
    html: layout(
      esc(title),
      `<p>Hi ${esc(user.name)},</p><p>${esc(body)}</p>${link ? button(link, 'Open LocalFix') : ''}<p style="font-size:13px;color:#52525b">You can change which emails you get in Settings, under Notifications.</p>`
    ),
  };
}
