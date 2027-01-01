// The tab group "Cortex" shows what agents opened. Once it is gone, so are the sites that are not always allowed.
import { endTemporary } from "./sites.ts";

const title = "Cortex";

/** Puts a tab that an agent opened in the group. One at a time, or two tabs would each start a group. */
export const addToGroup = (tab: number) =>
  navigator.locks.request("group", async () => {
    const [group] = await chrome.tabGroups.query({ title });
    const groupId = await chrome.tabs.group({ tabIds: [tab], ...(group && { groupId: group.id }) });
    await chrome.tabGroups.update(groupId, { title, color: "blue" });
  });

/** Closes a tab that is in the group. Those outside it are the user's own. */
export async function closeInGroup(tab: number) {
  const { groupId } = await chrome.tabs.get(tab).catch(() => ({ groupId: -1 }));
  const groups = await chrome.tabGroups.query({ title });
  if (!groups.some(({ id }) => id === groupId)) throw new Error("That tab is not in the Cortex group");
  await chrome.tabs.remove(tab);
}

chrome.tabGroups.onRemoved.addListener((group) => {
  if (group.title !== title) return;
  // Holds the lock while it waits, so that no agent starts a new group before the sites of this one are gone.
  navigator.locks.request("group", async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000)); // one that moves to another window is gone for a moment
    const groups = await chrome.tabGroups.query({ title });
    if (groups.length === 0) await endTemporary();
  });
});
