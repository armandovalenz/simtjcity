// Details region (scenario-setup-ux R3.4, R3.6, R2.5): the road segment search list, the network
// summary and the issue list, behind one disclosure. Collapsed by default in Area mode. The open
// state lives here, outside the Setup_Panel, so switching steps never changes it (R3.7).
import { useState, type ReactElement, type ReactNode } from 'react';
import { useT } from '../../../shared';
import { useEditorState } from '../session/store';
import { TechnicalDetails } from './TechnicalDetails';
import { SUMMARY_STYLE } from './styles';
function NetworkSummary(): ReactElement | null {
  const t = useT();
  const area = useEditorState().area;
  if (area === null) return null;
  let roads = 0;
  let lanes = 0;
  const junctions = new Set<string>();
  for (const f of area.roads.features) {
    if (f.properties.kind === 'edge') {
      const info = area.context.edges.get(f.id);
      if (info?.inStudyArea === true && info.canonicalEdgeId === f.id) roads += 1;
      lanes += f.properties.laneCount;
    } else if (f.properties.kind === 'junction') {
      junctions.add(f.id);
    }
  }
  return (
    <div>
      <p>
        {t('editor.setup.network.summary', {
          intersections: String(junctions.size),
          roads: String(roads),
        })}
      </p>
      <TechnicalDetails>
        <p>
          {t('editor.setup.network.technical', {
            lanes: String(lanes),
            intersections: String(junctions.size),
          })}
        </p>
        <p>{t('editor.setup.technical.areaId', { id: area.area.areaId })}</p>
        {area.area.networkRevisionId === undefined ? null : (
          <p>
            {t('editor.setup.technical.networkRevisionId', { id: area.area.networkRevisionId })}
          </p>
        )}
      </TechnicalDetails>
    </div>
  );
}
export function DetailsRegion(props: {
  readonly defaultOpen: boolean;
  readonly children?: ReactNode;
}): ReactElement {
  const t = useT();
  const [open, setOpen] = useState(props.defaultOpen);
  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary style={SUMMARY_STYLE}>{t('editor.setup.region.details')}</summary>
      <NetworkSummary />
      {props.children}
    </details>
  );
}
