import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PageShell } from './components/Layout';
import { AuthProvider } from './context/AuthContext';
import { LandingPage } from './pages/LandingPage';

const AuthPage = lazy(() =>
  import('./pages/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const AuthCallbackPage = lazy(() =>
  import('./pages/AuthCallbackPage').then((m) => ({ default: m.AuthCallbackPage }))
);
const ExplorePage = lazy(() =>
  import('./pages/ExplorePage').then((m) => ({ default: m.ExplorePage }))
);
const ReportLostPage = lazy(() =>
  import('./pages/ReportLostPage').then((m) => ({ default: m.ReportLostPage }))
);
const ReportFoundPage = lazy(() =>
  import('./pages/ReportFoundPage').then((m) => ({ default: m.ReportFoundPage }))
);
const MatchesPage = lazy(() =>
  import('./pages/MatchesPage').then((m) => ({ default: m.MatchesPage }))
);
const MatchDetailPage = lazy(() =>
  import('./pages/MatchDetailPage').then((m) => ({ default: m.MatchDetailPage }))
);
const ClaimVerifyPage = lazy(() =>
  import('./pages/ClaimVerifyPage').then((m) => ({ default: m.ClaimVerifyPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }))
);

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="recovr-card mx-auto flex max-w-md items-center justify-center gap-2.5 p-10 text-sm font-medium text-slate-700"
    >
      <Loader2 className="h-5 w-5 animate-spin text-[#6D4AE0]" aria-hidden="true" />
      <span>Loading workspace view...</span>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense
          fallback={
            <PageShell>
              <RouteLoadingFallback />
            </PageShell>
          }
        >
          <Routes>
            <Route
              path="/"
              element={
                <PageShell>
                  <LandingPage />
                </PageShell>
              }
            />
            <Route
              path="/auth"
              element={
                <PageShell title="Sign in">
                  <AuthPage />
                </PageShell>
              }
            />
            <Route
              path="/auth/callback"
              element={
                <PageShell title="Confirming Email">
                  <AuthCallbackPage />
                </PageShell>
              }
            />
            <Route
              path="/explore"
              element={
                <PageShell title="Explore Found Items">
                  <ExplorePage />
                </PageShell>
              }
            />
            <Route
              path="/report/lost"
              element={
                <PageShell title="Report Lost Item">
                  <ReportLostPage />
                </PageShell>
              }
            />
            <Route
              path="/report/found"
              element={
                <PageShell title="Report Found Item">
                  <ReportFoundPage />
                </PageShell>
              }
            />
            <Route
              path="/matches"
              element={
                <PageShell title="Potential Matches">
                  <MatchesPage />
                </PageShell>
              }
            />
            <Route
              path="/matches/:id"
              element={
                <PageShell title="Match Analysis">
                  <MatchDetailPage />
                </PageShell>
              }
            />
            <Route
              path="/claims/:id"
              element={
                <PageShell title="Verify Ownership">
                  <ClaimVerifyPage />
                </PageShell>
              }
            />
            <Route
              path="/dashboard"
              element={
                <PageShell title="Dashboard">
                  <DashboardPage />
                </PageShell>
              }
            />
            <Route
              path="/admin"
              element={
                <PageShell title="Admin Console">
                  <AdminPage />
                </PageShell>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
