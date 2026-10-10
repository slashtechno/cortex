// Chats with a heartbeat run in flight. The heartbeat writes into an existing chat, so the chat's own trigger
// still says "chat"; this says nobody is there to approve. Held in memory: after a restart the chat counts
// as attended again and a call that needs approval waits for the user.
const unattended = new Set<string>();

export const markUnattended = (sessionId: string): void => void unattended.add(sessionId);
export const clearUnattended = (sessionId: string): void => void unattended.delete(sessionId);
export const isUnattended = (sessionId: string): boolean => unattended.has(sessionId);
