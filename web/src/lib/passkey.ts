// Passkey ceremonies in the browser: options from core, the browser's prompt, and the answer back to core.
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import ipaddr from "ipaddr.js";
import { api } from "./api.ts";
import { errorText } from "./format.ts";

const isIpHost = (h: string) => ipaddr.isValid(h.startsWith("[") ? h.slice(1, -1) : h);

/** Why passkeys cannot be used at this address, or null when they can. */
export function passkeyBlocked(): string | null {
  if (!window.isSecureContext) return "Passkeys need HTTPS or localhost.";
  if (isIpHost(location.hostname)) return "Passkeys need a name such as localhost, not an IP address.";
  if (!browserSupportsWebAuthn()) return "This browser does not support passkeys.";
  return null;
}

/** A closed or timed-out prompt is not an error worth more than one line. */
export function passkeyError(e: unknown): string {
  if (e instanceof WebAuthnError && e.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") return "This device already has a passkey for this address.";
  if (e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError")) return "The passkey prompt was closed or timed out.";
  return errorText(e);
}

export const isAbort = (e: unknown) => e instanceof Error && (e.name === "AbortError" || (e instanceof WebAuthnError && e.code === "ERROR_CEREMONY_ABORTED"));

/** The caller has the password, and a code when two-factor is on. */
export async function addPasskey(password: string, code?: string) {
  const c = await api.passkeyOptions(password, code);
  return api.addPasskey(c.id, await startRegistration({ optionsJSON: c.options as PublicKeyCredentialCreationOptionsJSON }));
}

/** `autofill`: wait for the user to pick a passkey from the password field's suggestions. */
export async function signInWithPasskey(autofill = false) {
  const c = await api.passkeyLoginOptions();
  await api.passkeyLogin(c.id, await startAuthentication({ optionsJSON: c.options as PublicKeyCredentialRequestOptionsJSON, useBrowserAutofill: autofill }));
}

export const autofillAvailable = () => browserSupportsWebAuthnAutofill();

/** Ends a pending prompt, such as the autofill one when the page closes. */
export const cancelPasskey = () => WebAuthnAbortService.cancelCeremony();
