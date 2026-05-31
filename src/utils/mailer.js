import nodemailer from "nodemailer";
import { google } from "googleapis";
import "dotenv/config";

const oAuth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.REDIRECT_URI, // redirect URI
);
oAuth2Client.setCredentials({ refresh_token: process.env.REFRESH_TOKEN });

async function sendVerificationEmail(toEmail, token) {
  const language = "en";
  const accessToken = await oAuth2Client.getAccessToken();

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      type: "OAuth2",
      user: process.env.EMAIL_USER,
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      refreshToken: process.env.REFRESH_TOKEN,
      accessToken: accessToken.token,
    },
  });

  // ✅ Points to Next.js — no locale hardcoded, page handles it
  const link = `${process.env.FRONTEND_DOMAIN_URL}/${language}/verify-email?token=${token}`;

  await transporter.sendMail({
    from: `"My App Veliyam " <${process.env.EMAIL_USER}>`,
    to: toEmail,
    subject: "Verify your email",
    html: `<p>Click to verify your account:</p>
           <a href="${link}">${link}</a>
           <p>This link expires in 24 hours.</p>`,
  });
}

export default sendVerificationEmail;
