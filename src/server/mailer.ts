import "server-only";
import nodemailer from "nodemailer";

const transport = nodemailer.createTransport({
  host: process.env.SMTP_HOST ?? "127.0.0.1",
  port: Number(process.env.SMTP_PORT ?? 1029),
  secure: Number(process.env.SMTP_PORT) === 465,
  auth: process.env.SMTP_USER
    ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? "" }
    : undefined,
});

export async function sendMail(to: string, subject: string, html: string, text: string) {
  await transport.sendMail({
    from: process.env.SMTP_FROM ?? "RuyaFlow <no-reply@ruyaflow.local>",
    to,
    subject,
    html,
    text,
  });
}
