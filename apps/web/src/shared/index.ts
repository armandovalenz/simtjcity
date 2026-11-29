// The only import surface of src/shared for Feature_Modules (Requirements 4.4, 10.4, 17.4;
// design principle 4). Read-side only: no TokenStore, SessionWriter, BusAdmin, setProjectActive or
// reset is exported. The app composition root imports those directly from their modules.

// Runtime config
export { useRuntimeConfig, type RuntimeConfig } from './config/runtime-config';

// I18n
export { useT, useLocale, type MessageKey, type Translated } from './i18n/i18n';
export type { Locale } from './i18n/locale';
export {
  formatDateTime,
  formatNumber,
  formatPercent,
  formatSimClock,
  formatUnit,
  type FormatUnit,
} from './i18n/format';
export { BANNED_WORDING, findBannedPhrases, findBannedWording } from './i18n/banned-wording';

// Api_Client
export { defineEndpoint, type EndpointDef } from './api/define-endpoint';
export { useApiClient } from './api/use-api-client';
export type { ApiClient } from './api/api-client';
export type { ApiResult, ClientError, SendArgs } from './api/types';
export { useAction, type ActionState, type UseAction } from './api/use-action';

// Errors
export { ErrorMessage, type ErrorMessageProps } from './errors/ErrorMessage';

// App_Event_Bus (read and claim side only)
export {
  getEventBus,
  useBusState,
  useBusEvent,
  claimSimulatedLabel,
  setDataModeLabel,
} from './events/use-bus';
export type {
  BusEventName,
  BusEvents,
  BusState,
  BusStateName,
  DataModeClaims,
  DataModeValue,
  FeatureName,
  RunGate,
  SharedViewState,
  TelemetrySampleEvent,
} from './events/event-map';

export type { AppEventBus } from './events/event-bus';
// Session readers and Permission_Check
export {
  can,
  useCan,
  useCurrentRole,
  useSessionClaims,
  type PermissionContext,
} from './session/permission-check';
export { getAccessToken } from './session/access-token';
export {
  UnauthenticatedError,
  UNAUTHENTICATED_CODE,
  isUnauthenticatedError,
} from './session/unauthenticated-error';
export type { SessionClaims } from './session/session-store';

// Labels, accessibility, ids, logging
export { LabelBar, type LabelBarProps } from './labels/LabelBar';
export { deriveLabels, type LabelInputs, type ShownLabel } from './labels/label-state';
export { announce } from './a11y/announce';
export { ConfirmDialog, type ConfirmDialogProps } from './a11y/ConfirmDialog';
export { newCorrelationId, newIdempotencyKey } from './ids';
export { useLogger } from './logging/use-logger';
export { sanitizeEntry } from './logging/sanitize';
export type { ClientLogger, LogEntry, LogLevel } from './logging/types';

// Map_Provider (Requirement 8). Imported by Feature_Modules only, so `maplibre-gl` lands in a
// shared lazy chunk.
export { MapProvider, useMap, type MapProviderProps } from './map/MapProvider';
export { TERRAIN_SOURCE_ID } from './map/terrain';
// Transit reference catalog layer (citywide, reference data only).
export * from './transit';

// Realtime_Host types (Requirement 20; the `realtime` entry implements `RealtimeControllerFactory`).
export type {
  RealtimeControllerDeps,
  RealtimeControllerFactory,
  RealtimeControllerHandle,
  RealtimeHost,
  RealtimeTarget,
} from './realtime-host/realtime-host';
// AI Helper: features register context and react to UI actions; they never import the widget.
export {
  useHelperContext,
  useHelperProposalPort,
  useHelperUiActions,
  HelperMascot,
  SpinLogo,
  type HelperActiveTool,
  type HelperContextValue,
  type HelperMascotProps,
  type HelperProposalAvailability,
  type HelperProposalOutcome,
  type HelperProposalPort,
  type HelperReviewAction,
  type SpinLogoProps,
  type HelperUiAction,
} from './helper';

// Design-system components (ADR-012)
export {
  Banner,
  Button,
  CONTROL_CLASS,
  DataChip,
  IconButton,
  PageContainer,
  PageHeader,
  Panel,
  SelectField,
  TextField,
  Tooltip,
  buttonClass,
  cx,
} from './ui';
export type {
  BannerProps,
  BannerTone,
  ButtonProps,
  ButtonVariant,
  DataChipKind,
  DataChipProps,
  IconButtonProps,
  IconButtonVariant,
  PageHeaderProps,
  PanelProps,
  SelectFieldProps,
  TextFieldProps,
  TooltipProps,
} from './ui';
// Icons and flags (vendored Lucide subset, ISC). Decorative by default; icon-only controls use
// IconButton or Tooltip.
export { Flag, FlagMX, FlagUS, ICON_NAMES, Icon } from './icons';
export type { FlagProps, IconName, IconProps, IconSize } from './icons';
