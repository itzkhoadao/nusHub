import { OAuth2Client, type TokenPayload } from "google-auth-library";
import { env } from "../config/env";

export type GoogleIdentityVerifier = (credential: string) => Promise<TokenPayload | undefined>;

const client = new OAuth2Client(env.GOOGLE_CLIENT_ID);

export const verifyGoogleIdentity: GoogleIdentityVerifier = async credential => {
  if (!env.GOOGLE_CLIENT_ID) return undefined;
  const ticket = await client.verifyIdToken({ idToken: credential, audience: env.GOOGLE_CLIENT_ID });
  return ticket.getPayload();
};

export function isFreshGoogleIdentity(payload: TokenPayload | undefined, now = Date.now()/1000) {
  return Boolean(payload?.email_verified && payload.sub && typeof payload.iat === "number" &&
    payload.iat <= now && now - payload.iat < 300);
}
