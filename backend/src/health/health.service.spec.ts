import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { HealthService } from './health.service';

describe('storage health check', () => {
  it('supports concurrent checks without modifying an existing healthcheck file', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'storage-health-test-'));
    const previousRoot = process.env.MEDIA_STORAGE_PATH;
    process.env.MEDIA_STORAGE_PATH = root;
    try {
      await fs.writeFile(path.join(root, '.healthcheck'), 'existing data');
      const service = new HealthService({} as never, {} as never);
      const results = await Promise.all(Array.from({ length: 8 }, () => service['checkMediaStorage']()));
      for (const result of results) {
        expect(result).toMatchObject({
          status: 'healthy', capacityStatus: 'available',
          availableBytes: expect.any(Number), totalBytes: expect.any(Number),
        });
        expect(result.availableBytes).toBeLessThanOrEqual(result.totalBytes!);
      }
      expect(await fs.readFile(path.join(root, '.healthcheck'), 'utf8')).toBe('existing data');
      expect(await fs.readdir(root)).toEqual(['.healthcheck']);
    } finally {
      if (previousRoot === undefined) delete process.env.MEDIA_STORAGE_PATH;
      else process.env.MEDIA_STORAGE_PATH = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('reports an unknown capacity without hiding a successful write probe', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'storage-capacity-test-'));
    const previousRoot = process.env.MEDIA_STORAGE_PATH;
    process.env.MEDIA_STORAGE_PATH = root;
    const statfs = jest.spyOn(fs, 'statfs').mockRejectedValueOnce(new Error('Capacity unavailable'));
    try {
      const service = new HealthService({} as never, {} as never);
      await expect(service.checkMediaStorage()).resolves.toMatchObject({
        status: 'healthy', capacityStatus: 'unknown', capacityDetail: 'Capacity unavailable',
      });
    } finally {
      statfs.mockRestore();
      if (previousRoot === undefined) delete process.env.MEDIA_STORAGE_PATH;
      else process.env.MEDIA_STORAGE_PATH = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
