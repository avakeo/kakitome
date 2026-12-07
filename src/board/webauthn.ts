import {
  type AuthenticatorTransport,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type RegistrationResponseJSON,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { decodeClientDataJSON, isoBase64URL } from "@simplewebauthn/server/helpers";

/** design.md 7 章の値。 */
export const ALGORITHMS = [-7, -257];

/**
 * 登録のオプション。extensions を使わないので型から外す。
 * extensions を含めると、Durable Object の RPC で送れる型とみなされない。
 */
export type CreationOptions = Omit<PublicKeyCredentialCreationOptionsJSON, "extensions">;

export type WebAuthnConfig = { rpID: string; origins: string[] };

export function readConfig(env: { RP_ID: string; ORIGINS: string }): WebAuthnConfig {
  return {
    rpID: env.RP_ID,
    origins: env.ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ""),
  };
}

export function registrationOptions(
  config: WebAuthnConfig,
  input: {
    challenge: string;
    userId: string;
    exclude?: { id: string; transports?: AuthenticatorTransport[] }[];
  },
): Promise<CreationOptions> {
  return generateRegistrationOptions({
    rpName: "kakitome",
    rpID: config.rpID,
    userName: "kakitome",
    userID: new Uint8Array(new TextEncoder().encode(input.userId)),
    challenge: new Uint8Array(isoBase64URL.toBuffer(input.challenge)),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: ALGORITHMS,
    excludeCredentials: input.exclude ?? [],
  });
}

/** 応答の clientDataJSON からチャレンジを取り出す。読めなければ null。 */
export function challengeOf(response: { response?: { clientDataJSON?: unknown } }): string | null {
  try {
    const data = response.response?.clientDataJSON;
    if (typeof data !== "string") return null;
    const challenge = decodeClientDataJSON(data).challenge;
    return typeof challenge === "string" ? challenge : null;
  } catch {
    return null;
  }
}

/** 登録の応答を確かめる。だめなら null（例外は外に出さない）。 */
export async function verifyRegistration(
  config: WebAuthnConfig,
  response: RegistrationResponseJSON,
  challenge: string,
): Promise<WebAuthnCredential | null> {
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: config.origins,
      expectedRPID: config.rpID,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    });
    return result.verified ? result.registrationInfo.credential : null;
  } catch {
    return null;
  }
}
