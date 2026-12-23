// Names for the things on a page (files, pages, marks), each used only once. A
// plain counter, and not crypto.randomUUID: browsers have that only at an
// address with HTTPS or on localhost, and a copy of DocLab on a home or office
// network is often opened without it (scripts/self-host-check.mjs tries every
// tool that way).
let last = 0;
export const newId = (prefix = 'id'): string => `${prefix}${++last}`;
