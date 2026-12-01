// The editor's delegation port under the shell's real HelperBridge and the scripted Api_Client (a
// labeled fake; the map is not rendered, jsdom has no WebGL). Checked through the editor state.
import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createHelperBridge } from '../../../shared/helper';
import { useEditorState } from '../session/store';
import type { EditorState } from '../session/editor-state';
import { NET_ID, must } from '../testing/fixtures';
import { renderEditor } from '../testing/render';

let latest: EditorState | null = null;
function Probe(): null {
  latest = useEditorState();
  return null;
}

describe('EditorHelperDelegationPort', () => {
  it('registers with the bridge once the area is loaded and shows known places on the map', async () => {
    const bridge = createHelperBridge();
    renderEditor({ helperBridge: bridge, mapChildren: <Probe /> });
    await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
    expect(bridge.canShowPlaces()).toBe(true);
    const state = must(latest);
    const edge = must([...must(state.area).context.edges.keys()][0]);
    const target = (id: string, networkRevisionId = NET_ID) =>
      ({ kind: 'ROAD_SEGMENT', id, networkRevisionId }) as const;
    // Unknown id and another revision: nothing is shown and the selection is untouched.
    expect(bridge.showPlaces([target('nope'), target(edge, 'net-other')])).toBe(0);
    expect(must(latest).selection).toBeNull();
    act(() => {
      expect(bridge.showPlaces([target(edge)])).toBe(1);
    });
    expect(must(latest).selection).toEqual({ kind: 'edge', id: edge });
    expect(must(latest).highlight).toEqual([edge]);
  });

  it('renders without a bridge and registers nothing', async () => {
    renderEditor({ mapChildren: <Probe /> });
    await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
    expect(must(latest).area).not.toBeNull();
  });
});
