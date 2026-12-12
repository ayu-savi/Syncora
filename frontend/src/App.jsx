import { Navigate, Route, Routes } from 'react-router-dom';
import { GuestRoute, ProtectedRoute } from './components/auth/RouteGuards.jsx';
import AppLayout from './layouts/AppLayout.jsx';
import AuthLayout from './pages/auth/AuthLayout.jsx';
import LoginPage from './pages/auth/LoginPage.jsx';
import RegisterPage from './pages/auth/RegisterPage.jsx';
import DashboardPage from './pages/dashboard/DashboardPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import WorkspaceDetailPage from './pages/workspaces/WorkspaceDetailPage.jsx';
import WorkspaceListPage from './pages/workspaces/WorkspaceListPage.jsx';
import MeetingRoomPage from './pages/meetings/MeetingRoomPage.jsx';

export default function App() {
  return (
    <Routes>
      <Route element={<GuestRoute />}>
        <Route element={<AuthLayout />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route path="/meetings/:meetingId" element={<MeetingRoomPage />} />
        <Route element={<AppLayout />}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/workspaces" element={<WorkspaceListPage />} />
          <Route path="/workspaces/:workspaceId" element={<WorkspaceDetailPage />} />
          <Route path="/workspaces/:workspaceId/chat" element={<WorkspaceDetailPage defaultTab="chat" />} />
          <Route path="/workspaces/:workspaceId/notes" element={<WorkspaceDetailPage defaultTab="notes" />} />
          <Route path="/workspaces/:workspaceId/tasks" element={<WorkspaceDetailPage defaultTab="tasks" />} />
          <Route path="/workspaces/:workspaceId/files" element={<WorkspaceDetailPage defaultTab="files" />} />
          <Route path="/workspaces/:workspaceId/whiteboard" element={<WorkspaceDetailPage defaultTab="whiteboard" />} />
          <Route path="/workspaces/:workspaceId/activity" element={<WorkspaceDetailPage defaultTab="activity" />} />
          <Route path="/workspaces/:workspaceId/meetings" element={<WorkspaceDetailPage defaultTab="meetings" />} />
          <Route path="/workspaces/:workspaceId/*" element={<NotFoundPage />} />
          <Route path="/meetings/:meetingId/*" element={<NotFoundPage />} />
        </Route>
      </Route>
      <Route element={<AppLayout />}>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
