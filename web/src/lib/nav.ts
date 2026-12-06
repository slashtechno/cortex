// Links that several screens share.

/** Opens Home with the composer focused, in a project when one is given. */
export const newTaskLink = (projectId?: string) => ({ to: projectId ? `/?project=${projectId}` : "/", state: { compose: true } });
