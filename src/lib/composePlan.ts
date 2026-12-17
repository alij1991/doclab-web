// When can the editor save by editing the opened file IN PLACE (keeping its
// form fields, bookmarks, attachments, page labels, tags and metadata)
// instead of rebuilding a new document from copied pages (which drops them)?
//
// Only when no page of that file was removed or duplicated: every one of its
// pages is still in the list exactly once. Reordering, rotating, annotating,
// stamping and adding pages from other files keep it eligible. Deleting or
// duplicating pages uses the copy path, which never carries a removed page's
// document-level references along (see the leftover-content audit finding).
//
// Shared by the worker (to choose the save path) and the editor (to say
// truthfully what the download will keep). Pure; unit-tested.

export interface PlanPage {
  sourceId: string;
  index: number;
}

export function canEditInPlace(mainId: string, mainPageCount: number, pages: readonly PlanPage[]): boolean {
  if (mainPageCount <= 0) return false;
  const seen = new Set<string>();
  let mainPages = 0;
  for (const p of pages) {
    const key = `${p.sourceId}\u0000${p.index}`;
    if (seen.has(key)) return false; // a duplicated page (of any file)
    seen.add(key);
    if (p.sourceId === mainId) {
      if (p.index < 0 || p.index >= mainPageCount) return false;
      mainPages++;
    }
  }
  return mainPages === mainPageCount;
}
