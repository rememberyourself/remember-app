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

// v26: the last emoji in the app replaced by line icons (gold via text colour).
export const BellIcon = (p) => (
  <Icon {...p}>
    <path d="M6.5 16.5 V11 A5.5 5.5 0 0 1 17.5 11 V16.5 L19 18 H5 Z" /><path d="M10 20.5 A2 2 0 0 0 14 20.5" />
  </Icon>
);
export const BellOffIcon = (p) => (
  <Icon {...p}>
    <path d="M6.5 16.5 V11 A5.5 5.5 0 0 1 17.5 11 V16.5 L19 18 H5 Z" /><path d="M10 20.5 A2 2 0 0 0 14 20.5" /><path d="M4 4 L20 20" />
  </Icon>
);
export const PhoneIcon = (p) => (
  <Icon {...p}><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18 H13" /></Icon>
);
export const SproutIcon = (p) => (
  <Icon {...p}>
    <path d="M12 20.5 V11" /><path d="M12 13 C12 8.5 9 6.5 4.5 6.5 C4.5 11 7.5 13 12 13 Z" />
    <path d="M12 11 C12 7 14.5 4.5 19.5 4.5 C19.5 9 16.5 11 12 11 Z" />
  </Icon>
);
export const MailIcon = (p) => (
  <Icon {...p}><rect x="3.5" y="6" width="17" height="12" rx="2" /><path d="M4 7 L12 13 L20 7" /></Icon>
);
export const FolderIcon = (p) => (
  <Icon {...p}><path d="M3.5 7.5 A1.5 1.5 0 0 1 5 6 H9.5 L11.5 8 H19 A1.5 1.5 0 0 1 20.5 9.5 V17.5 A1.5 1.5 0 0 1 19 19 H5 A1.5 1.5 0 0 1 3.5 17.5 Z" /></Icon>
);
export const CameraIcon = (p) => (
  <Icon {...p}>
    <path d="M4 8.5 A1.5 1.5 0 0 1 5.5 7 H8 L9.5 5 H14.5 L16 7 H18.5 A1.5 1.5 0 0 1 20 8.5 V17.5 A1.5 1.5 0 0 1 18.5 19 H5.5 A1.5 1.5 0 0 1 4 17.5 Z" />
    <circle cx="12" cy="12.75" r="3.25" />
  </Icon>
);
export const RetryIcon = (p) => (
  <Icon {...p}><path d="M19 12 A7 7 0 1 1 16.5 6.6" /><path d="M17 3.5 V7 H13.5" /></Icon>
);
export const TrashIcon = (p) => (
  <Icon {...p}><path d="M5 7 H19" /><path d="M9.5 7 V5 H14.5 V7" /><path d="M7 7 L8 19.5 H16 L17 7" /></Icon>
);
export const NoteIcon = (p) => (
  <Icon {...p}><path d="M9 18 V6 L19 4 V16" /><circle cx="6.75" cy="18" r="2.25" /><circle cx="16.75" cy="16" r="2.25" /></Icon>
);
