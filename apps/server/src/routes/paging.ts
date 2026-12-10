import { decodeCursor } from '@nbwms/domain';
import { canonicalLimit, z } from '@nbwms/shared';
import { searchText } from './read.js';

// Query shape shared by the lists the interface reads: `limite` (default 50, max 500) and
// `dopo`, the opaque cursor taken from `prossimo` of the previous page.

export const UI_DEFAULT_PAGE_SIZE = 50;
export const UI_MAX_PAGE_SIZE = 500;

const cursor = z
  .string()
  .transform((value, ctx) => {
    const id = decodeCursor(value);
    if (id === null) {
      ctx.addIssue({ code: 'custom', message: 'Cursore non valido: usa il valore di prossimo' });
      return z.NEVER;
    }
    return id;
  })
  .optional();

export const uiPage = {
  limite: canonicalLimit(UI_MAX_PAGE_SIZE, UI_DEFAULT_PAGE_SIZE),
  dopo: cursor,
};

export const searchablePage = { cerca: searchText.optional(), ...uiPage };
