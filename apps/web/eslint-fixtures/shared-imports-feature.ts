// Must fail: src/shared importing a Feature_Module (linted as src/shared/).
import { editorValue } from '../features/editor/value';

export const result = editorValue;
