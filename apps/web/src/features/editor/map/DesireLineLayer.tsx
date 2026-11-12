// Desire_Line_Layer (Requirements 23.2 to 23.6): read-only for every role. One line per ordered zone
// pair with traffic, width by volume, an arrowhead at the destination, dashed for through traffic.
// The legend says these are assumed synthetic volumes; the Desire_Line_Table is the text twin.
import { useEffect, useMemo, type ReactElement } from 'react';
import { deriveDesireLines, desireLineWidth, zoneCentroid } from '../demand/logic/desire-lines';
import { toCreateDemandBuildRequest } from '../demand/logic/demand-draft';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { useDesireFilter } from '../demand/desire-filter';
import { AUX_SRC } from './layer-ids';
import { desireLineLayers } from './layers';
import { desireLineSourceData } from './sources';
import { useLayerGroup, useMapPort } from './use-layer-group';

const SOURCES = [AUX_SRC.desire] as const;

export function DesireLineLayer(): ReactElement | null {
  const t = useEditorT();
  const port = useMapPort();
  const state = useEditorState();
  const [classes] = useDesireFilter();
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  const draft = state.demand.draft;
  const shown = zoneSet !== null && draft !== null;
  const plans = useMemo(() => desireLineLayers(), []);
  const group = useLayerGroup(port, shown, SOURCES, plans);
  const derived = useMemo(
    () =>
      zoneSet === null || draft === null
        ? null
        : deriveDesireLines(toCreateDemandBuildRequest(draft).odMatrix, zoneSet, classes),
    [zoneSet, draft, classes],
  );
  const centroids = useMemo(
    () =>
      new Map(
        (zoneSet?.features ?? []).map(
          (f) => [f.properties.zoneId, zoneCentroid(f.geometry)] as const,
        ),
      ),
    [zoneSet],
  );
  const selectedLine = state.selection?.kind === 'desireLine' ? state.selection.id : null;

  useEffect(() => {
    const g = group.current;
    if (g === null || derived === null) return;
    g.setData({
      [AUX_SRC.desire]: desireLineSourceData(derived.lines, centroids, desireLineWidth),
    });
  }, [group, derived, centroids, port]);

  useEffect(() => {
    const g = group.current;
    if (g === null) return;
    g.setFeatureState(
      selectedLine === null
        ? new Map()
        : new Map([
            [
              `${AUX_SRC.desire}|${selectedLine}`,
              { source: AUX_SRC.desire, id: selectedLine, selected: true, issue: false },
            ],
          ]),
    );
  }, [group, selectedLine, derived, port]);

  if (!shown) return null;
  return (
    <div
      style={{
        position: 'absolute',
        right: 8,
        bottom: 28,
        padding: '4px 8px',
        background: 'var(--surface-raised)',
        color: 'var(--on-surface)',
        fontSize: 12,
        maxWidth: 320,
      }}
    >
      <p style={{ margin: 0 }}>
        <strong>{t('editor.demand.syntheticLabel')}</strong> {t('editor.desireLines.notSimulated')}
      </p>
      <p style={{ margin: 0 }}>{t('editor.desireLines.legend')}</p>
    </div>
  );
}
