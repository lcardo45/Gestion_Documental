// ============================================================
// LIB: /lib/email.js
// Servicio centralizado de envío de correos
// ============================================================
import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

export async function enviarCorreoAlerta({ destinatarios, asunto, html }) {
  if (!destinatarios || destinatarios.length === 0) return;

  try {
    await transporter.sendMail({
      from: `"Alertas Flota" <${process.env.SMTP_USER}>`,
      to: destinatarios.join(', '),
      subject: asunto,
      html: html,
    });
  } catch (error) {
    console.error('Error enviando correo:', error);
  }
}