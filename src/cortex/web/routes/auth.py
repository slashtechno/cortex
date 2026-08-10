"""Auth routes — login, logout, root redirect."""

import json
import os
from pathlib import Path

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from cortex.auth import verify as verify_password, create_token, clear_generated_password_display
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.components import icon, BRAND_MARK
from cortex.web.routes.deps import get_user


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

        first_boot = ""
        if generated_pwd:
            first_boot = f"""
            <div style="background:#1c2128;border:1px solid #30363d;border-radius:6px;padding:12px 16px;margin-bottom:16px">
                <div style="font-size:13px;font-weight:600;color:#e6edf3">First boot</div>
                <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">Your admin password:
                    <code style="background:#161b22;padding:2px 6px;border-radius:4px;font-size:11px">{h(generated_pwd)}</code>
                </div>
            </div>"""

        return HTMLResponse(layout("Login", f"""
        <div style="max-width:380px;margin:100px auto;padding:0 16px">
            <div style="text-align:center;margin-bottom:32px">
                <div style="width:32px;height:32px;margin:0 auto 8px;color:#f0eee6" class="login-mark">{BRAND_MARK}</div>
                <h1 style="font-size:20px;font-weight:600;margin:0 0 4px;color:#c9d1d9">Cortex</h1>
                <p style="font-size:13px;color:var(--text-secondary);margin:0">Autonomous agent</p>
            </div>
            {first_boot}
            <div style="background:#161b22;border:1px solid #30363d;border-radius:6px;padding:24px">
                <form hx-post="/login" hx-target="body" hx-push-url="true">
                    <div class="form-control">
                        <label>Password</label>
                        <input type="password" name="password" placeholder="Enter your password" required autofocus>
                    </div>
                    <button type="submit" class="btn btn-primary" style="width:100%">Sign in</button>
                </form>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS))

    @r.post("/login")
    async def login_post(request: Request):
        form = await request.form()
        password = form.get("password", "")
        if verify_password(password):
            clear_generated_password_display()
            token = create_token()
            resp = RedirectResponse("/chat", status_code=303)
            resp.set_cookie("token", token, httponly=True, max_age=86400, samesite="lax")
            return resp
        return HTMLResponse(layout("Login", f"""
        <div style="max-width:380px;margin:100px auto;padding:0 16px">
            <div style="text-align:center;margin-bottom:32px">
                <div style="width:32px;height:32px;margin:0 auto 8px;color:#f0eee6" class="login-mark">{BRAND_MARK}</div>
                <h1 style="font-size:20px;font-weight:600;margin:0 0 4px;color:#c9d1d9">Cortex</h1>
                <p style="font-size:13px;color:var(--text-secondary);margin:0">Autonomous agent</p>
            </div>
            <div style="background:#3d1c1c;border:1px solid #f8514960;border-radius:4px;padding:12px 16px;margin-bottom:16px;color:var(--danger);font-size:13px">
                Invalid password
            </div>
            <div style="background:#161b22;border:1px solid #30363d;border-radius:6px;padding:24px">
                <form hx-post="/login" hx-target="body" hx-push-url="true">
                    <div class="form-control">
                        <label>Password</label>
                        <input type="password" name="password" placeholder="Enter your password" required autofocus>
                    </div>
                    <button type="submit" class="btn btn-primary" style="width:100%">Sign in</button>
                </form>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS))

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
