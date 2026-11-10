// Must pass with zero messages: text and attributes come from props, structural props stay literal.
export function Clean(props: { label: string; title: string }) {
  return (
    <button
      type="button"
      className="primary"
      role="button"
      aria-label={props.label}
      title={props.title}
    >
      {props.label}
    </button>
  );
}
