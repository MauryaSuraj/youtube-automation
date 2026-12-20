import { BadRequestException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

export async function resolveStorageFile(storageRoot: string, relativePath: string): Promise<string> {
  const normalized = relativePath.replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) ||
      normalized.split('/').includes('..')) {
    throw new BadRequestException('Invalid storage path');
  }
  const root = await fs.realpath(storageRoot);
  const candidate = path.resolve(root, ...normalized.split('/'));
  const isInside = (file: string) => {
    const relative = path.relative(root, file);
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  if (!isInside(candidate)) throw new BadRequestException('Invalid storage path');
  const resolved = await fs.realpath(candidate);
  if (!isInside(resolved)) throw new BadRequestException('Storage path resolves outside storage root');
  return resolved;
}
