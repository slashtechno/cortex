"""Settings routes — model, vault secrets, and password management."""

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from cortex.agent import list_ollama_models, get_model_context_length, output_token_tiers, get_model_capabilities, is_ollama_cloud
from cortex.auth import verify as verify_password, init as auth_init
from cortex.auth import totp as totp_auth
from cortex.config import load as load_config, save as save_config
from cortex import kernel_client
from cortex.web.templates import layout, h
from cortex.web.routes.deps import require_user
from cortex.web.components import icon, model_option
from cortex.skills.registry import list_active as _list_active_skills, list_pending as _list_pending_skills, get_pending as _get_pending_skill


# Secrets Cortex itself declares and uses -- not tied to any skill, so
# _declared_secrets() (skill-manifest-driven) would never know about them.
# Without this, a legitimate, expected secret like LLM_API_KEY would carry
# the same "not declared" badge as an orphaned leftover from a deleted
# skill, which is misleading: one means "investigate, this might be safe to
# remove," the other means "this is exactly what's supposed to be here."
CORE_SECRETS = {"LLM_API_KEY"}


def _fmt_token(t: int) -> str:
    if t >= 1048576:
        return f"{t // 1048576}M ({t:,})"
    if t >= 1024:
        return f"{t // 1024}K ({t:,})"
    return str(t)


def _declared_secrets() -> dict[str, list[dict]]:
    """Every secret name any skill (active or pending review) declares,
    mapped to the skill(s) that declare it. Aggregating this here -- rather
    than only showing it inline on the Skills page -- is what makes Settings
    the one place that actually answers "what secrets does this app need,"
    instead of that only being discoverable via an ephemeral chat banner or
    by reading each skill's own row one at a time."""
    out: dict[str, list[dict]] = {}
    for s in _list_active_skills():
        for name in s.get("requires", {}).get("secrets", []):
            out.setdefault(name, []).append({"skill": s["name"], "status": "active"})
    for stub in _list_pending_skills():
        p = _get_pending_skill(stub["id"])
        if not p:
            continue
        for name in p.get("requires", {}).get("secrets", []):
            out.setdefault(name, []).append({"skill": p["name"], "status": "pending review"})
    return out


def _totp_section_html(pending_secret: str | None = None, error: str = "",
                       recovery_codes: list[str] | None = None) -> str:
    """Renders one of four states: just-confirmed (showing recovery codes
    once), enabled, pending confirmation (QR-less -- shows the otpauth://
    URI + raw secret for manual entry, avoiding a new QR-image dependency),
    or disabled."""
    error_html = (f'<div style="color:var(--danger);font-size:12px;margin-bottom:8px">{h(error)}</div>'
                  if error else '')

    if recovery_codes:
        codes_html = "<br>".join(h(c) for c in recovery_codes)
        return f"""
        <div style="background:#1c2128;border:1px solid #30363d;border-radius:6px;padding:12px 16px;margin-bottom:12px">
            <div style="font-size:13px;font-weight:600;color:#e6edf3">2FA enabled</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">
                Save these recovery codes now -- each works once, in place of an
                authenticator code, if you lose access to your device. They will
                not be shown again.
            </div>
            <code style="display:block;margin-top:8px;font-size:12px;line-height:1.8">{codes_html}</code>
        </div>
        <button type="button" class="btn btn-primary" hx-get="/settings/totp-refresh" hx-target="#totp-box"
                hx-swap="innerHTML">Done</button>
        """

    if pending_secret:
        uri = totp_auth.provisioning_uri(pending_secret)
        return f"""
        {error_html}
        <p style="font-size:12px;color:var(--text-secondary)">
            Add this to an authenticator app (1Password, Google/Microsoft Authenticator, etc.) --
            paste the setup link if it supports that, or add manually with this secret. Or skip the
            app: <code>docker compose exec cortex cortex-totp</code> prints live codes from a
            terminal.
        </p>
        <div class="form-control">
            <label>Secret</label>
            <code style="font-size:12px;word-break:break-all">{h(pending_secret)}</code>
        </div>
        <div class="form-control">
            <label>Setup link</label>
            <code style="font-size:11px;word-break:break-all">{h(uri)}</code>
        </div>
        <form hx-post="/settings/totp-confirm" hx-target="#totp-box" hx-swap="innerHTML">
            <div class="form-control">
                <label>Enter the 6-digit code to confirm</label>
                <input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" required>
            </div>
            <button type="submit" class="btn btn-primary">Confirm & enable</button>
        </form>
        """

    enabled, remaining = totp_auth.status()
    if enabled:
        return f"""
        {error_html}
        <p style="font-size:12px;color:var(--text-secondary)">
            Enabled -- required on every login, alongside your password.
            {remaining} recovery code(s) remaining.
        </p>
        <form hx-post="/settings/totp-disable" hx-target="#totp-box" hx-swap="innerHTML">
            <div class="form-control">
                <label>Current password (to confirm)</label>
                <input type="password" name="current" required>
            </div>
            <button type="submit" class="btn" style="color:var(--danger);border-color:var(--danger)">Disable 2FA</button>
        </form>
        """

    return f"""
    {error_html}
    <p style="font-size:12px;color:var(--text-secondary)">
        Not enabled. Strongly recommended if this instance is reachable from
        the internet at all -- login currently only needs the password.
    </p>
    <form hx-post="/settings/totp-enable" hx-target="#totp-box" hx-swap="innerHTML">
        <button type="submit" class="btn btn-primary">Set up 2FA</button>
    </form>
    """


def make_router():
    r = __import__('fastapi').APIRouter()

    @r.get("/settings")
    async def settings_page(request: Request, user: str = Depends(require_user)):
        config = load_config()
        try:
            vault = await kernel_client.vault_list()
        except Exception:
            vault = []

        declared = _declared_secrets()

        def _vault_badge(name: str) -> str:
            if name in CORE_SECRETS:
                return '<span class="badge badge-blue" style="margin-left:6px;font-size:10px" title="Used by Cortex itself, not tied to any skill.">core</span>'
            if name in declared:
                return ''
            return ('<span class="badge" style="margin-left:6px;font-size:10px" '
                    'title="No active or pending skill declares this secret. It may still be in use elsewhere -- check before deleting.">not declared</span>')

        vault_rows = "".join(
            f"""<tr id="vault-row-{h(k)}" class="hover-row">
                <td><code style='font-size:12px'>{h(k)}</code>
                    {_vault_badge(k)}
                </td>
                <td>
                    <span id="vault-val-{h(k)}" class="vault-masked">••••••••</span>
                    <button type="button" class="btn-reveal" hx-get="/settings/vault/{h(k)}"
                            hx-target="#vault-val-{h(k)}" hx-swap="innerHTML" title="Reveal">
                        <span class="reveal-icon">{icon('eye')}</span>
                    </button>
                </td>
                <td style='text-align:right'>
                    <form hx-post="/settings/vault-delete" hx-target="#vault-row-{h(k)}" hx-swap="delete"
                          hx-confirm="Delete '{h(k)}'? Cannot be undone." style='display:inline'>
                        <input type="hidden" name="name" value="{h(k)}">
                        <button type="submit" class="btn-icon-session row-action" title="Delete secret">{icon('trash')}</button>
                    </form>
                </td>
            </tr>"""
            for k in vault
        ) or '<tr><td colspan="3" style="text-align:center;color:var(--text-secondary);padding:24px">No secrets stored</td></tr>'

        # Declared-but-missing secrets: the actionable subset of `declared`
        # (already-set ones show as ordinary rows above with no extra call
        # to action needed). Collapsed by default so a healthy vault with
        # nothing outstanding doesn't clutter the page -- this replaces the
        # old "only ever surfaced as an ephemeral chat banner" flow.
        missing = {name: skills for name, skills in declared.items() if name not in vault}
        if missing:
            missing_rows = "".join(
                f"""<div class="secret-need">
                    <div class="secret-need-info">
                        <span class="secret-need-name">{h(name)}</span>
                        <span class="secret-need-source">needed by {', '.join(f"{h(d['skill'])} ({h(d['status'])})" for d in skills)}</span>
                    </div>
                    <form class="secret-need-form" hx-post="/settings/vault" hx-target="#vault-flash" hx-swap="innerHTML"
                          hx-on::after-request="if(event.detail.successful) this.reset()">
                        <input type="hidden" name="name" value="{h(name)}">
                        <input type="password" name="value" placeholder="value" autocomplete="off">
                        <button type="submit" class="btn-sm">Set</button>
                    </form>
                </div>"""
                for name, skills in missing.items()
            )
            declared_missing_html = f"""<details class="secret-need-list" open>
                <summary style="cursor:pointer;font-size:13px;color:var(--text-secondary);padding:10px 14px">
                    Needed by skills, not yet set ({len(missing)})
                </summary>
                {missing_rows}
            </details>"""
        else:
            declared_missing_html = ""

        model_name = config.get("model", {}).get("name", "deepseek-v4-flash")
        model_base_url = config.get("model", {}).get("base_url") or "https://ollama.com/v1"
        model_thinking = config.get("model", {}).get("thinking", "high")
        model_max_tokens = int(config.get("model", {}).get("max_tokens") or 65536)
        model_is_ollama_cloud = is_ollama_cloud(model_base_url)
        ctx_len = get_model_context_length(model_name) if model_is_ollama_cloud else None
        token_tiers = output_token_tiers(ctx_len)
        token_opts = "".join(
            f'<option value="{t}"{" selected" if t == model_max_tokens else ""}>{_fmt_token(t)}</option>'
            for t in token_tiers
        )
        ctx_display = f"{ctx_len:,}" if ctx_len else "(unknown)"

        # Any Ollama-shaped endpoint (cloud or local) exposes /v1/models, so
        # try it regardless of which this is -- list_ollama_models returns []
        # on a genuinely non-Ollama endpoint, and that's the actual signal
        # for falling back to a free-text field, not the cloud/local split.
        available = list_ollama_models(model_base_url)
        has_catalog = bool(available)
        if model_name not in available:
            available = sorted(set([model_name, *available]))
        model_opts = "".join(
            model_option(m, m == model_name)
            for m in available
        )

        classifier_cfg = config.get("classifier", {}) or {}
        classifier_base_url = classifier_cfg.get("base_url") or "http://host.docker.internal:11434/v1"
        classifier_model = classifier_cfg.get("name") or "gemma4:e2b-mlx"
        classifier_timeout = int(classifier_cfg.get("timeout_s") or 20)
        classifier_is_ollama_cloud = is_ollama_cloud(classifier_base_url)
        classifier_available = list_ollama_models(classifier_base_url)
        classifier_has_catalog = bool(classifier_available)
        if classifier_model not in classifier_available:
            classifier_available = sorted(set([classifier_model, *classifier_available]))
        classifier_model_opts = "".join(
            model_option(m, m == classifier_model)
            for m in classifier_available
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

        return HTMLResponse(layout("Settings", f"""
        <div class="page-header">
            <h1>Settings</h1>
            <p>Model, secrets, and account settings.</p>
        </div>
        <div class="page-content" style="max-width:720px">
            <div class="page-section">
                <h2>Model</h2>
                <div class="card-box">
                    <form hx-post="/settings/model" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                                <label style="margin:0">Base URL</label>
                                <span class="badge{' badge-blue' if model_is_ollama_cloud else ''}">
                                    {icon('cloud')} {"Ollama Cloud" if model_is_ollama_cloud else "Custom endpoint"}
                                </span>
                            </div>
                            <input type="text" name="base_url" value="{h(model_base_url)}"
                                   placeholder="https://ollama.com/v1">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                Any OpenAI-compatible endpoint -- Ollama Cloud, a local Ollama
                                (e.g. http://host.docker.internal:11434/v1), or another provider's
                                compatible API.
                            </p>
                        </div>
                        <div class="form-control">
                            <label>API Key</label>
                            <input type="password" name="api_key" placeholder="Leave blank to keep unchanged / no auth needed">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                Stored as LLM_API_KEY. {"" if model_is_ollama_cloud else "Most local/self-hosted endpoints don't need one."}
                                Write-only -- never shown here once saved.
                            </p>
                        </div>
                        <div class="form-control">
                            <label>Model</label>
                            {f'<select name="model_name">{model_opts}</select>' if has_catalog else
                              f'<input type="text" name="model_name" value="{h(model_name)}" placeholder="e.g. gemma4:e2b-mlx">'}
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                {"Live list from this endpoint." if has_catalog else "Exact model id/tag as your endpoint expects it."}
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
                <h2>Risk Classifier</h2>
                <p style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">
                    Screens actions that would otherwise run with no approval (dangerous mode, or a
                    real-browser action) and pauses only the ones that look risky or irreversible --
                    everything else proceeds automatically. Independent of the main model above, so
                    it can stay small/local/free. It's a judgment call, not a guarantee: anything it
                    can't confidently clear (including a timeout or bad response) gets flagged
                    rather than let through.
                </p>
                <div class="card-box">
                    <form hx-post="/settings/classifier" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                                <label style="margin:0">Base URL</label>
                                <span class="badge{' badge-blue' if classifier_is_ollama_cloud else ''}">
                                    {icon('cloud')} {"Ollama Cloud" if classifier_is_ollama_cloud else "Custom endpoint"}
                                </span>
                            </div>
                            <input type="text" name="base_url" value="{h(classifier_base_url)}"
                                   placeholder="http://host.docker.internal:11434/v1">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                Any OpenAI-compatible endpoint -- uses the same LLM_API_KEY as Model above.
                            </p>
                        </div>
                        <div class="form-control">
                            <label>Model</label>
                            {f'<select name="model_name">{classifier_model_opts}</select>' if classifier_has_catalog else
                              f'<input type="text" name="model_name" value="{h(classifier_model)}" placeholder="e.g. gemma4:e2b-mlx">'}
                        </div>
                        <div class="form-control">
                            <label>Timeout (seconds)</label>
                            <input type="number" name="timeout_s" value="{classifier_timeout}" min="1" max="120">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                If the classifier doesn't respond in time, the action is flagged for
                                your review rather than silently allowed.
                            </p>
                        </div>
                        <button type="submit" class="btn btn-primary">Save</button>
                    </form>
                </div>
            </div>
            <div class="page-section">
                <h2>Defaults</h2>
                <div class="card-box">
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
                <p style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">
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
                <p style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">
                    Encrypted at rest. The agent sees them at runtime, never as plain text here.
                </p>
                <div id="vault-flash" style="margin-bottom:12px"></div>
                {declared_missing_html}
                <div class="table-container">
                    <table>
                        <thead><tr><th>Name</th><th>Value</th><th style='width:80px'></th></tr></thead>
                        <tbody>{vault_rows}</tbody>
                    </table>
                    <div class="table-add-row table-add-row-inline">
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
            </div>
            <div class="page-section">
                <h2>Advanced</h2>
                <div style="display:flex;gap:10px;max-width:520px;margin:0 auto">
                    <a href="/tools" class="card-box" style="margin:0;flex:1;text-decoration:none;color:inherit;display:flex;align-items:center;gap:10px">
                        {icon('tools')} <span style="font-size:13px;font-weight:600">Tools</span>
                    </a>
                    <a href="/mcp" class="card-box" style="margin:0;flex:1;text-decoration:none;color:inherit;display:flex;align-items:center;gap:10px">
                        {icon('diagram-3')} <span style="font-size:13px;font-weight:600">MCP</span>
                    </a>
                </div>
            </div>
            <div class="page-section">
                <h2>Password</h2>
                <div class="card-box">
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
            <div class="page-section">
                <h2>Two-factor authentication</h2>
                <div class="card-box" id="totp-box">
                    {_totp_section_html()}
                </div>
            </div>
        </div>
        """, user=user))

    @r.post("/settings/model")
    async def settings_model(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        config = load_config()
        config.setdefault("model", {})
        base_url = (form.get("base_url") or "https://ollama.com/v1").strip()
        config["model"]["base_url"] = base_url
        config["model"]["name"] = form.get("model_name", "deepseek-v4-flash")
        config["model"]["thinking"] = form.get("thinking", "high")
        # Blank means "leave whatever's already stored" -- this field never
        # shows an existing value (write-only, like the Secrets table's
        # masked rows), so blank can't be distinguished from "no change
        # intended" vs "clear it"; treat it as the former.
        api_key = (form.get("api_key") or "").strip()
        if api_key:
            try:
                await kernel_client.vault_set("LLM_API_KEY", api_key)
            except Exception:
                pass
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

    @r.post("/settings/classifier")
    async def settings_classifier(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        config = load_config()
        config.setdefault("classifier", {})
        base_url = (form.get("base_url") or "http://host.docker.internal:11434/v1").strip()
        config["classifier"]["base_url"] = base_url
        config["classifier"]["name"] = form.get("model_name", "gemma4:e2b-mlx")
        try:
            config["classifier"]["timeout_s"] = max(1, min(120, int(form.get("timeout_s", 20))))
        except (TypeError, ValueError):
            config["classifier"]["timeout_s"] = 20
        # No separate API key here -- the classifier shares LLM_API_KEY with
        # the main model (set once, in the Model section above). A second
        # "API Key" field on this form implied you could set them
        # differently, which was never actually true once both read the
        # same vault secret.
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
        try:
            val = await kernel_client.vault_reveal(name)
        except Exception as e:
            return HTMLResponse(f"<span style='color:var(--danger)'>Vault error: {h(str(e))}</span>")
        if val is None:
            return HTMLResponse("<span style='color:var(--danger)'>Not found</span>")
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
        form = await request.form()
        if not verify_password(form.get("current", "")):
            return HTMLResponse(layout("Settings", """
            <div style="max-width:500px;margin:40px auto;padding:0 16px">
                <div style="background:#3d1c1c;border:1px solid #f8514960;border-radius:6px;
                            padding:12px 16px;color:var(--danger);font-size:13px">
                    Current password is incorrect
                </div>
                <div style="margin-top:16px"><a href="/settings" class="btn">Back</a></div>
            </div>
            """))
        if form.get("new_password"):
            auth_init(form.get("new_password"))
        return RedirectResponse("/settings", status_code=303)

    @r.post("/settings/totp-enable")
    async def settings_totp_enable(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        # Re-rolling an already-enabled secret needs the current password --
        # otherwise anyone who merely holds a session cookie could silently
        # regenerate it (pending_secret() would flip totp_enabled to False
        # immediately, dropping 2FA enforcement until re-confirmed). First-
        # time setup (not yet enabled) doesn't need this extra check.
        reroll_ok = verify_password(form.get("current", ""))
        secret = totp_auth.pending_secret(reroll_password_ok=reroll_ok)
        if secret is None:
            return HTMLResponse(_totp_section_html(error="Enter your current password to reset 2FA"))
        return HTMLResponse(_totp_section_html(pending_secret=secret))

    @r.post("/settings/totp-confirm")
    async def settings_totp_confirm(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        codes = totp_auth.confirm(form.get("code", ""))
        if codes:
            return HTMLResponse(_totp_section_html(recovery_codes=codes))
        secret = totp_auth.pending_secret()
        return HTMLResponse(_totp_section_html(pending_secret=secret, error="Incorrect code -- try again"))

    @r.get("/settings/totp-refresh")
    async def settings_totp_refresh(request: Request, user: str = Depends(require_user)):
        return HTMLResponse(_totp_section_html())

    @r.post("/settings/totp-disable")
    async def settings_totp_disable(request: Request, user: str = Depends(require_user)):
        form = await request.form()
        if not verify_password(form.get("current", "")):
            return HTMLResponse(_totp_section_html(error="Current password is incorrect"))
        totp_auth.disable(password_ok=True)
        return HTMLResponse(_totp_section_html())

    return r


router = make_router()
