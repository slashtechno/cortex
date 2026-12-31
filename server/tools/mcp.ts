import type { Session } from "../sessions/store.ts";
export async function answerMcp(_session: Session, _request: Request): Promise<Response> {
  return new Response(null, { status: 501 });
}
