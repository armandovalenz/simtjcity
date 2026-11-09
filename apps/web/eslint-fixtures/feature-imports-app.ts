// Must fail: a Feature_Module importing src/app (linted as src/features/playback/).
import { shell } from '../../app/shell';

export const result = shell;
