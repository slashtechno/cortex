import { Navigate } from "react-router";

/** Home was renamed Inbox; old bookmarks and delivered notifications still land here. */
export default function Home() {
  return <Navigate to="/inbox" replace />;
}
