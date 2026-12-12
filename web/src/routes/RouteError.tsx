// What a path that matches no screen, or a screen that failed to render, shows in place of the router's developer page.
import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { buttonClass } from "../components/Form.tsx";
import { Empty } from "../components/Page.tsx";

export function NotFound() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Empty
        title="There is nothing at this address."
        detail={
          <Link to="/" className={`${buttonClass()} mt-4`}>
            Go to Home
          </Link>
        }
      />
    </div>
  );
}

export function RouteError() {
  const e = useRouteError();
  if (isRouteErrorResponse(e) && e.status === 404) return <NotFound />;
  const message = isRouteErrorResponse(e) ? `${e.status} ${e.statusText}` : e instanceof Error ? e.message : String(e);
  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <Empty
        title="This screen failed to load."
        detail={
          <>
            <span className="block font-mono break-all">{message}</span>
            <button type="button" className={`${buttonClass()} mt-4`} onClick={() => location.reload()}>
              Reload
            </button>
          </>
        }
      />
    </div>
  );
}
