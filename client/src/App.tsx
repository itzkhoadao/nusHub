import RecoveryPage from "./pages/RecoveryPage";
import PrivacyPage from "./pages/PrivacyPage";
import { Routes, Route } from "react-router-dom";
import { lazy, Suspense } from "react";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import CreatePostPage from "./pages/CreatePostPage";
import PostDetailPage from "./pages/PostDetailPage";
import ProfilePage from "./pages/ProfilePage";
import ModulesPage from "./pages/ModulesPage";
import GroupsPage from "./pages/GroupsPage";
import GroupDetailPage from "./pages/GroupDetailPage";
import ChatPage from "./pages/ChatPage";
import OnboardingPage from "./pages/OnboardingPage";
import ReportPage from "./pages/ReportPage";
const AiAssistantPage = lazy(() => import("./pages/AiAssistantPage"));
const assistantPage = <Suspense fallback={<div className="app-container py-12" role="status">Opening NUSHub Assistant…</div>}><AiAssistantPage /></Suspense>;

function App() {
  return (
    <Routes>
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
    </Routes>
  );
}

export default App;
