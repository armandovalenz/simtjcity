// Must fail: a Feature_Module importing a sibling Feature_Module (linted as src/features/editor/).
import { value } from '../playback/value';

export const result = value;
