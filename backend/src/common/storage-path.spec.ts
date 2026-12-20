import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { resolveStorageFile } from './storage-path';

describe('storage path resolution', () => {
  it('accepts stored files but rejects traversal and links outside the root', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'storage-path-test-'));
    const root = path.join(base, 'root');
    const outside = path.join(base, 'outside');
    try {
      await fs.mkdir(root);
      await fs.mkdir(outside);
      await fs.writeFile(path.join(root, 'inside.txt'), 'inside');
      await fs.writeFile(path.join(outside, 'outside.txt'), 'outside');
      await fs.symlink(outside, path.join(root, 'link'), 'junction');
      await expect(resolveStorageFile(root, 'inside.txt')).resolves.toBe(
        await fs.realpath(path.join(root, 'inside.txt')),
      );
      await expect(resolveStorageFile(root, '../outside/outside.txt')).rejects.toThrow('Invalid storage path');
      await expect(resolveStorageFile(root, 'link/outside.txt')).rejects.toThrow('outside storage root');
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});
