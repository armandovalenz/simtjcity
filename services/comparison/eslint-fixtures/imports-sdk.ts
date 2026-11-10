// Lint fixture: must fail no-restricted-imports (AWS SDK in a pure folder).
import { S3Client } from '@aws-sdk/client-s3';

export const client = S3Client;
