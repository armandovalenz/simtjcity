// Must fail: src/app reaching into a Feature_Module's internals (linted as src/app/runs/).
import { runStateModel } from '../../features/realtime/model/run-state';

export const result = runStateModel;
