/** Pure helpers for student welcome email. The email is rendered on the server only. */
export function initialStudentPassword(firstName: string, phone: string): string {
  const name = firstName.trim();
  if (!/^[A-Za-z]+$/.test(name)) throw new Error("Enter a single first name using letters A-Z.");
  const match = /^(?:\+91)?([6-9][0-9]{9})$/.exec(phone);
  if (!match) throw new Error("Enter a valid Indian mobile number.");
  return `${name[0].toUpperCase()}${name.slice(1).toLowerCase()}@${match[1].slice(0, 2)}`;
}

function html(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function studentWelcomeEmail(args: { firstName: string; email: string; password: string; setupUrl: string; contactEmail?: string | null }) {
  const url = new URL(args.setupUrl);
  if (url.protocol !== "https:") throw new Error("Password setup link must use HTTPS.");
  const name = html(args.firstName), email = html(args.email), password = html(args.password), link = html(url.toString());
  const contact = args.contactEmail?.trim() || null;
  const contactText = contact ? `For help, contact ${contact}.` : "Contact Quellflow for help.";
  const contactHtml = contact ? `Need help? Email <a href="mailto:${html(contact)}">${html(contact)}</a>.` : "Contact Quellflow for help.";
  return {
    subject: "Welcome to your Quellflow internship",
    text: `Hello ${args.firstName},\n\nYour Quellflow internship portal account is ready.\nEmail: ${args.email}\nTemporary password: ${args.password}\n\nSet your own password: ${url.toString()}\n\n${contactText}\n\nQuellflow`,
    html: `<div style="margin:0;background:#f4f6fb;padding:32px 12px;font-family:Arial,sans-serif;color:#19283d"><div style="max-width:560px;margin:auto;background:#fff;border-radius:18px;overflow:hidden"><div style="background:#14263e;color:white;padding:28px 32px;font-weight:bold;letter-spacing:1px">QUELLFLOW</div><div style="padding:32px"><p style="color:#6543bc;font-size:12px;font-weight:bold;letter-spacing:1px">INTERNSHIP PORTAL</p><h1 style="font-size:25px">Welcome, ${name}</h1><p>Your internship portal account is ready. Sign in to view your batch and learning roadmap.</p><div style="background:#f5f4fb;padding:18px;border-radius:10px;line-height:1.8"><strong>Email:</strong> ${email}<br><strong>Temporary password:</strong> ${password}</div><p>Sign in with these details, then set your own password using the link below.</p><p style="margin:28px 0"><a href="${link}" style="display:inline-block;background:#6543bc;color:white;text-decoration:none;border-radius:8px;padding:13px 20px;font-weight:bold">Set my password</a></p><p style="font-size:13px;color:#58697d">${contactHtml}</p></div></div></div>`,
  };
}
