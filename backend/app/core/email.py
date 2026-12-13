"""Sending email: one function, send_email(to, template, params). Owner: Yosr.

The only emails are the verification and password-reset links (REQ-3, REQ-5, REQ-7) and
the notice that a password was changed.
EMAIL_BACKEND picks the transport:
- console (default): logs the message and keeps it in `outbox`, so a developer can copy
  the link from the terminal and tests can read it. If EMAIL_OUTBOX_FILE is set, each
  message is also appended to that file as one JSON line; the Playwright tests read the
  verification and reset links from there. Settings refuse the file in production.
- smtp: sends through SMTP_HOST / SMTP_PORT with STARTTLS and SMTP_USER / SMTP_PASSWORD
  (works with the provider chosen in decision D2, for example Brevo's SMTP relay).

Mail is sent after the request's transaction has committed (routers pass send_email to
BackgroundTasks), so a failed request never sends a link to a token that was rolled back.
The text is in English and Turkish, because at registration we don't know the language yet.
"""

from __future__ import annotations

import json
import logging
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage

from app.core.config import get_settings

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class SentEmail:
    to: str
    template: str
    subject: str
    body: str
    params: dict[str, str]


# Console backend: every message sent in this process (tests clear it).
outbox: list[SentEmail] = []

TEMPLATES: dict[str, tuple[str, str]] = {
    "verify_email": (
        "Verify your email / E-posta adresinizi doğrulayın",
        "Hello {name},\n\n"
        "Open this link to activate your Team Formation account. It works once and expires "
        "in {hours} hours:\n{link}\n\n"
        "If you did not register, ignore this email.\n\n"
        "---\n\n"
        "Merhaba {name},\n\n"
        "Team Formation hesabınızı etkinleştirmek için bu bağlantıyı açın. Bağlantı bir kez "
        "kullanılabilir ve {hours} saat sonra geçersiz olur:\n{link}\n\n"
        "Kayıt olmadıysanız bu e-postayı dikkate almayın.\n",
    ),
    "reset_password": (
        "Reset your password / Şifrenizi sıfırlayın",
        "Hello {name},\n\n"
        "Open this link to choose a new password. It works once and expires in {hours} "
        "hour(s):\n{link}\n\n"
        "If you did not ask for this, ignore this email; your password stays the same.\n\n"
        "---\n\n"
        "Merhaba {name},\n\n"
        "Yeni bir şifre belirlemek için bu bağlantıyı açın. Bağlantı bir kez kullanılabilir "
        "ve {hours} saat sonra geçersiz olur:\n{link}\n\n"
        "Bunu siz istemediyseniz bu e-postayı dikkate almayın; şifreniz değişmez.\n",
    ),
    "password_changed": (
        "Your password was changed / Şifreniz değiştirildi",
        "Hello {name},\n\n"
        "The password of your Team Formation account was just changed, and every other "
        "session was logged out.\n\n"
        'If this was not you, choose a new password now with "Forgot password":\n{link}\n\n'
        "---\n\n"
        "Merhaba {name},\n\n"
        "Team Formation hesabınızın şifresi az önce değiştirildi ve diğer tüm oturumlar "
        "kapatıldı.\n\n"
        'Bunu siz yapmadıysanız, "Şifremi unuttum" ile hemen yeni bir şifre belirleyin:\n'
        "{link}\n",
    ),
}


def render(template: str, params: dict[str, str]) -> tuple[str, str]:
    subject, body = TEMPLATES[template]
    return subject, body.format(**params)


def send_email(to: str, template: str, params: dict[str, str]) -> None:
    """Send one templated email. Never raises: a failed send is logged, and the user can
    ask for a new link (resend verification / forgot password)."""
    subject, body = render(template, params)
    settings = get_settings()
    try:
        if settings.email_backend == "smtp":
            _send_smtp(to, subject, body)
        else:
            outbox.append(SentEmail(to, template, subject, body, dict(params)))
            del outbox[:-100]  # a dev server runs for days; keep the last 100
            log.info("Email to %s (%s):\n%s", to, template, body)
            if settings.email_outbox_file:
                _append_to_file(settings.email_outbox_file, outbox[-1])
    except Exception:  # see docstring
        log.exception("Sending %s to %s failed", template, to)


def _send_smtp(to: str, subject: str, body: str) -> None:
    s = get_settings()
    message = EmailMessage()
    message["From"] = s.email_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
        smtp.starttls()
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password)
        smtp.send_message(message)


def _append_to_file(path: str, mail: SentEmail) -> None:
    line = json.dumps({"to": mail.to, "template": mail.template, "params": mail.params})
    with open(path, "a", encoding="utf-8") as f:
        f.write(line + "\n")
