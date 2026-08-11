"""Auth routes — login, logout, root redirect."""

import json
import os
from pathlib import Path

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from cortex.auth import (verify as verify_password, create_token, clear_generated_password_display,
                         rate_limited, record_failed_attempt, clear_failed_attempts,
                         create_trust_token, verify_trust_token)
from cortex.auth import totp
from cortex.web.templates import layout, h
from cortex.web.components import icon, BRAND_MARK, checkbox
from cortex.web.routes.deps import get_user


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _login_form_html(error: str = "", generated_pwd: str = "", need_totp: bool = False) -> str:
    first_boot = ""
    if generated_pwd:
        first_boot = f"""
        <div style="background:#1c2128;border:1px solid #30363d;border-radius:6px;padding:12px 16px;margin-bottom:16px">
            <div style="font-size:13px;font-weight:600;color:#e6edf3">First boot</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">Your admin password:
                <code style="background:#161b22;padding:2px 6px;border-radius:4px;font-size:11px">{h(generated_pwd)}</code>
            </div>
        </div>"""

    error_html = ""
    if error:
        error_html = f"""
        <div style="background:#3d1c1c;border:1px solid #f8514960;border-radius:4px;padding:12px 16px;margin-bottom:16px;color:var(--danger);font-size:13px">
            {h(error)}
        </div>"""

    totp_field = ""
    if need_totp:
        totp_field = f"""
        <div class="form-control">
            <label>Authenticator code (or recovery code)</label>
            <input type="text" name="totp" autocomplete="one-time-code"
                   placeholder="6-digit code, or a recovery code" required>
        </div>
        <div class="form-control" style="flex-direction:row;align-items:center;gap:6px">
            {checkbox("remember_device", "1", id="remember_device")}
            <label for="remember_device" style="margin:0;font-weight:normal">Remember this browser for 30 days</label>
        </div>"""

    return f"""
    <div style="max-width:380px;margin:100px auto;padding:0 16px">
        <div style="text-align:center;margin-bottom:32px">
            <div class="login-mark">{BRAND_MARK}</div>
            <h1 style="font-size:20px;font-weight:600;margin:0 0 4px;color:#c9d1d9">Cortex</h1>
            <p style="font-size:13px;color:var(--text-secondary);margin:0">Autonomous agent</p>
        </div>
        {first_boot}
        {error_html}
        <div style="background:#161b22;border:1px solid #30363d;border-radius:6px;padding:24px">
            <form hx-post="/login" hx-target="body" hx-push-url="true">
                <div class="form-control">
                    <label>Password</label>
                    <input type="password" name="password" placeholder="Enter your password" required autofocus>
                </div>
                {totp_field}
                <button type="submit" class="btn btn-primary" style="width:100%">Sign in</button>
            </form>
        </div>
    </div>
    """


def make_router():
    from fastapi import APIRouter
    r = APIRouter()

    @r.get("/login")
    async def login_page(request: Request):
        if await get_user(request):
            return RedirectResponse("/chat", status_code=303)

        auth_file = Path(os.environ.get("CORTEX_DATA_DIR", "/app/data")) / "auth.json"
        generated_pwd = ""
        if auth_file.exists():
            try:
                data = json.loads(auth_file.read_text())
                generated_pwd = data.get("_generated_password", "")
            except Exception:
                pass

        device_trusted = verify_trust_token(request.cookies.get("totp_trust", ""))
        return HTMLResponse(layout("Login", _login_form_html(
            generated_pwd=generated_pwd, need_totp=totp.is_enabled() and not device_trusted)))

    @r.post("/login")
    async def login_post(request: Request):
        ip = _client_ip(request)
        retry_after = rate_limited(ip)
        device_trusted = verify_trust_token(request.cookies.get("totp_trust", ""))
        need_totp = totp.is_enabled() and not device_trusted
        if retry_after:
            return HTMLResponse(layout("Login", _login_form_html(
                error=f"Too many failed attempts. Try again in {retry_after // 60 + 1} minute(s).",
                need_totp=need_totp)))

        form = await request.form()
        password = form.get("password", "")

        password_ok = verify_password(password)
        totp_code = form.get("totp", "")
        totp_ok = (not need_totp) or totp.verify(totp_code) or totp.verify_recovery_code(totp_code)

        if password_ok and totp_ok:
            clear_failed_attempts(ip)
            clear_generated_password_display()
            token = create_token()
            resp = RedirectResponse("/chat", status_code=303)
            resp.set_cookie("token", token, httponly=True, max_age=86400, samesite="lax")
            if need_totp and form.get("remember_device") == "1":
                resp.set_cookie("totp_trust", create_trust_token(), httponly=True,
                                max_age=30 * 86400, samesite="lax")
            return resp

        record_failed_attempt(ip)
        if password_ok and not totp_ok:
            error = "Invalid authenticator/recovery code"
        else:
            error = "Invalid password"
        return HTMLResponse(layout("Login", _login_form_html(error=error, need_totp=need_totp)))

    @r.get("/logout")
    async def logout():
        resp = RedirectResponse("/login", status_code=303)
        resp.delete_cookie("token")
        return resp

    @r.get("/")
    async def root():
        return RedirectResponse("/chat", status_code=302)

    return r


router = make_router()
