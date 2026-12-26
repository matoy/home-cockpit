import crypto from 'node:crypto';
import { fetchWithTimeout } from '@/lib/http-utils';
import { asRecord, toFiniteNumber as toNum } from '@/lib/utils';

export const DEFAULT_XSENSE_CLIENT_SECRET = '3412567890abcdef1234567890abcdef';

function toStr(val: unknown): string | null {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed || null;
  }
  return null;
}

// Nombre premier sûr 3072-bit AWS Cognito SRP (RFC 5054 / AWS Cognito standard)
const COGNITO_N_HEX =
  'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1' +
  '29024E088A67CC74020BBEA63B139B22514A08798E3404DD' +
  'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245' +
  'E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
  'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3D' +
  'C2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F' +
  '83655D23DCA3AD961C62F356208552BB9ED529077096966D' +
  '670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
  'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9' +
  'DE2BCBF6955817183995497CEA956AE515D2261898FA0510' +
  '15728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64' +
  'ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7' +
  'ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6B' +
  'F12FFA06D98A0864D87602733EC86A64521F2B18177B200C' +
  'BBE117577A615D6C770988C0BAD946E208E24FA074E5AB31' +
  '43DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF';

const COGNITO_G = 2n;
const COGNITO_N = BigInt(`0x${COGNITO_N_HEX}`);
const DERIVED_KEY_INFO = Buffer.from('Caldera Derived Key', 'utf8');

export interface XSenseSession {
  idToken: string;
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  userId?: string;
  email?: string;
  clientId?: string;
  userPoolId?: string;
  region?: string;
  clientSecret?: string;
}

export function decodeXSenseClientSecret(encoded: string): string {
  const raw = Buffer.from(encoded.trim(), 'base64');
  if (raw.length > 5) {
    return raw.subarray(4, raw.length - 1).toString('utf8');
  }
  return raw.toString('utf8');
}

/**
 * Calcule la signature MD5 `mac` attendue par l'API REST X-Sense (`api.x-sense-iot.com`).
 */
export function calculateXSenseMac(
  params: Record<string, unknown>,
  clientSecret: string = DEFAULT_XSENSE_CLIENT_SECRET
): string {
  let acc = '';
  for (const key of Object.keys(params)) {
    const value = params[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.length > 0 && typeof value[0] === 'string') {
        acc += value.join('');
      } else {
        acc += JSON.stringify(value);
      }
    } else if (typeof value === 'object') {
      acc += JSON.stringify(value);
    } else {
      acc += String(value);
    }
  }
  return crypto
    .createHash('md5')
    .update(Buffer.concat([Buffer.from(acc, 'utf8'), Buffer.from(clientSecret, 'utf8')]))
    .digest('hex');
}

function computeCognitoSecretHash(
  username: string,
  clientId: string,
  clientSecret: string
): string {
  return crypto
    .createHmac('sha256', Buffer.from(clientSecret, 'utf8'))
    .update(`${username}${clientId}`, 'utf8')
    .digest('base64');
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let res = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) res = (res * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return res;
}

function padHex(hex: string): string {
  const clean = hex.replace(/^0+/, '') || '0';
  const even = clean.length % 2 === 1 ? `0${clean}` : clean;
  const firstByte = parseInt(even.slice(0, 2), 16);
  return firstByte >= 0x80 ? `00${even}` : even;
}

function hashHex(hexStr: string): string {
  return crypto.createHash('sha256').update(Buffer.from(hexStr, 'hex')).digest('hex');
}

function hkdfSha25616(ikm: Buffer, salt: Buffer, info: Buffer): Buffer {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  const t1 = crypto
    .createHmac('sha256', prk)
    .update(Buffer.concat([info, Buffer.from([1])]))
    .digest();
  return t1.subarray(0, 16);
}

function formatCognitoTimestamp(date: Date = new Date()): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const day = days[date.getUTCDay()];
  const month = months[date.getUTCMonth()];
  const d = String(date.getUTCDate());
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  const yyyy = date.getUTCFullYear();
  return `${day} ${month} ${d} ${hh}:${mm}:${ss} UTC ${yyyy}`;
}

async function callCognitoAction(
  region: string,
  target: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const endpoint = `https://cognito-idp.${region}.amazonaws.com/`;
  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': `AWSCognitoIdentityProviderService.${target}`,
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      toStr(json.message) ||
      toStr(json.Message) ||
      toStr(json.__type) ||
      `Erreur AWS Cognito (${res.status})`;
    throw new Error(`Authentification X-Sense refusée : ${errMsg}`);
  }
  return json;
}

export async function authenticateCognitoSrp(params: {
  region: string;
  userPoolId: string;
  clientId: string;
  email: string;
  password: string;
  clientSecret?: string;
}): Promise<XSenseSession> {
  const poolShortName = params.userPoolId.includes('_')
    ? params.userPoolId.split('_')[1]
    : params.userPoolId;
  const kHex = hashHex(padHex(COGNITO_N_HEX) + padHex('02'));
  const k = BigInt(`0x${kHex}`);

  const aHex = crypto.randomBytes(32).toString('hex');
  const a = BigInt(`0x${aHex}`);
  const A = modPow(COGNITO_G, a, COGNITO_N);
  const AHex = A.toString(16);

  const authParameters: Record<string, string> = {
    USERNAME: params.email,
    SRP_A: AHex,
  };
  if (params.clientSecret) {
    authParameters.SECRET_HASH = computeCognitoSecretHash(
      params.email,
      params.clientId,
      params.clientSecret
    );
  }

  const initRes = await callCognitoAction(params.region, 'InitiateAuth', {
    AuthFlow: 'USER_SRP_AUTH',
    ClientId: params.clientId,
    AuthParameters: authParameters,
  });

  if (initRes.ChallengeName !== 'PASSWORD_VERIFIER') {
    throw new Error(
      `Challenge X-Sense inattendu : ${toStr(initRes.ChallengeName) ?? 'inconnu'}. Utilisez un compte X-Sense invité sans MFA.`
    );
  }

  const chParams = asRecord(initRes.ChallengeParameters) ?? {};
  const srpBHex = toStr(chParams.SRP_B);
  const saltHex = toStr(chParams.SALT);
  const secretBlockB64 = toStr(chParams.SECRET_BLOCK);
  const cognitoUsername = toStr(chParams.USERNAME) ?? params.email;
  const usernameForSrp = toStr(chParams.USER_ID_FOR_SRP) ?? cognitoUsername;
  if (!srpBHex || !saltHex || !secretBlockB64) {
    throw new Error('Paramètres Cognito SRP incomplets renvoyés par X-Sense.');
  }

  const B = BigInt(`0x${srpBHex}`);
  if (B % COGNITO_N === 0n) {
    throw new Error('Paramètre SRP B invalide reçu de Cognito.');
  }

  const uHex = hashHex(padHex(AHex) + padHex(srpBHex));
  const u = BigInt(`0x${uHex}`);
  const xHex = hashHex(
    padHex(saltHex) +
      crypto
        .createHash('sha256')
        .update(`${poolShortName}${usernameForSrp}:${params.password}`, 'utf8')
        .digest('hex')
  );
  const x = BigInt(`0x${xHex}`);

  const gx = modPow(COGNITO_G, x, COGNITO_N);
  const base = ((B - k * gx) % COGNITO_N + COGNITO_N) % COGNITO_N;
  const S = modPow(base, a + u * x, COGNITO_N);

  const hkdfKey = hkdfSha25616(
    Buffer.from(padHex(S.toString(16)), 'hex'),
    Buffer.from(padHex(uHex), 'hex'),
    DERIVED_KEY_INFO
  );

  const timestamp = formatCognitoTimestamp(new Date());
  const secretBlockBuf = Buffer.from(secretBlockB64, 'base64');
  const sigMsg = Buffer.concat([
    Buffer.from(poolShortName, 'utf8'),
    Buffer.from(usernameForSrp, 'utf8'),
    secretBlockBuf,
    Buffer.from(timestamp, 'utf8'),
  ]);
  const signature = crypto.createHmac('sha256', hkdfKey).update(sigMsg).digest('base64');

  const challengeResponses: Record<string, string> = {
    USERNAME: cognitoUsername,
    PASSWORD_CLAIM_SECRET_BLOCK: secretBlockB64,
    PASSWORD_CLAIM_SIGNATURE: signature,
    TIMESTAMP: timestamp,
  };
  if (params.clientSecret) {
    challengeResponses.SECRET_HASH = computeCognitoSecretHash(
      cognitoUsername,
      params.clientId,
      params.clientSecret
    );
  }

  const respondRes = await callCognitoAction(params.region, 'RespondToAuthChallenge', {
    ChallengeName: 'PASSWORD_VERIFIER',
    ClientId: params.clientId,
    ChallengeResponses: challengeResponses,
  });

  const authResult = asRecord(respondRes.AuthenticationResult);
  const idToken = toStr(authResult?.IdToken) ?? '';
  const accessToken = toStr(authResult?.AccessToken);
  const refreshToken = toStr(authResult?.RefreshToken) ?? '';
  const expiresInSec = toNum(authResult?.ExpiresIn) ?? 3600;
  if (!accessToken) {
    throw new Error('Aucun AccessToken renvoyé par AWS Cognito X-Sense.');
  }

  return {
    idToken,
    accessToken,
    refreshToken,
    expiresAtMs: Date.now() + expiresInSec * 1000,
    userId: cognitoUsername,
    email: params.email,
    userPoolId: params.userPoolId,
    clientId: params.clientId,
    region: params.region,
    clientSecret: params.clientSecret,
  };
}

export async function refreshCognitoSession(session: XSenseSession): Promise<XSenseSession> {
  if (!session.refreshToken || !session.clientId || !session.region) {
    throw new Error('RefreshToken Cognito X-Sense indisponible.');
  }
  const authParams: Record<string, string> = {
    REFRESH_TOKEN: session.refreshToken,
  };
  if (session.clientSecret) {
    const hashUser = session.userId ?? session.email ?? '';
    authParams.SECRET_HASH = hashUser
      ? computeCognitoSecretHash(hashUser, session.clientId, session.clientSecret)
      : session.clientSecret;
  }

  const res = await callCognitoAction(session.region, 'InitiateAuth', {
    AuthFlow: 'REFRESH_TOKEN_AUTH',
    ClientId: session.clientId,
    AuthParameters: authParams,
  });

  const authResult = asRecord(res.AuthenticationResult);
  const accessToken = toStr(authResult?.AccessToken);
  if (!accessToken) {
    throw new Error('Échec de renouvellement de session Cognito X-Sense.');
  }
  const expiresInSec = toNum(authResult?.ExpiresIn) ?? 3600;

  return {
    ...session,
    accessToken,
    idToken: toStr(authResult?.IdToken) ?? session.idToken,
    refreshToken: toStr(authResult?.RefreshToken) ?? session.refreshToken,
    expiresAtMs: Date.now() + expiresInSec * 1000,
  };
}
