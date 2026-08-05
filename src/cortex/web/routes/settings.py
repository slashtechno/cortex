"""Settings routes — model, vault secrets, and password management."""

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from cortex.agent import list_ollama_models, get_model_context_length, output_token_tiers, get_model_capabilities
from cortex.auth import verify as verify_password, init as auth_init
from cortex.config import load as load_config, save as save_config
from cortex import kernel_client
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.routes.deps import require_user


def _fmt_token(t: int) -> str:
    if t >= 1048576:
        return f"{t // 1048576}M ({t:,})"
    if t >= 1024:
        return f"{t // 1024}K ({t:,})"
    return str(t)


def _model_option_html(model_id: str, selected: bool) -> str:
    """Model <option> with capability badges (vision, context length)."""
    from cortex.web.templates import h
    caps = get_model_capabilities(model_id)
    label = h(model_id)
    badges = []
    if caps.get("vision"):
        badges.append("📷")
    ctx = caps.get("context_length")
    if ctx:
        if ctx >= 1_000_000:
            badges.append("1M")
        elif ctx >= 128_000:
            badges.append(f"{ctx // 1000}K")
        else:
            badges.append(f"{ctx // 1000}K")
    badge_str = f" {' '.join(badges)}" if badges else ""
    title = f"Vision: {caps.get('vision', False)} | Context: {ctx or '?'} | Thinking: {caps.get('supports_thinking', False)}"
    return f'<option value="{h(model_id)}"{" selected" if selected else ""} title="{h(title)}">{label}{badge_str}</option>'


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/settings")
    async def settings_page(request: Request, user: str = Depends(require_user)):
        config = load_config()
        try:
            vault = await kernel_client.vault_list()
        except Exception:
            vault = []

        vault_rows = "".join(
            f"""<tr id="vault-row-{h(k)}">
                <td><code style='font-size:12px'>{h(k)}</code></td>
                <td>
                    <span id="vault-val-{h(k)}" class="vault-masked">••••••••</span>
                    <button type="button" class="btn-reveal" hx-get="/settings/vault/{h(k)}"
                            hx-target="#vault-val-{h(k)}" hx-swap="innerHTML" title="Reveal">
                        <span class="reveal-icon">{__import__('cortex.web.components', fromlist=['icon']).icon('eye')}</span>
                    </button>
                </td>
                <td style='text-align:right'>
                    <form hx-post="/settings/vault-delete" hx-target="#vault-row-{h(k)}" hx-swap="delete"
                          hx-confirm="Delete '{h(k)}'? Cannot be undone." style='display:inline'>
                        <input type="hidden" name="name" value="{h(k)}">
                        <button type="submit" class="btn-destroy btn-sm">Delete</button>
                    </form>
                </td>
            </tr>"""
            for k in vault
        ) or '<tr><td colspan="3" style="text-align:center;color:#8b949e;padding:24px">No secrets stored</td></tr>'

        model_name = config.get("model", {}).get("name", "deepseek-v4-flash")
        model_thinking = config.get("model", {}).get("thinking", "high")
        model_max_tokens = int(config.get("model", {}).get("max_tokens") or 65536)
        ctx_len = get_model_context_length(model_name)
        token_tiers = output_token_tiers(ctx_len)
        token_opts = "".join(
            f'<option value="{t}"{" selected" if t == model_max_tokens else ""}>{_fmt_token(t)}</option>'
            for t in token_tiers
        )
        ctx_display = f"{ctx_len:,}" if ctx_len else "(unknown)"

        available = list_ollama_models()
        if model_name not in available:
            available = sorted(set([model_name, *available]))
        model_opts = "".join(
            _model_option_html(m, m == model_name)
            for m in available
        )
        thinking_opts = "".join(
            f'<option value="{h(v)}"{" selected" if v == model_thinking else ""}>{h(l)}</option>'
            for v, l in [
                ("off", "Off — no reasoning"),
                ("low", "Low"),
                ("medium", "Medium"),
                ("high", "High (default)"),
                ("max", "Max — deepest reasoning"),
            ]
        )

        from cortex.web.components import icon
        return HTMLResponse(layout("Settings", f"""
        <div class="page-header">
            <h1>Settings</h1>
            <p>Model, secrets, and account settings.</p>
        </div>
        <div class="page-content">
            <div class="page-section">
                <h2>Model</h2>
                <div class="card-box" style="max-width:520px;margin:0 auto">
                    <form hx-post="/settings/model" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <label>Provider</label>
                            <div class="readonly-field">{icon('cloud')} Ollama Cloud · ollama.com</div>
                        </div>
                        <div class="form-control">
                            <label>Model</label>
                            <select name="model_name">{model_opts}</select>
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                Live list from your Ollama Cloud account.
                            </p>
                        </div>
                        <div class="form-control">
                            <label>Thinking / reasoning effort</label>
                            <select name="thinking">{thinking_opts}</select>
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                For reasoning-capable models. Ignored for models without reasoning support.
                            </p>
                        </div>
                        <div class="form-control">
                            <label>Context window</label>
                            <div class="readonly-field">{h(ctx_display)} tokens (total input + output)</div>
                        </div>
                        <div class="form-control">
                            <label>Max output tokens (per response)</label>
                            <select name="max_tokens">{token_opts}</select>
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                Output cap per response. Distinct from context window.
                            </p>
                        </div>
                        <button type="submit" class="btn btn-primary">Save</button>
                    </form>
                </div>
            </div>
            <div class="page-section">
                <h2>Defaults</h2>
                <div class="card-box" style="max-width:520px;margin:0 auto">
                    <form hx-post="/settings/defaults" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <label>Default mode for new sessions</label>
                            <select name="default_mode">
                                <option value="basic"{" selected" if config.get("auth", {}).get("default_mode", "basic") == "basic" else ""}>Basic — read-only tools</option>
                                <option value="ask"{" selected" if config.get("auth", {}).get("default_mode") == "ask" else ""}>Ask — browser + workspace with approval</option>
                                <option value="dangerous"{" selected" if config.get("auth", {}).get("default_mode") == "dangerous" else ""}>Dangerous — full trust, no approval</option>
                            </select>
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                New sessions start in this tier. Existing sessions keep their current tier.
                            </p>
                        </div>
                        <button type="submit" class="btn btn-primary">Save</button>
                    </form>
                </div>
            </div>
            <div class="page-section">
                <h2>Model Capabilities</h2>
                <p style="font-size:13px;color:#8b949e;margin:0 0 12px">
                    Capabilities for all available Ollama Cloud models. Per-session overrides
                    (model, thinking effort) are set in the chat header, not here.
                </p>
                <div class="table-container">
                    <table>
                        <thead><tr><th>Model</th><th>Vision</th><th>Context</th><th>Thinking</th></tr></thead>
                        <tbody>
                            {"".join(
                                f"""<tr>
                                <td><code style="font-size:12px">{h(m)}</code></td>
                                <td style="color:{'#3fb950' if get_model_capabilities(m).get('vision') else 'var(--text-muted)'}">
                                    {'Yes' if get_model_capabilities(m).get('vision') else '—'}
                                </td>
                                <td>{get_model_capabilities(m).get('context_length', '?') or '?'}</td>
                                <td style="color:{'#3fb950' if get_model_capabilities(m).get('supports_thinking') else 'var(--text-muted)'}">
                                    {'Yes' if get_model_capabilities(m).get('supports_thinking') else '—'}
                                </td>
                            </tr>"""
                                for m in available
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
            <div class="page-section" id="vault">
                <h2>Secrets</h2>
                <p style="font-size:13px;color:#8b949e;margin:0 0 12px">
                    Encrypted at rest. The agent sees them at runtime, never as plain text here.
                </p>
                <div id="vault-flash" style="margin-bottom:12px"></div>
                <div class="table-container" style="margin-bottom:16px">
                    <table>
                        <thead><tr><th>Name</th><th>Value</th><th style='width:80px'></th></tr></thead>
                        <tbody>{vault_rows}</tbody>
                    </table>
                </div>
                <div class="card-box" style="max-width:500px">
                    <h3 style='margin:0 0 12px;font-size:14px;font-weight:600'>Add secret</h3>
                    <form hx-post="/settings/vault" hx-target="#vault-flash" hx-swap="innerHTML"
                          hx-on::after-request="if(event.detail.successful) this.reset()">
                        <div class="form-control">
                            <label>Name</label>
                            <input type="text" name="name" placeholder="API_TOKEN" required>
                        </div>
                        <div class="form-control">
                            <label>Value</label>
                            <input type="password" name="value" required>
                        </div>
                        <button type="submit" class="btn btn-primary">Save secret</button>
                    </form>
                </div>
            </div>
            <div class="page-section">
                <h2>Password</h2>
                <div class="card-box" style="max-width:500px">
                    <form hx-post="/settings/password" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <label>Current password</label>
                            <input type="password" name="current" required>
                        </div>
                        <div class="form-control">
                            <label>New password</label>
                            <input type="password" name="new_password" required>
                        </div>
                        <button type="submit" class="btn btn-primary">Change password</button>
                    </form>
                </div>
            </div>
        </div>
        """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS, user=user))

    @r.post("/settings/model")
    async def settings_model(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        config = load_config()
        config.setdefault("model", {})
        config["model"]["name"] = form.get("model_name", "deepseek-v4-flash")
        config["model"]["thinking"] = form.get("thinking", "high")
        try:
            mt = int(form.get("max_tokens", 65536))
            ctx = get_model_context_length(config["model"]["name"])
            if ctx:
                mt = min(mt, ctx)
            config["model"]["max_tokens"] = mt
        except (TypeError, ValueError):
            config["model"]["max_tokens"] = 65536
        save_config(config)
        return RedirectResponse("/settings", status_code=303)

    @r.post("/settings/defaults")
    async def settings_defaults(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        config = load_config()
        config.setdefault("auth", {})
        config["auth"]["default_mode"] = form.get("default_mode", "basic")
        save_config(config)
        return RedirectResponse("/settings", status_code=303)

    @r.post("/settings/vault")
    async def settings_vault(request: Request, user: str = Depends(require_user)):
        from cortex.web.components import icon
        form = await request.form()
        name = form.get("name", "").strip()
        value = form.get("value", "")
        if not name or not value or not value.strip():
            return HTMLResponse("<div class='flash flash-error'>Name and value are required</div>")
        try:
            await kernel_client.vault_set(name, value)
            return HTMLResponse(f"<div class='flash flash-success'>Secret '{h(name)}' saved</div>")
        except Exception as e:
            return HTMLResponse(f"<div class='flash flash-error'>Failed: {h(str(e))}</div>")

    @r.get("/settings/vault/{name}")
    async def settings_vault_reveal(request: Request, name: str, user: str = Depends(require_user)):
        from cortex.web.components import icon
        try:
            val = await kernel_client.vault_reveal(name)
        except Exception as e:
            return HTMLResponse(f"<span style='color:#f85149'>Vault error: {h(str(e))}</span>")
        if val is None:
            return HTMLResponse("<span style='color:#f85149'>Not found</span>")
        if len(val) <= 8:
            masked = "•" * len(val)
        else:
            masked = val[:4] + "•" * (len(val) - 8) + val[-4:]
        return HTMLResponse(
            f"""<code style='font-size:12px;color:#3fb950'>{h(masked)}</code>
            <button type="button" onclick="this.previousElementSibling.textContent='{h(val)}';this.remove()"
                    style='padding:0 4px;font-size:11px'>Show all</button>"""
        )

    @r.post("/settings/vault-delete")
    async def settings_vault_delete(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        if form.get("name"):
            try:
                await kernel_client.vault_delete(form.get("name"))
            except Exception:
                pass
        return HTMLResponse("")

    @r.post("/settings/password")
    async def settings_password(request: Request, user: str = Depends(require_user)):
        from cortex.web.components import icon
        form = await request.form()
        if not verify_password(form.get("current", "")):
            return HTMLResponse(layout("Settings", """
            <div style="max-width:500px;margin:40px auto;padding:0 16px">
                <div style="background:#3d1c1c;border:1px solid #f8514960;border-radius:6px;
                            padding:12px 16px;color:#f85149;font-size:13px">
                    Current password is incorrect
                </div>
                <div style="margin-top:16px"><a href="/settings" class="btn">Back</a></div>
            </div>
            """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS))
        if form.get("new_password"):
            auth_init(form.get("new_password"))
        return RedirectResponse("/settings", status_code=303)

    return r


router = make_router()
