import { isSessionCurrent } from "./auth/sessionPolicy";
import type { Server as HttpServer } from "http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import { verifyAccessToken } from "./auth/tokens";
import { env } from "./config/env";
import type { AuthUser } from "./types";
import { pool } from "./db";

// stores the Socket.IO server instance, at first this server is null (not created)
let io: Server | null = null;

const PRESENCE_GRACE_MS = 3 * 60 * 1000;
const userSockets = new Map<string, Set<string>>(); // user ID → set of user's socket IDs
const offlineTimers = new Map<string, ReturnType<typeof setTimeout>>(); // user ID → their pending three-minute timer

function getOnlineUserIds() {
  return Array.from(userSockets.keys());
}

// config/create socket server
// receives HTTP server and attaches Socket.IO to it
export function configureSocketServer(httpServer: HttpServer) {
  // attach Socket.IO to the existing HTTP server
  io = new Server(httpServer, {
    cors: {
      origin: env.CLIENT_URL,
      credentials: true,
    },
  });

  // middleware for Socket.IO, runs before socket connection is accepted
  io.use(async (socket, next) => {
    // get token from frontend (when frontend connects, it sends JWT token from storage)
    const token = socket.handshake.auth?.token;

    if (typeof token !== "string") {
      return next(new Error("No token provided"));
    }

    try {
      // verify the token
      const user = verifyAccessToken(token);
      if(!await isSessionCurrent(user)){next(new Error("Invalid session"));return;}
      socket.data.user = user;
      next(); // allow connection
    } catch {
      next(new Error("Invalid token"));
    }
  });

  let lastPresence = "";
  let refreshing=false;
  const refreshPresence = async () => {
    if(refreshing)return;refreshing=true;
    try {
      const ids=[...new Set((await io!.fetchSockets()).map(socket=>String(socket.data.user.id)))].sort();
      const serialized=JSON.stringify(ids);
      if(serialized!==lastPresence){lastPresence=serialized;io!.local.emit("presence:snapshot",ids);}
    } catch {/* A later poll reconciles after Redis recovery. */} finally {refreshing=false;}
  };
  const presenceTimer=env.REDIS_URL?setInterval(()=>void refreshPresence(),5000):undefined;
  presenceTimer?.unref();
  let checkingSessions = false;
  async function reconcileSessions() {
    if (checkingSessions) return;
    checkingSessions = true;
    try {
      const sockets = [...io!.of("/").sockets.values()];
      if (!sockets.length) return;
      const ids = [...new Set(sockets.map(socket => (socket.data.user as AuthUser).id))];
      const current = await pool.query<{id:string;session_version:number}>(
        "SELECT id,session_version FROM users WHERE id=ANY($1::uuid[]) AND ($2::boolean=false OR pilot_admitted_at IS NOT NULL)",
        [ids, env.REGISTRATION_MODE === "invite_only"],
      );
      const versions = new Map(current.rows.map(row => [row.id,row.session_version]));
      for (const socket of sockets) {
        const user = socket.data.user as AuthUser;
        if (versions.get(user.id) !== (user.session_version ?? 0) ||
            typeof user.exp !== "number" || user.exp <= Date.now()/1000) socket.disconnect(true);
      }
    } catch {
      // Fail closed when session validity cannot be established.
      io!.local.disconnectSockets(true);
    } finally { checkingSessions = false; }
  }
  const sessionTimer = setInterval(() => void reconcileSessions(), 5000);
  sessionTimer.unref();
  httpServer.once("close",()=>{clearInterval(presenceTimer);clearInterval(sessionTimer);});
  // handle successful connection
  io.on("connection", (socket) => {
    const user = socket.data.user as AuthUser;
    const userId = String(user.id);
    socket.join(`user:${userId}`); // puts the socket into a room

    // if user returns before 3 minutes, cancel offline timer
    const pendingOffline = offlineTimers.get(userId);
    if (pendingOffline) {
      clearTimeout(pendingOffline);
      offlineTimers.delete(userId);
    }

    const sockets = userSockets.get(userId) || new Set<string>(); // record new socket
    const wasOnline = userSockets.has(userId);
    sockets.add(socket.id); // add current socket to set
    userSockets.set(userId, sockets);

    if(env.REDIS_URL){
      void io!.fetchSockets().then(sockets=>socket.emit("presence:snapshot",[...new Set(sockets.map(item=>String(item.data.user.id)))] )).catch(()=>undefined);
      void refreshPresence();
    }else socket.emit("presence:snapshot", getOnlineUserIds());
    if (!wasOnline && !env.REDIS_URL) {
      io?.emit("presence:update", { is_online: true, user_id: userId });
    }

    socket.on("disconnect", () => {
      const remainingSockets = userSockets.get(userId);
      remainingSockets?.delete(socket.id); // remove that socket
      if(env.REDIS_URL){if(!remainingSockets?.size)userSockets.delete(userId);void refreshPresence();return;}
      if (remainingSockets && remainingSockets.size > 0) return;

      const timer = setTimeout(() => {
        const currentSockets = userSockets.get(userId);
        if (currentSockets && currentSockets.size > 0) return;
        userSockets.delete(userId);
        offlineTimers.delete(userId);
        io?.emit("presence:update", { is_online: false, user_id: userId }); // no longer online
      }, PRESENCE_GRACE_MS); // 3-minute timer
      offlineTimers.set(userId, timer);
    });
  });

  return io;
}

// export so that other files can later get the socket server by calling this
export function getSocketServer() {
  return io;
}

export async function configureRedisSocketAdapter(server: Server) {
  if (!env.REDIS_URL) return;
  const publisher = createClient({ url: env.REDIS_URL });
  const subscriber = publisher.duplicate();
  publisher.on("error", () => console.error("Socket Redis publisher error"));
  subscriber.on("error", () => console.error("Socket Redis subscriber error"));
  await Promise.all([publisher.connect(), subscriber.connect()]);
  server.adapter(createAdapter(publisher, subscriber));
}