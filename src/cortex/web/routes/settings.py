"""Settings routes — model, vault secrets, and password management."""

from fastapi import Request, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from cortex.agent import list_ollama_models, get_model_context_length, output_token_tiers, get_model_capabilities, is_ollama_cloud
from cortex.auth import verify as verify_password, init as auth_init
from cortex.config import load as load_config, save as save_config
from cortex import kernel_client
from cortex.web.templates import layout, h, _MODE_ACTIVE_CSS, _MODE_HOVER_CSS
from cortex.web.routes.deps import require_user
from cortex.web.components import icon, model_option


def _fmt_token(t: int) -> str:
    if t >= 1048576:
        return f"{t // 1048576}M ({t:,})"
    if t >= 1024:
        return f"{t // 1024}K ({t:,})"
    return str(t)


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
                        <span class="reveal-icon">{icon('eye')}</span>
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
        ) or '<tr><td colspan="3" style="text-align:center;color:var(--text-secondary);padding:24px">No secrets stored</td></tr>'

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
        <div class="page-content">
            <div class="page-section">
                <h2>Model</h2>
                <div class="card-box" style="max-width:520px;margin:0 auto">
                    <form hx-post="/settings/model" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <label>Base URL</label>
                            <input type="text" name="base_url" value="{h(model_base_url)}"
                                   placeholder="https://ollama.com/v1">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                Any OpenAI-compatible endpoint -- Ollama Cloud, a local Ollama
                                (e.g. http://host.docker.internal:11434/v1), or another provider's
                                compatible API. {icon('cloud')} {"Ollama Cloud" if model_is_ollama_cloud else "Custom endpoint"}
                            </p>
                        </div>
                        <div class="form-control">
                            <label>API Key</label>
                            <input type="password" name="api_key" placeholder="Leave blank to keep unchanged / no auth needed">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                {"Stored as OLLAMA_TOKEN." if model_is_ollama_cloud else "Stored as MODEL_API_KEY. Most local/self-hosted endpoints don't need one."}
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
                    Judges whether a pending destructive-looking action (dangerous mode, or a
                    real-browser action) needs your approval before it runs. Independent of the
                    main model above on purpose -- this can stay small/local/free while the main
                    model uses something else entirely. See cortex.classifier's docstring for why
                    it must never be trusted to auto-approve on its own.
                </p>
                <div class="card-box" style="max-width:520px;margin:0 auto">
                    <form hx-post="/settings/classifier" hx-target="body" hx-swap="outerHTML">
                        <div class="form-control">
                            <label>Base URL</label>
                            <input type="text" name="base_url" value="{h(classifier_base_url)}"
                                   placeholder="http://host.docker.internal:11434/v1">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                Any OpenAI-compatible endpoint. {icon('cloud')} {"Ollama Cloud" if classifier_is_ollama_cloud else "Custom endpoint"}
                            </p>
                        </div>
                        <div class="form-control">
                            <label>API Key</label>
                            <input type="password" name="api_key" placeholder="Leave blank to keep unchanged / no auth needed">
                            <p style="font-size:11px;color:var(--text-muted);margin:6px 0 0">
                                {"Stored as OLLAMA_TOKEN (shared with the main model above)." if classifier_is_ollama_cloud else "Stored as MODEL_API_KEY (shared with the main model above)."}
                                Write-only -- never shown here once saved.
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
                                A slow/unreachable classifier fails closed (flags the action) rather
                                than blocking forever -- see cortex.classifier.classify's docstring.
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
            secret_name = "OLLAMA_TOKEN" if is_ollama_cloud(base_url) else "MODEL_API_KEY"
            try:
                await kernel_client.vault_set(secret_name, api_key)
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
        # Same vault secret names and same blank-means-unchanged semantics
        # as /settings/model -- both share OLLAMA_TOKEN/MODEL_API_KEY by
        # base_url, not separate per-purpose secrets, since they're the
        # same kind of credential for the same kind of endpoint.
        api_key = (form.get("api_key") or "").strip()
        if api_key:
            secret_name = "OLLAMA_TOKEN" if is_ollama_cloud(base_url) else "MODEL_API_KEY"
            try:
                await kernel_client.vault_set(secret_name, api_key)
            except Exception:
                pass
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
            """, mode_active=_MODE_ACTIVE_CSS, mode_hover=_MODE_HOVER_CSS))
        if form.get("new_password"):
            auth_init(form.get("new_password"))
        return RedirectResponse("/settings", status_code=303)

    return r


router = make_router()
