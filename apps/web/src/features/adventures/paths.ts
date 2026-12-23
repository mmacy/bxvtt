/** The address of an adventure's page. An adventure's ID can have a colon in it. */
export function adventurePath(id: string): string {
  return `/adventures/${encodeURIComponent(id)}`;
}
