import { Outlet } from "react-router";
import { Nav } from "../components/Nav.tsx";

/** The nav above a page. The page gets the viewport height below it and scrolls inside it; chat pins its composer to the bottom this way. */
export default function Shell() {
  return (
    <>
      <Nav />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </div>
    </>
  );
}
