import { DbError } from '@nbwms/db';
import { describe, expect, it } from 'vitest';
import { explainStartupError } from '../src/startup-errors.js';

const portError = (code: string) => Object.assign(new Error('listen'), { code, syscall: 'listen' });

describe('start-up error advice', () => {
  it('server mode keeps the backup advice and NBWMS_PORT', () => {
    const corrupt = explainStartupError(new DbError('x', 'SQLITE_CORRUPT'), {
      dbPath: '/d.sqlite',
    });
    expect(corrupt?.message).toContain('copia di sicurezza');
    const busy = explainStartupError(portError('EADDRINUSE'), {
      dbPath: '/d',
      host: '127.0.0.1',
      port: 8420,
    });
    expect(busy?.message).toContain('NBWMS_PORT');
  });

  it('demo mode tells to delete the data folder, not to restore a backup', () => {
    const corrupt = explainStartupError(new DbError('x', 'SQLITE_CORRUPT'), {
      dbPath: '/d.sqlite',
      modalita: 'demo',
    });
    expect(corrupt?.message).toContain('cancella la cartella nbwms-dati');
    expect(corrupt?.message).not.toContain('copia di sicurezza');
  });

  it('demo mode names --porta and the real port', () => {
    const context = { dbPath: '/d', host: '127.0.0.1', port: 8431, modalita: 'demo' } as const;
    for (const code of ['EADDRINUSE', 'EACCES']) {
      const message = explainStartupError(portError(code), context)?.message ?? '';
      expect(message).toContain('--porta');
      expect(message).not.toContain('NBWMS_PORT');
      expect(message).toContain('8431');
      expect(message).not.toContain('porta 0');
    }
  });
});
