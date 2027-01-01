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

chrome.tabGroups.onRemoved.addListener(async (group) => {
  if (group.title !== title) return;
  await new Promise((resolve) => setTimeout(resolve, 1000)); // one that moves to another window is gone for a moment
  const groups = await chrome.tabGroups.query({ title });
  if (groups.length === 0) await endTemporary();
});
