// ToolRail: the vertical tool palette of the editor (mockup 02). Each tool is a toggle button with
// an icon, a visible label, a keyboard shortcut and `aria-pressed`. Shortcuts are handled on the
// editor root through `toolForKey`; the rail itself is plain Tab/Enter reachable.
import type { ReactElement } from 'react';
import { Icon, Tooltip, type IconName } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { EDITOR_TOOLS, useTool, type EditorTool } from './tool-context';
/** One shared-set icon per tool. Directions uses `signpost` (it points one way); Layers uses `layers`. */
export const TOOL_ICON: Readonly<Record<EditorTool, IconName>> = {
  pointer: 'mouse-pointer',
  roads: 'route',
  directions: 'signpost',
  signals: 'traffic-light',
  routes: 'waypoints',
  stops: 'map-pin',
  layers: 'layers',
};
export function ToolRail(): ReactElement {
  const t = useEditorT();
  const { tool, setTool } = useTool();
  return (
    <nav
      aria-label={t('editor.shell.rail.label')}
      className="flex flex-row gap-1 rounded-lg border border-line bg-raised p-1 lg:flex-col lg:self-stretch"
    >
      {EDITOR_TOOLS.map((entry) => {
        const label = t(`editor.shell.tool.${entry.tool}`);
        return (
          <Tooltip
            key={entry.tool}
            label={t('editor.shell.tool.tip', { name: label, key: entry.key })}
          >
            <button
              type="button"
              aria-pressed={tool === entry.tool}
              aria-keyshortcuts={entry.key}
              data-tool={entry.tool}
              className={`flex min-h-11 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus ${
                tool === entry.tool
                  ? 'bg-primary font-semibold text-on-primary'
                  : 'text-on-surface hover:bg-sunken'
              }`}
              onClick={() => {
                setTool(entry.tool);
              }}
            >
              <Icon name={TOOL_ICON[entry.tool]} size={20} />
              <span>{label}</span>
              <span className="sr-only">{t('editor.shell.tool.shortcut', { key: entry.key })}</span>
            </button>
          </Tooltip>
        );
      })}
    </nav>
  );
}
