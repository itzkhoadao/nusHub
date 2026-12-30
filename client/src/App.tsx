import { Routes, Route } from "react-router-dom";
import { lazy, Suspense } from "react";
import { RouteErrorBoundary } from "./components/layout/RouteErrorBoundary";
const RecoveryPage = lazy(() => import("./pages/RecoveryPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const DiscoveryPage = lazy(() => import("./pages/DiscoveryPage"));
const HomePage = lazy(() => import("./pages/HomePage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const CreatePostPage = lazy(() => import("./pages/CreatePostPage"));
const PostDetailPage = lazy(() => import("./pages/PostDetailPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const ModulesPage = lazy(() => import("./pages/ModulesPage"));
const GroupsPage = lazy(() => import("./pages/GroupsPage"));
const GroupDetailPage = lazy(() => import("./pages/GroupDetailPage"));
const ChatPage = lazy(() => import("./pages/ChatPage"));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage"));
const ReportPage = lazy(() => import("./pages/ReportPage"));
const AiAssistantPage = lazy(() => import("./pages/AiAssistantPage"));
const assistantPage = <AiAssistantPage />;

function App() {
  return (
    <RouteErrorBoundary><Suspense fallback={<div role="status" className="app-container py-12">Loading page…</div>}><Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<RecoveryPage />} />
      <Route path="/reset-password" element={<RecoveryPage reset />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route path="/create-post" element={<CreatePostPage />} />
      <Route path="/posts/:id" element={<PostDetailPage />} />
      <Route path="/report" element={<ReportPage />} />
      <Route path="/assistant" element={assistantPage} />
      <Route path="/assistant/:conversationId" element={assistantPage} />
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/users/:userId" element={<ProfilePage />} />
      <Route path="/modules" element={<ModulesPage />} />
      <Route path="/modules/:year/:code" element={<ModulesPage />} />
      <Route path="/groups" element={<GroupsPage />} />
      <Route path="/groups/:id" element={<GroupDetailPage />} />
      <Route path="/chat" element={<ChatPage />} />
      <Route path="/chat/:conversationId" element={<ChatPage />} />
      <Route path="/discover" element={<DiscoveryPage />} />
      <Route path="/saved" element={<DiscoveryPage saved />} />
    </Routes></Suspense></RouteErrorBoundary>
  );
}

export default App;
