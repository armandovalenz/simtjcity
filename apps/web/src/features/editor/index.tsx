// Entry of the `editor` Feature_Module. The web shell discovers it with
// `import.meta.glob('../../features/*/index.tsx')` (app/features/registry.ts) and renders the
// default export with `{ projectId }` inside its Feature_Boundary.
import type { ReactElement } from 'react';
import { useSearchParams } from 'react-router';
import { EditorView } from './EditorView';
import { parseEditorRoute } from './session/route-params';
import { EditorStoreProvider } from './session/store';

export interface EditorEntryProps {
  readonly projectId: string;
  readonly runId?: string;
}

/** Route component of the `editor` Feature_Module: the 2D editor (task 8.1 and following). */
export default function EditorEntry(props: EditorEntryProps): ReactElement {
  const [params] = useSearchParams();
  const route = parseEditorRoute(params);
  return (
    <EditorStoreProvider projectId={props.projectId} route={route}>
      <EditorView />
    </EditorStoreProvider>
  );
}

export { SumoNetworkView, type SumoNetworkViewProps } from './live/SumoNetworkView';
