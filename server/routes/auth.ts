import { redeemPilotInvite } from "../auth/pilotInvites";
import { z } from "zod";
import express from "express";
const router = express.Router();
import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";

import { createAccessToken } from "../auth/tokens";
import { env } from "../config/env";
import { pool } from "../db";
import { respondWithCaughtError } from "../middleware/errorHandler";
// register with Google Account option
const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID);

// sign up with Google => not choose a username manually
async function createUniqueUsername(
  name: string | undefined,
  email: string | undefined,
  googleId: string,
) {
  const fallbackName = email?.split("@")[0] || `google_${googleId.slice(0, 8)}`;
  const cleanName = (name || fallbackName)
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 24);
  const baseUsername = cleanName || fallbackName;
  let username = baseUsername;
  let suffix = 1;

  // checks the database until it finds an unused username
  while (true) {
    const existing = await pool.query(
      "SELECT 1 FROM users WHERE username = $1",
      [username],
    );

    if (existing.rows.length === 0) {
      return username;
    }

    username = `${baseUsername}_${suffix}`;
    suffix += 1;
  }
}

// POST /api/auth/register
router.post("/register", async (req, res) => {
  const input=z.object({username:z.string().trim().min(3).max(50),email:z.string().email().max(254),password:z.string().min(8).max(72).refine(value=>Buffer.byteLength(value)<=72),inviteToken:z.string().optional()}).strict().safeParse(req.body);
  if(!input.success){res.status(400).json({error:"Invalid registration details"});return;}
  const {username,password,inviteToken}=input.data;
  const email=input.data.email.toLowerCase();
  const client=await pool.connect();
  try{
    const hash=await bcrypt.hash(password,10);
    await client.query("BEGIN");
    const admitted=env.REGISTRATION_MODE==="invite_only";
    if(admitted&&!await redeemPilotInvite(client,email,inviteToken)){
      await client.query("ROLLBACK");res.status(403).json({error:"A valid pilot invitation is required"});return;
    }
    const result=await client.query(
      `INSERT INTO users(username,email,password_hash,pilot_admitted_at) VALUES($1,$2,$3,CASE WHEN $4::boolean THEN NOW() ELSE NULL END)
       ON CONFLICT DO NOTHING RETURNING id,username,email,(onboarding_completed_at IS NOT NULL) AS onboarding_completed`,
       [username,email,hash,admitted]);
    if(!result.rowCount){await client.query("ROLLBACK");res.status(400).json({error:"Email or username already taken"});return;}
    await client.query("COMMIT");
    res.json({user:result.rows[0],token:createAccessToken(result.rows[0].id)});
  }catch(error){await client.query("ROLLBACK");respondWithCaughtError(req,res,error);}
  finally{client.release();}
});
// POST /api/auth/login
router.post("/login", async (req, res) => {
  try {
    const input = z.object({email:z.string().email().max(254),password:z.string().min(1).max(72).refine(value=>Buffer.byteLength(value)<=72)}).strict().safeParse(req.body);
    if(!input.success){res.status(400).json({error:"Invalid login details"});return;}
    const {password}=input.data;
    const email=input.data.email.toLowerCase();

    // Check if the user is in the database
    const result = await pool.query("SELECT * FROM users WHERE email=$1", [
      email,
    ]);

    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Check password
    const user = result.rows[0];

    if (!user.password_hash) {
      return res.status(401).json({
        error: "This account uses Google sign-in. Please continue with Google.",
      });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      // Wrong password
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Create a token
    const token = createAccessToken(user.id,user.session_version);

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        onboarding_completed: Boolean(user.onboarding_completed_at),
      },
    });
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

// POST /api/auth/google
router.post("/google", async (req, res) => {
  try {
    const { credential } = req.body;

    if (typeof credential !== "string" || credential.length > 10000 || !env.GOOGLE_CLIENT_ID) {
      return res.status(400).json({ error: "Google credential is required" });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: env.GOOGLE_CLIENT_ID,
    }); // verifies the Google credential

    // extracts Google user information
    const payload = ticket.getPayload();
    if(!payload?.sub || !payload.email || !payload.email_verified){res.status(401).json({error:"Google sign-in failed"});return;}
    const googleId = payload.sub;
    const email = payload?.email;
    const avatarUrl = payload?.picture || null;
    let result = await pool.query(
      `SELECT id, username, email, session_version, pilot_admitted_at,
              (onboarding_completed_at IS NOT NULL) AS onboarding_completed
       FROM users WHERE google_id = $1`,
      [googleId],
    );

    if (result.rows.length === 0) {
      if(env.REGISTRATION_MODE==="invite_only"){res.status(403).json({error:"A valid pilot invitation is required. Register with your invitation first."});return;}
      // user does not exist, create new Google user
      const username = await createUniqueUsername(
        payload?.name,
        email,
        googleId,
      );

      result = await pool.query(
        `INSERT INTO users (username, email, password_hash, google_id, avatar_url, auth_provider)
         VALUES ($1, $2, $3, $4, $5, 'google')
         RETURNING id, username, email,
                   (onboarding_completed_at IS NOT NULL) AS onboarding_completed`,
        [username, email, "", googleId, avatarUrl],
      ); 
    } else {
      if(env.REGISTRATION_MODE==="invite_only"&&!result.rows[0].pilot_admitted_at){res.status(403).json({error:"Pilot access requires an invitation"});return;}
      await pool.query(
        `UPDATE users
         SET google_id = $1,
             avatar_url = COALESCE($2, avatar_url),
             auth_provider = CASE
               WHEN auth_provider = 'local' THEN 'google'
               ELSE auth_provider
             END
         WHERE id = $3`,
        [googleId, avatarUrl, result.rows[0].id],
      );
    }

    const user = result.rows[0];
    const token = createAccessToken(user.id,user.session_version);

    const {session_version: _version, pilot_admitted_at: _admitted, ...publicUser}=user;
    res.json({ user: publicUser, token }); // send user info to front-end
  } catch {
    res.status(401).json({ error: "Google sign-in failed" });
  }
});

export default router;
