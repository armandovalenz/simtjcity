import { describeDbContract } from '../../../test/db-contract.js';
import { MemoryDb } from './db.js';

describeDbContract('MemoryDb', () => new MemoryDb());
