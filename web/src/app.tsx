import { Center } from "@mantine/core";
import { Navigate, Route, Routes } from "react-router";
import { BoxPage } from "./box/box-page.tsx";
import { ChatPage } from "./chat/chat-page.tsx";
import { Problem, Waiting } from "./components/ui.tsx";
import { useMe } from "./lib/api.ts";
import { useLiveUpdates } from "./lib/live.ts";
import { useOpenedNotification } from "./lib/push.ts";
import { ArchivePage } from "./pages/archive.tsx";
import { BoxesPage } from "./pages/boxes.tsx";
import { HomePage } from "./pages/home.tsx";
import { SchedulesPage } from "./pages/schedules.tsx";
import { InvitePage, ReturnPage, SignInPage } from "./pages/sign-in.tsx";
import { SettingsPage } from "./settings/settings-page.tsx";
import { Shell } from "./shell.tsx";

export function App() {
  return (
    <Routes>
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/oidc/callback" element={<ReturnPage />} />
      <Route path="*" element={<SignedIn />} />
    </Routes>
  );
}

function SignedIn() {
  const me = useMe();
  if (me.data) return <Pages />;
  if (me.isPending)
    return (
      <Center h="100%">
        <Waiting />
      </Center>
    );
  if (!("status" in me.error && me.error.status === 401))
    return (
      <Center h="100%" p="md">
        <Problem error={me.error} onRetry={me.refetch} />
      </Center>
    );
  return <SignInPage />;
}

function Pages() {
  const lost = useLiveUpdates();
  useOpenedNotification();
  return (
    <Shell lost={lost}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/session/:id" element={<ChatPage />} />
        <Route path="/schedules" element={<SchedulesPage />} />
        <Route path="/boxes" element={<BoxesPage />} />
        <Route path="/boxes/:box" element={<BoxPage />} />
        <Route path="/archive" element={<ArchivePage />} />
        <Route path="/settings/:section?" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
