// The editor's Helper delegation port (spin-agent-delegation, 4.3). The only editor file that
// registers it. It lets the Delegation card draw the places a recommendation names on the open map,
// and never calls an API: planning proposals are accepted through the Helper_Proposal_Port. Mount
// once in the editor.
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import { useHelperDelegationPort, type HelperDelegationPort } from '../../../shared/helper';
import { useDispatch, useEditorState } from '../session/store';
import { resolveMapPlaces } from './delegation-port-logic';

export function EditorHelperDelegationPort(): ReactElement | null {
  const state = useEditorState();
  const dispatch = useDispatch();
  const latest = useRef({ state, dispatch });
  latest.current = { state, dispatch };

  const listeners = useRef(new Set<() => void>());
  const port = useMemo<HelperDelegationPort>(
    () => ({
      canShowPlaces() {
        return latest.current.state.area !== null;
      },
      showPlaces(places) {
        const context = latest.current.state.area?.context;
        if (context === undefined) return 0;
        const shown = resolveMapPlaces(places, {
          networkRevisionId: context.networkRevisionId,
          edges: new Set(context.edges.keys()),
          junctions: new Set(context.junctions.keys()),
        });
        const first = shown[0];
        if (first === undefined) return 0;
        latest.current.dispatch({ type: 'select', selection: first });
        latest.current.dispatch({ type: 'showOnMap', ids: shown.map((p) => p.id) });
        return shown.length;
      },
      subscribe(listener) {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );
  useHelperDelegationPort(port);
  // The map is usable once the area has loaded: tell the cards, which may already be on screen.
  const hasArea = state.area !== null;
  useEffect(() => {
    for (const listener of [...listeners.current]) listener();
  }, [hasArea]);
  return null;
}
