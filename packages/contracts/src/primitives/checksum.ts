// SHA-256 checksum strings: `sha256:` followed by 64 lowercase hex characters (4.4).

import { z } from 'zod';

export const SHA256_CHECKSUM_PATTERN = /^sha256:[0-9a-f]{64}$/;
export const Sha256ChecksumSchema = z.string().regex(SHA256_CHECKSUM_PATTERN);

export type Sha256Checksum = z.infer<typeof Sha256ChecksumSchema>;
