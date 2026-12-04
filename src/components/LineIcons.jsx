// Small line icons in the app's style (24 grid, round ends, currentColor) for
// places outside the chat input — same drawing rules as ChatView (v24).

export function Icon({ size = 24, stroke = 1.5, children, className = '' }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      {children}
    </svg>
  );
}

export const VideoIcon = (p) => (
  <Icon {...p}><rect x="3.5" y="6.5" width="12" height="11" rx="2.5" /><path d="M15.5 10.5 L20.5 7.5 V16.5 L15.5 13.5" /></Icon>
);
export const MicIcon = (p) => (
  <Icon {...p}>
    <rect x="9.25" y="4" width="5.5" height="10" rx="2.75" />
    <path d="M6.25 11.25 A5.75 5.75 0 0 0 17.75 11.25" /><path d="M12 17 V20" /><path d="M9 20 H15" />
  </Icon>
);
export const CheckIcon = (p) => <Icon {...p}><path d="M5.5 12.5 L10 17 L18.5 7.5" /></Icon>;
export const ArrowIcon = (p) => <Icon {...p}><path d="M5 12 H19" /><path d="M13.5 6.5 L19 12 L13.5 17.5" /></Icon>;
