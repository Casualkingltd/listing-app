import nodemailer from "nodemailer";

// Email goes out through any SMTP mailbox, for example Gmail with an app password,
// Outlook/Microsoft 365, or your web host's email. Settings come from hosting variables.
export function emailConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

export async function sendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: { filename: string; content: string | Buffer; contentType: string; cid?: string }[];
}) {
  if (!emailConfigured()) throw new Error("Email is not set up yet (SMTP settings missing).");
  const port = Number(process.env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transport.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: opts.to,
    cc: process.env.EMAIL_COPY_TO || undefined,
    replyTo: opts.replyTo,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
    attachments: opts.attachments,
  });
}
