export type AppState = "proposed" | "stopped" | "starting" | "running" | "crashed";

export interface HostedApp {
  id: string;
  name: string;
  command: string;
  directory: string;
  port: number;
  sessionId: string | null;
  status: "proposed" | "running" | "stopped";
  state: AppState;
  exitCode: number | null;
  url: string | null;
}
