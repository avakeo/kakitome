import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";

/** テストで使う、ソフトウェアのパスキー。ES256 の鍵で、本物と同じ形の応答を作る。 */

type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>;

function head(major: number, n: number): number[] {
  const m = major << 5;
  if (n < 24) return [m | n];
  if (n < 0x100) return [m | 24, n];
  if (n < 0x10000) return [m | 25, n >> 8, n & 0xff];
  return [m | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

type Bytes = Uint8Array<ArrayBuffer>;

function cbor(value: Cbor): Bytes {
  if (typeof value === "number") {
    return new Uint8Array(value >= 0 ? head(0, value) : head(1, -1 - value));
  }
  if (typeof value === "string") {
    const bytes = utf8(value);
    return concat(new Uint8Array(head(3, bytes.length)), bytes);
  }
  if (value instanceof Uint8Array) return concat(new Uint8Array(head(2, value.length)), value);
  const parts: Bytes[] = [new Uint8Array(head(5, value.size))];
  for (const [k, v] of value) parts.push(cbor(k), cbor(v));
  return concat(...parts);
}

function utf8(text: string): Bytes {
  return new Uint8Array(new TextEncoder().encode(text));
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

function uint32(n: number): Bytes {
  return new Uint8Array([(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
}

/** WebCrypto の署名（r || s）を、WebAuthn の DER の形にする。 */
function derSignature(raw: Bytes): Bytes {
  const integer = (bytes: Bytes) => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    let body = bytes.slice(i);
    if ((body[0] ?? 0) & 0x80) body = concat(new Uint8Array([0]), body);
    return concat(new Uint8Array([0x02, body.length]), body);
  };
  const seq = concat(integer(raw.slice(0, 32)), integer(raw.slice(32)));
  return concat(new Uint8Array([0x30, seq.length]), seq);
}

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

export type AuthenticatorOptions = {
  /** 指紋・顔・PIN で確かめたことにするか。既定は true。 */
  userVerified?: boolean;
  /** 署名のたびに counter を増やすか。既定は false（同期されるパスキーと同じく 0 のまま）。 */
  countUp?: boolean;
};

export async function createAuthenticator(options: AuthenticatorOptions = {}) {
  const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
  const credentialId = crypto.getRandomValues(new Uint8Array(16));
  const id = isoBase64URL.fromBuffer(credentialId);
  let counter = 0;
  let userVerified = options.userVerified !== false;
  let userHandle: string | undefined;

  const flags = (extra = 0) => FLAG_UP | (userVerified ? FLAG_UV : 0) | extra;
  const nextCounter = () => (options.countUp ? ++counter : counter);

  const clientData = (type: string, challenge: string, origin: string) =>
    utf8(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    id,
    /** 指紋・顔・PIN で確かめたことにするかを変える。 */
    setUserVerified(value: boolean) {
      userVerified = value;
    },
    /** counter を 1 つ戻す（複製された認証器のふりをする）。 */
    rewind() {
      counter = Math.max(0, counter - 1);
    },
    /** 登録（navigator.credentials.create）の応答を作る。 */
    async register(
      creation: Omit<PublicKeyCredentialCreationOptionsJSON, "extensions">,
      origin: string,
    ): Promise<RegistrationResponseJSON> {
      userHandle = creation.user.id;
      const coseKey = cbor(
        new Map<Cbor, Cbor>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, new Uint8Array(isoBase64URL.toBuffer(jwk.x ?? ""))],
          [-3, new Uint8Array(isoBase64URL.toBuffer(jwk.y ?? ""))],
        ]),
      );
      const authData = concat(
        await sha256(utf8(creation.rp.id ?? "")),
        new Uint8Array([flags(FLAG_AT)]),
        uint32(nextCounter()),
        new Uint8Array(16),
        new Uint8Array([0, credentialId.length]),
        credentialId,
        coseKey,
      );
      const attestationObject = cbor(
        new Map<Cbor, Cbor>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      );
      return {
        id,
        rawId: id,
        type: "public-key",
        response: {
          clientDataJSON: isoBase64URL.fromBuffer(
            clientData("webauthn.create", creation.challenge, origin),
          ),
          attestationObject: isoBase64URL.fromBuffer(attestationObject),
          transports: ["internal"],
        },
        clientExtensionResults: {},
      };
    },

    /** ログイン（navigator.credentials.get）の応答を作る。 */
    async authenticate(
      request: PublicKeyCredentialRequestOptionsJSON,
      origin: string,
    ): Promise<AuthenticationResponseJSON> {
      const clientDataJSON = clientData("webauthn.get", request.challenge, origin);
      const authData = concat(
        await sha256(utf8(request.rpId ?? "")),
        new Uint8Array([flags()]),
        uint32(nextCounter()),
      );
      const signed = concat(authData, await sha256(clientDataJSON));
      const raw = new Uint8Array(
        await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, signed),
      );
      return {
        id,
        rawId: id,
        type: "public-key",
        response: {
          clientDataJSON: isoBase64URL.fromBuffer(clientDataJSON),
          authenticatorData: isoBase64URL.fromBuffer(authData),
          signature: isoBase64URL.fromBuffer(derSignature(raw)),
          ...(userHandle === undefined ? {} : { userHandle }),
        },
        clientExtensionResults: {},
      };
    },
  };
}
