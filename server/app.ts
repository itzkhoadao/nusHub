import { requestTracing } from "./observability/tracing";
import { requestMetrics } from "./observability/metrics";
import { createMetricsRouter } from "./observability/metricsRouter";
import { configuredRecoveryDelivery } from "./auth/recoveryDelivery";
import { validatePresentedSession } from "./auth/sessionPolicy";
import { createRecoveryRouter } from "./routes/recovery";
import type { RecoveryDelivery } from "./auth/passwordRecovery";
import { createPrivacyRouter } from "./routes/privacy";
import type { GoogleIdentityVerifier } from "./auth/googleIdentity";
import moderationRoutes from "./routes/moderation";
import express from "express";
import discoveryRoutes from "./routes/discovery";
import helmet from "helmet";
import { env } from "./config/env";
import {
  apiCors,
  apiRateLimiter,
  authRateLimiter,
} from "./middleware/apiSecurity";
import {
  errorHandler,
  notFound,
} from "./middleware/errorHandler";
import { requestId } from "./middleware/requestId";
import { idempotency } from "./middleware/idempotency";
import { createAuthRouter } from "./routes/auth";
import commentRoutes from "./routes/comments";
import conversationRoutes from "./routes/conversations";
import groupRoutes from "./routes/groups";
import { createHealthRouter } from "./routes/health";
import notificationRoutes from "./routes/notifications";
import postRoutes from "./routes/posts";
import recentRoutes from "./routes/recent";
import reportRoutes from "./routes/reports";
import userRoutes from "./routes/users";
import aiRoutes from "./routes/ai";
import { createModuleRouter, createFollowsRouter } from "./routes/modules";
import type { NusModsClient } from "./ai/retrieval/NusModsClient";

export function createApp(options: { moduleClient?: Pick<NusModsClient,"getModule"|"listModules">; aiRouter?: typeof aiRoutes; recoveryDelivery?: RecoveryDelivery; verifyGoogleIdentity?: GoogleIdentityVerifier } = {}) {
  const app = express();

  if (env.TRUST_PROXY_HOPS > 0) {
    app.set("trust proxy", env.TRUST_PROXY_HOPS);
  }

  app.disable("x-powered-by");
  app.use(requestId);
  app.use(requestTracing);
  app.use(requestMetrics);
  app.use("/internal/metrics", createMetricsRouter());
  app.use(helmet());
  app.use(apiCors);
  app.use(express.json({ limit: env.REQUEST_BODY_LIMIT })); // default limit: 1MB
  app.use("/health", createHealthRouter());
  app.use("/api", apiRateLimiter);
  app.use("/api", validatePresentedSession);
  app.use("/api", idempotency);

  app.use("/api/auth", authRateLimiter, createRecoveryRouter(options.recoveryDelivery ?? configuredRecoveryDelivery()), createAuthRouter(options.verifyGoogleIdentity));
  app.use("/api/posts", postRoutes);
  app.use("/api/posts/:postId/comments", commentRoutes);
  app.use("/api/conversations", conversationRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/groups", groupRoutes);
  app.use("/api/recent", recentRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/reports", reportRoutes);
  app.use("/api/moderation", moderationRoutes);
  app.use("/api/privacy", createPrivacyRouter(options.verifyGoogleIdentity));
  app.use("/api/ai", options.aiRouter ?? aiRoutes);
  app.use("/api/modules", createModuleRouter(options.moduleClient));
  app.use("/api/follows", createFollowsRouter());
  app.use("/api/discovery", discoveryRoutes);

  app.get("/", (_req, res) => {
    res.json({ message: "NUSHub API is running!" });
  });

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
